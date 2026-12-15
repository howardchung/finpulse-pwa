import { describe, expect, it } from 'vitest';
import { summaryFileForOwner } from '../lib/stateSplit';
import {
  buildOwnerSummaryFromAppState,
  extractAccountBalances,
  shortAccountLabel,
} from '../lib/summary';
import { buildOwnerSummaryFromPersistedState } from '../../scripts/summary';
import { summaryFileForOwner as scriptSummaryFileForOwner } from '../../scripts/sync';

describe('per-owner slim summary API producer', () => {
  it('always maps owners to slug-based summary filenames without needing user.json', () => {
    expect(summaryFileForOwner('Casey')).toBe('summary-casey.json');
    expect(summaryFileForOwner('Howard')).toBe('summary-howard.json');
    expect(summaryFileForOwner('Alex Smith')).toBe('summary-alex-smith.json');
    expect(scriptSummaryFileForOwner('Casey')).toBe('summary-casey.json');
  });

  it('extracts only the 4 needed balances and strips account numbers in short labels', () => {
    const balances = extractAccountBalances([
      { name: 'BUS COMPLETE CHK (1001)', type: 'checking', balance: 5250.25 },
      { name: 'TOTAL CHECKING (2002)', type: 'checking', balance: 2100 },
      { name: 'CHASE SAVINGS (3003)', type: 'savings', balance: 850.75 },
      { name: 'Chase Sapphire Preferred (4004)', type: 'credit', balance: -1450.5 },
    ]);
    expect(balances).toEqual({
      businessChecking: 5250.25,
      personalChecking: 2100,
      personalSavings: 850.75,
      creditCardDebt: 1450.5,
    });

    expect(shortAccountLabel('BUS COMPLETE CHK (1001)')).toBe('Bus Checking');
    expect(shortAccountLabel('TOTAL CHECKING (2002)')).toBe('Personal Checking');
    expect(shortAccountLabel('Chase Sapphire Preferred (4004)')).toBe('Chase Sapphire');
    expect(shortAccountLabel('My Custom Card (9999)')).toBe('My Custom Card');
  });

  it('buildOwnerSummaryFromPersistedState emits slim balances, monthlyIncome, categories, and latest 12m expense transactions', () => {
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
          balanceDate: 1796627555,
          type: 'checking',
          isManual: false,
        },
        {
          id: 'a_cc',
          name: 'Chase Sapphire Preferred (4004)',
          institution: 'Chase',
          currency: 'USD',
          balance: -450,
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
        // 13 distinct months so the oldest (2025-11) is trimmed out
        ...Array.from({ length: 13 }, (_, idx) => {
          const year = idx < 2 ? 2025 : 2026;
          const month = idx < 2 ? 11 + idx : idx - 1;
          const ym = `${year}-${String(month).padStart(2, '0')}`;
          return {
            id: `tx_m_${ym}`,
            accountId: 'a_pers',
            accountName: 'TOTAL CHECKING (2002)',
            date: `${ym}-05`,
            timestamp: Date.UTC(year, month - 1, 5) / 1000,
            amount: -25,
            description: 'STARBUCKS #123',
            payee: 'Starbucks',
            merchant: 'Starbucks',
            pending: false,
            categoryId: 'uncategorized',
          };
        }),
        {
          id: 'tx_override',
          accountId: 'a_biz',
          accountName: 'BUS COMPLETE CHK (1001)',
          date: '2026-11-06',
          timestamp: Date.UTC(2026, 10, 6) / 1000,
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
          accountName: 'Chase Sapphire Preferred (4004)',
          date: '2026-11-07',
          timestamp: Date.UTC(2026, 10, 7) / 1000,
          amount: -100,
          description: 'Costco',
          payee: 'Costco',
          merchant: 'Costco',
          pending: false,
          categoryId: 'uncategorized',
        },
        {
          id: 'tx_income',
          accountId: 'a_biz',
          accountName: 'BUS COMPLETE CHK (1001)',
          date: '2026-11-10',
          timestamp: Date.UTC(2026, 10, 10) / 1000,
          amount: 5000,
          description: 'Client Payment',
          payee: 'Client',
          merchant: 'Client',
          pending: false,
          categoryId: 'other_income',
        },
        {
          id: 'tx_transfer',
          accountId: 'a_biz',
          accountName: 'BUS COMPLETE CHK (1001)',
          date: '2026-11-01',
          timestamp: Date.UTC(2026, 10, 1) / 1000,
          amount: -2000,
          description: 'Transfer to Personal',
          payee: 'Transfer',
          merchant: 'Transfer',
          pending: false,
          categoryId: 'transfer',
        },
        {
          id: 'tx_tax',
          accountId: 'a_biz',
          accountName: 'BUS COMPLETE CHK (1001)',
          date: '2026-11-02',
          timestamp: Date.UTC(2026, 10, 2) / 1000,
          amount: -3000,
          description: 'IRS',
          payee: 'IRS',
          merchant: 'IRS',
          pending: false,
          categoryId: 'taxes_paid',
        },
        {
          id: 'tx_howard',
          accountId: 'a_howard',
          accountName: 'Howard Checking',
          date: '2026-11-07',
          timestamp: Date.UTC(2026, 10, 7) / 1000,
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
          date: '2026-11-12',
          timestamp: Date.UTC(2026, 10, 12) / 1000,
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
        { id: 'other_income', name: 'Other Income', kind: 'income' },
        { id: 'transfer', name: 'Transfers & Payments', kind: 'transfer' },
        { id: 'taxes_paid', name: 'Taxes Paid', kind: 'expense' },
      ],
      rules: [
        { id: 'r1', pattern: 'starbucks', categoryId: 'dining', matchField: 'merchant' as const },
        { id: 'r2', pattern: 'transfer', categoryId: 'transfer', matchField: 'merchant' as const },
        { id: 'r3', pattern: 'irs', categoryId: 'taxes_paid', matchField: 'merchant' as const },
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

    expect(summary.version).toBe(2);
    expect(summary.generatedAt).toBe(1796650000000);
    expect(summary.lastSyncedAt).toBe(1796644187950);
    expect(summary.balances).toEqual({
      businessChecking: 18500,
      personalChecking: 3200,
      personalSavings: 1500,
      creditCardDebt: 450,
    });
    expect(summary.monthlyIncome).toEqual({ '2026-11': 5000 });
    expect(summary.categories).toEqual({
      dining: 'Dining',
      groceries: 'Groceries',
      business_fixed: 'Business',
      business_nonfixed: 'Business Goods',
    });

    // Oldest month (2025-11), transfers, taxes, income, pending, and Howard are all excluded
    const ids = summary.transactions.map((t) => t.id);
    expect(ids).not.toContain('tx_m_2025-11');
    expect(ids).toContain('tx_m_2025-12');
    expect(ids).not.toContain('tx_income');
    expect(ids).not.toContain('tx_transfer');
    expect(ids).not.toContain('tx_tax');
    expect(ids).not.toContain('tx_pending');
    expect(ids).not.toContain('tx_howard');

    // Splits expanded with memo in merchant and shortened account label (no last-4 digits)
    expect(summary.transactions.find((t) => t.id === 'tx_split::split:s1')).toEqual({
      id: 'tx_split::split:s1',
      date: '2026-11-07',
      amount: -60,
      merchant: 'Costco (Food)',
      account: 'Chase Sapphire',
      categoryId: 'groceries',
    });
    expect(summary.transactions.find((t) => t.id === 'tx_override')).toEqual({
      id: 'tx_override',
      date: '2026-11-06',
      amount: -2500,
      merchant: 'Office Landlord',
      account: 'Bus Checking',
      categoryId: 'business_fixed',
    });
  });

  it('buildOwnerSummaryFromAppState produces matching slim payload', () => {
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
            name: 'BUS COMPLETE CHK (1001)',
            institution: 'Chase',
            currency: 'USD',
            balance: 12000,
            balanceDate: 1796627555,
            type: 'checking',
            owner: 'Casey',
          },
        ],
        transactions: [
          {
            id: 't1',
            accountId: 'a1',
            accountName: 'BUS COMPLETE CHK (1001)',
            date: '2026-12-05',
            timestamp: 1796472000,
            amount: -100,
            description: 'Supply Store',
            payee: 'Supply Store',
            merchant: 'Supply Store',
            pending: false,
            categoryId: 'business_nonfixed',
          },
          {
            id: 't2',
            accountId: 'a1',
            accountName: 'BUS COMPLETE CHK (1001)',
            date: '2026-12-06',
            timestamp: 1796558400,
            amount: 4000,
            description: 'Deposit',
            payee: 'Client',
            merchant: 'Client',
            pending: false,
            categoryId: 'freelance',
          },
        ],
        categories: [
          { id: 'business_nonfixed', name: 'Business Goods', kind: 'expense', color: '#0891b2' },
          { id: 'freelance', name: 'Freelance & 1099', kind: 'income', color: '#14b8a6' },
        ],
        rules: [],
        snapshots: [],
        taxConfig: {} as never,
      },
      'Casey',
      1796650000000
    );
    expect(summary).toEqual({
      version: 2,
      generatedAt: 1796650000000,
      lastSyncedAt: 1796644187950,
      balances: {
        businessChecking: 12000,
        personalChecking: null,
        personalSavings: 0,
        creditCardDebt: null,
      },
      monthlyIncome: { '2026-12': 4000 },
      categories: { business_nonfixed: 'Business Goods' },
      transactions: [
        {
          id: 't1',
          date: '2026-12-05',
          amount: -100,
          merchant: 'Supply Store',
          account: 'Bus Checking',
          categoryId: 'business_nonfixed',
        },
      ],
    });
  });
});
