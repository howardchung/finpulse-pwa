import { createGitHubStore, type GitHubStore } from './githubStore.js';
import { fetchSp500Ytd } from './market.js';
import {
  buildSimpleFinAccountsRequest,
  mergePersistedSyncedStates,
  resolvePersistedOwners,
  runSimpleFinSyncOnSplitState,
  splitPersistedSyncedState,
  summaryFileForOwner,
  syncedFileForOwner,
  type PersistedOwnerSyncedPart,
  type PersistedSyncedState,
  type PersistedUserState,
} from './sync.js';
import { buildOwnerSummaryFromPersistedState } from './summary.js';
import {
  lookupKingCountyProperty,
  type KingCountyPropertyResult,
} from './property.js';

/**
 * Refreshes King County Assessor valuations for every user-managed property.
 *
 * The returned map is keyed by manual account id and is written (via the
 * per-owner split) to the property owner's `synced-<owner>.json`; the PWA
 * overlays it on the add-time default value when it composes the live state.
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

const DATA_DIR = 'finpulse-pwa';

/**
 * Daily GitHub Actions refresh runner (per-owner synced split):
 * 1. Pulls `user.json` (read-only — it owns account ownership and the owner
 *    list) and each owner's `synced-<owner>.json` from `finpulse-pwa/` in the
 *    data repo, merging them into one combined state.
 * 2. Re-fetches King County Assessor valuations for every property account in
 *    the combined state.
 * 3. Syncs SimpleFIN, then splits the result back per owner (ownership from
 *    `user.json`) and pushes each `synced-<owner>.json` with its own bumped
 *    revision. Never writes `user.json` (owned exclusively by the PWA).
 * 4. Fetches S&P 500 (^GSPC) YTD data and commits `sp500-ytd.json` to the
 *    data repo.
 */
async function main(): Promise<void> {
  const repo = (process.env.GITHUB_DATA_REPO || 'howardchung/data').trim();
  const token = (process.env.GITHUB_DATA_TOKEN || process.env.DATA_REPO_TOKEN || '').trim();
  if (!repo || !token) {
    throw new Error('GITHUB_DATA_REPO and GITHUB_DATA_TOKEN environment variables are required.');
  }

  const dataPath = (file: string) => `${DATA_DIR}/${file}`;
  const dateStamp = new Date().toISOString().slice(0, 10);

  const userStore = createGitHubStore({ repo, token, filePath: dataPath('user.json') });
  const storesByOwner = new Map<string, GitHubStore>();
  const storeForOwner = (owner: string, owners: readonly string[]): GitHubStore => {
    let store = storesByOwner.get(owner);
    if (!store) {
      store = createGitHubStore({
        repo,
        token,
        filePath: dataPath(syncedFileForOwner(owner, owners)),
      });
      storesByOwner.set(owner, store);
    }
    return store;
  };

  console.log(`[Refresh] Pulling ${dataPath('user.json')} from ${repo}...`);
  const pulledUser = await userStore.pull();
  const userHint: PersistedUserState | null = pulledUser?.state
    ? (pulledUser.state as unknown as PersistedUserState)
    : null;

  const owners = resolvePersistedOwners(userHint);
  console.log(`[Refresh] Pulling per-owner synced files for: ${owners.join(', ')}...`);
  const partPulls = await Promise.all(
    owners.map((owner) => storeForOwner(owner, owners).pull())
  );
  const parts: PersistedOwnerSyncedPart[] = owners.flatMap((owner, i) =>
    partPulls[i]?.state
      ? [{ owner, state: partPulls[i]!.state as unknown as PersistedSyncedState }]
      : []
  );

  const prevRevisionByOwner = new Map<string, number>();
  let prevSynced: PersistedSyncedState | null = null;

  if (parts.length > 0) {
    prevSynced = mergePersistedSyncedStates(parts);
    for (const part of parts) {
      prevRevisionByOwner.set(
        part.owner,
        typeof part.state.revision === 'number' ? part.state.revision : 0
      );
    }
  }

  console.log(`[Refresh] Synced owners: ${owners.join(', ')}`);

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
    const splitParts = splitPersistedSyncedState(nextSyncedState, userHint);
    for (const part of splitParts) {
      const nextRevision = (prevRevisionByOwner.get(part.owner) ?? 0) + 1;
      const nextSynced: PersistedSyncedState = { ...part.state, revision: nextRevision };
      const filePath = dataPath(syncedFileForOwner(part.owner, owners));
      console.log(
        `[Refresh] Pushing ${filePath} (${nextSynced.accounts.length} accounts, ${nextSynced.transactions.length} transactions, ${nextSynced.pendingTransactions?.length ?? 0} pending transactions in separate list, rev ${nextRevision})...`
      );
      await storeForOwner(part.owner, owners).push(
        nextSynced as unknown as Record<string, unknown>,
        `Daily FinPulse sync (${dateStamp})`
      );
      console.log(`[Refresh] ${filePath} updated!`);
    }
  }

  // Publish pre-composed per-owner summary files (e.g. finpulse-pwa/summary-casey.json)
  // so standalone PWAs like Casey's Budget can fetch all needed bank data in a single
  // authenticated GitHub API call without pulling user.json or replaying rules/splits.
  const effectiveSyncedForSummary = nextSyncedState ?? prevSynced;
  if (effectiveSyncedForSummary) {
    for (const owner of owners) {
      const summary = buildOwnerSummaryFromPersistedState(
        effectiveSyncedForSummary,
        userHint,
        owner
      );
      const summaryPath = dataPath(summaryFileForOwner(owner));
      const summaryStore = createGitHubStore({ repo, token, filePath: summaryPath });
      console.log(
        `[Refresh] Pushing ${summaryPath} (${summary.accounts.length} accounts, ${summary.transactions.length} transactions)...`
      );
      await summaryStore.push(
        summary as unknown as Record<string, unknown>,
        `Daily FinPulse summary for ${owner} (${dateStamp})`
      );
      console.log(`[Refresh] ${summaryPath} updated!`);
    }
  }

  // S&P 500 YTD refresh
  const sp500Path = dataPath('sp500-ytd.json');
  const sp500Store = createGitHubStore({ repo, token, filePath: sp500Path });
  console.log('[Refresh] Fetching S&P 500 (^GSPC) YTD data...');
  const sp500 = await fetchSp500Ytd();
  await sp500Store.push(
    sp500 as unknown as Record<string, unknown>,
    `Daily S&P 500 YTD refresh (${dateStamp}: ${sp500.ytdReturnPct >= 0 ? '+' : ''}${sp500.ytdReturnPct}%)`
  );
  console.log(
    `[Refresh] ${sp500Path} updated (^GSPC ${sp500.basePrice} -> ${sp500.currentPrice}, ${sp500.ytdReturnPct >= 0 ? '+' : ''}${sp500.ytdReturnPct}%)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
