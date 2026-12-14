import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Equal,
  Plus,
  Split,
  Trash2,
  X,
} from 'lucide-react';
import type { Category, Transaction, TransactionSplit } from '../types';
import { formatCurrency, formatSignedCurrency } from '../lib/format';
import {
  buildSignedSplits,
  fromCents,
  isTransactionSplit,
  splitAmountEvenly,
  toCents,
  validateDraftSplits,
} from '../lib/splits';

interface SplitTransactionModalProps {
  transaction: Transaction;
  categories: Category[];
  onClose: () => void;
  onSave: (txId: string, splits: TransactionSplit[]) => void;
  onRemoveSplit: (txId: string) => void;
}

interface DraftRow {
  id: string;
  categoryId: string;
  amountStr: string;
  memo: string;
}

function makeRowId(): string {
  return `split_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const SplitTransactionModal: React.FC<SplitTransactionModalProps> = ({
  transaction,
  categories,
  onClose,
  onSave,
  onRemoveSplit,
}) => {
  const alreadySplit = isTransactionSplit(transaction);
  const totalAbs = Math.abs(transaction.amount);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const [rows, setRows] = useState<DraftRow[]>(() => {
    if (alreadySplit && transaction.splits) {
      return transaction.splits.map((s) => ({
        id: s.id || makeRowId(),
        categoryId: s.categoryId,
        amountStr: Math.abs(s.amount).toFixed(2),
        memo: s.memo || '',
      }));
    }
    const [firstHalf, secondHalf] = splitAmountEvenly(totalAbs, 2);
    const secondCat =
      categories.find((c) => c.id !== transaction.categoryId && c.id !== 'transfer')?.id ||
      transaction.categoryId ||
      'uncategorized';
    return [
      {
        id: makeRowId(),
        categoryId: transaction.categoryId || 'uncategorized',
        amountStr: firstHalf.toFixed(2),
        memo: '',
      },
      {
        id: makeRowId(),
        categoryId: secondCat,
        amountStr: secondHalf.toFixed(2),
        memo: '',
      },
    ];
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const parsedDrafts = useMemo(
    () =>
      rows.map((r) => ({
        id: r.id,
        categoryId: r.categoryId,
        amount: r.amountStr.trim() === '' ? NaN : Number(r.amountStr),
        memo: r.memo,
      })),
    [rows]
  );

  const validation = useMemo(
    () => validateDraftSplits(parsedDrafts, transaction.amount),
    [parsedDrafts, transaction.amount]
  );

  const handleUpdateRow = (id: string, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleAddRow = () => {
    const remaining = validation.remainingCents > 0 ? fromCents(validation.remainingCents) : 0;
    setRows((prev) => [
      ...prev,
      {
        id: makeRowId(),
        categoryId: 'uncategorized',
        amountStr: remaining > 0 ? remaining.toFixed(2) : '',
        memo: '',
      },
    ]);
  };

  const handleRemoveRow = (id: string) => {
    setRows((prev) => (prev.length <= 2 ? prev : prev.filter((r) => r.id !== id)));
  };

  const handleSplitEvenly = () => {
    const even = splitAmountEvenly(totalAbs, rows.length);
    setRows((prev) =>
      prev.map((r, idx) => ({
        ...r,
        amountStr: (even[idx] ?? 0).toFixed(2),
      }))
    );
  };

  const handleFillRemaining = (rowId: string) => {
    setRows((prev) => {
      const target = prev.find((r) => r.id === rowId);
      if (!target) return prev;
      const currVal = Number(target.amountStr);
      const currCents = Number.isFinite(currVal) && currVal > 0 ? toCents(currVal) : 0;
      const nextCents = currCents + validation.remainingCents;
      if (nextCents <= 0) return prev;
      return prev.map((r) =>
        r.id === rowId ? { ...r, amountStr: fromCents(nextCents).toFixed(2) } : r
      );
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    const signed = buildSignedSplits(parsedDrafts, transaction.amount);
    onSave(transaction.id, signed);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 620 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-modal-title"
      >
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div>
            <h2
              id="split-modal-title"
              className="card-title"
              style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <Split size={18} color="#4f46e5" />
              Split Transaction
            </h2>
            <p className="card-subtitle">
              Assign portions of this transaction to separate categories.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Transaction Summary */}
        <div
          style={{
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            padding: '10px 14px',
            marginBottom: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{transaction.merchant}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {transaction.date} · {transaction.accountName}
              {transaction.description && transaction.description !== transaction.merchant
                ? ` · ${transaction.description}`
                : ''}
            </div>
          </div>
          <div
            className={`num ${transaction.amount >= 0 ? 'text-emerald' : ''}`}
            style={{ fontWeight: 700, fontSize: 16, whiteSpace: 'nowrap' }}
          >
            {formatSignedCurrency(transaction.amount)}
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          {/* Quick toolbar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
              Split Parts ({rows.length})
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleSplitEvenly}
                title="Divide total evenly across all rows"
              >
                <Equal size={13} /> Split Evenly
              </button>
              <button type="button" className="btn btn-sm" onClick={handleAddRow}>
                <Plus size={13} /> Add Split
              </button>
            </div>
          </div>

          {/* Split Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
            {rows.map((row, idx) => {
              const cat = catMap.get(row.categoryId);
              const currVal = Number(row.amountStr);
              const currCents = Number.isFinite(currVal) && currVal > 0 ? toCents(currVal) : 0;
              const canFill =
                validation.remainingCents !== 0 && currCents + validation.remainingCents > 0;
              return (
                <div key={row.id} className="split-row">
                  <div className="split-row-cat">
                    <span
                      className="cat-dot"
                      style={{ background: cat?.color || '#94a3b8' }}
                    />
                    <select
                      className="select"
                      style={{ flex: 1, padding: '6px 8px' }}
                      value={row.categoryId}
                      onChange={(e) => handleUpdateRow(row.id, { categoryId: e.target.value })}
                      aria-label={`Category for split ${idx + 1}`}
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    className="input split-row-memo"
                    style={{ padding: '6px 9px' }}
                    placeholder="Note (optional)"
                    value={row.memo}
                    onChange={(e) => handleUpdateRow(row.id, { memo: e.target.value })}
                    aria-label={`Note for split ${idx + 1}`}
                  />

                  <div className="split-row-amount">
                    <span className="split-currency-prefix">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="input num"
                      style={{ width: 96, padding: '6px 8px 6px 20px', textAlign: 'right' }}
                      placeholder="0.00"
                      value={row.amountStr}
                      onChange={(e) => handleUpdateRow(row.id, { amountStr: e.target.value })}
                      aria-label={`Amount for split ${idx + 1}`}
                    />
                    {canFill && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '4px 6px', fontSize: 11, color: 'var(--primary)' }}
                        onClick={() => handleFillRemaining(row.id)}
                        title="Adjust this split to match remaining balance"
                      >
                        Fill
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '4px 6px' }}
                      disabled={rows.length <= 2}
                      onClick={() => handleRemoveRow(row.id)}
                      aria-label={`Remove split ${idx + 1}`}
                    >
                      <Trash2 size={14} color={rows.length <= 2 ? '#cbd5e1' : '#ef4444'} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Remaining / Balance Summary */}
          <div
            className={`banner ${
              validation.valid
                ? ''
                : validation.remainingCents < 0
                ? 'banner-error'
                : 'banner-warn'
            }`}
            style={
              validation.valid
                ? {
                    background: '#ecfdf5',
                    border: '1px solid #a7f3d0',
                    color: '#065f46',
                    marginBottom: 16,
                  }
                : { marginBottom: 16 }
            }
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              {validation.valid ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span className="num">
                Assigned <strong>{formatCurrency(fromCents(validation.assignedCents))}</strong> of{' '}
                <strong>{formatCurrency(fromCents(validation.totalCents))}</strong>
                {validation.valid ? ' — balanced!' : validation.error ? ` · ${validation.error}` : ''}
              </span>
            </span>
          </div>

          {/* Footer Actions */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div>
              {alreadySplit && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    onRemoveSplit(transaction.id);
                    onClose();
                  }}
                >
                  Remove Split
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={!validation.valid}>
                Save Split
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
