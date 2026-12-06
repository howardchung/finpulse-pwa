import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState } from '../types';
import { claimSimpleFinToken, syncSimpleFinAccounts } from '../lib/simplefin';
import { formatRelativeTime } from '../lib/format';
import { exportStateAsJson } from '../lib/storage';

interface SimpleFinModalProps {
  state: AppState;
  onClose: () => void;
  onSyncSuccess: (payload: Awaited<ReturnType<typeof syncSimpleFinAccounts>>, accessUrl: string) => void;
  onToggleBackgroundSync: (enabled: boolean) => void;
  onDisconnect: () => void;
  onLoadDemo: () => void;
}

export const SimpleFinModal: React.FC<SimpleFinModalProps> = ({
  state,
  onClose,
  onSyncSuccess,
  onToggleBackgroundSync,
  onDisconnect,
  onLoadDemo,
}) => {
  const [mode, setMode] = useState<'token' | 'url'>(state.accessUrl ? 'url' : 'token');
  const [setupToken, setSetupToken] = useState('');
  const [accessUrl, setAccessUrl] = useState(state.accessUrl || '');
  const [daysBack, setDaysBack] = useState(90);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [nextRunAt, setNextRunAt] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/simplefin/schedule')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.nextRunAt === 'number') {
          setNextRunAt(d.nextRunAt);
        } else {
          setNextRunAt(null);
        }
      })
      .catch(() => {});
  }, [state.accessUrl, state.backgroundSyncEnabled, state.lastSyncedAt]);

  const handleConnectAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      let resolvedUrl = accessUrl.trim();
      if (mode === 'token') {
        if (!setupToken.trim()) {
          throw new Error('Please paste your SimpleFIN Setup Token.');
        }
        resolvedUrl = await claimSimpleFinToken(setupToken.trim());
        setAccessUrl(resolvedUrl);
      } else if (!resolvedUrl) {
        throw new Error('Please enter your SimpleFIN Access URL.');
      }

      const startDate = Math.floor(Date.now() / 1000) - daysBack * 86400;
      const payload = await syncSimpleFinAccounts(resolvedUrl, { startDate, pending: true });
      onSyncSuccess(payload, resolvedUrl);
      setSetupToken('');
      setSuccessMsg(
        `Synced ${payload.accounts.length} account${payload.accounts.length === 1 ? '' : 's'} successfully!`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SimpleFIN sync failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="card-title" style={{ fontSize: 18 }}>
              SimpleFIN Bridge Connection
            </h2>
            <p className="card-subtitle">
              Read-only bank syncing via the open SimpleFIN protocol.
            </p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="banner banner-info" style={{ marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <strong>How to get a Setup Token:</strong> Create or sign in to{' '}
            <a
              href="https://bridge.simplefin.org/simplefin/create"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'inherit', fontWeight: 700 }}
            >
              SimpleFIN Bridge <ExternalLink size={12} style={{ verticalAlign: 'middle' }} />
            </a>
            , link your bank accounts, click <em>New Connection</em>, and paste the Base64 Setup Token below.
          </div>
        </div>

        <div className="segmented" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={mode === 'token' ? 'active' : ''}
            onClick={() => setMode('token')}
          >
            Claim Setup Token
          </button>
          <button
            type="button"
            className={mode === 'url' ? 'active' : ''}
            onClick={() => setMode('url')}
          >
            Existing Access URL
          </button>
        </div>

        <form onSubmit={handleConnectAndSync} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {mode === 'token' ? (
            <div className="field">
              <label htmlFor="sf-token">SimpleFIN Setup Token (Base64)</label>
              <textarea
                id="sf-token"
                className="input"
                rows={3}
                placeholder="aHR0cHM6Ly9icmlkZ2Uuc2ltcGxlZmluLm9yZy9zaW1wbGVmaW4vY2xhaW0v..."
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                style={{ fontFamily: 'monospace', fontSize: 12 }}
              />
              <span className="text-muted" style={{ fontSize: 11 }}>
                Claimed once via your local FinPulse server and exchanged for a persistent Access URL.
              </span>
            </div>
          ) : (
            <div className="field">
              <label htmlFor="sf-url">SimpleFIN Access URL</label>
              <input
                id="sf-url"
                type="password"
                className="input"
                placeholder="https://user:pass@bridge.simplefin.org/simplefin"
                value={accessUrl}
                onChange={(e) => setAccessUrl(e.target.value)}
              />
              <span className="text-muted" style={{ fontSize: 11 }}>
                Stored locally on this device. Proxied through your local Node server to handle SimpleFIN Basic Auth & CORS.
              </span>
            </div>
          )}

          <div className="field">
            <label htmlFor="sf-days">Transaction Sync Window</label>
            <select
              id="sf-days"
              className="select"
              value={daysBack}
              onChange={(e) => setDaysBack(Number(e.target.value))}
            >
              <option value={30}>Last 30 days</option>
              <option value={60}>Last 60 days</option>
              <option value={90}>Last 90 days (Recommended)</option>
              <option value={180}>Last 180 days</option>
              <option value={365}>Last 365 days</option>
            </select>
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

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? <RefreshCw size={14} className="spin" /> : <KeyRound size={14} />}
              {loading ? 'Syncing with SimpleFIN...' : mode === 'token' ? 'Claim Token & Sync' : 'Sync Accounts Now'}
            </button>
          </div>
        </form>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '20px 0 16px' }} />

        <div
          style={{
            padding: '12px 14px',
            background: 'var(--surface-subtle)',
            borderRadius: 10,
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Daily Background Refresh</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {state.backgroundSyncEnabled === false
                ? 'Paused — server will only sync when you click Sync.'
                : nextRunAt
                ? `Active (every 24h) · Next scheduled sync: ${new Date(nextRunAt).toLocaleString()}`
                : 'Active (every 24h) — starts automatically once a SimpleFIN Access URL is saved.'}
            </div>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={state.backgroundSyncEnabled !== false}
              onChange={(e) => onToggleBackgroundSync(e.target.checked)}
            />
            Daily Auto-Sync
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Status:{' '}
            <strong>{state.demoMode ? 'Demo Dataset' : state.accessUrl ? 'Connected to SimpleFIN' : 'Not Connected'}</strong>
            {' · '}Last synced: {formatRelativeTime(state.lastSyncedAt)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={() => exportStateAsJson(state)}>
              <Download size={13} /> Backup JSON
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
            {state.accessUrl && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  onDisconnect();
                  setAccessUrl('');
                }}
              >
                <Trash2 size={13} /> Disconnect
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
