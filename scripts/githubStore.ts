export interface GitHubStoreConfig {
  repo: string; // e.g. "howardchung/data"
  token: string;
  filePath: string; // e.g. "finpulse-pwa/user.json"
  branch?: string; // default "main"
  debounceMs?: number; // default 30_000 (30s)
  fetchImpl?: typeof fetch;
}

export interface GitHubStore {
  readonly enabled: boolean;
  readonly repo: string;
  pull: () => Promise<{ state: Record<string, unknown>; sha: string } | null>;
  push: (state: Record<string, unknown>, message?: string) => Promise<void>;
  schedulePush: (state: Record<string, unknown>, message?: string) => void;
  flush: () => Promise<void>;
  close: () => void;
}

export function createGitHubStore(config: GitHubStoreConfig): GitHubStore {
  const filePath = config.filePath;
  const branch = config.branch || 'main';
  const debounceMs = Math.max(0, config.debounceMs ?? 30_000);
  const fetchImpl = config.fetchImpl || fetch;

  const headersWithAccept = (accept = 'application/vnd.github+json') => ({
    Authorization: `Bearer ${config.token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'finpulse-pwa',
  });

  const baseHeaders = headersWithAccept();

  let lastKnownSha: string | null = null;
  let pendingState: Record<string, unknown> | null = null;
  let pendingMessage = 'Update FinPulse state';
  let debounceTimer: NodeJS.Timeout | null = null;
  let pushInFlight: Promise<void> | null = null;

  const cleanFilePath = filePath.replace(/^\/+/, '');

  const encodeRepoPath = (p: string) =>
    p
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');

  const contentsUrl = () =>
    `https://api.github.com/repos/${config.repo}/contents/${encodeRepoPath(cleanFilePath)}`;

  const isTooLargeError = (status: number, bodyText: string) =>
    status === 403 &&
    (bodyText.includes('too_large') || bodyText.includes('blobs up to 1 MB'));

  async function fetchFileShaFromParentDir(): Promise<string | null> {
    const lastSlash = cleanFilePath.lastIndexOf('/');
    const parentDir = lastSlash >= 0 ? cleanFilePath.slice(0, lastSlash) : '';
    const fileName = lastSlash >= 0 ? cleanFilePath.slice(lastSlash + 1) : cleanFilePath;
    const encodedDir = parentDir ? `/${encodeRepoPath(parentDir)}` : '';
    const dirUrl = `https://api.github.com/repos/${config.repo}/contents${encodedDir}?ref=${encodeURIComponent(branch)}`;
    const dirRes = await fetchImpl(dirUrl, { method: 'GET', headers: baseHeaders });
    if (!dirRes.ok) return null;
    const dirPayload = (await dirRes.json()) as
      | Array<{ name?: string; sha?: string; type?: string }>
      | { entries?: Array<{ name?: string; sha?: string; type?: string }> };
    const entries = Array.isArray(dirPayload) ? dirPayload : dirPayload.entries || [];
    const match = entries.find((e) => e.name === fileName && e.sha);
    return match?.sha || null;
  }

  async function fetchBlobBase64(sha: string): Promise<string> {
    const blobUrl = `https://api.github.com/repos/${config.repo}/git/blobs/${encodeURIComponent(sha)}`;
    const blobRes = await fetchImpl(blobUrl, { method: 'GET', headers: baseHeaders });
    if (!blobRes.ok) {
      const text = await blobRes.text().catch(() => '');
      throw new Error(`GitHub blob pull failed (HTTP ${blobRes.status}): ${text.slice(0, 200)}`);
    }
    const blob = (await blobRes.json()) as { content?: string; encoding?: string };
    if (typeof blob.content !== 'string' || (blob.encoding && blob.encoding !== 'base64')) {
      throw new Error(
        `GitHub blob pull failed: unsupported blob encoding (${blob.encoding || 'missing'})`
      );
    }
    return blob.content;
  }

  async function pull(): Promise<{ state: Record<string, unknown>; sha: string } | null> {
    const url = `${contentsUrl()}?ref=${encodeURIComponent(branch)}`;
    // Request the `object` media type so 1–100 MB files return 200 with `{ sha, content: "", encoding: "none" }`
    // instead of a 403 `too_large` error, then fetch the payload via `/git/blobs/{sha}`.
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: headersWithAccept('application/vnd.github.object+json'),
    });
    if (res.status === 404) {
      lastKnownSha = null;
      return null;
    }

    let sha: string;
    let base64Content: string;

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (isTooLargeError(res.status, text)) {
        const dirSha = await fetchFileShaFromParentDir();
        if (!dirSha) {
          throw new Error(`GitHub pull failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
        }
        sha = dirSha;
        lastKnownSha = sha;
        base64Content = await fetchBlobBase64(sha);
      } else {
        throw new Error(`GitHub pull failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
      }
    } else {
      const data = (await res.json()) as {
        content?: string;
        sha?: string;
        encoding?: string;
        size?: number;
        type?: string;
      };
      if (!data.sha || (data.type && data.type !== 'file')) {
        throw new Error(`GitHub pull failed: unexpected response for ${cleanFilePath}`);
      }
      sha = data.sha;
      lastKnownSha = sha;

      if (data.content && (!data.encoding || data.encoding === 'base64')) {
        base64Content = data.content;
      } else if (data.encoding === 'none' || !data.content) {
        if (data.size === 0 && data.encoding === 'base64') {
          base64Content = '';
        } else {
          base64Content = await fetchBlobBase64(sha);
        }
      } else {
        throw new Error(
          `GitHub pull failed: unsupported encoding (${data.encoding}) for ${cleanFilePath}`
        );
      }
    }

    const decoded = Buffer.from(base64Content.replace(/\s+/g, ''), 'base64').toString('utf-8');
    const state = JSON.parse(decoded) as Record<string, unknown>;
    return { state, sha };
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
      } catch (err) {
        // Missing files return null rather than throwing; only ignore SyntaxError so
        // a corrupt JSON file on GitHub can still be overwritten with its cached SHA.
        if (!(err instanceof SyntaxError)) {
          throw err;
        }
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
    schedulePush,
    flush,
    close,
  };
}
