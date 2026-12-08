import { createGitHubStore } from './githubStore.js';
import { fetchSp500Ytd } from './market.js';
import {
  buildSimpleFinAccountsRequest,
  extractSyncedFromLegacyState,
  extractUserHintFromLegacyState,
  runSimpleFinSyncOnSplitState,
  type PersistedAppState,
  type PersistedSyncedState,
  type PersistedUserState,
} from './sync.js';

/**
 * Daily GitHub Actions refresh runner (two-file split):
 * 1. Pulls `synced.json` (falling back to legacy `state.json` on first run) and
 *    reads `user.json` (read-only, for manual accounts/types/rules).
 *    Syncs SimpleFIN, bumps revision, and pushes ONLY `synced.json`.
 *    Never writes `user.json` (which is owned exclusively by the PWA).
 * 2. Fetches S&P 500 (^GSPC) YTD data and commits `sp500-ytd.json` to the `data` branch.
 */
async function main(): Promise<void> {
  const repo = (process.env.GITHUB_DATA_REPO || '').trim();
  const token = (process.env.GITHUB_DATA_TOKEN || '').trim();
  const branch = (process.env.GITHUB_DATA_BRANCH || 'data').trim();
  if (!repo || !token) {
    throw new Error('GITHUB_DATA_REPO and GITHUB_DATA_TOKEN environment variables are required.');
  }

  const dateStamp = new Date().toISOString().slice(0, 10);

  // 1. SimpleFIN refresh -> writes ONLY synced.json
  const syncedStore = createGitHubStore({ repo, token, filePath: 'synced.json', branch });
  const userStore = createGitHubStore({ repo, token, filePath: 'user.json', branch });
  const legacyStore = createGitHubStore({ repo, token, filePath: 'state.json', branch });

  console.log(`[Refresh] Pulling synced.json and user.json from ${repo}@${branch}...`);
  const [pulledSynced, pulledUser] = await Promise.all([syncedStore.pull(), userStore.pull()]);

  let prevSynced: PersistedSyncedState | null = pulledSynced?.state
    ? (pulledSynced.state as unknown as PersistedSyncedState)
    : null;
  let userHint: PersistedUserState | null = pulledUser?.state
    ? (pulledUser.state as unknown as PersistedUserState)
    : null;
  let fallbackAccessUrl = '';

  // One-time migration fallback from legacy state.json if either split file is missing
  if (!prevSynced || !userHint) {
    const pulledLegacy = await legacyStore.pull();
    if (pulledLegacy?.state) {
      const legacy = pulledLegacy.state as unknown as PersistedAppState & { revision?: number };
      fallbackAccessUrl = legacy.accessUrl || '';
      if (!prevSynced) {
        console.log('[Refresh] Seeding synced.json from legacy state.json...');
        prevSynced = extractSyncedFromLegacyState(legacy);
      }
      if (!userHint) {
        userHint = extractUserHintFromLegacyState(legacy);
      }
    }
  }

  if (!prevSynced && !process.env.SIMPLEFIN_ACCESS_URL) {
    console.log('[Refresh] No synced.json / state.json found and no SIMPLEFIN_ACCESS_URL set; skipping SimpleFIN sync.');
  } else {
    const baseSynced: PersistedSyncedState = prevSynced ?? {
      version: 1,
      revision: 0,
      demoMode: false,
      lastSyncedAt: null,
      syncErrors: [],
      accounts: [],
      transactions: [],
      snapshots: [],
    };

    const daysBack = Number(process.env.SIMPLEFIN_SYNC_DAYS || 90);
    const result = await runSimpleFinSyncOnSplitState(baseSynced, {
      userHint,
      fallbackAccessUrl,
      buildRequest: buildSimpleFinAccountsRequest,
      daysBack,
    });

    if (result.skipped || !result.nextSyncedState) {
      console.log(`[Refresh] SimpleFIN sync skipped: ${result.reason}`);
    } else {
      const nextRevision = (typeof baseSynced.revision === 'number' ? baseSynced.revision : 0) + 1;
      const nextSynced: PersistedSyncedState = {
        ...result.nextSyncedState,
        revision: nextRevision,
      };
      console.log(
        `[Refresh] Pushing updated synced.json (${result.accountsCount} accounts, ${result.transactionsCount} transactions, rev ${nextRevision})...`
      );
      await syncedStore.push(
        nextSynced as unknown as Record<string, unknown>,
        `Daily SimpleFIN sync (${dateStamp})`
      );
      console.log('[Refresh] SimpleFIN synced.json updated!');
    }
  }

  // 2. S&P 500 YTD refresh
  const sp500Store = createGitHubStore({ repo, token, filePath: 'sp500-ytd.json', branch });
  console.log('[Refresh] Fetching S&P 500 (^GSPC) YTD data...');
  const sp500 = await fetchSp500Ytd();
  await sp500Store.push(
    sp500 as unknown as Record<string, unknown>,
    `Daily S&P 500 YTD refresh (${dateStamp}: ${sp500.ytdReturnPct >= 0 ? '+' : ''}${sp500.ytdReturnPct}%)`
  );
  console.log(
    `[Refresh] sp500-ytd.json updated (^GSPC ${sp500.basePrice} -> ${sp500.currentPrice}, ${sp500.ytdReturnPct >= 0 ? '+' : ''}${sp500.ytdReturnPct}%)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
