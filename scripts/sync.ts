import fs from 'node:fs';
import path from 'node:path';
import {
  applyPropertyValuation,
  type KingCountyPropertyResult,
  type PropertyMetaLike,
} from './property.js';

export interface SimpleFinAccountsRequestOptions {
  startDate?: number | string | null;
  endDate?: number | string | null;
  pending?: boolean;
}

export interface SimpleFinAccountsRequest {
  url: string;
  headers: Record<string, string>;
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

export interface SimpleFinPayloadHolding {
  id?: string;
  created?: number;
  currency?: string;
  cost_basis?: string | number;
  description?: string;
  market_value?: string | number;
  purchase_price?: string | number;
  shares?: string | number;
  symbol?: string;
}

export interface SimpleFinPayload {
  accounts: Array<{
    id: string;
    name?: string;
    currency?: string;
    balance?: string;
    'available-balance'?: string;
    'balance-date'?: number;
    org?: { name?: string; domain?: string };
    transactions?: Array<{
      id: string;
      posted?: number;
      transacted_at?: number;
      amount?: string;
      description?: string;
      payee?: string;
      memo?: string;
      pending?: boolean;
    }>;
    holdings?: SimpleFinPayloadHolding[];
  }>;
  errors?: string[];
  errlist?: Array<{ code?: string; msg?: string }>;
}

/** SimpleFIN caps a single /accounts request at a 90-day window. */
export const SIMPLEFIN_MAX_LOOKBACK_DAYS = 90;

// Stay safely under the cap even if SimpleFIN floors `start-date` to a
// calendar day (in any timezone): aligning to UTC midnight and clamping to
// 88 days keeps the effective window under 90 days under every interpretation
// (88d + time-of-day < 89d, plus <24h of flooring shift), so SimpleFIN never
// replies "Requested date range exceeds limit of 90 days and was capped."
const SIMPLEFIN_EFFECTIVE_MAX_DAYS = SIMPLEFIN_MAX_LOOKBACK_DAYS - 2;

/**
 * Computes the `start-date` (Unix seconds) for a SimpleFIN request: UTC
 * midnight `min(daysBack, 88)` days ago, keeping the requested window safely
 * inside the API's 90-day limit.
 */
export function computeSimpleFinStartDate(daysBack: number, now = Date.now()): number {
  const lookbackDays = Math.min(
    Math.max(0, Math.floor(daysBack)),
    SIMPLEFIN_EFFECTIVE_MAX_DAYS
  );
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  return Math.floor(dayStart.getTime() / 1000) - lookbackDays * 86400;
}

export interface PersistedHolding {
  id: string;
  symbol: string;
  description: string;
  shares: number;
  marketValue: number;
  costBasis?: number;
  purchasePrice?: number;
  currency: string;
  created?: number;
}

export interface PersistedAccount {
  id: string;
  name: string;
  institution: string;
  currency: string;
  balance: number;
  availableBalance?: number;
  balanceDate: number;
  type: string;
  owner?: string;
  pretax?: boolean;
  isManual?: boolean;
  propertyMeta?: PropertyMetaLike;
  holdings?: PersistedHolding[];
}

export interface PersistedTransaction {
  id: string;
  accountId: string;
  accountName: string;
  date: string;
  timestamp: number;
  amount: number;
  description: string;
  payee: string;
  merchant: string;
  memo?: string;
  pending: boolean;
  categoryId: string;
  manualCategory?: boolean;
}

export interface PersistedRule {
  id: string;
  pattern: string;
  categoryId: string;
  matchField: 'any' | 'merchant' | 'description';
  accountId?: string;
  amountSign?: 'inflow' | 'outflow';
  amountMin?: number;
  amountMax?: number;
}

export interface PersistedSnapshot {
  date: string;
  assets: number;
  liabilities: number;
  netWorth: number;
  investments?: number;
  source: 'sync' | 'manual';
  owner?: string;
}

export interface PersistedAccountOverride {
  type?: string;
  owner?: string;
  pretax?: boolean;
}

export interface PersistedSyncedState {
  version: number;
  revision?: number;
  demoMode: boolean;
  lastSyncedAt: number | null;
  syncErrors: string[];
  accounts: PersistedAccount[];
  /** Posted (settled) transactions only. Pending transactions live in `pendingTransactions`. */
  transactions: PersistedTransaction[];
  /** Pending (not yet posted) transactions, kept separate from `transactions`. */
  pendingTransactions?: PersistedTransaction[];
  snapshots: PersistedSnapshot[];
  propertyValues?: Record<string, KingCountyPropertyResult>;
}

export interface PersistedProjectionConfig {
  birthYear?: number;
  retirementAge?: number;
  socialSecurityStartAge?: number;
  planToAge?: number;
  annualIncome?: number;
  annualExpenses?: number;
  annualSocialSecurity?: number;
  expectedReturnPct?: number;
  inflationPct?: number;
  [key: string]: unknown;
}

export interface PersistedUserState {
  version: number;
  revision?: number;
  backgroundSyncEnabled?: boolean;
  defaultOwnerName?: string;
  owners?: string[];
  categories?: Array<Record<string, unknown>>;
  rules?: PersistedRule[];
  categoryOverrides?: Record<string, string>;
  transactionSplits?: Record<string, Array<{ id: string; amount: number; categoryId: string; memo?: string }>>;
  accountOverrides?: Record<string, PersistedAccountOverride>;
  manualAccounts?: PersistedAccount[];
  manualSnapshots?: PersistedSnapshot[];
  taxConfig?: Record<string, unknown>;
  taxConfigs?: Record<string, Record<string, unknown>>;
  categoryBudgets?: Record<string, Record<string, number | null>>;
  projectionConfig?: PersistedProjectionConfig;
  projectionConfigs?: Record<string, PersistedProjectionConfig>;
}

export interface PersistedAppState {
  version: number;
  accessUrl: string;
  demoMode: boolean;
  backgroundSyncEnabled?: boolean;
  lastSyncedAt: number | null;
  syncErrors: string[];
  accounts: PersistedAccount[];
  /** Posted (settled) transactions only. Pending transactions live in `pendingTransactions`. */
  transactions: PersistedTransaction[];
  /** Pending (not yet posted) transactions, kept separate from `transactions`. */
  pendingTransactions?: PersistedTransaction[];
  categories: Array<Record<string, unknown>>;
  rules: PersistedRule[];
  categoryOverrides?: Record<string, string>;
  transactionSplits?: Record<string, Array<{ id: string; amount: number; categoryId: string; memo?: string }>>;
  snapshots: PersistedSnapshot[];
  taxConfig: Record<string, unknown>;
  taxConfigs?: Record<string, Record<string, unknown>>;
  categoryBudgets?: Record<string, Record<string, number | null>>;
  projectionConfig?: PersistedProjectionConfig;
  projectionConfigs?: Record<string, PersistedProjectionConfig>;
  propertyValues?: Record<string, KingCountyPropertyResult>;
}

export interface BackgroundSyncResult {
  skipped?: boolean;
  reason?: string;
  accountsCount?: number;
  transactionsCount?: number;
  pendingTransactionsCount?: number;
  syncedAt?: number;
  error?: string;
}

/**
 * Partitions persisted transactions into posted vs. pending lists. Legacy
 * pending entries intermixed inside a plain `transactions` array are
 * migrated to the pending list; a posted entry wins an id collision over a
 * pending one. Both lists are sorted newest-first.
 */
export function splitPersistedPendingTransactions(
  transactions: PersistedTransaction[] = [],
  pendingTransactions: PersistedTransaction[] = []
): { transactions: PersistedTransaction[]; pendingTransactions: PersistedTransaction[] } {
  const posted = new Map<string, PersistedTransaction>();
  const pending = new Map<string, PersistedTransaction>();
  for (const tx of transactions) {
    if (!tx) continue;
    if (tx.pending) pending.set(tx.id, { ...tx, pending: true });
    else posted.set(tx.id, { ...tx, pending: false });
  }
  for (const tx of pendingTransactions) {
    if (tx) pending.set(tx.id, { ...tx, pending: true });
  }
  for (const id of posted.keys()) pending.delete(id);
  const byNewest = (a: PersistedTransaction, b: PersistedTransaction) =>
    b.timestamp - a.timestamp;
  return {
    transactions: Array.from(posted.values()).sort(byNewest),
    pendingTransactions: Array.from(pending.values()).sort(byNewest),
  };
}

/**
 * The default user: always present, always first (hence the fallback owner
 * for anything without a recognized owner), with its own per-owner synced
 * file (`synced-default.json`). Additional/future owners must be listed
 * explicitly in `user.json`'s `owners` (see `resolvePersistedOwners`).
 * Mirrors `DEFAULT_OWNER`/`DEFAULT_OWNERS` in `src/lib/stateSplit.ts`.
 */
export const DEFAULT_OWNER = 'Default';
export const DEFAULT_OWNERS = [DEFAULT_OWNER];

/** Lowercase, filename-safe slug for an owner name, e.g. "Alex Smith" -> "alex-smith". */
export function slugifyOwner(owner: string): string {
  const slug = owner
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'owner';
}

/** Stable filename for the default user's synced data, regardless of its display name. */
export const SYNCED_DEFAULT_FILE = 'synced-default.json';

/**
 * Per-owner synced data file on the GitHub `data` branch. The default user
 * (first in the resolved owners list) always uses the stable
 * `synced-default.json` filename so renaming the default user never moves
 * data between files; other owners use `synced-<slug>.json`. Without the
 * owners list this falls back to the slug form for the given owner.
 */
export function syncedFileForOwner(owner: string, owners?: readonly string[]): string {
  const defaultName = owners?.[0];
  if (defaultName && owner.trim().toLowerCase() === defaultName.trim().toLowerCase()) {
    return SYNCED_DEFAULT_FILE;
  }
  return `synced-${slugifyOwner(owner)}.json`;
}

/**
 * Stable per-owner pre-composed summary filename (e.g. `summary-casey.json`).
 * Always uses the owner's slug (never `summary-default.json`) so an external
 * PWA can fetch a single owner's summary in one authenticated GitHub API call
 * without first reading `user.json`.
 */
export function summaryFileForOwner(owner: string): string {
  return `summary-${slugifyOwner(owner)}.json`;
}

/**
 * Resolves the ordered owner list that gets per-owner synced files: the
 * default user first (it is the fallback owner for anything without a
 * recognized owner), then any additional owners explicitly listed in
 * `user.json`'s `owners`. Owners merely referenced by account overrides,
 * manual accounts, or legacy synced accounts/snapshots are intentionally
 * NOT discovered here; `normalizePersistedOwner` maps such references to
 * the default owner. Account ownership itself lives only in `user.json`.
 */
/** The effective default-user name from `user.json`, or the built-in `DEFAULT_OWNER`. */
export function resolvePersistedDefaultOwnerName(
  userHint?: Pick<PersistedUserState, 'defaultOwnerName'> | null
): string {
  const trimmed = userHint?.defaultOwnerName?.trim();
  return trimmed && trimmed.toLowerCase() !== 'all' ? trimmed : DEFAULT_OWNER;
}

export function resolvePersistedOwners(
  userHint?: Pick<PersistedUserState, 'owners' | 'defaultOwnerName'> | null
): string[] {
  const seen = new Set<string>();
  const owners: string[] = [];
  const add = (owner?: string | null) => {
    const trimmed = owner?.trim();
    // De-duplicated case-insensitively (owner slugs are lowercased, so
    // "Alex"/"alex" would collide on the same synced file); "All" is the
    // reserved combined-view pseudo-owner, never a real user.
    if (!trimmed || trimmed.toLowerCase() === 'all') return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      owners.push(trimmed);
    }
  };
  add(resolvePersistedDefaultOwnerName(userHint));
  (userHint?.owners || []).forEach(add);
  return owners;
}

/** Returns `owner` when it is one of the resolved owners, else the default (first) owner. */
export function normalizePersistedOwner(
  owner: string | undefined | null,
  owners: readonly string[]
): string {
  const trimmed = owner?.trim();
  return trimmed && owners.includes(trimmed) ? trimmed : owners[0] || DEFAULT_OWNER;
}

export interface PersistedOwnerSyncedPart {
  owner: string;
  state: PersistedSyncedState;
}

/**
 * Partitions one combined synced state into per-owner parts (one
 * `synced-<owner>.json` file each), based on ownership recorded in
 * `user.json`. Synced accounts are by `accountOverrides[accountId].owner`
 * (falling back to a legacy in-file `owner`, then the default owner);
 * transactions follow their account; snapshots follow their own `owner`
 * (legacy household snapshots with no owner stay ownerless in the default
 * owner's part); King County `propertyValues` follow the manual account's
 * owner in `user.json`. Account copies have `owner` stripped. Every resolved
 * owner gets a part, even when empty, so a future owner's file is created on
 * the next refresh after they are added to `user.json`.
 */
export function splitPersistedSyncedState(
  synced: PersistedSyncedState,
  userHint?: Pick<PersistedUserState, 'owners' | 'accountOverrides' | 'manualAccounts'> | null
): PersistedOwnerSyncedPart[] {
  const syncedAccounts = (synced.accounts || []).filter((a) => !a.isManual);
  const owners = resolvePersistedOwners(userHint);
  const defaultOwner = owners[0] || DEFAULT_OWNER;
  const normalizeOwner = (owner?: string | null) => normalizePersistedOwner(owner, owners);

  const partsByOwner = new Map<string, PersistedSyncedState>();
  const partFor = (owner: string): PersistedSyncedState => {
    let part = partsByOwner.get(owner);
    if (!part) {
      part = {
        version: synced.version || 1,
        revision: synced.revision,
        demoMode: Boolean(synced.demoMode),
        lastSyncedAt: synced.lastSyncedAt ?? null,
        syncErrors: [...(synced.syncErrors || [])],
        accounts: [],
        transactions: [],
        pendingTransactions: [],
        snapshots: [],
        propertyValues: {},
      };
      partsByOwner.set(owner, part);
    }
    return part;
  };
  owners.forEach((owner) => partFor(owner));

  const ownerByAccountId = new Map<string, string>();
  for (const acc of syncedAccounts) {
    // Owners not in the resolved list (e.g. legacy Howard/Casey references in
    // overrides or in-file owners) normalize to the default owner.
    const owner = normalizeOwner(userHint?.accountOverrides?.[acc.id]?.owner || acc.owner);
    ownerByAccountId.set(acc.id, owner);
    const copy = { ...acc };
    delete copy.owner;
    partFor(owner).accounts.push(copy);
  }

  const ownerForTx = (tx: PersistedTransaction): string =>
    ownerByAccountId.get(tx.accountId) || defaultOwner;
  for (const tx of synced.transactions || []) {
    partFor(ownerForTx(tx)).transactions.push({ ...tx });
  }
  for (const tx of synced.pendingTransactions || []) {
    partFor(ownerForTx(tx)).pendingTransactions!.push({ ...tx });
  }

  for (const snap of synced.snapshots || []) {
    // Partitioned by (normalized) owner; the snapshot's own `owner` field is
    // preserved so historical per-owner series still sum correctly in "All".
    partFor(normalizeOwner(snap.owner)).snapshots.push({ ...snap });
  }

  const ownerByManualId = new Map<string, string>();
  for (const acc of userHint?.manualAccounts || []) {
    ownerByManualId.set(acc.id, normalizeOwner(acc.owner));
  }
  for (const [accountId, valuation] of Object.entries(synced.propertyValues || {})) {
    partFor(ownerByManualId.get(accountId) || defaultOwner).propertyValues![accountId] =
      valuation;
  }

  return owners.map((owner) => ({ owner, state: partsByOwner.get(owner)! }));
}

/**
 * Merges per-owner synced parts back into one combined synced state.
 * Accounts that carry no `owner` (the normal case for per-owner files) are
 * assigned their file's owner; an explicit in-file `owner` (legacy files) is
 * kept.
 */
export function mergePersistedSyncedStates(
  parts: PersistedOwnerSyncedPart[]
): PersistedSyncedState {
  const accounts: PersistedAccount[] = [];
  const seenAccounts = new Set<string>();
  const transactions: PersistedTransaction[] = [];
  const seenTxs = new Set<string>();
  const pendingTransactions: PersistedTransaction[] = [];
  const seenPending = new Set<string>();
  const snapshots: PersistedSnapshot[] = [];
  const propertyValues: PersistedSyncedState['propertyValues'] = {};
  const syncErrors: string[] = [];
  let version = 1;
  let lastSyncedAt: number | null = null;

  for (const part of parts) {
    const s = part.state;
    version = Math.max(version, s.version || 1);
    if (typeof s.lastSyncedAt === 'number') {
      lastSyncedAt = Math.max(lastSyncedAt ?? 0, s.lastSyncedAt);
    }
    for (const err of s.syncErrors || []) {
      if (!syncErrors.includes(err)) syncErrors.push(err);
    }
    for (const acc of s.accounts || []) {
      if (seenAccounts.has(acc.id)) continue;
      seenAccounts.add(acc.id);
      accounts.push(acc.owner ? { ...acc } : { ...acc, owner: part.owner });
    }
    for (const tx of s.transactions || []) {
      if (seenTxs.has(tx.id)) continue;
      seenTxs.add(tx.id);
      transactions.push(tx);
    }
    for (const tx of s.pendingTransactions || []) {
      if (seenPending.has(tx.id)) continue;
      seenPending.add(tx.id);
      pendingTransactions.push(tx);
    }
    snapshots.push(...(s.snapshots || []));
    Object.assign(propertyValues, s.propertyValues || {});
  }

  return {
    version,
    demoMode: parts.some((p) => p.state.demoMode),
    lastSyncedAt,
    syncErrors,
    accounts,
    transactions,
    pendingTransactions,
    snapshots,
    propertyValues,
  };
}

/**
 * Seeds the posted/pending transaction maps used while merging a SimpleFIN
 * payload. Posted history from the previous state is retained, while pending
 * entries are only carried over for accounts absent from the payload:
 * pending transactions for synced accounts are rebuilt from scratch on every
 * sync, so ones that have posted (or dropped) never linger. Legacy pending
 * entries intermixed in `prevTransactions` are migrated to the pending map.
 */
function seedTransactionMaps(
  prevTransactions: PersistedTransaction[] | undefined,
  prevPendingTransactions: PersistedTransaction[] | undefined,
  payloadAccountIds: Set<string>,
  stripManualCategory: boolean
): { postedMap: Map<string, PersistedTransaction>; pendingMap: Map<string, PersistedTransaction> } {
  const postedMap = new Map<string, PersistedTransaction>();
  const pendingMap = new Map<string, PersistedTransaction>();
  const seedClean = (tx: PersistedTransaction): PersistedTransaction => {
    const copy = { ...tx };
    if (stripManualCategory) delete copy.manualCategory;
    return copy;
  };
  for (const tx of prevTransactions || []) {
    if (tx.pending) {
      if (!payloadAccountIds.has(tx.accountId)) {
        pendingMap.set(tx.id, seedClean({ ...tx, pending: true }));
      }
    } else {
      postedMap.set(tx.id, seedClean({ ...tx, pending: false }));
    }
  }
  for (const tx of prevPendingTransactions || []) {
    if (!payloadAccountIds.has(tx.accountId) && !postedMap.has(tx.id)) {
      pendingMap.set(tx.id, seedClean({ ...tx, pending: true }));
    }
  }
  return { postedMap, pendingMap };
}

export interface BackgroundSyncStatus {
  enabled: boolean;
  intervalHours: number;
  inProgress: boolean;
  lastRunAt: number | null;
  lastStatus: 'idle' | 'ok' | 'skipped' | 'error';
  lastError: string | null;
  nextRunAt: number | null;
}

const CANONICAL_MERCHANTS: Array<[RegExp, string]> = [
  [/amzn\s*mktp|amazon\.com|amazon\s+prime/i, 'Amazon'],
  [/amazon\s+web\s+services|aws\s+cloud/i, 'Amazon Web Services'],
  [/trader\s+joe/i, "Trader Joe's"],
  [/whole\s+foods/i, 'Whole Foods Market'],
  [/starbucks/i, 'Starbucks'],
  [/chipotle/i, 'Chipotle'],
  [/uber\s+eats/i, 'Uber Eats'],
  [/\buber\b/i, 'Uber'],
  [/\blyft\b/i, 'Lyft'],
  [/netflix/i, 'Netflix'],
  [/spotify/i, 'Spotify'],
  [/apple\.com\/bill/i, 'Apple Services'],
  [/costco/i, 'Costco'],
  [/target/i, 'Target'],
  [/shell\s+oil|\bshell\b/i, 'Shell'],
  [/chevron/i, 'Chevron'],
  [/pg&e/i, 'PG&E'],
  [/comcast|xfinity/i, 'Xfinity / Comcast'],
  [/delta\s+air/i, 'Delta Air Lines'],
  [/airbnb/i, 'Airbnb'],
];

function normalizeMerchantServer(description: string, payee?: string): string {
  const raw = (payee && payee.trim().length > 1 ? payee : description || '').trim();
  if (!raw) return 'Unknown Merchant';
  for (const [regex, canonical] of CANONICAL_MERCHANTS) {
    if (regex.test(raw)) return canonical;
  }
  let cleaned = raw
    .replace(/^(pos\s+debit|ach\s+debit|ach\s+credit|debit\s+card\s+purchase|checkcard)\s+/i, '')
    .replace(/^(sq\s*\*|tst\s*\*|sp\s+|pp\s*\*|dd\s*\*)/i, '')
    .replace(/#\s*\d+/g, '')
    .replace(/\*[A-Z0-9]{4,}/gi, '')
    .replace(/\b\d{4,}\b/g, '')
    .replace(/\s+(CA|NY|TX|WA|IL|MA|FL|CO|OR|GA|NC|VA|PA|OH|US)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned) return raw.slice(0, 32);
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 3) {
    cleaned = cleaned.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return cleaned.slice(0, 40);
}

export function matchCategoryServer(
  tx: { accountId?: string; description: string; payee: string; merchant: string; amount: number },
  userRules: PersistedRule[]
): string {
  const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const desc = norm(tx.description);
  const payee = norm(tx.payee);
  const merchant = norm(tx.merchant);
  const combined = `${desc} ${payee} ${merchant}`;
  const absAmt = Math.abs(tx.amount);

  for (const rule of userRules) {
    const pat = rule.pattern.trim().toLowerCase();
    const hasAccount = Boolean(rule.accountId);
    const hasSign = rule.amountSign === 'inflow' || rule.amountSign === 'outflow';
    const hasMin = rule.amountMin !== undefined && Number.isFinite(rule.amountMin);
    const hasMax = rule.amountMax !== undefined && Number.isFinite(rule.amountMax);

    if (!pat && !hasAccount && !hasSign && !hasMin && !hasMax) continue;

    if (pat) {
      if (rule.matchField === 'merchant' && !merchant.includes(pat)) continue;
      if (rule.matchField === 'description' && !desc.includes(pat)) continue;
      if (rule.matchField === 'any' && !combined.includes(pat)) continue;
    }

    if (hasAccount && tx.accountId !== rule.accountId) continue;
    if (rule.amountSign === 'inflow' && !(tx.amount > 0)) continue;
    if (rule.amountSign === 'outflow' && !(tx.amount < 0)) continue;
    if (hasMin && absAmt + 1e-6 < rule.amountMin!) continue;
    if (hasMax && absAmt - 1e-6 > rule.amountMax!) continue;

    return rule.categoryId;
  }

  return tx.amount > 0 ? 'other_income' : 'uncategorized';
}

function parseOptionalNumberServer(val: string | number | undefined | null): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

export function parseSimpleFinHoldingsServer(
  rawHoldings: SimpleFinPayloadHolding[] | undefined,
  accountId: string,
  fallbackCurrency = 'USD'
): PersistedHolding[] | undefined {
  if (!Array.isArray(rawHoldings) || rawHoldings.length === 0) return undefined;

  const parsed: PersistedHolding[] = [];
  for (let i = 0; i < rawHoldings.length; i++) {
    const h = rawHoldings[i];
    if (!h || typeof h !== 'object') continue;
    const symbol = String(h.symbol || '').trim();
    const description = String(h.description || symbol || 'Holding').trim();
    const shares = parseOptionalNumberServer(h.shares) ?? 0;
    const marketValue = parseOptionalNumberServer(h.market_value) ?? 0;
    const costBasis = parseOptionalNumberServer(h.cost_basis);
    const purchasePrice = parseOptionalNumberServer(h.purchase_price);
    const currency = String(h.currency || fallbackCurrency || 'USD').trim() || 'USD';
    const created =
      typeof h.created === 'number' && Number.isFinite(h.created) && h.created > 0
        ? h.created
        : undefined;
    const id = h.id ? String(h.id) : `${accountId}:${symbol || description}:${i}`;

    parsed.push({
      id,
      symbol,
      description,
      shares,
      marketValue,
      ...(costBasis !== undefined ? { costBasis } : {}),
      ...(purchasePrice !== undefined ? { purchasePrice } : {}),
      currency,
      ...(created !== undefined ? { created } : {}),
    });
  }

  if (parsed.length === 0) return undefined;
  parsed.sort((a, b) => b.marketValue - a.marketValue || a.symbol.localeCompare(b.symbol));
  return parsed;
}

function inferAccountTypeServer(
  name: string,
  orgName: string,
  balance: number,
  hasHoldings = false
): string {
  const text = `${name} ${orgName}`.toLowerCase();
  if (/(credit|visa|mastercard|amex|sapphire|discover|freedom|card)/i.test(text)) return 'credit';
  if (/(loan|mortgage|auto|student|heloc|debt)/i.test(text)) return 'loan';
  if (
    /(401k|ira|brokerage|invest|vanguard|fidelity|schwab|roth|wealth|equity)/i.test(text) ||
    hasHoldings
  ) {
    return 'investment';
  }
  if (/(saving|hysa|money market|reserve|cd\b)/i.test(text)) return 'savings';
  if (/(checking|everyday|spend|cash)/i.test(text)) return 'checking';
  return balance < 0 ? 'credit' : 'checking';
}

function unixToIsoDate(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function mergeSimpleFinPayloadOnServer(
  prev: PersistedAppState,
  payload: SimpleFinPayload,
  syncedAt: number
): PersistedAppState {
  const existingAccMap = new Map(prev.accounts.map((a) => [a.id, a]));
  const existingTxMap = new Map(
    [...(prev.transactions || []), ...(prev.pendingTransactions || [])].map((t) => [t.id, t])
  );

  const syncedAccounts: PersistedAccount[] = payload.accounts.map((sfAcc) => {
    const existing = existingAccMap.get(sfAcc.id);
    const balance = Number(sfAcc.balance || 0);
    const avail =
      sfAcc['available-balance'] !== undefined ? Number(sfAcc['available-balance']) : undefined;
    const orgName = sfAcc.org?.name || sfAcc.org?.domain || 'SimpleFIN Institution';
    const holdings = parseSimpleFinHoldingsServer(
      sfAcc.holdings,
      sfAcc.id,
      sfAcc.currency || 'USD'
    );

    return {
      id: sfAcc.id,
      name: sfAcc.name || 'Unnamed Account',
      institution: orgName,
      currency: sfAcc.currency || 'USD',
      balance: Number.isFinite(balance) ? balance : 0,
      availableBalance: avail !== undefined && Number.isFinite(avail) ? avail : undefined,
      balanceDate: sfAcc['balance-date'] || Math.floor(syncedAt / 1000),
      type:
        existing?.type ||
        inferAccountTypeServer(sfAcc.name || '', orgName, balance, Boolean(holdings?.length)),
      owner: existing?.owner || 'Default',
      isManual: false,
      ...(holdings ? { holdings } : {}),
    };
  });

  const manualAccounts = prev.accounts.filter((a) => a.isManual);
  const allAccounts = [...syncedAccounts, ...manualAccounts];

  const payloadAccountIds = new Set(payload.accounts.map((a) => a.id));
  const { postedMap, pendingMap } = prev.demoMode
    ? {
        postedMap: new Map<string, PersistedTransaction>(),
        pendingMap: new Map<string, PersistedTransaction>(),
      }
    : seedTransactionMaps(prev.transactions, prev.pendingTransactions, payloadAccountIds, false);

  const effectiveRules = prev.rules || [];

  for (const sfAcc of payload.accounts) {
    for (const sfTx of sfAcc.transactions || []) {
      const id = `${sfAcc.id}:${sfTx.id}`;
      const existing = existingTxMap.get(id);
      const amount = Number(sfTx.amount || 0);
      const ts = sfTx.transacted_at || sfTx.posted || Math.floor(syncedAt / 1000);
      const description = sfTx.description || sfTx.payee || 'Transaction';
      const payee = sfTx.payee || '';
      const merchant = normalizeMerchantServer(description, payee);

      const categoryId = existing?.manualCategory
        ? existing.categoryId
        : matchCategoryServer(
            { accountId: sfAcc.id, description, payee, merchant, amount },
            effectiveRules
          );

      const tx: PersistedTransaction = {
        id,
        accountId: sfAcc.id,
        accountName: sfAcc.name || 'Account',
        date: unixToIsoDate(ts),
        timestamp: ts,
        amount: Number.isFinite(amount) ? amount : 0,
        description,
        payee,
        merchant,
        memo: sfTx.memo,
        pending: Boolean(sfTx.pending),
        categoryId,
        manualCategory: existing?.manualCategory,
      };
      // Pending entries go to the separate pending list (and out of the main
      // transactions list); posted entries do the reverse.
      if (tx.pending) {
        pendingMap.set(id, tx);
        postedMap.delete(id);
      } else {
        postedMap.set(id, tx);
        pendingMap.delete(id);
      }
    }
  }

  const allTransactions = Array.from(postedMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  const allPendingTransactions = Array.from(pendingMap.values()).sort(
    (a, b) => b.timestamp - a.timestamp
  );

  // Record today's Net Worth snapshot per account owner
  const today = new Date(syncedAt);
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const owners = [...new Set(allAccounts.map((a) => a.owner || 'Default'))];
  const todaysSnapshots: PersistedSnapshot[] = owners.map((owner) => {
    let assets = 0;
    let liabilities = 0;
    let investments = 0;
    for (const acc of allAccounts.filter((a) => (a.owner || 'Default') === owner)) {
      const isLiab = acc.type === 'credit' || acc.type === 'loan' || acc.balance < 0;
      if (isLiab) liabilities += Math.abs(acc.balance);
      else assets += acc.balance;
      if (acc.type === 'investment') investments += acc.balance;
    }
    assets = Math.round(assets * 100) / 100;
    liabilities = Math.round(liabilities * 100) / 100;
    return {
      date: todayStr,
      assets,
      liabilities,
      netWorth: Math.round((assets - liabilities) * 100) / 100,
      investments: Math.round(investments * 100) / 100,
      source: 'sync' as const,
      owner,
    };
  });

  const snapshots = prev.demoMode
    ? []
    : [
        ...prev.snapshots.filter(
          (s) =>
            !(s.date === todayStr && (s.owner === undefined || owners.includes(s.owner)))
        ),
        ...todaysSnapshots,
      ];
  snapshots.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
  );

  const syncErrors: string[] = [
    ...(payload.errors || []),
    ...(payload.errlist || []).map((e) => e.msg || e.code || 'Sync error'),
  ];

  return {
    ...prev,
    demoMode: false,
    lastSyncedAt: syncedAt,
    syncErrors,
    accounts: allAccounts,
    transactions: allTransactions,
    pendingTransactions: allPendingTransactions,
    snapshots,
  };
}

export interface SplitSyncResult extends BackgroundSyncResult {
  nextSyncedState?: PersistedSyncedState;
}

/**
 * Merges a SimpleFIN payload into a combined `PersistedSyncedState` (the
 * in-memory union of the per-owner `synced-<owner>.json` files; callers split
 * the result back per owner with `splitPersistedSyncedState`), using
 * read-only `userHint` (`user.json`) for manual accounts, custom account
 * types, and account ownership when computing today's Net Worth snapshot.
 * Pending transactions are filtered out of `transactions` and stored in the
 * separate `pendingTransactions` list.
 */
export function mergeSimpleFinIntoSyncedState(
  prev: PersistedSyncedState,
  payload: SimpleFinPayload,
  syncedAt: number,
  userHint?: PersistedUserState | null
): PersistedSyncedState {
  const existingAccMap = new Map((prev.accounts || []).map((a) => [a.id, a]));
  const accountOverrides = userHint?.accountOverrides || {};
  const resolvedOwners = resolvePersistedOwners(userHint);
  const normalizeOwner = (owner?: string | null) => normalizePersistedOwner(owner, resolvedOwners);

  const syncedAccounts: PersistedAccount[] = payload.accounts.map((sfAcc) => {
    const existing = existingAccMap.get(sfAcc.id);
    const balance = Number(sfAcc.balance || 0);
    const avail =
      sfAcc['available-balance'] !== undefined ? Number(sfAcc['available-balance']) : undefined;
    const orgName = sfAcc.org?.name || sfAcc.org?.domain || 'SimpleFIN Institution';
    const holdings = parseSimpleFinHoldingsServer(
      sfAcc.holdings,
      sfAcc.id,
      sfAcc.currency || 'USD'
    );

    return {
      id: sfAcc.id,
      name: sfAcc.name || 'Unnamed Account',
      institution: orgName,
      currency: sfAcc.currency || 'USD',
      balance: Number.isFinite(balance) ? balance : 0,
      availableBalance: avail !== undefined && Number.isFinite(avail) ? avail : undefined,
      balanceDate: sfAcc['balance-date'] || Math.floor(syncedAt / 1000),
      type:
        existing?.type ||
        inferAccountTypeServer(sfAcc.name || '', orgName, balance, Boolean(holdings?.length)),
      // Ownership lives in user.json; the override wins over any legacy
      // in-file owner carried over from the previous combined state.
      // References to non-resolved owners normalize to the default owner.
      owner: normalizeOwner(accountOverrides[sfAcc.id]?.owner || existing?.owner),
      ...(accountOverrides[sfAcc.id]?.pretax !== undefined
        ? { pretax: accountOverrides[sfAcc.id].pretax }
        : existing?.pretax !== undefined
        ? { pretax: existing.pretax }
        : {}),
      isManual: false,
      ...(holdings ? { holdings } : {}),
    };
  });

  // Pending transactions are filtered out of the main `transactions` list
  // saved to the per-owner synced files and kept in a separate list.
  // Legacy pending entries intermixed in prev.transactions are migrated, and
  // pending entries for synced accounts are rebuilt from this payload so
  // transactions that have since posted (or dropped) do not linger.
  const payloadAccountIds = new Set(payload.accounts.map((a) => a.id));
  const { postedMap, pendingMap } = prev.demoMode
    ? {
        postedMap: new Map<string, PersistedTransaction>(),
        pendingMap: new Map<string, PersistedTransaction>(),
      }
    : seedTransactionMaps(
        prev.transactions,
        prev.pendingTransactions,
        payloadAccountIds,
        true
      );

  const userRules = userHint?.rules || [];

  for (const sfAcc of payload.accounts) {
    for (const sfTx of sfAcc.transactions || []) {
      const id = `${sfAcc.id}:${sfTx.id}`;
      const amount = Number(sfTx.amount || 0);
      const ts = sfTx.transacted_at || sfTx.posted || Math.floor(syncedAt / 1000);
      const description = sfTx.description || sfTx.payee || 'Transaction';
      const payee = sfTx.payee || '';
      const merchant = normalizeMerchantServer(description, payee);
      const categoryId = matchCategoryServer(
        { accountId: sfAcc.id, description, payee, merchant, amount },
        userRules
      );

      const tx: PersistedTransaction = {
        id,
        accountId: sfAcc.id,
        accountName: sfAcc.name || 'Account',
        date: unixToIsoDate(ts),
        timestamp: ts,
        amount: Number.isFinite(amount) ? amount : 0,
        description,
        payee,
        merchant,
        memo: sfTx.memo,
        pending: Boolean(sfTx.pending),
        categoryId,
      };
      if (tx.pending) {
        pendingMap.set(id, tx);
        postedMap.delete(id);
      } else {
        postedMap.set(id, tx);
        pendingMap.delete(id);
      }
    }
  }

  const allTransactions = Array.from(postedMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  const allPendingTransactions = Array.from(pendingMap.values()).sort(
    (a, b) => b.timestamp - a.timestamp
  );

  // Compute today's Net Worth snapshot including user's manual accounts & account type overrides.
  // Apply the latest King County valuations so real estate is not valued at the add-time default.
  const propertyValues = prev.propertyValues || {};
  const accountsForSnapshot: PersistedAccount[] = [
    ...syncedAccounts.map((a) => ({
      ...a,
      type: accountOverrides[a.id]?.type || a.type,
      owner: normalizeOwner(accountOverrides[a.id]?.owner || a.owner),
    })),
    ...(userHint?.manualAccounts || []).map((acc) => {
      const valuation = propertyValues[acc.id];
      const valued = valuation ? applyPropertyValuation(acc, valuation) : acc;
      return { ...valued, owner: normalizeOwner(valued.owner) };
    }),
  ];

  const today = new Date(syncedAt);
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  // Record today's Net Worth snapshot per (resolved) account owner
  const owners = [...new Set(accountsForSnapshot.map((a) => normalizeOwner(a.owner)))];
  const todaysSnapshots: PersistedSnapshot[] = owners.map((owner) => {
    let assets = 0;
    let liabilities = 0;
    let investments = 0;
    for (const acc of accountsForSnapshot.filter((a) => normalizeOwner(a.owner) === owner)) {
      const isLiab = acc.type === 'credit' || acc.type === 'loan' || acc.balance < 0;
      if (isLiab) liabilities += Math.abs(acc.balance);
      else assets += acc.balance;
      if (acc.type === 'investment') investments += acc.balance;
    }
    assets = Math.round(assets * 100) / 100;
    liabilities = Math.round(liabilities * 100) / 100;
    return {
      date: todayStr,
      assets,
      liabilities,
      netWorth: Math.round((assets - liabilities) * 100) / 100,
      investments: Math.round(investments * 100) / 100,
      source: 'sync' as const,
      owner,
    };
  });

  const snapshots = prev.demoMode
    ? []
    : [
        ...(prev.snapshots || []).filter(
          (s) =>
            s.source !== 'manual' &&
            // Today's snapshots are regenerated comprehensively above, so drop
            // any of today's sync snapshots whose (normalized) owner is being
            // regenerated — including legacy-name snapshots (e.g. Howard) that
            // now normalize to Default.
            !(
              s.date === todayStr &&
              (s.owner === undefined || owners.includes(normalizeOwner(s.owner)))
            )
        ),
        ...todaysSnapshots,
      ];
  snapshots.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
  );

  const syncErrors: string[] = [
    ...(payload.errors || []),
    ...(payload.errlist || []).map((e) => e.msg || e.code || 'Sync error'),
  ];

  return {
    version: prev.version || 1,
    demoMode: false,
    lastSyncedAt: syncedAt,
    syncErrors,
    accounts: syncedAccounts,
    transactions: allTransactions,
    pendingTransactions: allPendingTransactions,
    snapshots,
    propertyValues: prev.propertyValues,
  };
}

export async function runSimpleFinSyncOnSplitState(
  prevSynced: PersistedSyncedState,
  {
    userHint,
    buildRequest,
    fetchImpl = fetch,
    daysBack = 90,
  }: {
    userHint?: PersistedUserState | null;
    buildRequest: (
      accessUrl: string,
      opts: { startDate?: number; pending?: boolean }
    ) => { url: string; headers: Record<string, string> };
    fetchImpl?: typeof fetch;
    daysBack?: number;
  }
): Promise<SplitSyncResult> {
  const accessUrl = (process.env.SIMPLEFIN_ACCESS_URL || '').trim();
  if (!accessUrl) {
    return { skipped: true, reason: 'No SimpleFIN Access URL configured' };
  }
  if (userHint?.backgroundSyncEnabled === false) {
    return { skipped: true, reason: 'Background sync is paused' };
  }

  const startDate = computeSimpleFinStartDate(daysBack);
  const { url, headers } = buildRequest(accessUrl, { startDate, pending: true });

  const res = await fetchImpl(url, { method: 'GET', headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`SimpleFIN background sync failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }

  const payload = (await res.json()) as SimpleFinPayload;
  const syncedAt = Date.now();
  const nextSyncedState = mergeSimpleFinIntoSyncedState(
    prevSynced,
    {
      accounts: Array.isArray(payload.accounts) ? payload.accounts : [],
      errors: Array.isArray(payload.errors) ? payload.errors : [],
      errlist: Array.isArray(payload.errlist) ? payload.errlist : [],
    },
    syncedAt,
    userHint
  );

  return {
    accountsCount: nextSyncedState.accounts.length,
    transactionsCount: nextSyncedState.transactions.length,
    pendingTransactionsCount: nextSyncedState.pendingTransactions?.length ?? 0,
    syncedAt,
    nextSyncedState,
  };
}

export interface InMemorySyncResult extends BackgroundSyncResult {
  nextState?: PersistedAppState;
}

export async function runSimpleFinSyncOnState(
  state: PersistedAppState,
  {
    buildRequest,
    fetchImpl = fetch,
    daysBack = 90,
  }: {
    buildRequest: (
      accessUrl: string,
      opts: { startDate?: number; pending?: boolean }
    ) => { url: string; headers: Record<string, string> };
    fetchImpl?: typeof fetch;
    daysBack?: number;
  }
): Promise<InMemorySyncResult> {
  const accessUrl = (process.env.SIMPLEFIN_ACCESS_URL || state.accessUrl || '').trim();
  if (!accessUrl) {
    return { skipped: true, reason: 'No SimpleFIN Access URL configured' };
  }
  if (state.backgroundSyncEnabled === false) {
    return { skipped: true, reason: 'Background sync is paused' };
  }

  const startDate = computeSimpleFinStartDate(daysBack);
  const { url, headers } = buildRequest(accessUrl, { startDate, pending: true });

  const res = await fetchImpl(url, { method: 'GET', headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`SimpleFIN background sync failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }

  const payload = (await res.json()) as SimpleFinPayload;
  const syncedAt = Date.now();
  const nextState = mergeSimpleFinPayloadOnServer(
    state,
    {
      accounts: Array.isArray(payload.accounts) ? payload.accounts : [],
      errors: Array.isArray(payload.errors) ? payload.errors : [],
      errlist: Array.isArray(payload.errlist) ? payload.errlist : [],
    },
    syncedAt
  );

  return {
    accountsCount: nextState.accounts.length,
    transactionsCount: nextState.transactions.length,
    pendingTransactionsCount: nextState.pendingTransactions?.length ?? 0,
    syncedAt,
    nextState,
  };
}

export async function runBackgroundSimpleFinSync({
  dataFile,
  buildRequest,
  fetchImpl = fetch,
  daysBack = 90,
}: {
  dataFile: string;
  buildRequest: (
    accessUrl: string,
    opts: { startDate?: number; pending?: boolean }
  ) => { url: string; headers: Record<string, string> };
  fetchImpl?: typeof fetch;
  daysBack?: number;
}): Promise<BackgroundSyncResult> {
  if (!fs.existsSync(dataFile)) {
    return { skipped: true, reason: 'No persisted state file yet' };
  }

  const raw = fs.readFileSync(dataFile, 'utf-8');
  const state = JSON.parse(raw) as PersistedAppState;

  const result = await runSimpleFinSyncOnState(state, { buildRequest, fetchImpl, daysBack });
  if (result.skipped || !result.nextState) {
    return result;
  }

  // Atomic write with 0600 permissions
  const dir = path.dirname(dataFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${dataFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(result.nextState, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  fs.renameSync(tmpFile, dataFile);

  return {
    accountsCount: result.accountsCount,
    transactionsCount: result.transactionsCount,
    pendingTransactionsCount: result.pendingTransactionsCount,
    syncedAt: result.syncedAt,
  };
}
