import React, { useCallback, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import type { AppState } from '../types';
import { createDemoState } from '../lib/demoData';
import { hydrateGitHubConfigFromLocation } from '../lib/githubClient';
import { CaseysBudgetView } from './CaseysBudgetView';
import { fetchTargetOwnerState } from './lib/ownerApi';

// Standalone entry for Casey's Budget (caseys-budget/index.html). Unlike the
// main FinPulse entry, this mounts CaseysBudgetView directly — no App shell,
// no FinPulse views — and loads only Casey's synced file plus user.json via
// fetchTargetOwnerState. The owner is always Casey; it is never taken from
// FinPulse's selected owner, a URL param, or a stored preference.
hydrateGitHubConfigFromLocation();

const CaseyBudgetApp: React.FC = () => {
  // Demo state until the scoped GitHub fetch lands (or forever when GitHub
  // isn't configured): CaseysBudgetView suppresses bank data in demo mode
  // while the sheet/wishlist sections still work.
  const [state, setState] = useState<AppState>(() => createDemoState());
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);

  const load = useCallback(async () => {
    try {
      setState(await fetchTargetOwnerState());
    } catch {
      // Keep the current (demo/cached) state; the view surfaces token setup.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return (
    <CaseysBudgetView
      state={state}
      isOffline={isOffline}
      onPullFromGitHub={load}
    />
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CaseyBudgetApp />
  </React.StrictMode>
);

// Register the shared PWA Service Worker (precaches both app shells)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration failed silently
    });
  });
}
