export interface GitHubStoreConfig {
  repo: string; // e.g. "howardchung/finpulse-data"
  token: string;
  filePath?: string; // default "synced.json"
  branch?: string; // default "data"
  debounceMs?: number; // default 30_000 (30s)
  fetchImpl?: typeof fetch;
}

export interface GitHubStore {
  readonly enabled: boolean;
  readonly repo: string;
  pull: () => Promise<{ state: Record<string, unknown>; sha: string } | null>;
  push: (state: Record<string, unknown>, message?: string) => Promise<void>;
  /** Deletes the file from the branch. Returns false when it did not exist. */
  remove: (message?: string) => Promise<boolean>;
  schedulePush: (state: Record<string, unknown>, message?: string) => void;
  flush: () => Promise<void>;
  close: () => void;
}

export function createGitHubStoreFromEnv(fetchImpl: typeof fetch = fetch): GitHubStore | null {
  const repo = (process.env.GITHUB_DATA_REPO || '').trim();
  const token = (process.env.GITHUB_DATA_TOKEN || '').trim();
  if (!repo || !token) return null;

  return createGitHubStore({
    repo,
    token,
    filePath: (process.env.GITHUB_DATA_PATH || 'synced.json').trim(),
    branch: (process.env.GITHUB_DATA_BRANCH || 'data').trim(),
    debounceMs: Number(process.env.GITHUB_SYNC_DEBOUNCE_MS || 30_000),
    fetchImpl,
  });
}

export function createGitHubStore(config: GitHubStoreConfig): GitHubStore {
  const filePath = config.filePath || 'synced.json';
  const branch = config.branch || 'data';
  const debounceMs = Math.max(0, config.debounceMs ?? 30_000);
  const fetchImpl = config.fetchImpl || fetch;

  const baseHeaders = {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'finpulse-pwa',
  };

  let lastKnownSha: string | null = null;
  let pendingState: Record<string, unknown> | null = null;
  let pendingMessage = 'Update FinPulse state';
  let debounceTimer: NodeJS.Timeout | null = null;
  let pushInFlight: Promise<void> | null = null;

  const contentsUrl = () =>
    `https://api.github.com/repos/${config.repo}/contents/${encodeURIComponent(filePath)}`;

  async function pull(): Promise<{ state: Record<string, unknown>; sha: string } | null> {
    const url = `${contentsUrl()}?ref=${encodeURIComponent(branch)}`;
    const res = await fetchImpl(url, { method: 'GET', headers: baseHeaders });
    if (res.status === 404) {
      lastKnownSha = null;
      return null;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub pull failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as { content?: string; sha?: string; encoding?: string };
    if (!data.content || !data.sha) {
      return null;
    }
    const decoded = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf-8');
    const state = JSON.parse(decoded) as Record<string, unknown>;
    lastKnownSha = data.sha;
    return { state, sha: data.sha };
  }

  async function pushOnce(
    state: Record<string, unknown>,
    message: string,
    sha: string | null
  ): Promise<{ ok: boolean; status: number; text: string }> {
    // Strip SimpleFIN accessUrl if managed via env secret
    const stateToCommit = process.env.SIMPLEFIN_ACCESS_URL
      ? { ...state, accessUrl: '' }
      : state;

    const content = Buffer.from(JSON.stringify(stateToCommit, null, 2), 'utf-8').toString('base64');
    const body: Record<string, unknown> = {
      message,
      content,
      branch,
    };
    if (sha) {
      body.sha = sha;
    }

    const res = await fetchImpl(contentsUrl(), {
      method: 'PUT',
      headers: { ...baseHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const data = (await res.json()) as { content?: { sha?: string } };
      if (data.content?.sha) {
        lastKnownSha = data.content.sha;
      }
      return { ok: true, status: res.status, text: '' };
    }
    const text = await res.text().catch(() => '');
    return { ok: false, status: res.status, text };
  }

  async function push(
    state: Record<string, unknown>,
    message = 'Update FinPulse state'
  ): Promise<void> {
    if (!lastKnownSha) {
      try {
        await pull();
      } catch {
        // File may not exist yet
      }
    }

    let attempt = await pushOnce(state, message, lastKnownSha);
    // Retry once on 409 SHA conflict (e.g. GitHub Actions synced in the meantime)
    if (!attempt.ok && attempt.status === 409) {
      await pull();
      attempt = await pushOnce(state, message, lastKnownSha);
    }

    if (!attempt.ok) {
      throw new Error(
        `GitHub push failed (HTTP ${attempt.status}): ${attempt.text.slice(0, 200)}`
      );
    }
  }

  async function remove(message = 'Remove legacy FinPulse synced.json'): Promise<boolean> {
    if (!lastKnownSha) {
      try {
        await pull();
      } catch {
        return false;
      }
    }
    if (!lastKnownSha) return false;

    const res = await fetchImpl(contentsUrl(), {
      method: 'DELETE',
      headers: baseHeaders,
      body: JSON.stringify({ message, sha: lastKnownSha, branch }),
    });
    if (res.status === 404) {
      lastKnownSha = null;
      return false;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `GitHub delete failed (HTTP ${res.status}): ${text.slice(0, 200)}`
      );
    }
    lastKnownSha = null;
    return true;
  }

  async function flush(): Promise<void> {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (!pendingState) {
      if (pushInFlight) await pushInFlight;
      return;
    }

    const stateToPush = pendingState;
    const msgToPush = pendingMessage;
    pendingState = null;

    const task = (async () => {
      try {
        await push(stateToPush, msgToPush);
        console.log(`[GitHubStore] Committed ${filePath} to ${config.repo}`);
      } catch (err) {
        console.error(
          `[GitHubStore] Commit failed:`,
          err instanceof Error ? err.message : err
        );
      }
    })();

    pushInFlight = task;
    try {
      await task;
    } finally {
      if (pushInFlight === task) {
        pushInFlight = null;
      }
    }
  }

  function schedulePush(
    state: Record<string, unknown>,
    message = 'Update FinPulse state'
  ): void {
    pendingState = state;
    pendingMessage = message;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      void flush();
    }, debounceMs);
    debounceTimer.unref();
  }

  function close(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  return {
    enabled: true,
    repo: config.repo,
    pull,
    push,
    remove,
    schedulePush,
    flush,
    close,
  };
}
