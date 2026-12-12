import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type { AppState } from '../types';
import {
  exportAccountsAsCsv,
  exportMonthlyCashFlowAsCsv,
  exportNetWorthAsCsv,
  exportStateAsJson,
  exportTransactionsAsCsv,
  parseImportedState,
} from '../lib/storage';

interface ExportModalProps {
  state: AppState;
  onClose: () => void;
  onImportState: (nextState: AppState) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  state,
  onClose,
  onImportState,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const text = await file.text();
      const restored = parseImportedState(text, state.accessUrl);
      onImportState(restored);
      setStatusMsg(
        `Restored ${restored.accounts.length} accounts and ${restored.transactions.length} posted transactions` +
          `${(restored.pendingTransactions?.length ?? 0) > 0 ? ` plus ${restored.pendingTransactions?.length} pending` : ''}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import JSON backup');
    } finally {
      e.target.value = '';
    }
  };

  const exportItems = [
    {
      title: 'Full Backup (JSON)',
      desc: 'All accounts, real estate, transactions, categories, rules, net worth history & tax settings (excludes SimpleFIN credentials).',
      icon: FileJson,
      action: () => {
        exportStateAsJson(state);
        setStatusMsg('Downloaded full JSON backup.');
      },
      primary: true,
    },
    {
      title: `Transactions CSV (${state.transactions.length + (state.pendingTransactions?.length ?? 0)} rows)`,
      desc: 'Date, account, normalized merchant, description, category, amount, and pending status.',
      icon: FileSpreadsheet,
      action: () => {
        exportTransactionsAsCsv(state);
        setStatusMsg('Downloaded transactions CSV.');
      },
    },
    {
      title: `Accounts & Real Estate CSV (${state.accounts.length} rows)`,
      desc: 'Connected accounts, manual accounts, balances, and King County property PIN & land/building values.',
      icon: Wallet,
      action: () => {
        exportAccountsAsCsv(state);
        setStatusMsg('Downloaded accounts CSV.');
      },
    },
    {
      title: 'Net Worth History CSV',
      desc: 'Historical assets, liabilities, and net worth timeline.',
      icon: TrendingUp,
      action: () => {
        exportNetWorthAsCsv(state);
        setStatusMsg('Downloaded net worth history CSV.');
      },
    },
    {
      title: 'Monthly Cash Flow CSV',
      desc: 'Last 12 months of income, spending, net cash flow, and savings rate.',
      icon: BarChart3,
      action: () => {
        exportMonthlyCashFlowAsCsv(state);
        setStatusMsg('Downloaded monthly cash flow CSV.');
      },
    },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="card-title" style={{ fontSize: 18 }}>
              Export & Backup Data
            </h2>
            <p className="card-subtitle">
              Download your financial data as CSV spreadsheets or a full JSON backup.
            </p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {exportItems.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <Icon size={18} style={{ marginTop: 2, flexShrink: 0, color: '#4f46e5' }} />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{item.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {item.desc}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${item.primary ? 'btn-primary' : ''}`}
                  style={{ flexShrink: 0 }}
                  onClick={item.action}
                >
                  <Download size={13} /> Export
                </button>
              </div>
            );
          })}
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '18px 0 14px' }} />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Restore from JSON Backup</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Import a previously exported FinPulse JSON file.
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} /> Import JSON
          </button>
        </div>

        {statusMsg && (
          <div
            className="banner"
            style={{
              marginTop: 14,
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              color: '#065f46',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={15} /> {statusMsg}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="banner banner-error" style={{ marginTop: 14 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={15} /> {errorMsg}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
