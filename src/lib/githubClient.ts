import type { UserState } from '../types';

const GITHUB_CONFIG_KEY = 'finpulse_github_config_v1';

export interface GitHubClientConfig {
  repo: string; // e.g. "howardchung/data"
  branch: string; // e.g. "main"
  pathPrefix?: string; // e.g. "finpulse-pwa"
  token: string;
}

export const DEFAULT_GITHUB_REPO = 'howardchung/data';
export const DEFAULT_GITHUB_BRANCH = 'main';
export const DEFAULT_GITHUB_PATH_PREFIX = 'finpulse-pwa';
export const WORKFLOW_GITHUB_REPO = 'howardchung/finpulse-pwa';

const LEGACY_GITHUB_REPOS = new Set([
  'howardchung/finpulse-pwa',
  'howardchung/finpulse-data',
]);

function normalizeGitHubConfig(input: Partial<GitHubClientConfig>): GitHubClientConfig {
  const rawRepo = (input.repo || '').trim();
  const isLegacyRepo = LEGACY_GITHUB_REPOS.has(rawRepo);
  const repo = !rawRepo || isLegacyRepo ? DEFAULT_GITHUB_REPO : rawRepo;

  const rawBranch = (input.branch || '').trim();
  const branch =
    !rawBranch || (isLegacyRepo && rawBranch === 'data')
      ? DEFAULT_GITHUB_BRANCH
      : rawBranch;

  const pathPrefix = (
    input.pathPrefix !== undefined ? input.pathPrefix : DEFAULT_GITHUB_PATH_PREFIX
  )
    .trim()
    .replace(/^\/+|\/+$/g, '');

  return {
    repo,
    branch,
    pathPrefix,
    token: (input.token || '').trim(),
  };
}

export function resolveGitHubFilePath(
  filePath: string,
  pathPrefix = DEFAULT_GITHUB_PATH_PREFIX
): string {
  const cleanFile = filePath.replace(/^\/+/, '');
  const cleanPrefix = pathPrefix.trim().replace(/^\/+|\/+$/g, '');
  if (!cleanPrefix || cleanFile.startsWith(`${cleanPrefix}/`)) {
    return cleanFile;
  }
  return `${cleanPrefix}/${cleanFile}`;
}

function encodeRepoPath(repoPath: string): string {
  return repoPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function loadGitHubConfig(): GitHubClientConfig {
  try {
    const raw = localStorage.getItem(GITHUB_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GitHubClientConfig>;
      return normalizeGitHubConfig(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return {
    repo: DEFAULT_GITHUB_REPO,
    branch: DEFAULT_GITHUB_BRANCH,
    pathPrefix: DEFAULT_GITHUB_PATH_PREFIX,
    token: '',
  };
}

export function saveGitHubConfig(config: GitHubClientConfig): void {
  try {
    const normalized = normalizeGitHubConfig(config);
    localStorage.setItem(GITHUB_CONFIG_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage errors
  }
}

export function isGitHubConfigured(config = loadGitHubConfig()): boolean {
  return Boolean(config.repo && config.branch && config.token);
}

export interface UrlGitHubParams {
  token?: string;
  repo?: string;
  branch?: string;
  cleanedSearch: string;
  cleanedHash: string;
  found: boolean;
}

/**
 * Extracts GitHub token (and optional repo/branch) from URL search or hash params
 * and returns cleaned search/hash strings with the secret stripped.
 * Supports:
 * - ?token=github_pat_... (or ?gh_token=...)
 * - #/dashboard?owner=Alex&token=github_pat_...
 * - #token=github_pat_...
 */
export function extractGitHubConfigFromUrl(search: string, hash: string): UrlGitHubParams {
  let token: string | undefined;
  let repo: string | undefined;
  let branch: string | undefined;
  let found = false;

  // 1. Check standard query string (?token=..., ?gh_token=..., ?github_token=..., ?pat=...)
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const searchToken = (
    searchParams.get('token') ||
    searchParams.get('gh_token') ||
    searchParams.get('github_token') ||
    searchParams.get('pat') ||
    ''
  ).trim();
  if (searchToken) {
    token = searchToken;
    found = true;
    searchParams.delete('token');
    searchParams.delete('gh_token');
    searchParams.delete('github_token');
    searchParams.delete('pat');
  }
  const searchRepo = (searchParams.get('repo') || '').trim();
  if (searchRepo) {
    repo = searchRepo;
    searchParams.delete('repo');
  }
  const searchBranch = (searchParams.get('branch') || '').trim();
  if (searchBranch) {
    branch = searchBranch;
    searchParams.delete('branch');
  }
  const nextSearchStr = searchParams.toString();
  const cleanedSearch = nextSearchStr ? `?${nextSearchStr}` : '';

  // 2. Check hash params (#/tab?token=... or #token=...)
  let cleanedHash = hash;
  if (hash) {
    const rawHash = hash.replace(/^#/, '');
    if (rawHash.includes('?')) {
      const qIdx = rawHash.indexOf('?');
      const hashPath = rawHash.slice(0, qIdx);
      const hashParams = new URLSearchParams(rawHash.slice(qIdx + 1));
      const hashToken = (
        hashParams.get('token') ||
        hashParams.get('gh_token') ||
        hashParams.get('github_token') ||
        hashParams.get('pat') ||
        ''
      ).trim();
      if (hashToken) {
        token = hashToken;
        found = true;
        hashParams.delete('token');
        hashParams.delete('gh_token');
        hashParams.delete('github_token');
        hashParams.delete('pat');
      }
      const hashRepo = (hashParams.get('repo') || '').trim();
      if (hashRepo) {
        repo = hashRepo;
        hashParams.delete('repo');
      }
      const hashBranch = (hashParams.get('branch') || '').trim();
      if (hashBranch) {
        branch = hashBranch;
        hashParams.delete('branch');
      }
      const remaining = hashParams.toString();
      cleanedHash = hashPath ? `#${hashPath}${remaining ? `?${remaining}` : ''}` : remaining ? `#${remaining}` : '';
    } else if (/^(token|gh_token|github_token|pat)=/.test(rawHash)) {
      const hashParams = new URLSearchParams(rawHash);
      const hashToken = (
        hashParams.get('token') ||
        hashParams.get('gh_token') ||
        hashParams.get('github_token') ||
        hashParams.get('pat') ||
        ''
      ).trim();
      if (hashToken) {
        token = hashToken;
        found = true;
        hashParams.delete('token');
        hashParams.delete('gh_token');
        hashParams.delete('github_token');
        hashParams.delete('pat');
      }
      const hashRepo = (hashParams.get('repo') || '').trim();
      if (hashRepo) {
        repo = hashRepo;
        hashParams.delete('repo');
      }
      const hashBranch = (hashParams.get('branch') || '').trim();
      if (hashBranch) {
        branch = hashBranch;
        hashParams.delete('branch');
      }
      const remaining = hashParams.toString();
      cleanedHash = remaining ? `#${remaining}` : '';
    }
  }

  return { token, repo, branch, cleanedSearch, cleanedHash, found };
}

/**
 * Reads any GitHub token passed in the URL and saves it to localStorage,
 * leaving the URL intact.
 */
export function hydrateGitHubConfigFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const extracted = extractGitHubConfigFromUrl(window.location.search, window.location.hash);
  if (!extracted.found || !extracted.token) {
    return false;
  }

  const current = loadGitHubConfig();
  saveGitHubConfig({
    repo: extracted.repo || current.repo,
    branch: extracted.branch || current.branch,
    token: extracted.token,
  });

  return true;
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function githubHeaders(
  token: string,
  accept = 'application/vnd.github+json'
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function isGitHubTooLargeError(status: number, bodyText: string): boolean {
  return (
    status === 403 &&
    (bodyText.includes('too_large') || bodyText.includes('blobs up to 1 MB'))
  );
}

async function fetchFileShaFromParentDir(
  repo: string,
  branch: string,
  resolvedPath: string,
  token: string
): Promise<string | null> {
  const lastSlash = resolvedPath.lastIndexOf('/');
  const parentDir = lastSlash >= 0 ? resolvedPath.slice(0, lastSlash) : '';
  const fileName = lastSlash >= 0 ? resolvedPath.slice(lastSlash + 1) : resolvedPath;
  const encodedDir = parentDir ? `/${encodeRepoPath(parentDir)}` : '';
  const dirUrl = `https://api.github.com/repos/${repo}/contents${encodedDir}?ref=${encodeURIComponent(branch)}`;
  const dirRes = await fetch(dirUrl, {
    method: 'GET',
    headers: githubHeaders(token),
    cache: 'no-store',
  });
  if (!dirRes.ok) return null;
  const dirPayload = (await dirRes.json()) as
    | Array<{ name?: string; sha?: string; type?: string }>
    | { entries?: Array<{ name?: string; sha?: string; type?: string }> };
  const entries = Array.isArray(dirPayload) ? dirPayload : dirPayload.entries || [];
  const match = entries.find((e) => e.name === fileName && e.sha);
  return match?.sha || null;
}

async function fetchGitHubBlobBase64(
  repo: string,
  sha: string,
  token: string
): Promise<string> {
  const blobUrl = `https://api.github.com/repos/${repo}/git/blobs/${encodeURIComponent(sha)}`;
  const blobRes = await fetch(blobUrl, {
    method: 'GET',
    headers: githubHeaders(token),
    cache: 'no-store',
  });
  if (!blobRes.ok) {
    const text = await blobRes.text().catch(() => '');
    throw new Error(`GitHub blob read failed (HTTP ${blobRes.status}): ${text.slice(0, 160)}`);
  }
  const blob = (await blobRes.json()) as { content?: string; encoding?: string };
  if (typeof blob.content !== 'string' || (blob.encoding && blob.encoding !== 'base64')) {
    throw new Error(
      `GitHub blob read failed: unsupported blob encoding (${blob.encoding || 'missing'})`
    );
  }
  return blob.content;
}

/** Per-owner synced files are `synced-default.json` for the default user (stable across renames) and `synced-<owner>.json` otherwise (see `syncedFileForOwner` in stateSplit). */
export const USER_DATA_FILE = 'user.json';

const cachedFileShas = new Map<string, string>();

export function clearCachedGitHubShas(): void {
  cachedFileShas.clear();
}

export async function pullGitHubJson<T>(
  filePath: string,
  config = loadGitHubConfig()
): Promise<{ data: T; sha: string } | null> {
  if (!isGitHubConfigured(config)) {
    throw new Error('GitHub data connection is not configured.');
  }

  const resolvedPath = resolveGitHubFilePath(
    filePath,
    config.pathPrefix ?? DEFAULT_GITHUB_PATH_PREFIX
  );
  const shaKey = `${config.repo}@${config.branch}:${resolvedPath}`;
  const url = `https://api.github.com/repos/${config.repo}/contents/${encodeRepoPath(resolvedPath)}?ref=${encodeURIComponent(config.branch)}`;
  // Use the `object` media type so 1–100 MB files return 200 with `{ sha, content: "", encoding: "none" }`
  // instead of a 403 `too_large` error, allowing a clean fallback to `/git/blobs/{sha}` (no CORS redirect).
  const res = await fetch(url, {
    method: 'GET',
    headers: githubHeaders(config.token, 'application/vnd.github.object+json'),
    cache: 'no-store',
  });

  if (res.status === 404) {
    cachedFileShas.delete(shaKey);
    return null;
  }

  let sha: string;
  let base64Content: string;

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (isGitHubTooLargeError(res.status, text)) {
      const dirSha = await fetchFileShaFromParentDir(
        config.repo,
        config.branch,
        resolvedPath,
        config.token
      );
      if (!dirSha) {
        throw new Error(`GitHub read failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
      }
      sha = dirSha;
      cachedFileShas.set(shaKey, sha);
      base64Content = await fetchGitHubBlobBase64(config.repo, sha, config.token);
    } else {
      throw new Error(`GitHub read failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
    }
  } else {
    const payload = (await res.json()) as {
      content?: string;
      sha?: string;
      encoding?: string;
      size?: number;
      type?: string;
    };
    if (!payload.sha || (payload.type && payload.type !== 'file')) {
      throw new Error(`GitHub read failed: unexpected response for ${resolvedPath}`);
    }
    sha = payload.sha;
    cachedFileShas.set(shaKey, sha);

    if (payload.content && (!payload.encoding || payload.encoding === 'base64')) {
      base64Content = payload.content;
    } else if (payload.encoding === 'none' || !payload.content) {
      if (payload.size === 0 && payload.encoding === 'base64') {
        base64Content = '';
      } else {
        base64Content = await fetchGitHubBlobBase64(config.repo, sha, config.token);
      }
    } else {
      throw new Error(
        `GitHub read failed: unsupported encoding (${payload.encoding}) for ${resolvedPath}`
      );
    }
  }

  const data = JSON.parse(decodeBase64Utf8(base64Content)) as T;
  return { data, sha };
}

async function pushGitHubJsonFile<T extends { revision?: number }>(
  filePath: string,
  payload: T,
  commitMessage: string,
  baseRevision?: number,
  config = loadGitHubConfig()
): Promise<{ ok: boolean; merged: boolean; revision: number }> {
  if (!isGitHubConfigured(config)) {
    throw new Error('GitHub data connection is not configured.');
  }

  const resolvedPath = resolveGitHubFilePath(
    filePath,
    config.pathPrefix ?? DEFAULT_GITHUB_PATH_PREFIX
  );
  const shaKey = `${config.repo}@${config.branch}:${resolvedPath}`;
  const nextRevision = (typeof baseRevision === 'number' ? baseRevision : 0) + 1;
  const payloadToWrite: T = { ...payload, revision: nextRevision };

  const attemptPut = async (sha: string | null) => {
    const body: Record<string, unknown> = {
      message: commitMessage,
      content: encodeBase64Utf8(JSON.stringify(payloadToWrite, null, 2)),
      branch: config.branch,
    };
    if (sha) body.sha = sha;

    const url = `https://api.github.com/repos/${config.repo}/contents/${encodeRepoPath(resolvedPath)}`;
    return fetch(url, {
      method: 'PUT',
      headers: {
        ...githubHeaders(config.token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  };

  if (!cachedFileShas.has(shaKey)) {
    try {
      await pullGitHubJson<T>(filePath, config);
    } catch (err) {
      // Missing files return null rather than throwing; only ignore SyntaxError so
      // a corrupt JSON file on GitHub can still be overwritten with its cached SHA.
      if (!(err instanceof SyntaxError)) {
        throw err;
      }
    }
  }

  let res = await attemptPut(cachedFileShas.get(shaKey) || null);
  if (res.status === 409) {
    // Refresh SHA once and retry
    const latest = await pullGitHubJson<T>(filePath, config);
    const latestRev = typeof latest?.data?.revision === 'number' ? latest.data.revision : nextRevision;
    payloadToWrite.revision = Math.max(nextRevision, latestRev + 1);
    res = await attemptPut(latest?.sha || null);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GitHub save failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }

  const saved = (await res.json()) as { content?: { sha?: string } };
  if (saved.content?.sha) {
    cachedFileShas.set(shaKey, saved.content.sha);
  }

  return {
    ok: true,
    merged: false,
    revision: payloadToWrite.revision ?? nextRevision,
  };
}

export async function pushGitHubUserState(
  userState: UserState,
  baseRevision?: number,
  config = loadGitHubConfig()
): Promise<{ ok: boolean; merged: boolean; revision: number }> {
  return pushGitHubJsonFile(
    USER_DATA_FILE,
    userState,
    'Update FinPulse user settings & overrides from PWA',
    baseRevision,
    config
  );
}

export async function pushGitHubSummaryFile<T extends { revision?: number }>(
  filePath: string,
  summary: T,
  owner: string,
  config = loadGitHubConfig()
): Promise<{ ok: boolean; merged: boolean; revision: number }> {
  return pushGitHubJsonFile(
    filePath,
    summary,
    `Update FinPulse summary for ${owner} from PWA`,
    summary.revision,
    config
  );
}

export async function triggerGitHubRefreshWorkflow(
  config = loadGitHubConfig(),
  workflowRepo = WORKFLOW_GITHUB_REPO
): Promise<void> {
  if (!isGitHubConfigured(config)) {
    throw new Error('GitHub token is required to trigger the refresh workflow.');
  }
  const url = `https://api.github.com/repos/${workflowRepo}/actions/workflows/daily-refresh.yml/dispatches`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      ...githubHeaders(config.token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main' }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      res.status === 403
        ? `Your GitHub token needs Actions (Read & Write) permission on ${workflowRepo} to trigger workflows.`
        : `Failed to trigger workflow (HTTP ${res.status}): ${text.slice(0, 160)}`
    );
  }
}
