import { describe, expect, it } from 'vitest';
import type { Transaction, TransactionSplit } from '../types';
import { DEFAULT_CATEGORIES } from '../lib/categories';
import {
  applyTransactionSplits,
  buildSignedSplits,
  expandTransactionSplits,
  extractTransactionSplits,
  isTransactionSplit,
  splitAmountEvenly,
  validateDraftSplits,
} from '../lib/splits';
import {
  aggregateByCategory,
  aggregateByMerchant,
  computeMonthlyCashFlow,
  summarizeCashFlow,
} from '../lib/analytics';
import { extractYtdTaxMetrics } from '../lib/tax';
import { composeAppState, extractSyncedState, extractUserState } from '../lib/stateSplit';
import { createDemoState } from '../lib/demoData';
import { mergeSimpleFinPayload } from '../lib/simplefin';
import { parseImportedState } from '../lib/storage';

function makeTx(
  id: string,
  amount: number,
  categoryId: string,
  merchant: string,
  date = '2026-06-15',
  splits?: TransactionSplit[]
): Transaction {
  return {
    id,
    accountId: 'acc_1',
    accountName: 'Sapphire Visa',
    date,
    timestamp: Math.floor(new Date(`${date}T12:00:00Z`).getTime() / 1000),
    amount,
    description: `${merchant.toUpperCase()} #101`,
    payee: merchant,
    merchant,
    pending: false,
    categoryId,
    ...(splits ? { splits } : {}),
  };
}

describe('transaction splits helpers', () => {
  it('splitAmountEvenly distributes remainder cents so sum matches total exactly', () => {
    expect(splitAmountEvenly(100, 2)).toEqual([50, 50]);
    expect(splitAmountEvenly(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitAmountEvenly(10.01, 2)).toEqual([5.01, 5]);
    expect(splitAmountEvenly(100, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
  });

  it('validateDraftSplits checks balance, minimum count, and positive amounts', () => {
    expect(
      validateDraftSplits(
        [
          { amount: 60, categoryId: 'groceries' },
          { amount: 40, categoryId: 'shopping' },
        ],
        -100
      )
    ).toEqual({
      valid: true,
      totalCents: 10000,
      assignedCents: 10000,
      remainingCents: 0,
    });

    const under = validateDraftSplits(
      [
        { amount: 60, categoryId: 'groceries' },
        { amount: 30, categoryId: 'shopping' },
      ],
      -100
    );
    expect(under.valid).toBe(false);
    expect(under.remainingCents).toBe(1000);

    const over = validateDraftSplits(
      [
        { amount: 60, categoryId: 'groceries' },
        { amount: 50, categoryId: 'shopping' },
      ],
      -100
    );
    expect(over.valid).toBe(false);
    expect(over.remainingCents).toBe(-1000);

    expect(validateDraftSplits([{ amount: 100, categoryId: 'groceries' }], -100).valid).toBe(false);
    expect(
      validateDraftSplits(
        [
          { amount: 100, categoryId: 'groceries' },
          { amount: 0, categoryId: 'shopping' },
        ],
        -100
      ).valid
    ).toBe(false);
    expect(
      validateDraftSplits(
        [
          { amount: 1, categoryId: 'groceries' },
          { amount: 1, categoryId: 'shopping' },
        ],
        0
      ).valid
    ).toBe(false);
  });

  it('buildSignedSplits preserves parent transaction sign and trims memos', () => {
    const outflow = buildSignedSplits(
      [
        { id: 's1', amount: 60.5, categoryId: 'groceries', memo: '  Produce  ' },
        { id: 's2', amount: 39.5, categoryId: 'shopping', memo: '   ' },
      ],
      -100
    );
    expect(outflow).toEqual([
      { id: 's1', amount: -60.5, categoryId: 'groceries', memo: 'Produce' },
      { id: 's2', amount: -39.5, categoryId: 'shopping' },
    ]);

    const inflow = buildSignedSplits(
      [
        { id: 's1', amount: 300, categoryId: 'income_w2' },
        { id: 's2', amount: 200, categoryId: 'income_1099' },
      ],
      500
    );
    expect(inflow.map((s) => s.amount)).toEqual([300, 200]);
  });

  it('expandTransactionSplits expands split transactions and leaves unsplit ones intact', () => {
    const plain = makeTx('tx_plain', -25, 'dining', 'Chipotle');
    const splitTx = makeTx('tx_target', -100, 'shopping', 'Target', '2026-06-15', [
      { id: 's1', amount: -65, categoryId: 'groceries', memo: 'Food' },
      { id: 's2', amount: -35, categoryId: 'shopping' },
    ]);

    expect(isTransactionSplit(plain)).toBe(false);
    expect(isTransactionSplit(splitTx)).toBe(true);

    const expanded = expandTransactionSplits([plain, splitTx]);
    expect(expanded).toHaveLength(3);
    expect(expanded[0]).toEqual(plain);
    expect(expanded[1]).toMatchObject({
      id: 'tx_target::split:s1',
      parentTransactionId: 'tx_target',
      splitId: 's1',
      amount: -65,
      categoryId: 'groceries',
      description: 'TARGET #101 (Food)',
      memo: 'Food',
    });
    expect(expanded[2]).toMatchObject({
      id: 'tx_target::split:s2',
      parentTransactionId: 'tx_target',
      splitId: 's2',
      amount: -35,
      categoryId: 'shopping',
      description: 'TARGET #101',
    });
  });
});

describe('analytics and tax with split transactions', () => {
  it('attributes split amounts to each category and excludes transfer split portions', () => {
    const txs: Transaction[] = [
      makeTx('tx_target', -100, 'shopping', 'Target', '2026-06-10', [
        { id: 's1', amount: -60, categoryId: 'groceries' },
        { id: 's2', amount: -25, categoryId: 'shopping' },
        { id: 's3', amount: -15, categoryId: 'transfer', memo: 'Friend share' },
      ]),
      makeTx('tx_salary', 4000, 'salary', 'Employer', '2026-06-01'),
    ];

    const byCat = aggregateByCategory(txs, DEFAULT_CATEGORIES, 'expense');
    expect(byCat.map((r) => ({ id: r.categoryId, total: r.total, count: r.count }))).toEqual([
      { id: 'groceries', total: 60, count: 1 },
      { id: 'shopping', total: 25, count: 1 },
    ]);

    const byMerchant = aggregateByMerchant(txs, DEFAULT_CATEGORIES, 'expense');
    expect(byMerchant).toHaveLength(1);
    expect(byMerchant[0].merchant).toBe('Target');
    expect(byMerchant[0].total).toBe(85);
    expect(byMerchant[0].count).toBe(1);

    const cf = summarizeCashFlow(txs, DEFAULT_CATEGORIES);
    expect(cf.income).toBe(4000);
    expect(cf.spend).toBe(85);
    expect(cf.net).toBe(3915);

    const monthly = computeMonthlyCashFlow(txs, DEFAULT_CATEGORIES, 1, new Date('2026-06-20'));
    expect(monthly[0].spend).toBe(85);
    expect(monthly[0].income).toBe(4000);
  });

  it('extractYtdTaxMetrics respects business_expense and charity split portions', () => {
    const businessCatId = DEFAULT_CATEGORIES.find((c) => c.taxTag === 'business_expense')!.id;
    const txs: Transaction[] = [
      makeTx('tx_mixed', -500, 'shopping', 'Amazon', '2026-04-12', [
        { id: 's1', amount: -320, categoryId: businessCatId, memo: 'Office monitor' },
        { id: 's2', amount: -180, categoryId: 'shopping', memo: 'Personal' },
      ]),
      makeTx('tx_charity_split', -200, 'dining', 'Gala', '2026-05-01', [
        { id: 's1', amount: -150, categoryId: 'charity' },
        { id: 's2', amount: -50, categoryId: 'dining' },
      ]),
    ];

    const metrics = extractYtdTaxMetrics(txs, DEFAULT_CATEGORIES, 2026);
    expect(metrics.businessExpenses).toBe(320);
    expect(metrics.charityDonations).toBe(150);
  });
});

describe('split persistence across user/synced state, SimpleFIN merge, and JSON import', () => {
  it('persists splits in UserState, strips them from SyncedState, and replays them in composeAppState', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const targetTx = demo.transactions[0];
    const half = Math.round((Math.abs(targetTx.amount) / 2) * 100) / 100;
    const rest = Math.round((Math.abs(targetTx.amount) - half) * 100) / 100;
    const sign = targetTx.amount < 0 ? -1 : 1;
    const splits: TransactionSplit[] = [
      { id: 's1', amount: sign * half, categoryId: 'groceries', memo: 'Part A' },
      { id: 's2', amount: sign * rest, categoryId: 'shopping', memo: 'Part B' },
    ];

    const stateWithSplit = {
      ...demo,
      transactionSplits: { [targetTx.id]: splits },
      transactions: applyTransactionSplits(demo.transactions, { [targetTx.id]: splits }),
    };

    const user = extractUserState(stateWithSplit);
    const synced = extractSyncedState(stateWithSplit);

    expect(user.transactionSplits?.[targetTx.id]).toEqual(splits);
    expect(synced.transactions.every((t) => !t.splits)).toBe(true);

    const composed = composeAppState(synced, user);
    const replayedTx = composed.transactions.find((t) => t.id === targetTx.id);
    expect(replayedTx?.splits).toEqual(splits);
    expect(composed.transactionSplits?.[targetTx.id]).toEqual(splits);
  });

  it('preserves splits during mergeSimpleFinPayload and parseImportedState', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const txId = 'sf_cc_04:tx_split_sync';
    const splits: TransactionSplit[] = [
      { id: 's1', amount: -30, categoryId: 'groceries' },
      { id: 's2', amount: -20, categoryId: 'dining' },
    ];
    const prev = {
      ...demo,
      demoMode: false,
      transactionSplits: { [txId]: splits },
    };

    const merged = mergeSimpleFinPayload(
      prev,
      {
        accounts: [
          {
            id: 'sf_cc_04',
            name: 'Sapphire Reserve Visa',
            currency: 'USD',
            balance: '-50.00',
            org: { name: 'Chase' },
            transactions: [
              {
                id: 'tx_split_sync',
                posted: Math.floor(Date.parse('2026-06-15T12:00:00Z') / 1000),
                amount: '-50.00',
                description: 'WHOLE FOODS',
              },
            ],
          },
        ],
        errors: [],
        syncedAt: Date.parse('2026-06-15T12:00:00Z'),
      },
      ''
    );

    expect(merged.transactions.find((t) => t.id === txId)?.splits).toEqual(splits);

    const extracted = extractTransactionSplits(merged);
    expect(extracted[txId]).toEqual(splits);

    const restored = parseImportedState(JSON.stringify(merged), '');
    expect(restored.transactionSplits?.[txId]).toEqual(splits);
    expect(restored.transactions.find((t) => t.id === txId)?.splits).toEqual(splits);
  });
});
