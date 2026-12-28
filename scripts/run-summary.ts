import { createGitHubStore } from './githubStore.js';
import {
  mergePersistedSyncedStates,
  resolvePersistedOwners,
  summaryFileForOwner,
  syncedFileForOwner,
  type PersistedOwnerSyncedPart,
  type PersistedSyncedState,
  type PersistedUserState,
} from './sync.js';
import {
  buildOwnerSummaryFromPersistedState,
  isSummaryUnchanged,
} from './summary.js';

const DATA_DIR = 'finpulse-pwa';

/**
 * Hourly GitHub Actions summary runner:
 * 1. Pulls `user.json` and `synced.json` from `finpulse-pwa/` in the data repo
 *    (falling back to merging legacy per-owner `synced-<owner>.json` files if
 *    `synced.json` does not exist yet).
 * 2. Rebuilds each owner's pre-composed `summary-<owner>.json` payload
 *    (replaying account overrides, property valuations, categorization rules,
 *    overrides, and splits).
 * 3. Pushes `summary-<owner>.json` only when the payload changed (ignoring
 *    `generatedAt`), keeping external PWAs up to date without noisy no-op
 *    commits.
 */
async function main(): Promise<void> {
  const repo = (process.env.GITHUB_DATA_REPO || 'howardchung/data').trim();
  const token = (process.env.GITHUB_DATA_TOKEN || process.env.DATA_REPO_TOKEN || '').trim();
  if (!repo || !token) {
    throw new Error('GITHUB_DATA_REPO and GITHUB_DATA_TOKEN environment variables are required.');
  }

  const dataPath = (file: string) => `${DATA_DIR}/${file}`;
  const timestamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;

  const userStore = createGitHubStore({ repo, token, filePath: dataPath('user.json') });
  const syncedPath = dataPath('synced.json');
  const syncedStore = createGitHubStore({ repo, token, filePath: syncedPath });
  console.log(`[Summary] Pulling ${dataPath('user.json')} and ${syncedPath} from ${repo}...`);
  const [pulledUser, pulledSynced] = await Promise.all([userStore.pull(), syncedStore.pull()]);
  const userHint: PersistedUserState | null = pulledUser?.state
    ? (pulledUser.state as unknown as PersistedUserState)
    : null;

  const owners = resolvePersistedOwners(userHint);
  let mergedSynced: PersistedSyncedState | null = pulledSynced?.state
    ? (pulledSynced.state as unknown as PersistedSyncedState)
    : null;

  if (!mergedSynced) {
    console.log(
      `[Summary] ${syncedPath} not found; checking legacy per-owner files for: ${owners.join(', ')}...`
    );
    const partPulls = await Promise.all(
      owners.map((owner) =>
        createGitHubStore({
          repo,
          token,
          filePath: dataPath(syncedFileForOwner(owner, owners)),
        }).pull()
      )
    );
    const parts: PersistedOwnerSyncedPart[] = owners.flatMap((owner, i) =>
      partPulls[i]?.state
        ? [{ owner, state: partPulls[i]!.state as unknown as PersistedSyncedState }]
        : []
    );
    if (parts.length > 0) {
      mergedSynced = mergePersistedSyncedStates(parts);
    }
  }

  if (!mergedSynced) {
    console.log('[Summary] No synced state files found; skipping summary generation.');
    return;
  }

  for (const owner of owners) {
    const summary = buildOwnerSummaryFromPersistedState(mergedSynced, userHint, owner);
    const summaryPath = dataPath(summaryFileForOwner(owner));
    const summaryStore = createGitHubStore({ repo, token, filePath: summaryPath });

    let existingState: Record<string, unknown> | null = null;
    try {
      const existing = await summaryStore.pull();
      existingState = existing?.state ?? null;
    } catch (err) {
      if (!(err instanceof SyntaxError)) {
        throw err;
      }
    }

    if (isSummaryUnchanged(existingState, summary)) {
      console.log(`[Summary] ${summaryPath} unchanged; skipping push.`);
      continue;
    }

    console.log(
      `[Summary] Pushing ${summaryPath} (${summary.accounts.length} accounts, ${summary.transactions.length} transactions)...`
    );
    await summaryStore.push(
      summary as unknown as Record<string, unknown>,
      `Hourly FinPulse summary for ${owner} (${timestamp})`
    );
    console.log(`[Summary] ${summaryPath} updated!`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
