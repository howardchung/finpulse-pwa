import { createGitHubStore } from './githubStore.js';
import { fetchSp500Ytd } from './market.js';
import {
  buildSimpleFinAccountsRequest,
  runSimpleFinSyncOnSplitState,
  type PersistedSyncedState,
  type PersistedUserState,
} from './sync.js';
import {
  lookupKingCountyProperty,
  type KingCountyPropertyResult,
} from './property.js';

/**
 * Refreshes King County Assessor valuations for every user-managed property.
 *
 * The returned map is keyed by manual account id and is written to
 * `synced.json`; the PWA overlays it on the add-time default value when it
 * composes the live state.
 */
async function refreshPropertyValues(
  userHint: PersistedUserState | null,
  previous?: Record<string, KingCountyPropertyResult>
): Promise<Record<string, KingCountyPropertyResult> | undefined> {
  const propertyAccounts = (userHint?.manualAccounts || []).filter((acc) => {
    const meta = acc.propertyMeta;
    return meta?.source !== 'manual' && Boolean(meta?.pin || meta?.address);
  });

  if (propertyAccounts.length === 0) return previous;

  const propertyValues: Record<string, KingCountyPropertyResult> = { ...(previous || {}) };

  await Promise.all(
    propertyAccounts.map(async (acc) => {
      const query = String(acc.propertyMeta?.pin || acc.propertyMeta?.address || '').trim();
      try {
        const results = await lookupKingCountyProperty(query);
        if (results.length > 0) {
          propertyValues[acc.id] = results[0];
          console.log(
            `[Refresh] King County value for ${acc.name}: $${results[0].totalValue.toLocaleString()} (PIN ${results[0].pin})`
          );
        } else {
          console.warn(`[Refresh] No King County parcel found for ${acc.name} (${query})`);
        }
      } catch (err) {
        console.warn(
          `[Refresh] King County lookup failed for ${acc.name}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    })
  );

  return propertyValues;
}

/**
 * Daily GitHub Actions refresh runner (two-file split):
 * 1. Pulls `synced.json` and reads `user.json` (read-only, for manual accounts/types/rules).
 * 2. Re-fetches King County Assessor valuations for every property account and
 *    writes them to `synced.json` so they override the add-time default value.
 * 3. Syncs SimpleFIN, bumps revision, and pushes ONLY `synced.json`.
 *    Never writes `user.json` (which is owned exclusively by the PWA).
 * 4. Fetches S&P 500 (^GSPC) YTD data and commits `sp500-ytd.json` to the `data` branch.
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

  console.log(`[Refresh] Pulling synced.json and user.json from ${repo}@${branch}...`);
  const [pulledSynced, pulledUser] = await Promise.all([syncedStore.pull(), userStore.pull()]);

  const prevSynced: PersistedSyncedState | null = pulledSynced?.state
    ? (pulledSynced.state as unknown as PersistedSyncedState)
    : null;
  const userHint: PersistedUserState | null = pulledUser?.state
    ? (pulledUser.state as unknown as PersistedUserState)
    : null;

  const propertyValues = await refreshPropertyValues(userHint, prevSynced?.propertyValues);

  const baseSynced: PersistedSyncedState = prevSynced
    ? { ...prevSynced, propertyValues }
    : {
        version: 1,
        revision: 0,
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [],
        pendingTransactions: [],
        snapshots: [],
        propertyValues,
      };

  let nextSyncedState: PersistedSyncedState | null = null;

  if (!process.env.SIMPLEFIN_ACCESS_URL) {
    console.log('[Refresh] No SIMPLEFIN_ACCESS_URL set; skipping SimpleFIN sync.');
  } else {
    const daysBack = Number(process.env.SIMPLEFIN_SYNC_DAYS || 90);
    const result = await runSimpleFinSyncOnSplitState(baseSynced, {
      userHint,
      buildRequest: buildSimpleFinAccountsRequest,
      daysBack,
    });

    if (result.skipped || !result.nextSyncedState) {
      console.log(`[Refresh] SimpleFIN sync skipped: ${result.reason}`);
    } else {
      nextSyncedState = result.nextSyncedState;
    }
  }

  // Property-only days (SimpleFIN paused/unconfigured) still need to persist
  // the fresh King County valuations.
  if (!nextSyncedState && propertyValues && Object.keys(propertyValues).length > 0) {
    nextSyncedState = baseSynced;
  }

  if (nextSyncedState) {
    const nextRevision = (typeof baseSynced.revision === 'number' ? baseSynced.revision : 0) + 1;
    const nextSynced: PersistedSyncedState = {
      ...nextSyncedState,
      revision: nextRevision,
    };
    console.log(
      `[Refresh] Pushing updated synced.json (${nextSynced.accounts.length} accounts, ${nextSynced.transactions.length} transactions, ${nextSynced.pendingTransactions?.length ?? 0} pending transactions in separate list, rev ${nextRevision})...`
    );
    await syncedStore.push(
      nextSynced as unknown as Record<string, unknown>,
      `Daily FinPulse sync (${dateStamp})`
    );
    console.log('[Refresh] synced.json updated!');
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
