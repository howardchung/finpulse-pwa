import { createGitHubStoreFromEnv } from './githubStore.js';
import { buildSimpleFinAccountsRequest } from './index.js';
import {
  mergeSimpleFinPayloadOnServer,
  type PersistedAppState,
  type SimpleFinPayload,
} from './sync.js';

/**
 * Standalone daily SimpleFIN sync runner for GitHub Actions.
 *
 * Required env vars:
 *   GITHUB_DATA_REPO   - private data repo, e.g. "howardchung/finpulse-data"
 *   GITHUB_DATA_TOKEN  - GitHub PAT with Contents Read & Write on the data repo
 *   SIMPLEFIN_ACCESS_URL - (optional if already saved inside state.json)
 */
async function main(): Promise<void> {
  const store = createGitHubStoreFromEnv();
  if (!store) {
    throw new Error('GITHUB_DATA_REPO and GITHUB_DATA_TOKEN environment variables are required.');
  }

  console.log(`[Sync] Pulling state from ${store.repo}...`);
  const pulled = await store.pull();
  if (!pulled || !pulled.state) {
    console.log('[Sync] No state.json found in data repo yet. Open the app once to initialize it.');
    return;
  }

  const state = pulled.state as unknown as PersistedAppState;
  const accessUrl = (process.env.SIMPLEFIN_ACCESS_URL || state.accessUrl || '').trim();
  if (!accessUrl) {
    console.log('[Sync] No SimpleFIN Access URL configured. Skipping sync.');
    return;
  }

  const daysBack = Number(process.env.SIMPLEFIN_SYNC_DAYS || 90);
  const startDate = Math.floor(Date.now() / 1000) - daysBack * 86400;
  const { url, headers } = buildSimpleFinAccountsRequest(accessUrl, { startDate, pending: true });

  console.log(`[Sync] Fetching SimpleFIN accounts (last ${daysBack} days)...`);
  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`SimpleFIN sync failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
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

  const dateStamp = new Date(syncedAt).toISOString().slice(0, 10);
  console.log(
    `[Sync] Pushing updated state (${nextState.accounts.length} accounts, ${nextState.transactions.length} transactions)...`
  );
  await store.push(
    nextState as unknown as Record<string, unknown>,
    `Daily SimpleFIN sync (${dateStamp})`
  );
  console.log('[Sync] Done!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
