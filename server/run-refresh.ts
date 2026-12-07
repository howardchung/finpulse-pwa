import { createGitHubStore } from './githubStore.js';
import { buildSimpleFinAccountsRequest } from './index.js';
import { fetchSp500Ytd } from './market.js';
import { runSimpleFinSyncOnState } from './sync.js';
import type { RevisionedAppState } from './merge.js';

/**
 * Daily GitHub Actions refresh runner:
 * 1. Pulls state.json from GITHUB_DATA_REPO, syncs SimpleFIN, bumps revision, and pushes back.
 * 2. Fetches S&P 500 (^GSPC) YTD data and commits sp500-ytd.json to GITHUB_DATA_REPO.
 * 3. Optionally notifies FINPULSE_URL (/api/state?refresh=1) so Dokku updates its in-memory copy.
 */
async function main(): Promise<void> {
  const repo = (process.env.GITHUB_DATA_REPO || '').trim();
  const token = (process.env.GITHUB_DATA_TOKEN || '').trim();
  const branch = (process.env.GITHUB_DATA_BRANCH || 'main').trim();
  if (!repo || !token) {
    throw new Error('GITHUB_DATA_REPO and GITHUB_DATA_TOKEN environment variables are required.');
  }

  const dateStamp = new Date().toISOString().slice(0, 10);

  // 1. SimpleFIN refresh
  const stateStore = createGitHubStore({ repo, token, filePath: 'state.json', branch });
  console.log(`[Refresh] Pulling state.json from ${repo}...`);
  const pulled = await stateStore.pull();

  if (!pulled?.state) {
    console.log('[Refresh] No state.json found in data repo yet; skipping SimpleFIN sync.');
  } else {
    const state = pulled.state as unknown as RevisionedAppState;
    const daysBack = Number(process.env.SIMPLEFIN_SYNC_DAYS || 90);
    const result = await runSimpleFinSyncOnState(state, {
      buildRequest: buildSimpleFinAccountsRequest,
      daysBack,
    });

    if (result.skipped || !result.nextState) {
      console.log(`[Refresh] SimpleFIN sync skipped: ${result.reason}`);
    } else {
      const nextRevision = (typeof state.revision === 'number' ? state.revision : 0) + 1;
      const nextState: RevisionedAppState = {
        ...result.nextState,
        revision: nextRevision,
      };
      console.log(
        `[Refresh] Pushing updated state.json (${result.accountsCount} accounts, ${result.transactionsCount} transactions, rev ${nextRevision})...`
      );
      await stateStore.push(
        nextState as unknown as Record<string, unknown>,
        `Daily SimpleFIN sync (${dateStamp})`
      );
      console.log('[Refresh] SimpleFIN state.json updated!');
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

  // 3. Optionally notify running Dokku app to refresh its in-memory copy
  const appUrl = (process.env.FINPULSE_URL || '').trim().replace(/\/+$/, '');
  if (appUrl) {
    try {
      const res = await fetch(`${appUrl}/api/state?refresh=1`, { method: 'GET' });
      console.log(`[Refresh] Notified ${appUrl}/api/state?refresh=1 (HTTP ${res.status})`);
    } catch (err) {
      console.warn(
        `[Refresh] Could not notify ${appUrl}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
