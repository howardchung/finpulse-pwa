import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState } from '../types';
import {
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_PATH_PREFIX,
  DEFAULT_GITHUB_REPO,
  loadGitHubConfig,
  saveGitHubConfig,
  triggerGitHubRefreshWorkflow,
  WORKFLOW_GITHUB_REPO,
} from '../lib/githubClient';
import { formatRelativeTime } from '../lib/format';

interface SimpleFinModalProps {
  state: AppState;
  onClose: () => void;
  onPullFromGitHub: () => Promise<void>;
  onLoadDemo: () => void;
  onOpenExport: () => void;
}

export const SimpleFinModal: React.FC<SimpleFinModalProps> = ({
  state,
  onClose,
  onPullFromGitHub,
  onLoadDemo,
  onOpenExport,
}) => {
  const initial = loadGitHubConfig();
  const [repo, setRepo] = useState(initial.repo);
  const [branch, setBranch] = useState(initial.branch);
  const [token, setToken] = useState(initial.token);
  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSaveAndPull = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!token.trim()) {
      setError('Please paste a GitHub Personal Access Token with Contents (Read & Write) on this repo.');
      return;
    }

    setLoading(true);
    try {
      saveGitHubConfig({
        repo: repo.trim() || DEFAULT_GITHUB_REPO,
        branch: branch.trim() || DEFAULT_GITHUB_BRANCH,
        token: token.trim(),
      });
      await onPullFromGitHub();
      setSuccessMsg('Connected to GitHub and pulled the latest data!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to GitHub');
    } finally {
      setLoading(false);
    }
  };

  const handleTriggerWorkflow = async () => {
    setError(null);
    setSuccessMsg(null);
    setTriggering(true);
    try {
      saveGitHubConfig({
        repo: repo.trim() || DEFAULT_GITHUB_REPO,
        branch: branch.trim() || DEFAULT_GITHUB_BRANCH,
        token: token.trim(),
      });
      await triggerGitHubRefreshWorkflow();
      setSuccessMsg(
        'Triggered the daily SimpleFIN & S&P 500 GitHub Actions workflow! Wait ~30 seconds, then click Pull Latest.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger GitHub Actions workflow');
    } finally {
      setTriggering(false);
    }
  };

  const handleClearToken = () => {
    saveGitHubConfig({ repo: DEFAULT_GITHUB_REPO, branch: DEFAULT_GITHUB_BRANCH, token: '' });
    setToken('');
    setSuccessMsg('Cleared GitHub token from this browser.');
    setError(null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="card-title" style={{ fontSize: 18 }}>
              GitHub Data &amp; SimpleFIN Sync
            </h2>
            <p className="card-subtitle">
              Serverless PWA backed by <code>{DEFAULT_GITHUB_REPO}</code> (
              <code>{DEFAULT_GITHUB_PATH_PREFIX}/</code>) &amp; daily GitHub Actions.
            </p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="banner banner-info" style={{ marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <strong>How it works:</strong> GitHub Actions refreshes SimpleFIN accounts and S&amp;P 500
            YTD data daily at <strong>08:00 UTC</strong> into{' '}
            <code>{DEFAULT_GITHUB_PATH_PREFIX}/</code> on the{' '}
            <code>{branch || DEFAULT_GITHUB_BRANCH}</code> branch of{' '}
            <code>{repo || DEFAULT_GITHUB_REPO}</code>. Enter a fine-grained{' '}
            <a
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'inherit', fontWeight: 700 }}
            >
              GitHub PAT <ExternalLink size={12} style={{ verticalAlign: 'middle' }} />
            </a>{' '}
            with <em>Contents: Read &amp; Write</em> on <code>{repo || DEFAULT_GITHUB_REPO}</code>{' '}
            (and optionally <em>Actions: Read &amp; Write</em> on <code>{WORKFLOW_GITHUB_REPO}</code>{' '}
            for on-demand runs) — stored only in this browser.
          </div>
        </div>

        <form onSubmit={handleSaveAndPull} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="gh-repo">GitHub Data Repository</label>
              <input
                id="gh-repo"
                type="text"
                className="input"
                placeholder="howardchung/data"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="gh-branch">Data Branch</label>
              <input
                id="gh-branch"
                type="text"
                className="input"
                placeholder="main"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="gh-token">GitHub Personal Access Token (PAT)</label>
            <input
              id="gh-token"
              type="password"
              className="input"
              placeholder="github_pat_..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
              style={{ fontFamily: 'monospace', fontSize: 12 }}
            />
          </div>

          {error && (
            <div className="banner banner-error">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} />
                {error}
              </span>
            </div>
          )}

          {successMsg && (
            <div className="banner" style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={16} />
                {successMsg}
              </span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleTriggerWorkflow}
              disabled={triggering || !token.trim()}
            >
              {triggering ? <RefreshCw size={14} className="spin" /> : <Play size={14} />}
              {triggering ? 'Triggering...' : 'Run SimpleFIN Refresh Now'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? <RefreshCw size={14} className="spin" /> : <KeyRound size={14} />}
              {loading ? 'Pulling from GitHub...' : 'Save & Pull Latest'}
            </button>
          </div>
        </form>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '20px 0 16px' }} />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Status:{' '}
            <strong>{state.demoMode ? 'Demo Dataset' : token ? 'GitHub Connected' : 'Local Only'}</strong>
            {' · '}Last synced: {formatRelativeTime(state.lastSyncedAt)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onOpenExport}
              title="Export & Backup"
              aria-label="Export & Backup"
            >
              <Download size={13} /> Export
            </button>
            {!state.demoMode && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onLoadDemo();
                  onClose();
                }}
              >
                Load Demo Data
              </button>
            )}
            {token && (
              <button type="button" className="btn btn-sm btn-danger" onClick={handleClearToken}>
                <Trash2 size={13} /> Clear Token
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
