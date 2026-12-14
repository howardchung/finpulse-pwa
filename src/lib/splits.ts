import type { AppState, Transaction, TransactionSplit } from '../types';

export interface ExpandedTransaction extends Transaction {
  /** Set when this entry was expanded from a split parent transaction. */
  parentTransactionId?: string;
  /** The specific `TransactionSplit.id` when expanded from a split parent. */
  splitId?: string;
}

export function isTransactionSplit(
  tx: Pick<Transaction, 'splits'> | undefined | null
): boolean {
  return Array.isArray(tx?.splits) && tx.splits.length >= 2;
}

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Splits a positive dollar total evenly across `count` parts, distributing any
 * remainder cents across the first parts so the sum matches `totalAbsAmount`
 * to the exact cent.
 */
export function splitAmountEvenly(totalAbsAmount: number, count: number): number[] {
  const n = Math.max(2, Math.floor(count));
  const totalCents = Math.max(0, toCents(Math.abs(totalAbsAmount)));
  const base = Math.floor(totalCents / n);
  const remainder = totalCents - base * n;
  const parts: number[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(fromCents(base + (i < remainder ? 1 : 0)));
  }
  return parts;
}

export interface SplitValidationResult {
  valid: boolean;
  totalCents: number;
  assignedCents: number;
  remainingCents: number;
  error?: string;
}

/**
 * Validates draft split entries (expressed as positive magnitudes) against the
 * parent transaction's signed amount.
 */
export function validateDraftSplits(
  drafts: Array<{ amount: number; categoryId: string }>,
  parentAmount: number
): SplitValidationResult {
  const totalCents = toCents(Math.abs(parentAmount));
  if (totalCents === 0) {
    return {
      valid: false,
      totalCents: 0,
      assignedCents: 0,
      remainingCents: 0,
      error: 'Zero-amount transactions cannot be split.',
    };
  }
  if (drafts.length < 2) {
    const assignedCents = drafts.reduce(
      (sum, d) => sum + (Number.isFinite(d.amount) ? toCents(d.amount) : 0),
      0
    );
    return {
      valid: false,
      totalCents,
      assignedCents,
      remainingCents: totalCents - assignedCents,
      error: 'A split transaction must have at least 2 parts.',
    };
  }

  let assignedCents = 0;
  for (const d of drafts) {
    if (!Number.isFinite(d.amount) || toCents(d.amount) <= 0) {
      return {
        valid: false,
        totalCents,
        assignedCents: drafts.reduce(
          (sum, x) => sum + (Number.isFinite(x.amount) && x.amount > 0 ? toCents(x.amount) : 0),
          0
        ),
        remainingCents:
          totalCents -
          drafts.reduce(
            (sum, x) => sum + (Number.isFinite(x.amount) && x.amount > 0 ? toCents(x.amount) : 0),
            0
          ),
        error: 'Each split amount must be greater than $0.00.',
      };
    }
    if (!d.categoryId) {
      return {
        valid: false,
        totalCents,
        assignedCents,
        remainingCents: totalCents - assignedCents,
        error: 'Each split must have a category.',
      };
    }
    assignedCents += toCents(d.amount);
  }

  const remainingCents = totalCents - assignedCents;
  if (remainingCents !== 0) {
    return {
      valid: false,
      totalCents,
      assignedCents,
      remainingCents,
      error:
        remainingCents > 0
          ? `$${fromCents(remainingCents).toFixed(2)} remaining to assign.`
          : `Over-assigned by $${fromCents(Math.abs(remainingCents)).toFixed(2)}.`,
    };
  }

  return {
    valid: true,
    totalCents,
    assignedCents,
    remainingCents: 0,
  };
}

/**
 * Converts positive draft amounts into signed `TransactionSplit[]` matching
 * the sign of `parentAmount`.
 */
export function buildSignedSplits(
  drafts: Array<{ id?: string; amount: number; categoryId: string; memo?: string }>,
  parentAmount: number
): TransactionSplit[] {
  const sign = parentAmount < 0 ? -1 : 1;
  return drafts.map((d, idx) => {
    const cleanMemo = d.memo?.trim();
    const entry: TransactionSplit = {
      id: d.id || `split_${idx + 1}`,
      amount: sign * fromCents(toCents(Math.abs(d.amount))),
      categoryId: d.categoryId || 'uncategorized',
    };
    if (cleanMemo) entry.memo = cleanMemo;
    return entry;
  });
}

/**
 * Expands any split transactions into one virtual transaction per split part,
 * leaving non-split transactions untouched. Used by analytics, cash flow,
 * breakdown, tax, and CSV export so every split portion is attributed to its
 * own category and amount.
 */
export function expandTransactionSplits(
  transactions: Transaction[]
): ExpandedTransaction[] {
  const out: ExpandedTransaction[] = [];
  for (const tx of transactions) {
    if (!isTransactionSplit(tx)) {
      out.push(tx);
      continue;
    }
    for (const split of tx.splits!) {
      out.push({
        ...tx,
        id: `${tx.id}::split:${split.id}`,
        parentTransactionId: tx.id,
        splitId: split.id,
        amount: split.amount,
        categoryId: split.categoryId,
        description: split.memo ? `${tx.description} (${split.memo})` : tx.description,
        memo: split.memo ?? tx.memo,
        manualCategory: true,
        splits: undefined,
      });
    }
  }
  return out;
}

/**
 * Extracts a `txId -> TransactionSplit[]` map from `state.transactionSplits`
 * plus any inline `tx.splits` on posted/pending transactions.
 */
export function extractTransactionSplits(
  state: Pick<AppState, 'transactions' | 'transactionSplits'> & {
    pendingTransactions?: Transaction[];
  }
): Record<string, TransactionSplit[]> {
  const splitsMap: Record<string, TransactionSplit[]> = {};
  for (const tx of [...(state.transactions || []), ...(state.pendingTransactions || [])]) {
    if (isTransactionSplit(tx)) {
      splitsMap[tx.id] = tx.splits!.map((s) => ({ ...s }));
    }
  }
  if (state.transactionSplits) {
    for (const [txId, splits] of Object.entries(state.transactionSplits)) {
      if (txId && Array.isArray(splits) && splits.length >= 2) {
        splitsMap[txId] = splits.map((s) => ({ ...s }));
      }
    }
  }
  return splitsMap;
}

/**
 * Attaches persisted splits from `transactionSplits` onto matching transactions
 * and clears stale `splits` on transactions no longer present in the map.
 */
export function applyTransactionSplits(
  transactions: Transaction[],
  transactionSplits: Record<string, TransactionSplit[]> | undefined
): Transaction[] {
  const map = transactionSplits || {};
  return transactions.map((tx) => {
    const splits = map[tx.id];
    if (Array.isArray(splits) && splits.length >= 2) {
      return { ...tx, splits: splits.map((s) => ({ ...s })) };
    }
    if (!tx.splits) return tx;
    const copy: Transaction = { ...tx };
    delete copy.splits;
    return copy;
  });
}
