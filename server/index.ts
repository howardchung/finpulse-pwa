import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runSimpleFinSyncOnState,
  type BackgroundSyncResult,
  type BackgroundSyncStatus,
  type PersistedAppState,
} from './sync.js';
import { createGitHubStoreFromEnv, type GitHubStore } from './githubStore.js';
import { mergeConflictingStates, type RevisionedAppState } from './merge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(PROJECT_ROOT, 'dist');
const DEFAULT_DATA_FILE =
  process.env.FINPULSE_DATA_FILE || path.resolve(PROJECT_ROOT, 'data', 'state.json');

export interface SimpleFinAccountsRequestOptions {
  startDate?: number | string | null;
  endDate?: number | string | null;
  pending?: boolean;
}

export interface SimpleFinAccountsRequest {
  url: string;
  headers: Record<string, string>;
}

export interface KingCountyPropertyResult {
  pin: string;
  address: string;
  city: string;
  zip: string;
  landValue: number;
  improvementValue: number;
  totalValue: number;
  propertyUse: string;
  lotSqFt: number;
  fetchedAt: number;
}

export interface AppServerOptions {
  fetchImpl?: typeof fetch;
  dataFile?: string;
  enableBackgroundSync?: boolean;
  syncIntervalHours?: number;
  githubStore?: GitHubStore | null;
  externalApiKey?: string;
}

function readPersistedState(dataFile: string): Record<string, unknown> | null {
  if (!fs.existsSync(dataFile)) {
    return null;
  }
  const raw = fs.readFileSync(dataFile, 'utf-8');
  return JSON.parse(raw) as Record<string, unknown>;
}

function writePersistedState(dataFile: string, state: unknown): void {
  const dir = path.dirname(dataFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${dataFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, dataFile);
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(
  res: ServerResponse,
  status: number,
  data: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 1024 * 256
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

/**
 * Validate that a URL is an HTTPS URL (prevents non-HTTP/local-file SSRF).
 */
export function validateHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS SimpleFIN URLs are supported');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local')
  ) {
    throw new Error('Localhost URLs are not allowed for SimpleFIN endpoints');
  }
  return parsed;
}

/**
 * Decode a SimpleFIN Setup Token (Base64-encoded Claim URL).
 */
export function decodeSetupToken(setupToken: unknown): string {
  const cleaned = String(setupToken || '').trim();
  if (!cleaned) {
    throw new Error('Setup token is required');
  }
  let claimUrl: string;
  try {
    claimUrl = Buffer.from(cleaned, 'base64').toString('utf-8').trim();
  } catch {
    throw new Error('Setup token is not valid Base64');
  }
  validateHttpsUrl(claimUrl);
  return claimUrl;
}

/**
 * Build the SimpleFIN /accounts request URL and Basic Auth header from an Access URL.
 */
export function buildSimpleFinAccountsRequest(
  accessUrl: string,
  { startDate, endDate, pending = true }: SimpleFinAccountsRequestOptions = {}
): SimpleFinAccountsRequest {
  const parsed = validateHttpsUrl(accessUrl);
  const username = decodeURIComponent(parsed.username || '');
  const password = decodeURIComponent(parsed.password || '');

  const basePath = parsed.pathname.replace(/\/+$/, '');
  const target = new URL(`${parsed.origin}${basePath}/accounts`);
  target.searchParams.set('version', '2');
  if (startDate !== undefined && startDate !== null && startDate !== '') {
    target.searchParams.set('start-date', String(Math.floor(Number(startDate))));
  }
  if (endDate !== undefined && endDate !== null && endDate !== '') {
    target.searchParams.set('end-date', String(Math.floor(Number(endDate))));
  }
  if (pending) {
    target.searchParams.set('pending', '1');
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (username || password) {
    const encoded = Buffer.from(`${username}:${password}`, 'utf-8').toString('base64');
    headers.Authorization = `Basic ${encoded}`;
  }

  return { url: target.toString(), headers };
}

const KING_COUNTY_PARCELS_URL =
  'https://gismaps.kingcounty.gov/arcgis/rest/services/Property/KingCo_PropertyInfo/MapServer/2/query';

const YAHOO_SP500_YTD_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=ytd&interval=1d';

interface Sp500YtdPayload {
  symbol: string;
  name: string;
  basePrice: number;
  currentPrice: number;
  ytdReturnPct: number;
  series: Array<{ date: string; close: number; pctReturn: number }>;
  fetchedAt: number;
}

let sp500Cache: { payload: Sp500YtdPayload; expiresAt: number } | null = null;

const STREET_ABBREVS = new Map<string, string>([
  ['STREET', 'ST'],
  ['AVENUE', 'AVE'],
  ['ROAD', 'RD'],
  ['DRIVE', 'DR'],
  ['LANE', 'LN'],
  ['COURT', 'CT'],
  ['PLACE', 'PL'],
  ['BOULEVARD', 'BLVD'],
  ['PARKWAY', 'PKWY'],
  ['CIRCLE', 'CIR'],
  ['TERRACE', 'TER'],
  ['NORTH', 'N'],
  ['SOUTH', 'S'],
  ['EAST', 'E'],
  ['WEST', 'W'],
  ['NORTHEAST', 'NE'],
  ['NORTHWEST', 'NW'],
  ['SOUTHEAST', 'SE'],
  ['SOUTHWEST', 'SW'],
]);

/**
 * Builds a safe ArcGIS SQL WHERE clause for King County Assessor parcel lookup
 * by either 10-digit PIN or street address (with optional ZIP).
 */
export function buildKingCountyWhereClause(rawQuery: unknown): string {
  const input = String(rawQuery || '').trim();
  if (!input) {
    throw new Error('Please enter a King County street address or 10-digit Parcel ID (PIN).');
  }

  // Check if input is a 10-digit King County PIN (e.g. "1985200495" or "198520-0495")
  const digitsOnly = input.replace(/[-\s]/g, '');
  if (/^\d{10}$/.test(digitsOnly)) {
    return `PIN = '${digitsOnly}'`;
  }

  // Extract optional 5-digit ZIP code
  const zipMatch = input.match(/\b(98\d{3})\b/);
  const zip = zipMatch ? zipMatch[1] : null;

  // Take street portion before first comma (strips ", Seattle, WA 98109")
  let street = input.split(',')[0].trim();
  if (zip) {
    street = street.replace(new RegExp(`\\b${zip}\\b`, 'g'), '').trim();
  }
  // Remove trailing state/city words if user didn't use commas
  street = street.replace(/\b(WA|WASHINGTON)\s*$/i, '').trim();

  // Sanitize to safe alphanumeric + spaces for ArcGIS SQL
  const tokens = street
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => STREET_ABBREVS.get(tok) || tok);

  if (tokens.length === 0) {
    throw new Error('Please enter a valid street address or 10-digit PIN.');
  }

  const normalizedStreet = tokens.join(' ');
  const clauses = [`UPPER(ADDR_FULL) LIKE '%${normalizedStreet}%'`];
  if (zip) {
    clauses.push(`ZIP5 = '${zip}'`);
  }
  return clauses.join(' AND ');
}

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Frontend not built yet. Run "npm run build" or use "npm run dev".');
    return;
  }

  const reqUrl = new URL(req.url || '/', 'http://localhost');
  let pathname = decodeURIComponent(reqUrl.pathname);
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.resolve(DIST_DIR, `.${pathname}`);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let resolvedPath = filePath;
  if (!fs.existsSync(resolvedPath) || fs.statSync(resolvedPath).isDirectory()) {
    resolvedPath = path.join(DIST_DIR, 'index.html');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const headers: Record<string, string> = { 'Content-Type': contentType };

  if (pathname === '/sw.js') {
    headers['Cache-Control'] = 'no-cache';
    headers['Service-Worker-Allowed'] = '/';
  } else if (pathname.startsWith('/assets/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else {
    headers['Cache-Control'] = 'no-cache';
  }

  fs.readFile(resolvedPath, (err, content) => {
    if (err) {
      res.writeHead(500);
      res.end('Internal server error');
      return;
    }
    res.writeHead(200, headers);
    res.end(content);
  });
}

export function createAppServer({
  fetchImpl = fetch,
  dataFile = DEFAULT_DATA_FILE,
  enableBackgroundSync = true,
  syncIntervalHours = Number(process.env.SIMPLEFIN_SYNC_INTERVAL_HOURS || 24),
  githubStore = createGitHubStoreFromEnv(fetchImpl),
  externalApiKey = (process.env.FINPULSE_EXTERNAL_API_KEY || '').trim(),
}: AppServerOptions = {}): Server {
  const intervalMs = Math.max(1, syncIntervalHours) * 60 * 60 * 1000;
  const useMemoryWithGitHub = Boolean(githubStore);
  let memoryState: RevisionedAppState | null = null;
  let memoryUpdatedAt = 0;

  function getCurrentState(): { state: RevisionedAppState | null; updatedAt: number } {
    if (useMemoryWithGitHub) {
      return { state: memoryState, updatedAt: memoryUpdatedAt };
    }
    const state = readPersistedState(dataFile) as RevisionedAppState | null;
    if (!state) return { state: null, updatedAt: 0 };
    const stat = fs.statSync(dataFile);
    return { state, updatedAt: stat.mtimeMs };
  }

  function saveCurrentState(nextState: RevisionedAppState): number {
    const now = Date.now();
    if (useMemoryWithGitHub) {
      memoryState = nextState;
      memoryUpdatedAt = now;
      return now;
    }
    writePersistedState(dataFile, nextState);
    return now;
  }

  const syncStatus: BackgroundSyncStatus = {
    enabled: enableBackgroundSync,
    intervalHours: Math.max(1, syncIntervalHours),
    inProgress: false,
    lastRunAt: null,
    lastStatus: 'idle',
    lastError: null,
    nextRunAt: null,
  };

  function computeNextRunAt(): number | null {
    if (!enableBackgroundSync) return null;
    try {
      const { state } = getCurrentState();
      const hasUrl = Boolean(process.env.SIMPLEFIN_ACCESS_URL || state?.accessUrl);
      if (!state || !hasUrl || state.backgroundSyncEnabled === false) return null;
      const base = state.lastSyncedAt || Date.now();
      return base + intervalMs;
    } catch {
      return null;
    }
  }

  async function triggerBackgroundSync(force = false): Promise<BackgroundSyncResult> {
    if (syncStatus.inProgress) {
      return { skipped: true, reason: 'Sync already in progress' };
    }
    if (startupHydration) {
      await startupHydration;
    }
    if (!force) {
      const next = computeNextRunAt();
      if (!next || Date.now() < next) {
        syncStatus.nextRunAt = next;
        return { skipped: true, reason: 'Not due yet' };
      }
    }

    syncStatus.inProgress = true;
    try {
      const { state: current } = getCurrentState();
      if (!current) {
        syncStatus.lastRunAt = Date.now();
        syncStatus.lastStatus = 'skipped';
        return { skipped: true, reason: 'No persisted state yet' };
      }

      const result = await runSimpleFinSyncOnState(current, {
        buildRequest: buildSimpleFinAccountsRequest,
        fetchImpl,
      });

      syncStatus.lastRunAt = Date.now();
      syncStatus.lastStatus = result.skipped ? 'skipped' : 'ok';
      syncStatus.lastError = null;

      if (!result.skipped && result.nextState) {
        const nextRevision =
          (typeof current.revision === 'number' ? current.revision : 0) + 1;
        const freshState: RevisionedAppState = {
          ...result.nextState,
          revision: nextRevision,
        };
        saveCurrentState(freshState);
        console.log(
          `[SimpleFIN] Background daily sync completed (${result.accountsCount} accounts, ${result.transactionsCount} transactions)`
        );
        if (githubStore) {
          const dateStamp = new Date().toISOString().slice(0, 10);
          await githubStore.push(
            freshState as unknown as Record<string, unknown>,
            `Daily SimpleFIN sync (${dateStamp})`
          );
        }
      }

      syncStatus.nextRunAt = computeNextRunAt();
      return {
        skipped: result.skipped,
        reason: result.reason,
        accountsCount: result.accountsCount,
        transactionsCount: result.transactionsCount,
        syncedAt: result.syncedAt,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Background sync failed';
      syncStatus.lastRunAt = Date.now();
      syncStatus.lastStatus = 'error';
      syncStatus.lastError = msg;
      syncStatus.nextRunAt = Date.now() + 60 * 60 * 1000; // retry in 1 hour on error
      console.error(`[SimpleFIN] Background sync error: ${msg}`);
      return { error: msg };
    } finally {
      syncStatus.inProgress = false;
    }
  }

  // Hydrate state.json from private GitHub data repo into memory on startup
  let startupHydration: Promise<void> | null = null;
  if (githubStore) {
    startupHydration = (async () => {
      try {
        const pulled = await githubStore.pull();
        if (pulled?.state) {
          saveCurrentState(pulled.state as unknown as RevisionedAppState);
          syncStatus.nextRunAt = computeNextRunAt();
          console.log(
            `[GitHubStore] Hydrated state.json into memory from ${githubStore.repo} on startup`
          );
        }
      } catch (err) {
        console.error(
          `[GitHubStore] Startup pull failed:`,
          err instanceof Error ? err.message : err
        );
      } finally {
        startupHydration = null;
      }
    })();
  }

  // Check every 15 minutes whether the daily SimpleFIN sync is due
  let schedulerTimer: NodeJS.Timeout | null = null;
  if (enableBackgroundSync) {
    syncStatus.nextRunAt = computeNextRunAt();
    schedulerTimer = setInterval(() => {
      void triggerBackgroundSync(false);
    }, 15 * 60 * 1000);
    schedulerTimer.unref();
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const { pathname } = reqUrl;

    // Health check
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'finpulse-simplefin-proxy',
        storageMode: useMemoryWithGitHub ? 'memory+github' : 'disk',
        remoteStore: githubStore ? githubStore.repo : null,
        timestamp: Date.now(),
      });
    }

    // Read persisted app state (memory+GitHub when GITHUB_DATA_REPO is set, else local disk)
    if (req.method === 'GET' && pathname === '/api/state') {
      try {
        if (startupHydration) {
          await startupHydration;
        }
        const forceRefresh = reqUrl.searchParams.get('refresh') === '1';
        let { state, updatedAt } = getCurrentState();
        if (githubStore && (!state || forceRefresh)) {
          const pulled = await githubStore.pull();
          if (pulled?.state) {
            state = pulled.state as unknown as RevisionedAppState;
            updatedAt = saveCurrentState(state);
          }
        }
        if (!state) {
          return sendJson(res, 200, { exists: false, state: null });
        }
        const revision = typeof state.revision === 'number' ? state.revision : 1;
        return sendJson(res, 200, {
          exists: true,
          state,
          revision,
          updatedAt,
          storageMode: useMemoryWithGitHub ? 'memory+github' : 'disk',
          remoteStore: githubStore ? githubStore.repo : null,
        });
      } catch (err) {
        return sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to read persisted state',
        });
      }
    }

    // Persist app state (memory + debounced GitHub commit, or atomic disk write) + smart conflict merge
    if (req.method === 'PUT' && pathname === '/api/state') {
      try {
        if (startupHydration) {
          await startupHydration;
        }
        const body = await readJsonBody(req, 1024 * 1024 * 10); // up to 10 MB
        const incoming = (body.state ?? body) as unknown as RevisionedAppState;
        const baseRevision =
          typeof body.baseRevision === 'number' ? body.baseRevision : undefined;

        if (
          !incoming ||
          !Array.isArray(incoming.accounts) ||
          !Array.isArray(incoming.transactions) ||
          !Array.isArray(incoming.categories)
        ) {
          return sendJson(res, 400, {
            error:
              'Invalid state payload: accounts, transactions, and categories arrays are required',
          });
        }

        const { state: existing } = getCurrentState();
        const existingRevision =
          existing && typeof existing.revision === 'number'
            ? existing.revision
            : existing
            ? 1
            : 0;

        let finalState: RevisionedAppState = incoming;
        let merged = false;

        if (existing && baseRevision !== undefined && baseRevision < existingRevision) {
          finalState = mergeConflictingStates(existing, incoming);
          merged = true;
          console.log(
            `[State] Smart-merged stale client write (baseRevision=${baseRevision} < serverRevision=${existingRevision})`
          );
        }

        const nextRevision = existingRevision + 1;
        finalState = { ...finalState, revision: nextRevision };

        const updatedAt = saveCurrentState(finalState);
        if (githubStore) {
          githubStore.schedulePush(
            finalState as unknown as Record<string, unknown>,
            merged ? 'Merge FinPulse state from UI' : 'Update FinPulse state from UI'
          );
        }
        return sendJson(res, 200, {
          ok: true,
          merged,
          revision: nextRevision,
          updatedAt,
          ...(merged ? { state: finalState } : {}),
        });
      } catch (err) {
        return sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Failed to save state',
        });
      }
    }

    // Claim a SimpleFIN Setup Token -> returns Access URL
    if (req.method === 'POST' && pathname === '/api/simplefin/claim') {
      try {
        const body = await readJsonBody(req);
        const claimUrl = decodeSetupToken(body.setupToken);

        const claimRes = await fetchImpl(claimUrl, {
          method: 'POST',
          headers: { 'Content-Length': '0' },
        });

        if (!claimRes.ok) {
          const text = await claimRes.text().catch(() => '');
          return sendJson(res, claimRes.status === 403 ? 403 : 502, {
            error:
              claimRes.status === 403
                ? 'This SimpleFIN Setup Token is invalid or has already been claimed. Generate a new Setup Token at bridge.simplefin.org.'
                : `SimpleFIN claim failed (HTTP ${claimRes.status}): ${text.slice(0, 200)}`,
          });
        }

        const accessUrl = (await claimRes.text()).trim();
        validateHttpsUrl(accessUrl);
        return sendJson(res, 200, { accessUrl });
      } catch (err) {
        return sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Failed to claim SimpleFIN setup token',
        });
      }
    }

    // Sync accounts & transactions from SimpleFIN Access URL
    if (req.method === 'POST' && pathname === '/api/simplefin/sync') {
      try {
        const body = await readJsonBody(req);
        if (typeof body.accessUrl !== 'string' || !body.accessUrl) {
          return sendJson(res, 400, { error: 'accessUrl is required' });
        }

        const { url, headers } = buildSimpleFinAccountsRequest(body.accessUrl, {
          startDate: body.startDate as number | string | undefined,
          endDate: body.endDate as number | string | undefined,
          pending: body.pending !== false,
        });

        const sfRes = await fetchImpl(url, { method: 'GET', headers });

        if (!sfRes.ok) {
          const text = await sfRes.text().catch(() => '');
          return sendJson(res, sfRes.status === 403 ? 403 : 502, {
            error:
              sfRes.status === 403
                ? 'SimpleFIN Access URL was rejected (403). Access may have been revoked in SimpleFIN Bridge.'
                : `SimpleFIN sync failed (HTTP ${sfRes.status}): ${text.slice(0, 200)}`,
          });
        }

        const payload = (await sfRes.json()) as Record<string, unknown>;
        return sendJson(res, 200, {
          accounts: Array.isArray(payload.accounts) ? payload.accounts : [],
          errors: Array.isArray(payload.errors) ? payload.errors : [],
          errlist: Array.isArray(payload.errlist) ? payload.errlist : [],
          connections: Array.isArray(payload.connections) ? payload.connections : [],
          syncedAt: Date.now(),
        });
      } catch (err) {
        return sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Failed to sync from SimpleFIN',
        });
      }
    }

    // Background SimpleFIN sync schedule status
    if (req.method === 'GET' && pathname === '/api/simplefin/schedule') {
      syncStatus.nextRunAt = computeNextRunAt();
      return sendJson(res, 200, syncStatus);
    }

    // Trigger a server-side background SimpleFIN sync immediately
    if (req.method === 'POST' && pathname === '/api/simplefin/background-sync') {
      const result = await triggerBackgroundSync(true);
      if (result.error) {
        return sendJson(res, 502, { ...result, status: syncStatus });
      }
      return sendJson(res, 200, { ...result, status: syncStatus });
    }

    // External read-only API for listing a specific owner's balances & transactions:
    //   GET /api/owners/:owner
    //   GET /api/owners/:owner/balances
    //   GET /api/owners/:owner/transactions
    const ownerMatch = pathname.match(/^\/api\/owners\/([^/]+?)(?:\/(balances|transactions))?\/?$/);
    if (ownerMatch) {
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, X-API-Key, Content-Type',
      };

      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      if (req.method !== 'GET') {
        return sendJson(res, 405, { error: 'Method not allowed' }, corsHeaders);
      }

      // Optional API key guard when FINPULSE_EXTERNAL_API_KEY is configured
      if (externalApiKey) {
        const authHeader = String(req.headers.authorization || '');
        const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const headerKey = String(req.headers['x-api-key'] || '').trim();
        const queryKey = (reqUrl.searchParams.get('apiKey') || '').trim();
        if (bearer !== externalApiKey && headerKey !== externalApiKey && queryKey !== externalApiKey) {
          return sendJson(res, 401, { error: 'Unauthorized: invalid or missing API key' }, corsHeaders);
        }
      }

      try {
        if (startupHydration) {
          await startupHydration;
        }
        let { state } = getCurrentState();
        if (!state && githubStore) {
          const pulled = await githubStore.pull();
          if (pulled?.state) {
            state = pulled.state as unknown as RevisionedAppState;
            saveCurrentState(state);
          }
        }
        if (!state) {
          return sendJson(res, 404, { error: 'No persisted state available yet' }, corsHeaders);
        }

        const requestedOwner = decodeURIComponent(ownerMatch[1]).trim();
        const subResource = ownerMatch[2] || 'all';
        const ownerLower = requestedOwner.toLowerCase();

        const ownerAccounts = (state.accounts || []).filter(
          (a) => (a.owner || 'Howard').trim().toLowerCase() === ownerLower
        );
        const ownerAccountIds = new Set(ownerAccounts.map((a) => a.id));

        let assets = 0;
        let liabilities = 0;
        for (const acc of ownerAccounts) {
          const isLiab = acc.type === 'credit' || acc.type === 'loan' || acc.balance < 0;
          if (isLiab) liabilities += Math.abs(acc.balance);
          else assets += acc.balance;
        }
        const summary = {
          accountCount: ownerAccounts.length,
          assets: Math.round(assets * 100) / 100,
          liabilities: Math.round(liabilities * 100) / 100,
          netWorth: Math.round((assets - liabilities) * 100) / 100,
        };

        const accountsDto = ownerAccounts.map((a) => ({
          id: a.id,
          name: a.name,
          institution: a.institution,
          type: a.type,
          currency: a.currency,
          balance: a.balance,
          availableBalance: a.availableBalance,
          balanceDate: a.balanceDate,
          owner: a.owner || 'Howard',
        }));

        if (subResource === 'balances') {
          return sendJson(
            res,
            200,
            {
              owner: requestedOwner,
              lastSyncedAt: state.lastSyncedAt ?? null,
              summary,
              accounts: accountsDto,
            },
            corsHeaders
          );
        }

        const catMap = new Map(
          (state.categories || []).map((c) => [
            String(c.id || ''),
            { name: String(c.name || c.id || ''), kind: String(c.kind || 'expense') },
          ])
        );

        const startDate = reqUrl.searchParams.get('startDate') || '';
        const endDate = reqUrl.searchParams.get('endDate') || '';
        const categoryFilter = reqUrl.searchParams.get('category') || '';
        const accountFilter = reqUrl.searchParams.get('accountId') || '';
        const limitParam = reqUrl.searchParams.get('limit');
        const limit = limitParam ? Math.max(1, Math.min(5000, Number(limitParam))) : null;

        let ownerTxs = (state.transactions || [])
          .filter((t) => ownerAccountIds.has(t.accountId))
          .filter((t) => (!startDate || t.date >= startDate) && (!endDate || t.date <= endDate))
          .filter((t) => !categoryFilter || t.categoryId === categoryFilter)
          .filter((t) => !accountFilter || t.accountId === accountFilter)
          .sort((a, b) => b.timestamp - a.timestamp)
          .map((t) => {
            const cat = catMap.get(t.categoryId);
            return {
              id: t.id,
              accountId: t.accountId,
              accountName: t.accountName,
              date: t.date,
              timestamp: t.timestamp,
              amount: t.amount,
              merchant: t.merchant,
              description: t.description,
              payee: t.payee,
              pending: t.pending,
              categoryId: t.categoryId,
              categoryName: cat?.name || t.categoryId,
              categoryKind: cat?.kind || 'expense',
            };
          });

        const totalTransactions = ownerTxs.length;
        if (limit && Number.isFinite(limit)) {
          ownerTxs = ownerTxs.slice(0, limit);
        }

        if (subResource === 'transactions') {
          return sendJson(
            res,
            200,
            {
              owner: requestedOwner,
              lastSyncedAt: state.lastSyncedAt ?? null,
              count: ownerTxs.length,
              totalCount: totalTransactions,
              transactions: ownerTxs,
            },
            corsHeaders
          );
        }

        const includeTransactions = reqUrl.searchParams.get('includeTransactions') !== 'false';
        return sendJson(
          res,
          200,
          {
            owner: requestedOwner,
            lastSyncedAt: state.lastSyncedAt ?? null,
            summary,
            accounts: accountsDto,
            transactionCount: totalTransactions,
            ...(includeTransactions ? { transactions: ownerTxs } : {}),
          },
          corsHeaders
        );
      } catch (err) {
        return sendJson(
          res,
          500,
          { error: err instanceof Error ? err.message : 'Failed to load owner data' },
          corsHeaders
        );
      }
    }

    // Fetch S&P 500 (^GSPC) YTD performance (cached 1 hour in memory)
    if (req.method === 'GET' && pathname === '/api/market/sp500-ytd') {
      try {
        if (sp500Cache && Date.now() < sp500Cache.expiresAt) {
          return sendJson(res, 200, sp500Cache.payload);
        }

        const yfRes = await fetchImpl(YAHOO_SP500_YTD_URL, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0',
          },
        });

        if (!yfRes.ok) {
          return sendJson(res, 502, {
            error: `Market data provider returned HTTP ${yfRes.status}`,
          });
        }

        const data = (await yfRes.json()) as {
          chart?: {
            result?: Array<{
              meta?: {
                symbol?: string;
                regularMarketPrice?: number;
                chartPreviousClose?: number;
              };
              timestamp?: number[];
              indicators?: {
                quote?: Array<{ close?: Array<number | null> }>;
              };
            }>;
          };
        };

        const result = data.chart?.result?.[0];
        const timestamps = result?.timestamp || [];
        const closes = result?.indicators?.quote?.[0]?.close || [];

        const validPoints: Array<{ date: string; close: number }> = [];
        for (let i = 0; i < timestamps.length; i++) {
          const close = closes[i];
          if (typeof close === 'number' && Number.isFinite(close)) {
            const date = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
            validPoints.push({ date, close });
          }
        }

        if (validPoints.length === 0) {
          return sendJson(res, 502, { error: 'No S&P 500 YTD price points available' });
        }

        const basePrice =
          typeof result?.meta?.chartPreviousClose === 'number' &&
          result.meta.chartPreviousClose > 0
            ? result.meta.chartPreviousClose
            : validPoints[0].close;

        const currentPrice =
          typeof result?.meta?.regularMarketPrice === 'number' &&
          result.meta.regularMarketPrice > 0
            ? result.meta.regularMarketPrice
            : validPoints[validPoints.length - 1].close;

        const series = validPoints.map((pt) => ({
          date: pt.date,
          close: Math.round(pt.close * 100) / 100,
          pctReturn: Math.round(((pt.close - basePrice) / basePrice) * 10000) / 100,
        }));

        const payload: Sp500YtdPayload = {
          symbol: '^GSPC',
          name: 'S&P 500',
          basePrice: Math.round(basePrice * 100) / 100,
          currentPrice: Math.round(currentPrice * 100) / 100,
          ytdReturnPct: Math.round(((currentPrice - basePrice) / basePrice) * 10000) / 100,
          series,
          fetchedAt: Date.now(),
        };

        sp500Cache = { payload, expiresAt: Date.now() + 60 * 60 * 1000 };
        return sendJson(res, 200, payload);
      } catch (err) {
        return sendJson(res, 502, {
          error: err instanceof Error ? err.message : 'Failed to fetch S&P 500 YTD performance',
        });
      }
    }

    // Lookup approximate property value from King County Assessor GIS API
    if (req.method === 'POST' && pathname === '/api/property/king-county') {
      try {
        const body = await readJsonBody(req);
        const where = buildKingCountyWhereClause(body.query);

        const target = new URL(KING_COUNTY_PARCELS_URL);
        target.searchParams.set('where', where);
        target.searchParams.set(
          'outFields',
          'PIN,ADDR_FULL,POSTALCTYNAME,CTYNAME,ZIP5,APPRLNDVAL,APPR_IMPR,PREUSE_DESC,LOTSQFT'
        );
        target.searchParams.set('returnGeometry', 'false');
        target.searchParams.set('resultRecordCount', '10');
        target.searchParams.set('f', 'json');

        const kcRes = await fetchImpl(target.toString(), {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });

        if (!kcRes.ok) {
          return sendJson(res, 502, {
            error: `King County Assessor API returned HTTP ${kcRes.status}`,
          });
        }

        const data = (await kcRes.json()) as {
          error?: { message?: string };
          features?: Array<{ attributes?: Record<string, unknown> }>;
        };
        if (data.error) {
          return sendJson(res, 502, {
            error: data.error.message || 'King County Assessor query failed',
          });
        }

        const features = Array.isArray(data.features) ? data.features : [];
        const results: KingCountyPropertyResult[] = features
          .map((f) => {
            const a = f.attributes || {};
            const landValue = Number(a.APPRLNDVAL || 0);
            const improvementValue = Number(a.APPR_IMPR || 0);
            const totalValue = landValue + improvementValue;
            return {
              pin: String(a.PIN || '').trim(),
              address: String(a.ADDR_FULL || '').trim(),
              city: String(a.POSTALCTYNAME || a.CTYNAME || '').trim(),
              zip: String(a.ZIP5 || '').trim(),
              landValue,
              improvementValue,
              totalValue,
              propertyUse: String(a.PREUSE_DESC || '').trim(),
              lotSqFt: Number(a.LOTSQFT || 0),
              fetchedAt: Date.now(),
            };
          })
          .filter((r) => r.pin || r.address);

        return sendJson(res, 200, { results });
      } catch (err) {
        return sendJson(res, 400, {
          error:
            err instanceof Error
              ? err.message
              : 'Failed to look up King County property valuation',
        });
      }
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API route not found' });
    }

    return serveStatic(req, res);
  });

  server.on('close', () => {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    githubStore?.close();
  });

  // Flush any pending debounced GitHub commit on graceful shutdown (e.g. Dokku redeploy)
  if (githubStore && process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    const flushAndExit = () => {
      void githubStore.flush().finally(() => process.exit(0));
    };
    process.once('SIGTERM', flushAndExit);
    process.once('SIGINT', flushAndExit);
  }

  return server;
}

// Start server when run directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const port = Number(process.env.PORT || 3001);
  const server = createAppServer();
  server.listen(port, () => {
    console.log(`FinPulse server running at http://localhost:${port}`);
  });
}
