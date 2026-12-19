import { describe, expect, it } from 'vitest';
import { summaryFileForOwner } from '../lib/stateSplit';
import {
  buildOwnerSummaryFromAppState,
  extractAccountBalances,
  parseFinpulseStateForOwner,
  type OwnerAccount,
} from '../lib/summary';
import {
  buildOwnerSummaryFromPersistedState,
  isSummaryUnchanged,
} from '../../scripts/summary';
import { summaryFileForOwner as scriptSummaryFileForOwner } from '../../scripts/sync';

describe('per-owner summary API producer', () => {
  it('always maps owners to slug-based summary filenames without needing user.json', () => {
    expect(summaryFileForOwner('Casey')).toBe('summary-casey.json');
    expect(summaryFileForOwner('Howard')).toBe('summary-howard.json');
    expect(summaryFileForOwner('Alex Smith')).toBe('summary-alex-smith.json');
    expect(scriptSummaryFileForOwner('Casey')).toBe('summary-casey.json');
  });

  it('extracts business and personal checking/savings balances and credit card debt', () => {
    const accounts: OwnerAccount[] = [
      {
        id: 'a1',
        name: 'BUS COMPLETE CHK (1001)',
        institution: 'Chase',
        type: 'checking',
        currency: 'USD',
        balance: 5250.25,
        availableBalance: 5400.0,
        balanceDate: 1796627555,
        owner: 'Casey',
      },
      {
        id: 'a2',
        name: 'TOTAL CHECKING (2002)',
        institution: 'Chase',
        type: 'checking',
        currency: 'USD',
        balance: 2100,
        availableBalance: 1950.5,
        balanceDate: 1796627555,
        owner: 'Casey',
      },
      {
        id: 'a3',
        name: 'CHASE SAVINGS (3003)',
        institution: 'Chase',
        type: 'savings',
        currency: 'USD',
        balance: 850.75,
        availableBalance: 850.75,
        balanceDate: 1796627555,
        owner: 'Casey',
      },
      {
        id: 'a4',
        name: 'Chase Sapphire Preferred (4004)',
        institution: 'Chase',
        type: 'credit',
        currency: 'USD',
        balance: -1450.5,
        availableBalance: 0,
        balanceDate: 1796627560,
        owner: 'Casey',
      },
    ];

    const balances = extractAccountBalances(accounts);
    expect(balances.businessChecking).toBeCloseTo(5250.25);
    expect(balances.personalChecking).toBeCloseTo(2100);
    expect(balances.personalSavings).toBeCloseTo(850.75);
    expect(balances.creditCardDebt).toBeCloseTo(1450.5);
  });

  it('filters FinPulse state to target owner and enriches transaction categories', () => {
    const parsed = parseFinpulseStateForOwner(
      {
        lastSyncedAt: 1796644187950,
        accounts: [
          {
            id: 'a1',
            name: 'TOTAL CHECKING (2002)',
            institution: 'Chase',
            type: 'checking',
            currency: 'USD',
            balance: 2100,
            availableBalance: 1950.5,
            balanceDate: 1796627555,
            owner: 'Casey',
          },
          {
            id: 'other-owner',
            name: 'Howard Checking',
            institution: 'Chase',
            type: 'checking',
            currency: 'USD',
            balance: 50000,
            availableBalance: 50000,
            balanceDate: 1796627555,
            owner: 'Howard',
          },
        ],
        transactions: [
          {
            id: 'tx-casey',
            accountId: 'a1',
            accountName: 'TOTAL CHECKING (2002)',
            date: '2026-12-06',
            timestamp: 1796558400,
            amount: -45,
            merchant: 'Starbucks',
            description: 'Starbucks',
            payee: 'Starbucks',
            pending: false,
            categoryId: 'dining',
          },
          {
            id: 'tx-howard',
            accountId: 'other-owner',
            accountName: 'Howard Checking',
            date: '2026-12-06',
            timestamp: 1796558400,
            amount: -999,
            merchant: 'Other',
            description: 'Other',
            payee: 'Other',
            pending: false,
            categoryId: 'dining',
          },
        ],
        categories: [{ id: 'dining', name: 'Dining & Drinks', kind: 'expense' }],
      },
      'Casey'
    );

    expect(parsed.accounts).toHaveLength(1);
    expect(parsed.transactions).toHaveLength(1);
    expect(parsed.transactions[0].categoryName).toBe('Dining & Drinks');
    expect(parsed.transactions[0].categoryKind).toBe('expense');
  });

  it('buildOwnerSummaryFromPersistedState composes accounts, rules, overrides, splits, balances, and excludes pending/other owners', () => {
    const synced = {
      version: 1,
      demoMode: false,
      lastSyncedAt: 1796644187950,
      syncErrors: [],
      accounts: [
        {
          id: 'a_biz',
          name: 'BUS COMPLETE CHK (1001)',
          institution: 'Chase',
          currency: 'USD',
          balance: 18500,
          availableBalance: 18500,
          balanceDate: 1796627555,
          type: 'checking',
          isManual: false,
        },
        {
          id: 'a_pers',
          name: 'TOTAL CHECKING (2002)',
          institution: 'Chase',
          currency: 'USD',
          balance: 3200,
          availableBalance: 3100,
          balanceDate: 1796627555,
          type: 'checking',
          isManual: false,
        },
        {
          id: 'a_cc',
          name: 'Chase Sapphire Preferred',
          institution: 'Chase',
          currency: 'USD',
          balance: -450,
          availableBalance: 0,
          balanceDate: 1796627555,
          type: 'credit',
          isManual: false,
        },
        {
          id: 'a_howard',
          name: 'Howard Checking',
          institution: 'Chase',
          currency: 'USD',
          balance: 50000,
          balanceDate: 1796627555,
          type: 'checking',
          isManual: false,
        },
      ],
      transactions: [
        {
          id: 'tx_rule',
          accountId: 'a_pers',
          accountName: 'TOTAL CHECKING (2002)',
          date: '2026-12-05',
          timestamp: 1796472000,
          amount: -25,
          description: 'STARBUCKS #123',
          payee: 'Starbucks',
          merchant: 'Starbucks',
          pending: false,
          categoryId: 'uncategorized',
        },
        {
          id: 'tx_override',
          accountId: 'a_biz',
          accountName: 'BUS COMPLETE CHK (1001)',
          date: '2026-12-06',
          timestamp: 1796558400,
          amount: -2500,
          description: 'Office Rent',
          payee: 'Office Landlord',
          merchant: 'Office Landlord',
          pending: false,
          categoryId: 'uncategorized',
        },
        {
          id: 'tx_split',
          accountId: 'a_cc',
          accountName: 'Chase Sapphire Preferred',
          date: '2026-12-07',
          timestamp: 1796644800,
          amount: -100,
          description: 'Costco',
          payee: 'Costco',
          merchant: 'Costco',
          pending: false,
          categoryId: 'uncategorized',
        },
        {
          id: 'tx_howard',
          accountId: 'a_howard',
          accountName: 'Howard Checking',
          date: '2026-12-07',
          timestamp: 1796644800,
          amount: -999,
          description: 'Howard Expense',
          payee: 'Howard',
          merchant: 'Howard',
          pending: false,
          categoryId: 'dining',
        },
      ],
      pendingTransactions: [
        {
          id: 'tx_pending',
          accountId: 'a_pers',
          accountName: 'TOTAL CHECKING (2002)',
          date: '2026-12-08',
          timestamp: 1796731200,
          amount: -50,
          description: 'Pending Coffee',
          payee: 'Coffee',
          merchant: 'Coffee',
          pending: true,
          categoryId: 'dining',
        },
      ],
      snapshots: [],
      propertyValues: {},
    };

    const userHint = {
      version: 1,
      defaultOwnerName: 'Howard',
      owners: ['Casey'],
      categories: [
        { id: 'dining', name: 'Dining', kind: 'expense' },
        { id: 'groceries', name: 'Groceries', kind: 'expense' },
        { id: 'business_fixed', name: 'Old Business Label', kind: 'expense' },
        { id: 'business_nonfixed', name: 'Old Goods Label', kind: 'expense' },
      ],
      rules: [
        { id: 'r1', pattern: 'starbucks', categoryId: 'dining', matchField: 'merchant' as const },
      ],
      categoryOverrides: {
        tx_override: 'business_fixed',
      },
      transactionSplits: {
        tx_split: [
          { id: 's1', amount: -60, categoryId: 'groceries', memo: 'Food' },
          { id: 's2', amount: -40, categoryId: 'business_nonfixed', memo: 'Office supplies' },
        ],
      },
      accountOverrides: {
        a_biz: { owner: 'Casey', type: 'checking' },
        a_pers: { owner: 'Casey', type: 'checking' },
        a_cc: { owner: 'Casey', type: 'credit' },
        a_howard: { owner: 'Howard', type: 'checking' },
      },
      manualAccounts: [
        {
          id: 'm_sav',
          name: 'Personal HYSA Savings',
          institution: 'Manual',
          currency: 'USD',
          balance: 1500,
          balanceDate: 1796627555,
          type: 'savings',
          owner: 'Casey',
          isManual: true,
        },
      ],
      manualSnapshots: [],
    };

    const summary = buildOwnerSummaryFromPersistedState(synced, userHint, 'Casey', 1796650000000);

    expect(summary.version).toBe(1);
    expect(summary.generatedAt).toBe(1796650000000);
    expect(summary.owner).toBe('Casey');
    expect(summary.lastSyncedAt).toBe(1796644187950);
    expect(summary.accounts.map((a) => a.id).sort()).toEqual(['a_biz', 'a_cc', 'a_pers', 'm_sav']);
    expect(summary.summary).toEqual({
      accountCount: 4,
      assets: 18500 + 3200 + 1500,
      liabilities: 450,
      netWorth: 18500 + 3200 + 1500 - 450,
    });
    expect(summary.balances.businessChecking).toBe(18500);
    expect(summary.balances.personalChecking).toBe(3200);
    expect(summary.balances.personalSavings).toBe(1500);
    expect(summary.balances.creditCardDebt).toBe(450);

    expect(summary.transactionCount).toBe(4);
    expect(summary.transactions.map((t) => t.id)).toEqual([
      'tx_split::split:s1',
      'tx_split::split:s2',
      'tx_override',
      'tx_rule',
    ]);
    expect(summary.transactions[0]).toMatchObject({
      amount: -60,
      categoryId: 'groceries',
      categoryName: 'Groceries',
      categoryKind: 'expense',
      description: 'Costco (Food)',
    });
    expect(summary.transactions[1]).toMatchObject({
      amount: -40,
      categoryId: 'business_nonfixed',
      categoryName: 'Business Goods',
      categoryKind: 'expense',
      description: 'Costco (Office supplies)',
    });
    expect(summary.transactions[2]).toMatchObject({
      categoryId: 'business_fixed',
      categoryName: 'Business',
      categoryKind: 'expense',
    });
    expect(summary.transactions[3]).toMatchObject({
      categoryId: 'dining',
      categoryName: 'Dining',
      categoryKind: 'expense',
    });
  });

  it('buildOwnerSummaryFromAppState produces matching balances and summary fields', () => {
    const summary = buildOwnerSummaryFromAppState(
      {
        version: 1,
        accessUrl: '',
        demoMode: false,
        lastSyncedAt: 1796644187950,
        syncErrors: [],
        accounts: [
          {
            id: 'a1',
            name: 'BUS COMPLETE CHK',
            institution: 'Chase',
            currency: 'USD',
            balance: 12000,
            balanceDate: 1796627555,
            type: 'checking',
            owner: 'Casey',
          },
        ],
        transactions: [],
        categories: [],
        rules: [],
        snapshots: [],
        taxConfig: {} as never,
      },
      'Casey',
      1796650000000
    );
    expect(summary.version).toBe(1);
    expect(summary.generatedAt).toBe(1796650000000);
    expect(summary.balances.businessChecking).toBe(12000);
    expect(summary.summary.netWorth).toBe(12000);
  });

  it('isSummaryUnchanged ignores generatedAt and detects real content changes', () => {
    const synced = {
      version: 1,
      demoMode: false,
      lastSyncedAt: 1796644187950,
      syncErrors: [],
      accounts: [
        {
          id: 'a1',
          name: 'TOTAL CHECKING',
          institution: 'Chase',
          currency: 'USD',
          balance: 1000,
          availableBalance: 1000,
          balanceDate: 1796627555,
          type: 'checking',
          isManual: false,
        },
      ],
      transactions: [],
      pendingTransactions: [],
      snapshots: [],
      propertyValues: {},
    };
    const userHint = {
      version: 1,
      defaultOwnerName: 'Howard',
      owners: ['Casey'],
      accountOverrides: { a1: { owner: 'Casey', type: 'checking' } },
      categories: [],
      rules: [],
      categoryOverrides: {},
      transactionSplits: {},
      manualAccounts: [],
      manualSnapshots: [],
    };

    const earlier = buildOwnerSummaryFromPersistedState(synced, userHint, 'Casey', 1000);
    const later = buildOwnerSummaryFromPersistedState(synced, userHint, 'Casey', 2000);
    expect(isSummaryUnchanged(earlier as unknown as Record<string, unknown>, later)).toBe(true);
    expect(isSummaryUnchanged(null, later)).toBe(false);

    const updated = buildOwnerSummaryFromPersistedState(
      { ...synced, accounts: [{ ...synced.accounts[0], balance: 1250 }] },
      userHint,
      'Casey',
      3000
    );
    expect(isSummaryUnchanged(earlier as unknown as Record<string, unknown>, updated)).toBe(false);
  });
});
