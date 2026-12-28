import { describe, expect, it, vi } from 'vitest';
import type { Account, PropertyValuation, Transaction } from '../types';
import {
  DEFAULT_CATEGORIES,
  getBusinessCategoryIds,
  isBusinessCategory,
  isTransferTransaction,
  matchCategory,
  normalizeMerchant,
  syncDefaultCategories,
} from '../lib/categories';
import {
  aggregateByCategory,
  aggregateByMerchant,
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeInvestmentYtdPerformance,
  computeMonthlyCashFlow,
  computeTotalBudgetForTimeframe,
  getMonthsForTimeframe,
  summarizeCashFlow,
} from '../lib/analytics';
import {
  AVAILABLE_TAX_YEARS,
  calculateFederalTax,
  DEFAULT_TAX_CONFIG,
  extractYtdTaxMetrics,
  getTaxParamsForYear,
} from '../lib/tax';
import { createDemoState } from '../lib/demoData';
import { fetchServerState } from '../lib/storage';
import { inferAccountPretax, mergeSimpleFinPayload } from '../lib/simplefin';
import {
  clearCachedGitHubShas,
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_PATH_PREFIX,
  DEFAULT_GITHUB_REPO,
  extractGitHubConfigFromUrl,
  loadGitHubConfig,
  pullGitHubJson,
  pushGitHubUserState,
  triggerGitHubRefreshWorkflow,
  WORKFLOW_GITHUB_REPO,
} from '../lib/githubClient';
import { createGitHubStore } from '../../scripts/githubStore';
import { buildKingCountyWhereClause, lookupKingCountyProperty } from '../lib/property';
import {
  applyOwnerCategoryBudgets,
  clearCategoryOverrides,
  composeAppState,
  extractSyncedState,
  extractSyncedStates,
  extractUserState,
  getOwnerProjectionConfig,
  getOwnerTaxConfig,
  mergeSyncedStates,
  normalizeOwners,
  replayCategorization,
  rerunAutoCategorization,
  resolveDefaultOwnerName,
  resolveSyncedOwners,
  slugifyOwner,
  splitSyncedState,
  syncedFileForOwner,
} from '../lib/stateSplit';
import {
  buildSimpleFinAccountsRequest,
  computeSimpleFinStartDate,
  decodeSetupToken,
  mergePersistedSyncedStates,
  mergeSimpleFinIntoSyncedState,
  resolvePersistedDefaultOwnerName,
  resolvePersistedOwners,
  runSimpleFinSyncOnState,
  splitPersistedSyncedState,
  syncedFileForOwner as scriptSyncedFileForOwner,
  validateHttpsUrl,
  type PersistedSyncedState,
} from '../../scripts/sync';
import { mergeConflictingStates, type RevisionedAppState } from '../../scripts/merge';

function makeTx(
  id: string,
  amount: number,
  categoryId: string,
  merchant: string,
  date = '2026-01-05',
  timestamp = 1
): Transaction {
  return {
    id,
    accountId: 'acc',
    accountName: 'Checking',
    date,
    timestamp,
    amount,
    description: merchant,
    payee: '',
    merchant,
    pending: false,
    categoryId,
  };
}

function makeValuation(
  fetchedAt: number,
  totalValue: number,
  pin = '1234567890'
): PropertyValuation {
  return {
    pin,
    address: '123 MAIN ST',
    city: 'SEATTLE',
    zip: '98101',
    landValue: totalValue * 0.6,
    improvementValue: totalValue * 0.4,
    totalValue,
    propertyUse: 'SFR',
    lotSqFt: 5000,
    fetchedAt,
  };
}

describe('SimpleFIN proxy helpers', () => {
  it('decodes valid Base64 Setup Token to HTTPS claim URL', () => {
    const claimUrl = 'https://bridge.simplefin.org/simplefin/claim/abc123';
    const token = Buffer.from(claimUrl, 'utf-8').toString('base64');
    expect(decodeSetupToken(token)).toBe(claimUrl);
  });

  it('rejects non-HTTPS or localhost URLs', () => {
    expect(() => validateHttpsUrl('http://bridge.simplefin.org/simplefin')).toThrow();
    expect(() => validateHttpsUrl('https://localhost:3000/simplefin')).toThrow();
    expect(() => validateHttpsUrl('https://127.0.0.1/simplefin')).toThrow();
  });

  it('builds Basic Auth header and /accounts URL from Access URL', () => {
    const req = buildSimpleFinAccountsRequest(
      'https://myuser:mypass@bridge.simplefin.org/simplefin',
      { startDate: 1700000000, pending: true }
    );
    expect(req.url).toBe(
      'https://bridge.simplefin.org/simplefin/accounts?version=2&start-date=1700000000&pending=1'
    );
    expect(req.headers.Authorization).toBe(
      `Basic ${Buffer.from('myuser:mypass').toString('base64')}`
    );
  });

  it('requests just under the SimpleFIN 90-day cap to avoid capping warnings', () => {
    const now = Date.parse('2026-12-11T08:00:00Z');
    const nowSeconds = Math.floor(now / 1000);

    const defaultSpan = nowSeconds - computeSimpleFinStartDate(90, now);
    // Start is aligned to UTC midnight 88 days ago (now is 08:00Z), so the
    // span is 88d8h: safely under 90 days even if SimpleFIN floors the
    // start-date to a calendar day in any timezone.
    expect(defaultSpan).toBeGreaterThan(88 * 86400);
    expect(defaultSpan).toBeLessThan(89 * 86400);
    expect(computeSimpleFinStartDate(90, now)).toBe(
      Math.floor(Date.parse('2026-12-11T00:00:00Z') / 1000) - 88 * 86400
    );

    // An over-limit configuration is clamped so SimpleFIN never replies with
    // "Requested date range exceeds limit of 90 days and was capped."
    const overLimitSpan = nowSeconds - computeSimpleFinStartDate(365, now);
    expect(overLimitSpan).toBeLessThan(89 * 86400);
  });
});

describe('King County Assessor lookup query builder', () => {
  it('matches 10-digit PINs with or without dashes', () => {
    expect(buildKingCountyWhereClause('1985200495')).toBe("PIN = '1985200495'");
    expect(buildKingCountyWhereClause('198520-0495')).toBe("PIN = '1985200495'");
  });

  it('normalizes full street addresses and extracts King County ZIP', () => {
    expect(buildKingCountyWhereClause('400 Broad Street, Seattle, WA 98109')).toBe(
      "UPPER(ADDR_FULL) LIKE '%400 BROAD ST%' AND ZIP5 = '98109'"
    );
    expect(buildKingCountyWhereClause("1234 Northeast 55th Avenue")).toBe(
      "UPPER(ADDR_FULL) LIKE '%1234 NE 55TH AVE%'"
    );
  });

  it('sanitizes SQL quotes from input', () => {
    expect(buildKingCountyWhereClause("400' OR '1'='1")).toBe(
      "UPPER(ADDR_FULL) LIKE '%400 OR 1 1%'"
    );
  });
});

describe('Merchant normalization & categorization', () => {
  it('normalizes noisy bank descriptions to clean merchants', () => {
    expect(normalizeMerchant("TRADER JOE'S #142 SAN FRANCISCO CA")).toBe("Trader Joe's");
    expect(normalizeMerchant('AMZN MKTP US*2K819A1')).toBe('Amazon');
    expect(normalizeMerchant('POS DEBIT TST* NOPA BISTRO CA')).toBe('Nopa Bistro');
  });

  it('evaluates rules in order without hidden default or Payment/Stripe fallbacks', () => {
    const customRules = [
      { id: 'u1', pattern: 'amazon', categoryId: 'business_nonfixed', matchField: 'any' as const },
      { id: 'u2', pattern: 'amzn', categoryId: 'shopping', matchField: 'any' as const },
    ];
    expect(
      matchCategory(
        { description: 'AMZN MKTP US', payee: '', merchant: 'Amazon', amount: -89.5 },
        customRules
      )
    ).toBe('business_nonfixed');

    // Empty rules list has no hidden default rules or Payment/Stripe fallbacks
    expect(
      matchCategory({ description: 'TRADER JOE #142', payee: '', merchant: "Trader Joe's", amount: -45 }, [])
    ).toBe('uncategorized');
    expect(
      matchCategory({ description: 'Payment', payee: '', merchant: 'Payment', amount: -100 }, [])
    ).toBe('uncategorized');
    expect(
      matchCategory({ description: 'STRIPE PAYOUT', payee: 'Stripe', merchant: 'Stripe', amount: 100 }, [])
    ).toBe('other_income');
    expect(
      matchCategory({ description: 'STRIPE CHARGE', payee: 'Stripe', merchant: 'Stripe', amount: -50 }, [])
    ).toBe('uncategorized');
  });

  it('matches rules by account, amount direction, exact amount, range, and combined conditions', () => {
    const rules = [
      // Account-only rule (empty pattern)
      { id: 'r_acct', pattern: '', categoryId: 'business_fixed', matchField: 'any' as const, accountId: 'acc_biz' },
      // Keyword + inflow direction
      { id: 'r_stripe_in', pattern: 'stripe', categoryId: 'freelance', matchField: 'any' as const, amountSign: 'inflow' as const },
      // Keyword + outflow direction
      { id: 'r_stripe_out', pattern: 'stripe', categoryId: 'business_nonfixed', matchField: 'any' as const, amountSign: 'outflow' as const },
      // Exact amount (min === max)
      { id: 'r_rent', pattern: '', categoryId: 'housing', matchField: 'any' as const, amountSign: 'outflow' as const, amountMin: 2400, amountMax: 2400 },
      // Amount range with account
      { id: 'r_coffee', pattern: 'cafe', categoryId: 'dining', matchField: 'any' as const, accountId: 'acc_cc', amountMax: 15 },
      // Empty rule with no conditions should never match
      { id: 'r_empty', pattern: '   ', categoryId: 'charity', matchField: 'any' as const },
    ];

    expect(
      matchCategory({ accountId: 'acc_biz', description: 'Random Vendor', payee: '', merchant: 'Random Vendor', amount: -99 }, rules)
    ).toBe('business_fixed');
    expect(
      matchCategory({ accountId: 'acc_personal', description: 'Random Vendor', payee: '', merchant: 'Random Vendor', amount: -99 }, rules)
    ).toBe('uncategorized');

    expect(
      matchCategory({ accountId: 'acc_chk', description: 'STRIPE PAYOUT', payee: 'Stripe', merchant: 'Stripe', amount: 500 }, rules)
    ).toBe('freelance');
    expect(
      matchCategory({ accountId: 'acc_chk', description: 'STRIPE FEE', payee: 'Stripe', merchant: 'Stripe', amount: -25 }, rules)
    ).toBe('business_nonfixed');

    expect(
      matchCategory({ accountId: 'acc_chk', description: 'ACH DEBIT', payee: '', merchant: 'ACH', amount: -2400 }, rules)
    ).toBe('housing');
    expect(
      matchCategory({ accountId: 'acc_chk', description: 'ACH CREDIT', payee: '', merchant: 'ACH', amount: 2400 }, rules)
    ).toBe('other_income');

    expect(
      matchCategory({ accountId: 'acc_cc', description: 'LOCAL CAFE', payee: '', merchant: 'Local Cafe', amount: -12.5 }, rules)
    ).toBe('dining');
    expect(
      matchCategory({ accountId: 'acc_cc', description: 'LOCAL CAFE', payee: '', merchant: 'Local Cafe', amount: -45 }, rules)
    ).toBe('uncategorized');

    // Server sync matcher supports accountId and amount conditions identically
    const payload: SimpleFinPayload = {
      accounts: [
        {
          id: 'acc_biz',
          name: 'Business Card',
          balance: '-500.00',
          transactions: [
            { id: 't1', posted: 1700000000, amount: '-88.00', description: 'OFFICE DEPOT' },
          ],
        },
        {
          id: 'acc_chk',
          name: 'Checking',
          balance: '3000.00',
          transactions: [
            { id: 't2', posted: 1700000000, amount: '-2400.00', description: 'CHECK 1042' },
            { id: 't3', posted: 1700000000, amount: '350.00', description: 'STRIPE TRANSFER' },
          ],
        },
      ],
    };
    const synced = mergeSimpleFinIntoSyncedState(
      { version: 1, demoMode: false, lastSyncedAt: null, syncErrors: [], accounts: [], transactions: [], snapshots: [] },
      payload,
      1700000000000,
      { version: 1, rules }
    );
    expect(synced.transactions.find((t) => t.id === 'acc_biz:t1')?.categoryId).toBe('business_fixed');
    expect(synced.transactions.find((t) => t.id === 'acc_chk:t2')?.categoryId).toBe('housing');
    expect(synced.transactions.find((t) => t.id === 'acc_chk:t3')?.categoryId).toBe('freelance');
  });

  it('identifies transfer transactions including custom transfer categories and splits', () => {
    const catMap = new Map([
      ...DEFAULT_CATEGORIES.map((c) => [c.id, c] as const),
      ['cc_payment', { id: 'cc_payment', name: 'CC Payment', kind: 'transfer' as const, color: '#475569' }],
    ]);

    expect(isTransferTransaction(makeTx('t1', -500, 'transfer', 'Chase Autopay'), catMap)).toBe(true);
    expect(isTransferTransaction(makeTx('t2', -500, 'cc_payment', 'Amex Payment'), catMap)).toBe(true);
    expect(isTransferTransaction(makeTx('t3', -50, 'groceries', 'Trader Joes'), catMap)).toBe(false);
    expect(isTransferTransaction(makeTx('t4', 3000, 'salary', 'Payroll'), catMap)).toBe(false);

    // Split transaction with mixed transfer + expense should NOT be hidden as a pure transfer
    const mixedSplit: Transaction = {
      ...makeTx('t5', -100, 'groceries', 'Costco'),
      splits: [
        { id: 's1', amount: -80, categoryId: 'groceries' },
        { id: 's2', amount: -20, categoryId: 'transfer' },
      ],
    };
    expect(isTransferTransaction(mixedSplit, catMap)).toBe(false);

    // Split transaction where every split is a transfer IS a transfer
    const allTransferSplit: Transaction = {
      ...makeTx('t6', -1000, 'transfer', 'Bank Transfer'),
      splits: [
        { id: 's1', amount: -600, categoryId: 'transfer' },
        { id: 's2', amount: -400, categoryId: 'cc_payment' },
      ],
    };
    expect(isTransferTransaction(allTransferSplit, catMap)).toBe(true);
  });
});

describe('Analytics & Net Worth', () => {
  const demo = createDemoState(new Date(2026, 11, 5));

  it('computes monthly cash flow excluding transfers', () => {
    const cf = computeMonthlyCashFlow(demo.transactions, demo.categories, 12, new Date(2026, 11, 5));
    expect(cf).toHaveLength(12);
    // Every month should have positive salary income and expenses
    expect(cf[0].income).toBeGreaterThan(5000);
    expect(cf[0].spend).toBeGreaterThan(2000);
    expect(cf[0].net).toBeCloseTo(cf[0].income - cf[0].spend, 1);
  });

  it('aggregates expenses by category and by merchant', () => {
    const byCat = aggregateByCategory(demo.transactions, demo.categories, 'expense');
    const byMerch = aggregateByMerchant(demo.transactions, demo.categories, 'expense');
    expect(byCat.length).toBeGreaterThan(5);
    expect(byMerch.length).toBeGreaterThan(10);
    // Transfers must not appear in expense aggregations
    expect(byCat.find((c) => c.categoryId === 'transfer')).toBeUndefined();
    // Totals across categories and merchants should match
    const catSum = byCat.reduce((s, r) => s + r.total, 0);
    const merchSum = byMerch.reduce((s, r) => s + r.total, 0);
    expect(Math.abs(catSum - merchSum)).toBeLessThan(1);
  });

  it('nets refunds into category and merchant spending consistently', () => {
    const transactions: Transaction[] = [
      makeTx('t1', -100, 'shopping', 'Store'), // purchase
      makeTx('t2', 30, 'shopping', 'Store'), // refund on the same expense category
      makeTx('t3', 5000, 'salary', 'Employer'), // income
      makeTx('t4', 2100, 'transfer', 'Chase'), // credit-card payment (transfer)
    ];

    const byCat = aggregateByCategory(transactions, DEFAULT_CATEGORIES, 'expense');
    const byMerch = aggregateByMerchant(transactions, DEFAULT_CATEGORIES, 'expense');

    // Refund reduces spend rather than being ignored
    const shopping = byCat.find((r) => r.categoryId === 'shopping');
    expect(shopping?.total).toBe(70);
    expect(shopping?.count).toBe(2);

    const store = byMerch.find((r) => r.merchant === 'Store');
    expect(store?.total).toBe(70);
    expect(store?.count).toBe(2);

    // Category and merchant spending views agree
    expect(byCat.reduce((s, r) => s + r.total, 0)).toBeCloseTo(
      byMerch.reduce((s, r) => s + r.total, 0),
      2
    );

    // Income and transfer amounts do not appear as spend
    expect(byCat.find((r) => r.categoryId === 'salary')).toBeUndefined();
    expect(byCat.find((r) => r.categoryId === 'transfer')).toBeUndefined();
    expect(byMerch.find((r) => r.merchant === 'Employer')).toBeUndefined();
    expect(byMerch.find((r) => r.merchant === 'Chase')).toBeUndefined();

    // Refunds are not double-counted as income
    const incomeByCat = aggregateByCategory(transactions, DEFAULT_CATEGORIES, 'income');
    const incomeByMerch = aggregateByMerchant(transactions, DEFAULT_CATEGORIES, 'income');
    expect(incomeByCat.find((r) => r.categoryId === 'shopping')).toBeUndefined();
    expect(incomeByCat.find((r) => r.categoryId === 'salary')?.total).toBe(5000);
    expect(incomeByMerch.find((r) => r.merchant === 'Employer')?.total).toBe(5000);
    expect(incomeByMerch.find((r) => r.merchant === 'Store')).toBeUndefined();
  });

  it('excludes business categories from category and merchant aggregations including splits', () => {
    const businessIds = getBusinessCategoryIds(DEFAULT_CATEGORIES);
    expect(businessIds.has('business_fixed')).toBe(true);
    expect(businessIds.has('business_nonfixed')).toBe(true);
    expect(businessIds.has('shopping')).toBe(false);
    expect(isBusinessCategory(DEFAULT_CATEGORIES.find((c) => c.id === 'business_fixed'))).toBe(true);
    expect(isBusinessCategory(DEFAULT_CATEGORIES.find((c) => c.id === 'groceries'))).toBe(false);

    const transactions: Transaction[] = [
      makeTx('t1', -200, 'business_fixed', 'AWS'),
      makeTx('t2', -150, 'business_nonfixed', 'Amazon'),
      makeTx('t3', -80, 'shopping', 'Amazon'),
      {
        ...makeTx('t4', -120, 'uncategorized', 'Costco'),
        splits: [
          { id: 's1', amount: -70, categoryId: 'groceries', memo: 'Personal' },
          { id: 's2', amount: -50, categoryId: 'business_nonfixed', memo: 'Office snacks' },
        ],
      },
    ];

    const byCat = aggregateByCategory(transactions, DEFAULT_CATEGORIES, 'expense', {
      excludeCategoryIds: businessIds,
    });
    const byMerch = aggregateByMerchant(transactions, DEFAULT_CATEGORIES, 'expense', {
      excludeCategoryIds: businessIds,
    });

    expect(byCat.find((r) => r.categoryId === 'business_fixed')).toBeUndefined();
    expect(byCat.find((r) => r.categoryId === 'business_nonfixed')).toBeUndefined();
    expect(byCat.find((r) => r.categoryId === 'shopping')?.total).toBe(80);
    expect(byCat.find((r) => r.categoryId === 'groceries')?.total).toBe(70);
    expect(byCat.reduce((s, r) => s + r.total, 0)).toBe(150);

    expect(byMerch.find((r) => r.merchant === 'AWS')).toBeUndefined();
    expect(byMerch.find((r) => r.merchant === 'Amazon')?.total).toBe(80);
    expect(byMerch.find((r) => r.merchant === 'Amazon')?.primaryCategoryId).toBe('shopping');
    expect(byMerch.find((r) => r.merchant === 'Costco')?.total).toBe(70);
    expect(byMerch.reduce((s, r) => s + r.total, 0)).toBe(150);
  });

  it('computes month multipliers for all breakdown timeframes', () => {
    const refMay = new Date(2026, 4, 15); // May 15, 2026
    const refJan = new Date(2026, 0, 10); // Jan 10, 2026
    const refDec = new Date(2026, 11, 20); // Dec 20, 2026

    expect(getMonthsForTimeframe('this_month', [], refMay)).toBe(1);
    expect(getMonthsForTimeframe('last_month', [], refMay)).toBe(1);
    expect(getMonthsForTimeframe('3m', [], refMay)).toBe(3);
    expect(getMonthsForTimeframe('6m', [], refMay)).toBe(6);
    expect(getMonthsForTimeframe('12m', [], refMay)).toBe(12);

    // YTD reflects inclusive calendar months elapsed in the reference year
    expect(getMonthsForTimeframe('ytd', [], refJan)).toBe(1);
    expect(getMonthsForTimeframe('ytd', [], refMay)).toBe(5);
    expect(getMonthsForTimeframe('ytd', [], refDec)).toBe(12);

    // All Time spans inclusive calendar months from earliest to latest transaction
    expect(getMonthsForTimeframe('all', [], refMay)).toBe(1);
    expect(
      getMonthsForTimeframe('all', [makeTx('t1', -20, 'dining', 'Cafe', '2026-04-02')], refMay)
    ).toBe(1);
    expect(
      getMonthsForTimeframe(
        'all',
        [
          makeTx('t1', -20, 'dining', 'Cafe', '2025-03-10'),
          makeTx('t2', -50, 'groceries', 'Market', '2026-05-01'),
        ],
        refMay
      )
    ).toBe(15);
  });

  it('computes total expense budget scaled by timeframe months', () => {
    const categories = [
      { id: 'housing', name: 'Housing', kind: 'expense' as const, color: '#6366f1', monthlyBudget: 2000 },
      { id: 'dining', name: 'Dining', kind: 'expense' as const, color: '#f97316', monthlyBudget: 350.5 },
      { id: 'uncategorized', name: 'Uncategorized', kind: 'expense' as const, color: '#94a3b8' },
      { id: 'zero', name: 'Zero', kind: 'expense' as const, color: '#000', monthlyBudget: 0 },
      { id: 'neg', name: 'Neg', kind: 'expense' as const, color: '#000', monthlyBudget: -100 },
      { id: 'salary', name: 'Salary', kind: 'income' as const, color: '#10b981', monthlyBudget: 5000 },
      { id: 'transfer', name: 'Transfer', kind: 'transfer' as const, color: '#475569', monthlyBudget: 1000 },
    ];

    expect(computeTotalBudgetForTimeframe(categories, 1)).toBe(2350.5);
    expect(computeTotalBudgetForTimeframe(categories, 3)).toBe(7051.5);
    expect(computeTotalBudgetForTimeframe(categories, 12)).toBe(28206);
    expect(computeTotalBudgetForTimeframe(categories, 0)).toBe(0);
    expect(computeTotalBudgetForTimeframe(categories, -2)).toBe(0);
    expect(computeTotalBudgetForTimeframe([], 6)).toBe(0);
  });

  it('nets refunds in cash flow regardless of transaction order', () => {
    const purchase = makeTx('p1', -100, 'shopping', 'Store', '2026-01-10', 10);
    const refund = makeTx('p2', 30, 'shopping', 'Store', '2026-01-20', 20);
    const referenceDate = new Date(2026, 0, 25);

    const forward = computeMonthlyCashFlow(
      [purchase, refund],
      DEFAULT_CATEGORIES,
      1,
      referenceDate
    );
    const reversed = computeMonthlyCashFlow(
      [refund, purchase],
      DEFAULT_CATEGORIES,
      1,
      referenceDate
    );

    // A later refund must reduce spend even when it is processed first
    expect(forward[0].spend).toBe(70);
    expect(reversed[0].spend).toBe(70);
    expect(forward[0].income).toBe(0);

    // A month with more refunds than purchases reports negative net spend
    const refundOnly = computeMonthlyCashFlow(
      [refund],
      DEFAULT_CATEGORIES,
      1,
      referenceDate
    );
    expect(refundOnly[0].spend).toBe(-30);
    expect(refundOnly[0].net).toBe(30);

    // The shared YTD/summary helper attributes refunds the same way
    expect(summarizeCashFlow([refund, purchase], DEFAULT_CATEGORIES)).toEqual({
      income: 0,
      spend: 70,
      net: -70,
      savingsRate: 0,
    });
  });

  it('computes current net worth and builds historical series from snapshots only', () => {
    const nw = computeCurrentNetWorth(demo.accounts);
    expect(nw.assets).toBeGreaterThan(100000);
    expect(nw.liabilities).toBeGreaterThan(10000);
    expect(nw.netWorth).toBeCloseTo(nw.assets - nw.liabilities, 2);

    const series = buildNetWorthSeries(demo.snapshots, 12, new Date(2026, 11, 5));
    expect(series).toHaveLength(12);
    expect(series.map((s) => s.date)).toEqual(demo.snapshots.map((s) => s.date));
    expect(series.every((s) => s.source === 'sync')).toBe(true);
  });

  it('net worth series is deduplicated, sorted, and limited to the requested months', () => {
    const snap = (
      date: string,
      netWorth: number,
      source: 'sync' | 'manual' = 'sync',
      owner?: string
    ) => ({
      date,
      assets: netWorth,
      liabilities: 0,
      netWorth,
      source,
      ...(owner ? { owner } : {}),
    });

    const series = buildNetWorthSeries(
      [
        snap('2026-11-15', 110),
        snap('2026-10-01', 100),
        snap('2026-11-15', 115, 'manual'), // duplicate date: last entry wins
        snap('2026-08-31', 90), // outside the 3-month window ending Dec 2026
        snap('2026-09-01', 95),
        snap('2026-12-05', 120),
      ],
      3,
      new Date(2026, 11, 5)
    );
    expect(series.map((s) => s.date)).toEqual(['2026-10-01', '2026-11-15', '2026-12-05']);
    expect(series[1].netWorth).toBe(115);
    expect(series[1].source).toBe('manual');

    // No snapshots recorded -> no reconstructed points are invented.
    expect(buildNetWorthSeries([], 12, new Date(2026, 11, 5))).toEqual([]);
  });

  it('net worth series aggregates per-owner snapshots for All and isolates each owner', () => {
    const snap = (
      date: string,
      assets: number,
      liabilities: number,
      investments: number | undefined,
      owner?: string,
      source: 'sync' | 'manual' = 'sync'
    ) => ({
      date,
      assets,
      liabilities,
      netWorth: assets - liabilities,
      ...(investments !== undefined ? { investments } : {}),
      source,
      ...(owner ? { owner } : {}),
    });

    const snapshots = [
      snap('2025-12-15', 999, 0, undefined), // legacy household snapshot
      snap('2026-01-15', 100, 10, 50, 'Howard'),
      snap('2026-01-15', 30, 5, 10, 'Casey'),
      snap('2026-02-15', 120, 10, 60, 'Howard'),
      snap('2026-02-15', 500, 0, undefined, undefined, 'manual'), // manual household wins the date
    ];
    const ref = new Date(2026, 11, 5);

    const all = buildNetWorthSeries(snapshots, 0, ref, 'All');
    expect(all.map((s) => [s.date, s.assets, s.liabilities, s.netWorth])).toEqual([
      ['2025-12-15', 999, 0, 999],
      ['2026-01-15', 130, 15, 115],
      ['2026-02-15', 500, 0, 500],
    ]);
    expect(all[1].investments).toBe(60);
    expect(all[1].owner).toBeUndefined();

    const howard = buildNetWorthSeries(snapshots, 0, ref, 'Howard');
    expect(howard.map((s) => [s.date, s.netWorth])).toEqual([
      ['2026-01-15', 90],
      ['2026-02-15', 110],
    ]);

    const casey = buildNetWorthSeries(snapshots, 0, ref, 'Casey');
    expect(casey.map((s) => [s.date, s.netWorth])).toEqual([['2026-01-15', 25]]);

    // All Time (monthsCount 0) keeps everything; a positive window still filters.
    expect(buildNetWorthSeries(snapshots, 2, new Date(2026, 1, 20), 'All').map((s) => s.date)).toEqual([
      '2026-01-15',
      '2026-02-15',
    ]);
  });

  it('computes Modified Dietz contribution-adjusted YTD investment return', () => {
    const accounts = [
      {
        id: 'inv_1',
        name: 'Brokerage',
        institution: 'Vanguard',
        currency: 'USD',
        balance: 130000,
        balanceDate: 1796500000,
        type: 'investment' as const,
      },
    ];
    // Start = $100,000, Contributions = $20,000, End = $130,000
    // Market gain = $10,000; Modified Dietz avg capital = 100,000 + 0.5*20,000 = 110,000
    // Return = 10,000 / 110,000 = 9.09%
    const res = computeInvestmentYtdPerformance(
      accounts,
      [],
      [],
      [{ date: '2026-01-02', close: 6850, pctReturn: 0 }, { date: '2026-12-04', close: 7300, pctReturn: 6.57 }],
      100000,
      20000,
      new Date(2026, 11, 6)
    );
    expect(res.ytdGainDollar).toBe(10000);
    expect(res.netContributions).toBe(20000);
    expect(res.ytdReturnPct).toBeCloseTo(9.09, 2);
  });
});

describe('Federal Tax Estimator', () => {
  it('calculates 2026 Single federal tax accurately', () => {
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);
    const est = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 100000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 0,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
        taxCredits: 0,
        withholdingAndPaid: 10000,
      },
      emptyYtd
    );

    // 2026 Single Standard Deduction = 16,100 -> Taxable = 83,900
    // 10% on 12,400 = 1,240
    // 12% on (50,400 - 12,400 = 38,000) = 4,560
    // 22% on (83,900 - 50,400 = 33,500) = 7,370
    // Total = 13,170
    expect(est.taxableIncome).toBe(83900);
    expect(est.ordinaryIncomeTax).toBeCloseTo(13170, 2);
    expect(est.marginalRate).toBe(0.22);
    expect(est.balanceDue).toBeCloseTo(3170, 2);
  });

  it('counts both Business and Business Goods toward business deductions', () => {
    const txs = [
      {
        id: 'biz-inc',
        accountId: 'acc1',
        accountName: 'Bus Checking',
        date: '2026-03-01',
        timestamp: 1772323200,
        amount: 20000,
        description: 'Client Payment',
        payee: 'Client',
        merchant: 'Client',
        pending: false,
        categoryId: 'freelance',
      },
      {
        id: 'biz-fix',
        accountId: 'acc1',
        accountName: 'Bus Checking',
        date: '2026-03-02',
        timestamp: 1772409600,
        amount: -2500,
        description: 'Acme Office Suites',
        payee: 'Acme Office Suites',
        merchant: 'Acme Office Suites',
        pending: false,
        categoryId: 'business_fixed',
      },
      {
        id: 'biz-nonfix',
        accountId: 'acc1',
        accountName: 'Bus Checking',
        date: '2026-03-05',
        timestamp: 1772668800,
        amount: -350,
        description: 'Costco Office Supplies',
        payee: 'Costco',
        merchant: 'Costco',
        pending: false,
        categoryId: 'business_nonfixed',
      },
    ];

    const ytd = extractYtdTaxMetrics(txs, DEFAULT_CATEGORIES, 2026);
    expect(ytd.freelanceIncome).toBe(20000);
    expect(ytd.businessExpenses).toBe(2850);

    const est = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: true,
        annualizeYtd: false,
      },
      ytd
    );
    expect(est.businessExpenses).toBe(2850);
    expect(est.selfEmploymentNet).toBe(17150);
  });

  it('exempts dividends and interest from pre-tax accounts in extractYtdTaxMetrics', () => {
    const accounts: Account[] = [
      {
        id: 'acc_taxable',
        name: 'Individual Brokerage',
        institution: 'Vanguard',
        currency: 'USD',
        balance: 100000,
        balanceDate: 1770000000,
        type: 'investment',
      },
      {
        id: 'acc_401k',
        name: 'Fidelity 401(k)',
        institution: 'Fidelity',
        currency: 'USD',
        balance: 250000,
        balanceDate: 1770000000,
        type: 'investment',
        pretax: true,
      },
    ];

    const txs: Transaction[] = [
      {
        id: 'div-taxable',
        accountId: 'acc_taxable',
        accountName: 'Individual Brokerage',
        date: '2026-03-25',
        timestamp: 1774396800,
        amount: 450,
        description: 'VANGUARD VTI DIVIDEND REINVEST',
        payee: 'Vanguard',
        merchant: 'Vanguard',
        pending: false,
        categoryId: 'investment_inc',
      },
      {
        id: 'int-taxable',
        accountId: 'acc_taxable',
        accountName: 'Individual Brokerage',
        date: '2026-03-28',
        timestamp: 1774656000,
        amount: 120,
        description: 'VMFXX INTEREST EARNED',
        payee: 'Vanguard',
        merchant: 'Vanguard',
        pending: false,
        categoryId: 'investment_inc',
      },
      {
        id: 'div-401k',
        accountId: 'acc_401k',
        accountName: 'Fidelity 401(k)',
        date: '2026-03-25',
        timestamp: 1774396800,
        amount: 1800,
        description: 'FXAIX DIVIDEND REINVEST',
        payee: 'Fidelity',
        merchant: 'Fidelity',
        pending: false,
        categoryId: 'investment_inc',
      },
      {
        id: 'int-401k',
        accountId: 'acc_401k',
        accountName: 'Fidelity 401(k)',
        date: '2026-03-28',
        timestamp: 1774656000,
        amount: 85,
        description: 'MONEY MARKET INTEREST',
        payee: 'Fidelity',
        merchant: 'Fidelity',
        pending: false,
        categoryId: 'investment_inc',
      },
    ];

    const ytd = extractYtdTaxMetrics(txs, DEFAULT_CATEGORIES, 2026, accounts);
    expect(ytd.qualifiedDividends).toBe(450);
    expect(ytd.investmentIncome).toBe(120);
    expect(ytd.exemptInvestmentIncome).toBe(1885);

    const est = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: true,
        annualizeYtd: false,
      },
      ytd
    );
    expect(est.qualifiedDividends).toBe(450);
    expect(est.investmentIncome).toBe(120);
  });

  it('infers pretax flag from account names and preserves explicit user overrides across state split/compose', () => {
    expect(inferAccountPretax({ name: 'Fidelity 401(k)' })).toBe(true);
    expect(inferAccountPretax({ name: 'Vanguard Rollover IRA' })).toBe(true);
    expect(inferAccountPretax({ name: 'Roth IRA' })).toBe(true);
    expect(inferAccountPretax({ name: 'Lively HSA' })).toBe(true);
    expect(inferAccountPretax({ name: '529 College Savings' })).toBe(true);
    expect(inferAccountPretax({ name: 'Individual Brokerage' })).toBe(false);
    expect(inferAccountPretax({ name: 'Everyday Checking' })).toBe(false);

    const demo = createDemoState(new Date(2026, 5, 15));
    const brokerageId = demo.accounts.find((a) => a.type === 'investment')!.id;
    const iraAcc: Account = {
      id: 'sf_ira_99',
      name: 'Vanguard Traditional IRA',
      institution: 'Vanguard',
      currency: 'USD',
      balance: 85000,
      balanceDate: 1770000000,
      type: 'investment',
    };

    // Auto-infers pretax on IRA when no override is set
    const synced = extractSyncedState({ ...demo, accounts: [...demo.accounts, iraAcc] });
    const baseUser = extractUserState(demo);
    const composedAuto = composeAppState(synced, baseUser);
    expect(composedAuto.accounts.find((a) => a.id === 'sf_ira_99')?.pretax).toBe(true);
    expect(composedAuto.accounts.find((a) => a.id === brokerageId)?.pretax).toBeUndefined();

    // Explicit user overrides: mark brokerage as pretax: true and override IRA to pretax: false
    const editedState = {
      ...composedAuto,
      accounts: composedAuto.accounts.map((a) => {
        if (a.id === brokerageId) return { ...a, pretax: true };
        if (a.id === 'sf_ira_99') return { ...a, pretax: false };
        return a;
      }),
    };
    const editedUser = extractUserState(editedState);
    expect(editedUser.accountOverrides[brokerageId].pretax).toBe(true);
    expect(editedUser.accountOverrides['sf_ira_99'].pretax).toBe(false);

    const recomposed = composeAppState(synced, editedUser);
    expect(recomposed.accounts.find((a) => a.id === brokerageId)?.pretax).toBe(true);
    expect(recomposed.accounts.find((a) => a.id === 'sf_ira_99')?.pretax).toBe(false);
  });

  it('syncs built-in category metadata from DEFAULT_CATEGORIES while preserving budgets and custom categories', () => {
    const synced = syncDefaultCategories([
      { id: 'business_fixed', name: 'Business (Fixed)', kind: 'expense', color: '#000000', monthlyBudget: 1200 },
      { id: 'business_nonfixed', name: 'Business (Non-Fixed)', kind: 'expense', color: '#0891b2', taxTag: 'business_expense' },
      { id: 'cat_custom', name: 'Custom Bucket', kind: 'expense', color: '#123456', monthlyBudget: 300 },
    ]);
    const biz = synced.find((c) => c.id === 'business_fixed');
    expect(biz).toEqual({
      id: 'business_fixed',
      name: 'Business',
      kind: 'expense',
      color: '#0f766e',
      taxTag: 'business_expense',
      monthlyBudget: 1200,
    });
    expect(synced.find((c) => c.id === 'business_nonfixed')?.name).toBe('Business Goods');
    expect(synced.find((c) => c.id === 'cat_custom')).toEqual({
      id: 'cat_custom',
      name: 'Custom Bucket',
      kind: 'expense',
      color: '#123456',
      monthlyBudget: 300,
    });
    // Deleted built-in categories are not re-added
    expect(synced.find((c) => c.id === 'groceries')).toBeUndefined();
    // Already up-to-date list returns the same reference
    expect(syncDefaultCategories(synced)).toBe(synced);
  });

  it('does not include a Taxes category in DEFAULT_CATEGORIES', () => {
    expect(DEFAULT_CATEGORIES.find((c) => c.id === 'taxes_paid')).toBeUndefined();
  });

  it('includes Self-Employment tax and 50% SE deduction for 1099 income', () => {
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);
    const est = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 50000,
        manual1099Income: 20000,
        manualBusinessExpenses: 2000,
        manualInvestmentIncome: 0,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );

    expect(est.selfEmploymentNet).toBe(18000);
    expect(est.selfEmploymentTax).toBeCloseTo(18000 * 0.9235 * 0.153, 2);
    expect(est.halfSeTaxDeduction).toBeCloseTo(est.selfEmploymentTax * 0.5, 2);
  });

  it('applies the 20% QBI deduction (Sec. 199A) and honors the include toggle', () => {
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);
    const base = {
      ...DEFAULT_TAX_CONFIG,
      taxYear: 2026,
      filingStatus: 'single' as const,
      useTrackedIncome: false,
      manualW2Income: 50000,
      manual1099Income: 20000,
      manualBusinessExpenses: 2000,
      manualInvestmentIncome: 0,
      manualQualifiedDividends: 0,
      // Pre-tax 401(k)/health/HSA reduce both AGI and the QBI base.
      preTax401k: 5000,
      preTaxHsa: 1000,
      preTaxHealth: 2000,
      deductionMode: 'standard' as const,
    };

    const est = calculateFederalTax({ ...base, includeQbiDeduction: true }, emptyYtd);
    expect(est.selfEmploymentNet).toBe(18000);
    // QBI = 20% of (net SE profit - half SE tax - pre-tax 401k/HSA/health), below the
    // 20%-of-taxable-income cap
    expect(est.qbiDeduction).toBeCloseTo(
      (18000 - est.halfSeTaxDeduction - 5000 - 1000 - 2000) * 0.2,
      2
    );
    expect(est.taxableIncome).toBeCloseTo(est.agi - est.deductionApplied - est.qbiDeduction, 2);

    const withoutQbi = calculateFederalTax({ ...base, includeQbiDeduction: false }, emptyYtd);
    expect(withoutQbi.qbiDeduction).toBe(0);
    expect(withoutQbi.taxableIncome).toBeCloseTo(est.taxableIncome + est.qbiDeduction, 2);
    expect(withoutQbi.ordinaryIncomeTax).toBeGreaterThan(est.ordinaryIncomeTax);

    // No self-employment income -> no QBI deduction even when enabled
    const w2Only = calculateFederalTax(
      { ...base, manual1099Income: 0, manualBusinessExpenses: 0, includeQbiDeduction: true },
      emptyYtd
    );
    expect(w2Only.qbiDeduction).toBe(0);
  });

  it('phases out QBI above the single threshold and reaches $0 above the range', () => {
    expect(getTaxParamsForYear(2026).params.qbiPhaseoutStart).toEqual({
      single: 201750,
      mfj: 403500,
      mfs: 201750,
      hoh: 201750,
    });
    expect(getTaxParamsForYear(2025).params.qbiPhaseoutStart.single).toBe(197300);

    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);
    const base = {
      ...DEFAULT_TAX_CONFIG,
      taxYear: 2026,
      filingStatus: 'single' as const,
      useTrackedIncome: false,
      manual1099Income: 50000,
      manualBusinessExpenses: 0,
      manualInvestmentIncome: 0,
      manualQualifiedDividends: 0,
      preTax401k: 0,
      preTaxHsa: 0,
      preTaxHealth: 0,
      deductionMode: 'standard' as const,
      includeQbiDeduction: true,
    };

    // 2026 Single phase-out: $201,750-$276,750 (75k width). Taxable-before-QBI
    // of ~$253k lands mid-range, so QBI is reduced but not eliminated.
    const mid = calculateFederalTax({ ...base, manualW2Income: 220000 }, emptyYtd);
    const taxableBeforeQbi = mid.agi - mid.deductionApplied;
    const phaseFactor = 1 - (taxableBeforeQbi - 201750) / 75000;
    const rawQbi = Math.min(
      (mid.selfEmploymentNet - mid.halfSeTaxDeduction) * 0.2,
      taxableBeforeQbi * 0.2
    );
    expect(phaseFactor).toBeGreaterThan(0);
    expect(phaseFactor).toBeLessThan(1);
    expect(mid.qbiDeduction).toBeCloseTo(rawQbi * phaseFactor, 2);
    expect(mid.qbiDeduction).toBeLessThan(rawQbi);

    // Above $276,750 the phase-out is complete
    const above = calculateFederalTax({ ...base, manualW2Income: 300000 }, emptyYtd);
    expect(above.agi - above.deductionApplied).toBeGreaterThan(276750);
    expect(above.qbiDeduction).toBe(0);
  });

  it('applies stacked 0%/15%/20% Qualified Dividend brackets and 3.8% NIIT', () => {
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);
    // Single, 2026: W-2 = 220,000, Qualified Dividends = 20,000, Standard Deduction = 16,100
    // AGI = 240,000 -> NIIT threshold = 200,000 -> NIIT = 3.8% * min(20,000, 40,000) = 760
    // Ordinary taxable = 203,900; Qualified divs stacked from 203,900..223,900 -> all in 15% bracket -> 3,000
    const est = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 220000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 20000,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );

    expect(est.qualifiedDividends).toBe(20000);
    expect(est.qualifiedDividendTax).toBeCloseTo(3000, 2);
    expect(est.niitTax).toBeCloseTo(760, 2);

    // Low-income case: 0% qualified dividend bracket (Single 2026 up to $49,450 taxable)
    const lowEst = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 40000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 10000,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );
    // AGI = 50,000 -> Taxable = 33,900 (< 49,450) -> 0% tax on qualified dividends, $0 NIIT
    expect(lowEst.qualifiedDividendTax).toBe(0);
    expect(lowEst.niitTax).toBe(0);
  });

  it('loads 2025, 2026, and 2027 tax parameters from JSON and computes 2027 accurately', () => {
    expect(AVAILABLE_TAX_YEARS).toEqual(expect.arrayContaining([2025, 2026, 2027]));
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2027);
    const est2027 = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2027,
        filingStatus: 'mfj',
        useTrackedIncome: false,
        manualW2Income: 200000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 0,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );
    // 2027 MFJ standard deduction = $33,200 -> Taxable = $166,800
    expect(est2027.standardDeduction).toBe(33200);
    expect(est2027.taxableIncome).toBe(166800);
    expect(est2027.marginalRate).toBe(0.22);
  });

  it('handles Short-Term & Long-Term Capital Gains and caps net Capital Losses at $3,000', () => {
    const emptyYtd = extractYtdTaxMetrics([], DEFAULT_CATEGORIES, 2026);

    // Gain netting: -$5,000 ST loss + $25,000 LT gain = $20,000 net LTCG (taxed at 15% = $3,000)
    const gainEst = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 100000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 0,
        shortTermCapGains: -5000,
        longTermCapGains: 25000,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );
    expect(gainEst.shortTermCapGains).toBe(0);
    expect(gainEst.longTermCapGains).toBe(20000);
    expect(gainEst.qualifiedDividendTax).toBeCloseTo(3000, 2);

    // Net loss of -$10,000 capped at $3,000 deduction
    const lossEst = calculateFederalTax(
      {
        ...DEFAULT_TAX_CONFIG,
        taxYear: 2026,
        filingStatus: 'single',
        useTrackedIncome: false,
        manualW2Income: 100000,
        manual1099Income: 0,
        manualBusinessExpenses: 0,
        manualInvestmentIncome: 0,
        manualQualifiedDividends: 0,
        shortTermCapGains: -10000,
        longTermCapGains: 0,
        preTax401k: 0,
        preTaxHsa: 0,
        preTaxHealth: 0,
        deductionMode: 'standard',
      },
      emptyYtd
    );
    expect(lossEst.capitalLossDeduction).toBe(3000);
    expect(lossEst.grossIncome).toBe(97000);
  });
});

describe('GitHub Actions refresh & conflict merge', () => {
  it('runs SimpleFIN sync, preserves manual accounts, and computes net worth snapshot', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          accounts: [
            {
              id: 'sf_chk_live',
              name: 'Live Checking',
              currency: 'USD',
              balance: '5200.00',
              org: { name: 'Test Bank' },
              transactions: [
                {
                  id: 'tx_1',
                  posted: Math.floor(Date.now() / 1000),
                  amount: '-62.50',
                  description: "TRADER JOE'S #142",
                },
              ],
            },
          ],
          errors: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;

    const seedState = {
      ...createDemoState(),
      accessUrl: 'https://user:pass@bridge.simplefin.org/simplefin',
      demoMode: false,
      backgroundSyncEnabled: true,
      accounts: [
        {
          id: 'manual_home_1',
          name: 'Primary Residence',
          institution: 'King County Assessor',
          currency: 'USD',
          balance: 850000,
          balanceDate: Math.floor(Date.now() / 1000),
          type: 'real_estate' as const,
          isManual: true,
        },
      ],
      transactions: [],
    };

    const result = await runSimpleFinSyncOnState(seedState, {
      fetchImpl: mockFetch,
      buildRequest: buildSimpleFinAccountsRequest,
      daysBack: 90,
    });

    expect(result.skipped).toBeFalsy();
    expect(result.accountsCount).toBe(2);
    expect(result.transactionsCount).toBe(1);
    expect(result.nextState?.accounts.some((a) => a.id === 'manual_home_1')).toBe(true);
    expect(result.nextState?.transactions[0].categoryId).toBe('groceries');
    const lastSnap = result.nextState?.snapshots[result.nextState.snapshots.length - 1];
    expect(lastSnap?.netWorth).toBe(855200);
    expect(lastSnap?.owner).toBe('Default');
  });

  it('smart-merges stale client edits with newer GitHub Actions syncs', () => {
    const initial = createDemoState() as unknown as RevisionedAppState;
    const firstTx = initial.transactions[0];

    const serverUpdated: RevisionedAppState = {
      ...initial,
      revision: 2,
      lastSyncedAt: Date.now() + 10000,
      taxConfigs: {
        Howard: { ...DEFAULT_TAX_CONFIG, filingStatus: 'mfj' },
      },
      categoryBudgets: {
        Howard: { housing: 1111 },
      },
      transactions: [
        {
          id: 'overnight_tx_999',
          accountId: initial.accounts[0].id,
          accountName: initial.accounts[0].name,
          date: '2026-12-06',
          timestamp: Math.floor(Date.now() / 1000) + 10,
          amount: -42.0,
          description: 'OVERNIGHT COFFEE',
          payee: '',
          merchant: 'Overnight Coffee',
          pending: false,
          categoryId: 'dining',
        },
        ...initial.transactions,
      ],
    };

    const staleClient: RevisionedAppState = {
      ...initial,
      revision: 1,
      rules: [
        { id: 'r_client', pattern: 'acme', categoryId: 'business_fixed', matchField: 'any' },
      ],
      taxConfigs: {
        Casey: { ...DEFAULT_TAX_CONFIG, filingStatus: 'single' },
      },
      categoryBudgets: {
        Casey: { housing: 2222 },
      },
      transactions: initial.transactions.map((t) =>
        t.id === firstTx.id ? { ...t, categoryId: 'travel', manualCategory: true } : t
      ),
    };

    const merged = mergeConflictingStates(serverUpdated, staleClient);
    expect(merged.transactions.some((t) => t.id === 'overnight_tx_999')).toBe(true);
    const mergedFirst = merged.transactions.find((t) => t.id === firstTx.id);
    expect(mergedFirst?.categoryId).toBe('travel');
    expect(mergedFirst?.manualCategory).toBe(true);
    expect(merged.rules.some((r) => r.pattern === 'acme')).toBe(true);
    // Per-owner config from both sides survives the merge
    expect(merged.taxConfigs?.Howard.filingStatus).toBe('mfj');
    expect(merged.taxConfigs?.Casey.filingStatus).toBe('single');
    expect(merged.categoryBudgets?.Howard.housing).toBe(1111);
    expect(merged.categoryBudgets?.Casey.housing).toBe(2222);
  });

  it('extracts GitHub token from query or hash URL and strips it cleanly', () => {
    const fromQuery = extractGitHubConfigFromUrl('?token=ghp_abc123&foo=bar', '#/networth?owner=Casey');
    expect(fromQuery.found).toBe(true);
    expect(fromQuery.token).toBe('ghp_abc123');
    expect(fromQuery.cleanedSearch).toBe('?foo=bar');
    expect(fromQuery.cleanedHash).toBe('#/networth?owner=Casey');

    const fromHashQuery = extractGitHubConfigFromUrl('', '#/transactions?owner=Casey&token=github_pat_xyz&branch=data');
    expect(fromHashQuery.found).toBe(true);
    expect(fromHashQuery.token).toBe('github_pat_xyz');
    expect(fromHashQuery.branch).toBe('data');
    expect(fromHashQuery.cleanedHash).toBe('#/transactions?owner=Casey');

    const fromBareHash = extractGitHubConfigFromUrl('', '#token=github_pat_bare');
    expect(fromBareHash.found).toBe(true);
    expect(fromBareHash.token).toBe('github_pat_bare');
    expect(fromBareHash.cleanedHash).toBe('');
  });
});

describe('Split (per-owner synced files + user.json)', () => {
  it('migrates legacy state into SyncedState + UserState and replays manual categoryOverrides', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const tx0 = demo.transactions[0];
    const tx1 = demo.transactions[1];
    const legacy = {
      ...demo,
      demoMode: false,
      owners: ['Casey'],
      accounts: [
        ...demo.accounts.map((a, idx) =>
          idx === 0 ? { ...a, owner: 'Casey', type: 'savings' as const } : a
        ),
        {
          id: 'manual_home_1',
          name: 'Primary Residence',
          institution: 'Manual',
          currency: 'USD',
          balance: 750000,
          balanceDate: 1700000000,
          type: 'real_estate' as const,
          owner: 'Howard',
          isManual: true,
        },
      ],
      rules: [
        { id: 'r1', pattern: tx1.merchant, categoryId: 'business_fixed', matchField: 'merchant' as const },
      ],
      transactions: demo.transactions.map((t) =>
        t.id === tx0.id ? { ...t, categoryId: 'charity', manualCategory: true } : t
      ),
      snapshots: [
        ...demo.snapshots,
        { date: '2025-01-01', assets: 100000, liabilities: 0, netWorth: 100000, source: 'manual' as const },
      ],
    };

    const synced = extractSyncedState(legacy);
    const user = extractUserState(legacy);

    // Synced state should not contain manual accounts, manual snapshots, or inline manualCategory flags
    expect(synced.accounts.some((a) => a.isManual)).toBe(false);
    expect(synced.snapshots.some((s) => s.source === 'manual')).toBe(false);
    expect(synced.transactions.some((t) => t.manualCategory)).toBe(false);

    // user.json should capture categoryOverrides, accountOverrides, manualAccounts, manualSnapshots
    expect(user.categoryOverrides[tx0.id]).toBe('charity');
    expect(user.accountOverrides[demo.accounts[0].id]).toEqual({ type: 'savings', owner: 'Casey' });
    expect(user.manualAccounts.map((a) => a.id)).toEqual(['manual_home_1']);
    expect(user.manualSnapshots.map((s) => s.date)).toEqual(['2025-01-01']);

    // Replaying user.json over the synced state restores everything deterministically
    const composed = composeAppState(synced, user);
    const replayedTx0 = composed.transactions.find((t) => t.id === tx0.id);
    const replayedTx1 = composed.transactions.find((t) => t.id === tx1.id);
    expect(replayedTx0?.categoryId).toBe('charity');
    expect(replayedTx0?.manualCategory).toBe(true);
    expect(replayedTx1?.categoryId).toBe('business_fixed');
    expect(replayedTx1?.manualCategory).toBeUndefined();

    const firstAcc = composed.accounts.find((a) => a.id === demo.accounts[0].id);
    expect(firstAcc?.owner).toBe('Casey');
    expect(firstAcc?.type).toBe('savings');
    expect(composed.accounts.some((a) => a.id === 'manual_home_1')).toBe(true);
    expect(composed.snapshots.some((s) => s.date === '2025-01-01' && s.source === 'manual')).toBe(true);
  });

  it('splits tax and category budget config per owner', () => {
    const demo = createDemoState();
    const housingShared = demo.categories.find((c) => c.id === 'housing')?.monthlyBudget;
    const groceriesShared = demo.categories.find((c) => c.id === 'groceries')?.monthlyBudget;
    const categoryBudgets = {
      Howard: { housing: 3000, groceries: null },
      Casey: { housing: 1800 },
    };

    const howardCats = applyOwnerCategoryBudgets(demo.categories, categoryBudgets, 'Howard');
    expect(howardCats.find((c) => c.id === 'housing')?.monthlyBudget).toBe(3000);
    // null explicitly clears the inherited shared budget
    expect(howardCats.find((c) => c.id === 'groceries')?.monthlyBudget).toBeUndefined();

    const caseyCats = applyOwnerCategoryBudgets(demo.categories, categoryBudgets, 'Casey');
    expect(caseyCats.find((c) => c.id === 'housing')?.monthlyBudget).toBe(1800);
    // Untouched categories fall back to the shared budget
    expect(caseyCats.find((c) => c.id === 'groceries')?.monthlyBudget).toBe(groceriesShared);

    // "All" keeps the shared defaults
    const allCats = applyOwnerCategoryBudgets(demo.categories, categoryBudgets, 'All');
    expect(allCats.find((c) => c.id === 'housing')?.monthlyBudget).toBe(housingShared);

    const taxConfigs = {
      Howard: { ...DEFAULT_TAX_CONFIG, filingStatus: 'mfj' as const },
      Casey: { ...DEFAULT_TAX_CONFIG, filingStatus: 'single' as const },
    };
    expect(
      getOwnerTaxConfig({ taxConfig: DEFAULT_TAX_CONFIG, taxConfigs }, 'Howard').filingStatus
    ).toBe('mfj');
    expect(
      getOwnerTaxConfig({ taxConfig: DEFAULT_TAX_CONFIG, taxConfigs }, 'Casey').filingStatus
    ).toBe('single');
    // New owners and the All view fall back to the shared config
    expect(getOwnerTaxConfig({ taxConfig: DEFAULT_TAX_CONFIG, taxConfigs }, 'Alex')).toBe(
      DEFAULT_TAX_CONFIG
    );
    expect(getOwnerTaxConfig({ taxConfig: DEFAULT_TAX_CONFIG, taxConfigs }, 'All')).toBe(
      DEFAULT_TAX_CONFIG
    );

    // Round-trip through user.json preserves the per-owner maps
    const user = extractUserState({ ...demo, taxConfigs, categoryBudgets });
    expect(user.taxConfigs?.Howard.filingStatus).toBe('mfj');
    expect(user.categoryBudgets?.Howard.housing).toBe(3000);
    const composed = composeAppState(extractSyncedState(demo), user);
    expect(composed.taxConfigs?.Casey.filingStatus).toBe('single');
    expect(composed.categoryBudgets?.Casey.housing).toBe(1800);
  });

  it('round-trips Future Net Worth projection config through user.json per owner', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const shared = {
      birthYear: 1986,
      retirementAge: 65,
      socialSecurityStartAge: 67,
      planToAge: 100,
      annualIncome: 120000,
      annualExpenses: 80000,
      annualSocialSecurity: 36000,
      expectedReturnPct: 7,
      inflationPct: 3,
    };
    const casey = { ...shared, birthYear: 1988, annualIncome: 60000, expectedReturnPct: 5 };

    const user = extractUserState({ ...demo, projectionConfig: shared, projectionConfigs: { Casey: casey } });
    expect(user.projectionConfig).toEqual(shared);
    expect(user.projectionConfigs?.Casey).toEqual(casey);
    // Projection config is user-authored: it must not leak into the synced state.
    expect(extractSyncedState(demo)).not.toHaveProperty('projectionConfig');

    const composed = composeAppState(extractSyncedState(demo), user);
    expect(composed.projectionConfig).toEqual(shared);
    expect(composed.projectionConfigs?.Casey).toEqual(casey);
    expect(getOwnerProjectionConfig(composed, 'Casey')).toEqual(casey);
    expect(getOwnerProjectionConfig(composed, 'Howard')).toEqual(shared);
    expect(getOwnerProjectionConfig(composed, 'All')).toEqual(shared);
    expect(getOwnerProjectionConfig({ projectionConfig: shared }, 'Alex')).toEqual(shared);
    expect(getOwnerProjectionConfig({}, 'Howard')).toBeUndefined();
  });

  it('replayCategorization clears manualCategory when an override is removed', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const tx = { ...demo.transactions[0], categoryId: 'charity', manualCategory: true };
    const replayed = replayCategorization([tx], [], {});
    expect(replayed[0].manualCategory).toBeUndefined();
    expect(replayed[0].categoryId).toBe(matchCategory(tx, []));
  });

  it('clearCategoryOverrides deletes targeted overrides across posted and pending without touching other transactions', () => {
    const rules = [
      { id: 'r_starbucks', pattern: 'starbucks', categoryId: 'dining', matchField: 'any' as const },
    ];
    const transactions = [
      // Targeted override that differs from matching rule -> reverts to dining
      { ...makeTx('t_override_rule', -6, 'shopping', 'STARBUCKS'), manualCategory: true },
      // Targeted override with no matching rule -> reverts to uncategorized
      { ...makeTx('t_override_none', -42, 'travel', 'Corner Shop'), manualCategory: true },
      // Targeted override matching the rule category -> stays dining but clears manualCategory
      { ...makeTx('t_override_same', -5, 'dining', 'STARBUCKS'), manualCategory: true },
      // Untargeted override -> preserved as-is
      { ...makeTx('t_keep_override', -7, 'groceries', 'STARBUCKS'), manualCategory: true },
      // Untargeted non-override whose category doesn't match the new rule -> untouched
      makeTx('t_untouched', -8, 'uncategorized', 'STARBUCKS'),
    ];
    const pendingTransactions = [
      { ...makeTx('t_pending_override', -9, 'charity', 'STARBUCKS'), pending: true, manualCategory: true },
    ];

    const result = clearCategoryOverrides(
      {
        transactions,
        pendingTransactions,
        rules,
        categoryOverrides: {
          t_override_rule: 'shopping',
          t_override_none: 'travel',
          t_override_same: 'dining',
          t_keep_override: 'groceries',
          t_pending_override: 'charity',
        },
      },
      ['t_override_rule', 't_override_none', 't_override_same', 't_pending_override']
    );

    expect(result.categoryOverrides).toEqual({ t_keep_override: 'groceries' });

    expect(result.transactions[0].categoryId).toBe('dining');
    expect(result.transactions[0].manualCategory).toBeUndefined();

    expect(result.transactions[1].categoryId).toBe('uncategorized');
    expect(result.transactions[1].manualCategory).toBeUndefined();

    expect(result.transactions[2].categoryId).toBe('dining');
    expect(result.transactions[2].manualCategory).toBeUndefined();

    expect(result.transactions[3]).toBe(transactions[3]);
    expect(result.transactions[3].categoryId).toBe('groceries');
    expect(result.transactions[3].manualCategory).toBe(true);

    expect(result.transactions[4]).toBe(transactions[4]);
    expect(result.transactions[4].categoryId).toBe('uncategorized');

    expect(result.pendingTransactions[0].categoryId).toBe('dining');
    expect(result.pendingTransactions[0].manualCategory).toBeUndefined();
  });

  it('rerunAutoCategorization counts only transactions whose category actually changes', () => {
    const rules = [
      { id: 'r_starbucks', pattern: 'starbucks', categoryId: 'dining', matchField: 'any' as const },
    ];
    const transactions = [
      // Rule matches and category changes -> counted.
      makeTx('t_changed', -6, 'uncategorized', 'STARBUCKS'),
      // Rule matches but category already correct -> not counted.
      makeTx('t_already', -6, 'dining', 'STARBUCKS'),
      // No rule matches and fallback keeps the same category -> not counted.
      makeTx('t_nomatch', -10, 'uncategorized', 'Some Merchant'),
      // Manual override wins over the rule -> not counted, override preserved.
      { ...makeTx('t_manual', -6, 'groceries', 'STARBUCKS'), manualCategory: true },
    ];
    const pendingTransactions = [
      { ...makeTx('t_pending', -6, 'uncategorized', 'STARBUCKS'), pending: true },
    ];

    const result = rerunAutoCategorization({
      transactions,
      pendingTransactions,
      rules,
      categoryOverrides: {},
      transactionSplits: {},
    });

    expect(result.updatedCount).toBe(2);
    expect(result.transactions[0].categoryId).toBe('dining');
    expect(result.transactions[1].categoryId).toBe('dining');
    expect(result.transactions[2].categoryId).toBe('uncategorized');
    expect(result.transactions[3].categoryId).toBe('groceries');
    expect(result.transactions[3].manualCategory).toBe(true);
    expect(result.categoryOverrides).toEqual({ t_manual: 'groceries' });
    expect(result.pendingTransactions[0].categoryId).toBe('dining');

    // Re-running with no rule changes edits nothing (idempotent), so a second
    // click must report 0 rather than recounting the first run's edits.
    const second = rerunAutoCategorization({
      transactions: result.transactions,
      pendingTransactions: result.pendingTransactions,
      rules,
      categoryOverrides: result.categoryOverrides,
      transactionSplits: {},
    });
    expect(second.updatedCount).toBe(0);
  });

  it("rerunAutoCategorization does not count a split transaction's parent-only category change", () => {
    const rules = [
      { id: 'r_starbucks', pattern: 'starbucks', categoryId: 'dining', matchField: 'any' as const },
    ];
    const splits = [
      { id: 'split_1', amount: -12, categoryId: 'dining' },
      { id: 'split_2', amount: -8, categoryId: 'shopping' },
    ];
    const splitTx = {
      ...makeTx('t_split', -20, 'uncategorized', 'STARBUCKS'),
      splits,
    };

    const result = rerunAutoCategorization({
      transactions: [splitTx],
      pendingTransactions: [],
      rules,
      categoryOverrides: {},
      transactionSplits: {},
    });

    // The visible split categories are untouched by rules, so nothing was
    // edited even though replay moves the hidden parent categoryId.
    expect(result.updatedCount).toBe(0);
    expect(result.transactions[0].splits).toEqual(splits);
  });

  it('mergeSimpleFinIntoSyncedState keeps synced state clean while including manual accounts in net worth snapshot', () => {
    const syncedAt = new Date('2026-06-15T12:00:00Z').getTime();
    const nextSynced = mergeSimpleFinIntoSyncedState(
      {
        version: 1,
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [],
        snapshots: [],
      },
      {
        accounts: [
          {
            id: 'acc_chk',
            name: 'Checking',
            currency: 'USD',
            balance: '10000.00',
            org: { name: 'Bank' },
            transactions: [
              {
                id: 'tx_1',
                posted: Math.floor(syncedAt / 1000),
                amount: '-25.00',
                description: 'STARBUCKS #123',
              },
            ],
          },
        ],
      },
      syncedAt,
      {
        version: 1,
        manualAccounts: [
          {
            id: 'manual_house',
            name: 'Home',
            institution: 'Manual',
            currency: 'USD',
            balance: 500000,
            balanceDate: Math.floor(syncedAt / 1000),
            type: 'real_estate',
            isManual: true,
          },
        ],
      }
    );

    // Synced state has only the SimpleFIN account (not the manual house)
    expect(nextSynced.accounts.map((a) => a.id)).toEqual(['acc_chk']);
    // Today's net worth snapshot includes the manual house ($10k + $500k = $510k)
    expect(nextSynced.snapshots[0].assets).toBe(510000);
    expect(nextSynced.snapshots[0].netWorth).toBe(510000);
    expect(nextSynced.snapshots[0].owner).toBe('Default');
    // Raw transaction has no manualCategory flag
    expect(nextSynced.transactions[0].manualCategory).toBeUndefined();
  });

  it('mergeSimpleFinIntoSyncedState records one snapshot per owner using account owner overrides', () => {
    const syncedAt = new Date('2026-06-15T12:00:00Z').getTime();
    const nextSynced = mergeSimpleFinIntoSyncedState(
      {
        version: 1,
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [],
        snapshots: [],
      },
      {
        accounts: [
          {
            id: 'acc_chk',
            name: 'Checking',
            currency: 'USD',
            balance: '10000.00',
            org: { name: 'Bank' },
            transactions: [],
          },
        ],
      },
      syncedAt,
      {
        version: 1,
        owners: ['Casey'],
        accountOverrides: { acc_chk: { owner: 'Casey' } },
        manualAccounts: [
          {
            id: 'manual_house',
            name: 'Home',
            institution: 'Manual',
            currency: 'USD',
            balance: 500000,
            balanceDate: Math.floor(syncedAt / 1000),
            type: 'real_estate',
            isManual: true,
          },
        ],
      }
    );

    expect(nextSynced.snapshots).toHaveLength(2);
    expect(nextSynced.snapshots.find((s) => s.owner === 'Casey')?.netWorth).toBe(10000);
    expect(nextSynced.snapshots.find((s) => s.owner === 'Default')?.netWorth).toBe(500000);

    // The All series sums the per-owner snapshots back to the household total.
    const household = buildNetWorthSeries(nextSynced.snapshots, 0, new Date(syncedAt), 'All');
    expect(household).toHaveLength(1);
    expect(household[0].netWorth).toBe(510000);
  });

  it('filters pending transactions out of synced transactions into a separate list', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const legacyPending: Transaction = {
      ...demo.transactions[0],
      id: 'legacy_pending',
      pending: true,
    };
    const explicitPending: Transaction = {
      ...demo.transactions[0],
      id: 'explicit_pending',
      pending: true,
    };
    const state = {
      ...demo,
      // Legacy shape: a pending entry intermixed in the main list.
      transactions: [...demo.transactions, legacyPending],
      pendingTransactions: [explicitPending],
    };

    const synced = extractSyncedState(state);
    expect(synced.transactions.some((t) => t.pending)).toBe(false);
    expect(synced.transactions.some((t) => t.id === 'legacy_pending')).toBe(false);
    expect(synced.pendingTransactions?.map((t) => t.id).sort()).toEqual([
      'explicit_pending',
      'legacy_pending',
    ]);
    expect(synced.pendingTransactions?.every((t) => t.pending)).toBe(true);

    const composed = composeAppState(synced, extractUserState(state));
    expect(composed.transactions.some((t) => t.pending)).toBe(false);
    expect(composed.pendingTransactions?.map((t) => t.id).sort()).toEqual([
      'explicit_pending',
      'legacy_pending',
    ]);
  });

  it('migrates pending entries intermixed in synced transactions on compose', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const legacyPending: Transaction = {
      ...demo.transactions[0],
      id: 'legacy_pending_2',
      pending: true,
    };
    const legacySynced = {
      ...extractSyncedState(demo),
      transactions: [...demo.transactions, legacyPending],
      pendingTransactions: undefined,
    };
    const composed = composeAppState(legacySynced, extractUserState(demo));
    expect(composed.transactions.some((t) => t.id === 'legacy_pending_2')).toBe(false);
    expect(composed.pendingTransactions?.map((t) => t.id)).toEqual(['legacy_pending_2']);
  });

  it('mergeSimpleFinIntoSyncedState separates pending, moves posted pendings, and prunes stale pendings', () => {
    const syncedAt = new Date('2026-06-15T12:00:00Z').getTime();
    const ts = Math.floor(syncedAt / 1000);
    const prevTx = (id: string, pending: boolean): Transaction => ({
      ...makeTx(id, -10, 'dining', 'Coffee', '2026-06-15', ts),
      accountId: 'acc_chk',
      accountName: 'Checking',
      pending,
    });
    const nextSynced = mergeSimpleFinIntoSyncedState(
      {
        version: 1,
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [
          prevTx('acc_chk:tx_old', false),
          // Legacy: pending intermixed in the main list.
          prevTx('acc_chk:tx_was_pending', true),
        ],
        pendingTransactions: [prevTx('acc_chk:tx_stale', true)],
        snapshots: [],
      },
      {
        accounts: [
          {
            id: 'acc_chk',
            name: 'Checking',
            currency: 'USD',
            balance: '1000.00',
            org: { name: 'Bank' },
            transactions: [
              { id: 'tx_posted', posted: ts, amount: '-20.00', description: 'POSTED SHOP' },
              {
                id: 'tx_pending',
                posted: ts,
                amount: '-5.00',
                description: 'PENDING SHOP',
                pending: true,
              },
              // Previously pending, now posted under the same id.
              { id: 'tx_was_pending', posted: ts, amount: '-10.00', description: 'NOW POSTED' },
            ],
          },
        ],
      },
      syncedAt,
      { version: 1 }
    );

    expect(nextSynced.transactions.map((t) => t.id).sort()).toEqual([
      'acc_chk:tx_old',
      'acc_chk:tx_posted',
      'acc_chk:tx_was_pending',
    ]);
    expect(nextSynced.transactions.every((t) => !t.pending)).toBe(true);
    expect(nextSynced.pendingTransactions?.map((t) => t.id)).toEqual(['acc_chk:tx_pending']);
    expect(nextSynced.pendingTransactions?.every((t) => t.pending)).toBe(true);
  });

  it('client-side mergeSimpleFinPayload also separates pending transactions', () => {
    const prev = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const syncedAt = Date.parse('2026-06-15T12:00:00Z');
    const merged = mergeSimpleFinPayload(
      prev,
      {
        accounts: [
          {
            id: 'sf_cc_04',
            name: 'Sapphire Reserve Visa',
            currency: 'USD',
            balance: '-100.00',
            org: { name: 'Chase' },
            transactions: [
              {
                id: 'new_pending',
                posted: Math.floor(syncedAt / 1000),
                amount: '-7.50',
                description: 'PENDING COFFEE',
                pending: true,
              },
              {
                id: 'new_posted',
                posted: Math.floor(syncedAt / 1000),
                amount: '-12.00',
                description: 'POSTED COFFEE',
              },
            ],
          },
        ],
        errors: [],
        syncedAt,
      },
      ''
    );
    expect(merged.transactions.some((t) => t.pending)).toBe(false);
    expect(merged.transactions.some((t) => t.id === 'sf_cc_04:new_posted')).toBe(true);
    // The demo pending entry for this account is rebuilt from the payload.
    expect(merged.pendingTransactions?.map((t) => t.id)).toEqual(['sf_cc_04:new_pending']);
  });

  it('demo state keeps its pending transaction in the separate list', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    expect(demo.transactions.some((t) => t.pending)).toBe(false);
    expect(demo.pendingTransactions).toHaveLength(1);
    expect(demo.pendingTransactions?.[0].pending).toBe(true);
    expect(demo.pendingTransactions?.[0].merchant).toBe('Blue Bottle Coffee');
  });

  it('overlays daily King County valuations on add-time property defaults', () => {
    const base = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const addedAt = Date.parse('2026-01-10T00:00:00Z');
    const dailyFetchedAt = Date.parse('2026-06-15T08:00:00Z');
    const property: Account = {
      id: 'manual_prop_1',
      name: '123 Main St',
      institution: 'King County Assessor',
      currency: 'USD',
      balance: 500000,
      balanceDate: Math.floor(addedAt / 1000),
      type: 'real_estate',
      isManual: true,
      propertyMeta: {
        address: '123 MAIN ST',
        pin: '1234567890',
        landValue: 300000,
        improvementValue: 200000,
        source: 'king_county',
        lastAssessedAt: addedAt,
      },
    };
    const state = { ...base, accounts: [property], transactions: [], snapshots: [] };
    const user = extractUserState(state);
    const synced = {
      ...extractSyncedState(state),
      propertyValues: { manual_prop_1: makeValuation(dailyFetchedAt, 600000) },
    };

    const composed = composeAppState(synced, user);
    const acc = composed.accounts.find((a) => a.id === 'manual_prop_1');
    expect(acc?.balance).toBe(600000);
    expect(acc?.propertyMeta?.landValue).toBe(360000);
    expect(acc?.propertyMeta?.improvementValue).toBe(240000);
    expect(acc?.propertyMeta?.lastAssessedAt).toBe(dailyFetchedAt);
    expect(acc?.propertyMeta?.source).toBe('king_county');
  });

  it('keeps manually-managed properties and newer manual refreshes intact', () => {
    const base = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const dailyFetchedAt = Date.parse('2026-06-15T08:00:00Z');
    const newerRefresh = Date.parse('2026-06-15T10:00:00Z');
    const manualProperty: Account = {
      id: 'manual_prop_manual',
      name: 'Manual Home',
      institution: 'Manual',
      currency: 'USD',
      balance: 480000,
      balanceDate: 1,
      type: 'real_estate',
      isManual: true,
      propertyMeta: { address: '1 MAIN ST', source: 'manual' },
    };
    const recentlyRefreshed: Account = {
      id: 'manual_prop_recent',
      name: 'Recent Home',
      institution: 'King County Assessor',
      currency: 'USD',
      balance: 625000,
      balanceDate: Math.floor(newerRefresh / 1000),
      type: 'real_estate',
      isManual: true,
      propertyMeta: {
        address: '2 MAIN ST',
        source: 'king_county',
        lastAssessedAt: newerRefresh,
      },
    };
    const state = {
      ...base,
      accounts: [manualProperty, recentlyRefreshed],
      transactions: [],
      snapshots: [],
    };
    const user = extractUserState(state);
    const synced = {
      ...extractSyncedState(state),
      propertyValues: {
        manual_prop_manual: makeValuation(dailyFetchedAt, 999000, '1111111111'),
        manual_prop_recent: makeValuation(dailyFetchedAt, 610000, '2222222222'),
      },
    };

    const composed = composeAppState(synced, user);
    expect(composed.accounts.find((a) => a.id === 'manual_prop_manual')?.balance).toBe(480000);
    expect(composed.accounts.find((a) => a.id === 'manual_prop_recent')?.balance).toBe(625000);
  });

  it('uses refreshed property values in the net worth snapshot and preserves them', () => {
    const syncedAt = new Date('2026-06-15T12:00:00Z').getTime();
    const valuation = makeValuation(syncedAt - 1000, 750000);
    const nextSynced = mergeSimpleFinIntoSyncedState(
      {
        version: 1,
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [],
        snapshots: [],
        propertyValues: { manual_house: valuation },
      },
      { accounts: [] },
      syncedAt,
      {
        version: 1,
        manualAccounts: [
          {
            id: 'manual_house',
            name: 'Home',
            institution: 'King County Assessor',
            currency: 'USD',
            balance: 500000,
            balanceDate: 1,
            type: 'real_estate',
            isManual: true,
            propertyMeta: {
              address: '123 MAIN ST',
              pin: '1234567890',
              source: 'king_county',
              lastAssessedAt: 1,
            },
          },
        ],
      }
    );

    expect(nextSynced.snapshots[0].assets).toBe(750000);
    expect(nextSynced.snapshots[0].netWorth).toBe(750000);
    expect(nextSynced.snapshots[0].owner).toBe('Default');
    expect(nextSynced.propertyValues?.manual_house.totalValue).toBe(750000);
  });

  it('keeps the newest King County valuation when merging conflicting states', () => {
    const initial = createDemoState() as unknown as RevisionedAppState;
    const server = {
      ...initial,
      propertyValues: { prop_a: makeValuation(200, 500000) },
    };
    const client = {
      ...initial,
      propertyValues: {
        prop_a: makeValuation(300, 550000),
        prop_b: makeValuation(50, 400000, '9999999999'),
      },
    };

    const merged = mergeConflictingStates(server, client);
    expect(merged.propertyValues?.prop_a.totalValue).toBe(550000);
    expect(merged.propertyValues?.prop_a.fetchedAt).toBe(300);
    expect(merged.propertyValues?.prop_b.totalValue).toBe(400000);
  });

  it('parses King County Assessor responses through the shared lookup', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                PIN: '1234567890',
                ADDR_FULL: '123 MAIN ST',
                POSTALCTYNAME: 'SEATTLE',
                ZIP5: '98101',
                APPRLNDVAL: '300000',
                APPR_IMPR: '200000',
                PREUSE_DESC: 'SFR',
                LOTSQFT: '5000',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;

    const results = await lookupKingCountyProperty('1234567890', fetchImpl);
    expect(results).toHaveLength(1);
    expect(results[0].totalValue).toBe(500000);
    expect(results[0].landValue).toBe(300000);
    expect(results[0].improvementValue).toBe(200000);
    expect(results[0].pin).toBe('1234567890');
  });
});

describe('per-owner synced split (synced-<owner>.json, ownership in user.json)', () => {
  const valuation = (totalValue: number): PropertyValuation => ({
    pin: '1234567890',
    address: '1 Main St',
    city: 'Seattle',
    zip: '98101',
    landValue: totalValue / 2,
    improvementValue: totalValue / 2,
    totalValue,
    propertyUse: 'SFR',
    lotSqFt: 5000,
    fetchedAt: 1700000000,
  });

  it('names per-owner synced files by slugified owner', () => {
    expect(syncedFileForOwner('Default')).toBe('synced-default.json');
    expect(syncedFileForOwner('Jamie')).toBe('synced-jamie.json');
    expect(syncedFileForOwner('Alex Smith')).toBe('synced-alex-smith.json');
    // The default user (first resolved owner) always uses the stable
    // synced-default.json filename, whatever its display name is.
    expect(syncedFileForOwner('Howard', ['Howard', 'Alex'])).toBe('synced-default.json');
    expect(syncedFileForOwner('Alex', ['Howard', 'Alex'])).toBe('synced-alex.json');
    expect(slugifyOwner('  Alex   Smith ')).toBe('alex-smith');
    expect(scriptSyncedFileForOwner('Default')).toBe('synced-default.json');
  });

  it('resolves only the default user plus explicit user.json owners (no referenced-owner discovery)', () => {
    expect(resolveSyncedOwners(null)).toEqual(['Default']);
    expect(resolveSyncedOwners({})).toEqual(['Default']);
    expect(resolveSyncedOwners({ owners: ['Alex'] })).toEqual(['Default', 'Alex']);
    expect(resolveSyncedOwners({ owners: ['Default', 'Alex'] })).toEqual(['Default', 'Alex']);
  });

  it('maintains the owners list in user.json via normalizeOwners (trim, dedupe, reserved All)', () => {
    expect(normalizeOwners(undefined)).toEqual([]);
    expect(normalizeOwners(null)).toEqual([]);
    expect(normalizeOwners([' Alex ', 'alex', 'ALL', '', '  ', 'Jamie', 'jamie '])).toEqual([
      'Alex',
      'Jamie',
    ]);
    // Resolution de-duplicates case-insensitively and drops the reserved "All".
    expect(resolveSyncedOwners({ owners: ['Alex', 'alex', 'ALL'] })).toEqual(['Default', 'Alex']);
    expect(resolvePersistedOwners({ owners: ['Alex', 'alex', 'All'] })).toEqual([
      'Default',
      'Alex',
    ]);

    // extractUserState persists the cleaned list to user.json.
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const user = extractUserState({ ...demo, owners: [' Alex ', 'alex', 'All', 'Jamie'] });
    expect(user.owners).toEqual(['Alex', 'Jamie']);
    // And composeAppState surfaces the same list back onto AppState.owners.
    const composed = composeAppState(extractSyncedState(demo), user);
    expect(composed.owners).toEqual(['Alex', 'Jamie']);
    expect(resolveSyncedOwners({ owners: composed.owners })).toEqual([
      'Default',
      'Alex',
      'Jamie',
    ]);
    // No owners configured -> stays undefined in user.json (Default only).
    expect(extractUserState(demo).owners).toBeUndefined();
  });

  it('allows renaming the default user via defaultOwnerName in user.json', () => {
    expect(resolveDefaultOwnerName(null)).toBe('Default');
    expect(resolveDefaultOwnerName({ defaultOwnerName: ' Howard ' })).toBe('Howard');
    expect(resolveDefaultOwnerName({ defaultOwnerName: 'All' })).toBe('Default');
    expect(resolveDefaultOwnerName({ defaultOwnerName: '  ' })).toBe('Default');
    expect(resolveSyncedOwners({ defaultOwnerName: 'Howard', owners: ['Alex'] })).toEqual([
      'Howard',
      'Alex',
    ]);
    expect(
      resolveSyncedOwners({ defaultOwnerName: 'Howard', owners: ['Howard', 'Alex'] })
    ).toEqual(['Howard', 'Alex']);
    expect(resolvePersistedOwners({ defaultOwnerName: 'Howard', owners: ['Alex'] })).toEqual([
      'Howard',
      'Alex',
    ]);
    expect(resolvePersistedDefaultOwnerName({ defaultOwnerName: 'Howard' })).toBe('Howard');
    expect(syncedFileForOwner(resolveDefaultOwnerName({ defaultOwnerName: 'Howard' }))).toBe(
      'synced-howard.json'
    );

    // Persisted through user.json and surfaced back on compose; accounts
    // without an explicit owner take the renamed default.
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const user = extractUserState({ ...demo, defaultOwnerName: 'Howard', owners: ['Alex'] });
    expect(user.defaultOwnerName).toBe('Howard');
    expect(user.accountOverrides[demo.accounts[0].id].owner).toBe('Howard');
    const composed = composeAppState(extractSyncedState(demo), user);
    expect(composed.defaultOwnerName).toBe('Howard');
    expect(composed.accounts.every((a) => a.owner === 'Howard')).toBe(true);

    // Split lands in the renamed default user's file.
    const parts = splitSyncedState(extractSyncedState(demo), user);
    expect(parts.map((p) => p.owner)).toEqual(['Howard', 'Alex']);
    expect(parts[0].state.accounts.map((a) => a.id).sort()).toEqual(
      demo.accounts.map((a) => a.id).sort()
    );
  });

  it('deleting a non-default user removes them from the persisted owners list and their accounts resolve to Default', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const state = {
      ...demo,
      owners: ['Alex'],
      accounts: demo.accounts.map((a, i) => (i === 0 ? { ...a, owner: 'Alex' } : a)),
    };
    // Shape persisted by extractUserState after the user is removed from
    // the owners list (App's delete handler also reassigns live accounts).
    const userAfterDelete = { ...extractUserState(state), owners: [] as string[] };
    expect(userAfterDelete.owners).toEqual([]);
    expect(resolveSyncedOwners(userAfterDelete)).toEqual(['Default']);
    expect(resolvePersistedOwners(userAfterDelete)).toEqual(['Default']);

    const composed = composeAppState(extractSyncedState(state), userAfterDelete);
    expect(composed.accounts.find((a) => a.id === demo.accounts[0].id)?.owner).toBe('Default');
    expect(composed.owners).toEqual([]);
  });

  it('splits synced data per owner, strips account owner, and round-trips through user.json ownership', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const ownersByIndex = ['Casey', 'Howard', 'Alex', 'Casey', 'Howard'];
    const accounts = demo.accounts.map((a, i) => ({ ...a, owner: ownersByIndex[i] }));
    const manualCasey: Account = {
      ...accounts[0],
      id: 'manual_casey_home',
      name: 'Casey Home',
      type: 'real_estate',
      isManual: true,
      owner: 'Casey',
    };
    const manualHoward: Account = {
      ...accounts[1],
      id: 'manual_howard_home',
      name: 'Howard Home',
      type: 'real_estate',
      isManual: true,
      owner: 'Howard',
    };
    const state = {
      ...demo,
      accounts: [...accounts, manualCasey, manualHoward],
      owners: ['Alex'],
      snapshots: [
        ...demo.snapshots,
        { date: '2026-06-01', assets: 10, liabilities: 0, netWorth: 10, source: 'sync' as const, owner: 'Casey' },
        // Legacy household snapshot (no owner) stays with the default owner.
        { date: '2026-05-01', assets: 20, liabilities: 0, netWorth: 20, source: 'sync' as const },
      ],
      propertyValues: {
        manual_casey_home: valuation(100),
        manual_howard_home: valuation(200),
        unknown_manual: valuation(300),
      },
    };

    // Ownership lives in user.json, not in synced accounts.
    expect(extractSyncedState(state).accounts.every((a) => !('owner' in a))).toBe(true);
    expect(extractUserState(state).accountOverrides[accounts[2].id].owner).toBe('Alex');

    const parts = extractSyncedStates(state);
    // Only the default user and the explicitly listed Alex get files; the
    // Casey/Howard references in the account fixture normalize to Default.
    expect(parts.map((p) => p.owner)).toEqual(['Default', 'Alex']);
    const partFor = (owner: string) => parts.find((p) => p.owner === owner)!.state;

    expect(partFor('Default').accounts.map((a) => a.id).sort()).toEqual(
      [accounts[0].id, accounts[1].id, accounts[3].id, accounts[4].id].sort()
    );
    expect(partFor('Alex').accounts.map((a) => a.id)).toEqual([accounts[2].id]);
    for (const part of parts) {
      expect(part.state.accounts.every((a) => !('owner' in a))).toBe(true);
      const ids = new Set(part.state.accounts.map((a) => a.id));
      expect(part.state.transactions.every((t) => ids.has(t.accountId))).toBe(true);
      expect((part.state.pendingTransactions || []).every((t) => ids.has(t.accountId))).toBe(true);
    }
    // Pending demo tx belongs to the credit card (index 3, normalized to Default).
    expect(partFor('Default').pendingTransactions).toHaveLength(1);

    // Snapshot owner fields are preserved even though partitioning normalizes.
    expect(partFor('Default').snapshots.some((s) => s.owner === 'Casey')).toBe(true);
    expect(partFor('Default').snapshots.some((s) => s.owner === undefined)).toBe(true);
    expect(partFor('Default').propertyValues).toEqual({
      manual_casey_home: valuation(100),
      manual_howard_home: valuation(200),
      unknown_manual: valuation(300),
    });
    expect(partFor('Alex').propertyValues).toEqual({});

    // Merge + compose restores owners from user.json overrides, normalized to
    // the resolved owners (Default + explicit Alex).
    const composed = composeAppState(mergeSyncedStates(parts), extractUserState(state));
    accounts.forEach((acc, i) => {
      expect(composed.accounts.find((a) => a.id === acc.id)?.owner).toBe(
        ownersByIndex[i] === 'Alex' ? 'Alex' : 'Default'
      );
    });
    expect(composed.accounts.find((a) => a.id === 'manual_casey_home')?.owner).toBe('Default');
    expect(composed.transactions).toHaveLength(state.transactions.length);
    expect(composed.pendingTransactions).toHaveLength(state.pendingTransactions.length);
    expect(composed.snapshots.some((s) => s.owner === 'Casey')).toBe(true);
    expect(composed.snapshots.some((s) => s.owner === undefined)).toBe(true);
    expect(Object.keys(composed.propertyValues || {}).sort()).toEqual([
      'manual_casey_home',
      'manual_howard_home',
      'unknown_manual',
    ]);
  });

  it('normalizes legacy in-file owners to Default when user.json has no override or explicit owner', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const legacySynced = {
      ...extractSyncedState(demo),
      accounts: demo.accounts.map((a, i) => (i === 0 ? { ...a, owner: 'Casey' } : a)),
    };
    const user = { ...extractUserState(demo), owners: undefined, accountOverrides: {} };
    const composed = composeAppState(legacySynced, user);
    expect(composed.accounts.find((a) => a.id === demo.accounts[0].id)?.owner).toBe('Default');
    expect(composed.accounts.find((a) => a.id === demo.accounts[1].id)?.owner).toBe('Default');
  });

  it('splitSyncedState partitions by explicit owners and normalizes referenced non-owners to Default', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const parts = splitSyncedState(extractSyncedState(demo), {
      owners: [],
      // Casey is not an explicit owner, so this reference is not discovered
      // as a user; the account lands in the Default part.
      accountOverrides: { [demo.accounts[0].id]: { owner: 'Casey' } },
      manualAccounts: [],
    });
    expect(parts.map((p) => p.owner)).toEqual(['Default']);
    const defaults = parts[0].state;
    expect(defaults.accounts.map((a) => a.id)).toContain(demo.accounts[0].id);
    expect(defaults.accounts.map((a) => a.id)).toContain(demo.accounts[1].id);
  });

  it('scripts mirror: splits per owner, strips owner, and merges back with file ownership', () => {
    const tx = (id: string, accountId: string) => ({
      ...makeTx(id, -10, 'dining', 'Coffee', '2026-06-15', 1),
      accountId,
      accountName: 'Account',
      pending: false,
    });
    const baseAccount = {
      name: 'Account',
      institution: 'Bank',
      currency: 'USD',
      balance: 100,
      balanceDate: 1700000000,
      type: 'checking',
    };
    const synced: PersistedSyncedState = {
      version: 1,
      revision: 7,
      demoMode: false,
      lastSyncedAt: 1700000000,
      syncErrors: [],
      accounts: [
        { ...baseAccount, id: 'h1', owner: 'Howard' },
        // Legacy in-file owner, no override in user.json.
        { ...baseAccount, id: 'c1', owner: 'Casey' },
        { ...baseAccount, id: 'a1', owner: 'Alex' },
      ],
      transactions: [tx('t_h', 'h1'), tx('t_c', 'c1')],
      pendingTransactions: [],
      snapshots: [
        { date: '2026-06-01', assets: 1, liabilities: 0, netWorth: 1, source: 'sync', owner: 'Casey' },
        { date: '2026-05-01', assets: 2, liabilities: 0, netWorth: 2, source: 'sync' },
      ],
      propertyValues: { m_casey: valuation(100), mystery: valuation(200) },
    };
    const userHint = {
      version: 1,
      owners: ['Alex'],
      accountOverrides: { h1: { owner: 'Howard' } },
      manualAccounts: [{ ...baseAccount, id: 'm_casey', owner: 'Casey', isManual: true }],
    };

    const parts = splitPersistedSyncedState(synced, userHint);
    const partFor = (owner: string) => parts.find((p) => p.owner === owner)!.state;
    // Howard/Casey are not explicit owners, so h1/c1 normalize to Default;
    // only Alex (explicit in user.json) gets a separate part.
    expect(parts.map((p) => p.owner)).toEqual(['Default', 'Alex']);
    expect(partFor('Default').accounts.map((a) => a.id)).toEqual(['h1', 'c1']);
    expect(partFor('Default').accounts.every((a) => !('owner' in a))).toBe(true);
    expect(partFor('Alex').accounts.map((a) => a.id)).toEqual(['a1']);
    expect(partFor('Default').transactions.map((t) => t.id)).toEqual(['t_h', 't_c']);
    expect(partFor('Default').snapshots.some((s) => s.owner === undefined)).toBe(true);
    expect(partFor('Default').snapshots.some((s) => s.owner === 'Casey')).toBe(true);
    expect(partFor('Default').propertyValues).toEqual({
      m_casey: valuation(100),
      mystery: valuation(200),
    });

    const merged = mergePersistedSyncedStates(parts);
    expect(merged.revision).toBeUndefined();
    expect(merged.accounts.find((a) => a.id === 'c1')?.owner).toBe('Default');
    expect(merged.accounts.find((a) => a.id === 'a1')?.owner).toBe('Alex');
    expect(merged.accounts.find((a) => a.id === 'h1')?.owner).toBe('Default');
    expect(merged.transactions).toHaveLength(2);
  });

  // Integration: fetchServerState resolves owners from user.json and pulls
  // each owner's synced-<owner>.json file under finpulse-pwa/ in the data repo.
  const stubGitHubFiles = (files: Record<string, unknown>) => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ repo: 'howardchung/data', branch: 'main', token: 'tok' }),
      setItem: () => {},
      removeItem: () => {},
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const rawPath = new URL(url).pathname.split('/contents/')[1];
        const file = rawPath.split('/').map(decodeURIComponent).join('/');
        const data = files[file];
        if (!data) return new Response('Not Found', { status: 404 });
        return new Response(
          JSON.stringify({
            content: Buffer.from(JSON.stringify(data), 'utf-8').toString('base64'),
            sha: `sha-${file}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );
  };

  it('fetchServerState reads single synced.json when present and ignores legacy per-owner files', async () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const caseyAcc = { ...demo.accounts[0], owner: 'Casey' };
    const howardAcc = { ...demo.accounts[1], owner: 'Howard' };
    const state = { ...demo, accounts: [caseyAcc, howardAcc] };
    const user = { ...extractUserState(state), revision: 9, owners: ['Casey'] };
    const synced = extractSyncedState(state);
    stubGitHubFiles({
      'finpulse-pwa/user.json': user,
      'finpulse-pwa/synced.json': { ...synced, revision: 12, snapshots: [] },
      'finpulse-pwa/synced-default.json': { ...synced, revision: 3, accounts: [], transactions: [], snapshots: [] },
    });
    try {
      const res = await fetchServerState();
      expect(res.exists).toBe(true);
      expect(res.revision).toBe(9);
      expect(res.syncedRevision).toBe(12);
      expect(res.state?.accounts.map((a) => a.id).sort()).toEqual(
        [caseyAcc.id, howardAcc.id].sort()
      );
      expect(res.state?.accounts.find((a) => a.id === caseyAcc.id)?.owner).toBe('Casey');
      expect(res.state?.accounts.find((a) => a.id === howardAcc.id)?.owner).toBe('Default');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetchServerState falls back to legacy per-owner synced files when synced.json is absent', async () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const caseyAcc = { ...demo.accounts[0], owner: 'Casey' };
    const howardAcc = { ...demo.accounts[1], owner: 'Howard' };
    const state = { ...demo, accounts: [caseyAcc, howardAcc] };
    // Alex is explicit in user.json; Casey/Howard references in overrides are
    // not discovered as owners and normalize to Default on compose.
    const user = { ...extractUserState(state), revision: 9, owners: ['Alex'] };
    const synced = extractSyncedState(state);
    stubGitHubFiles({
      'finpulse-pwa/user.json': user,
      'finpulse-pwa/synced-default.json': { ...synced, revision: 3, snapshots: [] },
      'finpulse-pwa/synced-alex.json': {
        ...synced,
        revision: 4,
        accounts: [],
        transactions: [],
        pendingTransactions: [],
        snapshots: [],
      },
    });
    try {
      const res = await fetchServerState();
      expect(res.exists).toBe(true);
      expect(res.revision).toBe(9);
      expect(res.syncedRevision).toBe(7);
      expect(res.state?.accounts.map((a) => a.id).sort()).toEqual(
        [caseyAcc.id, howardAcc.id].sort()
      );
      expect(res.state?.accounts.find((a) => a.id === caseyAcc.id)?.owner).toBe('Default');
      expect(res.state?.accounts.find((a) => a.id === howardAcc.id)?.owner).toBe('Default');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetchServerState composes user.json alone when no per-owner files exist', async () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const user = { ...extractUserState(demo), revision: 2 };
    stubGitHubFiles({ 'finpulse-pwa/user.json': user });
    try {
      const res = await fetchServerState();
      expect(res.exists).toBe(true);
      expect(res.revision).toBe(2);
      expect(res.syncedRevision).toBe(0);
      // Only the user-owned manual accounts are present; no synced data.
      expect(res.state?.accounts.map((a) => a.id)).toEqual(user.manualAccounts.map((a) => a.id));
      expect(res.state?.transactions).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetchServerState reports no server state when neither user.json nor per-owner files exist', async () => {
    stubGitHubFiles({});
    try {
      const res = await fetchServerState();
      expect(res.exists).toBe(false);
      expect(res.state).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('defaults to howardchung/data@main (finpulse-pwa/), migrates legacy localStorage config, and dispatches workflows on howardchung/finpulse-pwa', async () => {
    expect(DEFAULT_GITHUB_REPO).toBe('howardchung/data');
    expect(DEFAULT_GITHUB_BRANCH).toBe('main');
    expect(DEFAULT_GITHUB_PATH_PREFIX).toBe('finpulse-pwa');
    expect(WORKFLOW_GITHUB_REPO).toBe('howardchung/finpulse-pwa');

    vi.stubGlobal('localStorage', {
      getItem: () =>
        JSON.stringify({
          repo: 'howardchung/finpulse-pwa',
          branch: 'data',
          token: 'github_pat_legacy',
        }),
      setItem: () => {},
      removeItem: () => {},
    });

    const dispatchedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        dispatchedUrls.push(url);
        return new Response(null, { status: 204 });
      })
    );

    try {
      const migrated = loadGitHubConfig();
      expect(migrated).toEqual({
        repo: 'howardchung/data',
        branch: 'main',
        pathPrefix: 'finpulse-pwa',
        token: 'github_pat_legacy',
      });

      await triggerGitHubRefreshWorkflow(migrated);
      expect(dispatchedUrls).toEqual([
        'https://api.github.com/repos/howardchung/finpulse-pwa/actions/workflows/daily-refresh.yml/dispatches',
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('>1 MB GitHub file fallback (Git Blobs API)', () => {
    const testConfig = {
      repo: 'howardchung/data',
      branch: 'main',
      pathPrefix: 'finpulse-pwa',
      token: 'ghp_test',
    };

    it('pullGitHubJson & pushGitHubUserState fall back to /git/blobs/{sha} when contents returns encoding: "none"', async () => {
      clearCachedGitHubShas();
      const largePayload = { version: 1, revision: 12, owners: ['Casey'], note: 'over-1mb' };
      const encoded = Buffer.from(JSON.stringify(largePayload), 'utf-8').toString('base64');
      const calls: Array<{ method: string; url: string; accept?: string; body?: string }> = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          const headers = (init?.headers || {}) as Record<string, string>;
          calls.push({
            method: init?.method || 'GET',
            url,
            accept: headers.Accept,
            body: typeof init?.body === 'string' ? init.body : undefined,
          });
          if (url.includes('/contents/finpulse-pwa/user.json') && (init?.method || 'GET') === 'GET') {
            return new Response(
              JSON.stringify({
                type: 'file',
                sha: 'sha-large-user',
                size: 1_500_000,
                content: '',
                encoding: 'none',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (url === 'https://api.github.com/repos/howardchung/data/git/blobs/sha-large-user') {
            return new Response(
              JSON.stringify({
                sha: 'sha-large-user',
                size: 1_500_000,
                content: `${encoded.slice(0, 20)}\n${encoded.slice(20)}`,
                encoding: 'base64',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (url.includes('/contents/finpulse-pwa/user.json') && init?.method === 'PUT') {
            return new Response(
              JSON.stringify({ content: { sha: 'sha-large-user-v2' } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('Unexpected URL', { status: 500 });
        })
      );

      try {
        const pulled = await pullGitHubJson<typeof largePayload>('user.json', testConfig);
        expect(pulled).toEqual({ data: largePayload, sha: 'sha-large-user' });
        expect(calls[0].accept).toBe('application/vnd.github.object+json');
        expect(calls[1].url).toBe(
          'https://api.github.com/repos/howardchung/data/git/blobs/sha-large-user'
        );

        // Subsequent push uses the cached SHA without re-pulling or omitting `sha`
        const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
        const saved = await pushGitHubUserState(extractUserState(demo), 12, testConfig);
        expect(saved.ok).toBe(true);
        expect(saved.revision).toBe(13);
        const putCall = calls.find((c) => c.method === 'PUT')!;
        expect(JSON.parse(putCall.body!).sha).toBe('sha-large-user');
      } finally {
        clearCachedGitHubShas();
        vi.unstubAllGlobals();
      }
    });

    it('pullGitHubJson recovers from HTTP 403 too_large via parent directory listing + /git/blobs/{sha}', async () => {
      clearCachedGitHubShas();
      const payload = { version: 1, revision: 5, transactions: [{ id: 'tx1' }] };
      const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64');

      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.includes('/contents/finpulse-pwa/synced-default.json')) {
            return new Response(
              JSON.stringify({
                message: 'This API returns blobs up to 1 MB in size.',
                errors: [{ resource: 'Blob', field: 'data', code: 'too_large' }],
              }),
              { status: 403, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (url.includes('/contents/finpulse-pwa?ref=main')) {
            return new Response(
              JSON.stringify([
                { name: 'user.json', sha: 'sha-user', type: 'file' },
                { name: 'synced-default.json', sha: 'sha-synced-big', type: 'file' },
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (url === 'https://api.github.com/repos/howardchung/data/git/blobs/sha-synced-big') {
            return new Response(
              JSON.stringify({ sha: 'sha-synced-big', content: encoded, encoding: 'base64' }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('Not Found', { status: 404 });
        })
      );

      try {
        const pulled = await pullGitHubJson<typeof payload>('synced-default.json', testConfig);
        expect(pulled).toEqual({ data: payload, sha: 'sha-synced-big' });
      } finally {
        clearCachedGitHubShas();
        vi.unstubAllGlobals();
      }
    });

    it('pullGitHubJson throws instead of returning null when blob fetch fails (>100 MB)', async () => {
      clearCachedGitHubShas();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.includes('/contents/finpulse-pwa/synced-default.json')) {
            return new Response(
              JSON.stringify({ sha: 'sha-huge', content: '', encoding: 'none', size: 120_000_000 }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('Blob too large', { status: 422 });
        })
      );

      try {
        await expect(pullGitHubJson('synced-default.json', testConfig)).rejects.toThrow(
          /GitHub blob read failed \(HTTP 422\)/
        );
      } finally {
        clearCachedGitHubShas();
        vi.unstubAllGlobals();
      }
    });

    it('createGitHubStore (scripts) pulls and pushes >1 MB files via /git/blobs/{sha} for both encoding: "none" and 403 too_large', async () => {
      const statePayload = { version: 1, revision: 7, accounts: [], transactions: [{ id: 't1' }] };
      const encoded = Buffer.from(JSON.stringify(statePayload), 'utf-8').toString('base64');
      let putBody: Record<string, unknown> | null = null;

      // 1) encoding: "none" response + cold push()
      const storeNone = createGitHubStore({
        repo: 'howardchung/data',
        token: 'ghp_script',
        filePath: 'finpulse-pwa/synced-default.json',
        fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          const method = init?.method || 'GET';
          if (url.includes('/contents/finpulse-pwa/synced-default.json') && method === 'GET') {
            return new Response(
              JSON.stringify({ sha: 'sha-script-big', content: '', encoding: 'none', size: 2_000_000 }),
              { status: 200 }
            );
          }
          if (url === 'https://api.github.com/repos/howardchung/data/git/blobs/sha-script-big') {
            return new Response(
              JSON.stringify({ sha: 'sha-script-big', content: encoded, encoding: 'base64' }),
              { status: 200 }
            );
          }
          if (url.includes('/contents/finpulse-pwa/synced-default.json') && method === 'PUT') {
            putBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(JSON.stringify({ content: { sha: 'sha-script-big-2' } }), {
              status: 200,
            });
          }
          return new Response('Unexpected', { status: 500 });
        }) as typeof fetch,
      });

      const pulledNone = await storeNone.pull();
      expect(pulledNone).toEqual({ state: statePayload, sha: 'sha-script-big' });
      await storeNone.push({ ...statePayload, revision: 8 }, 'Daily sync');
      expect(putBody?.sha).toBe('sha-script-big');

      // 2) 403 too_large response
      const store403 = createGitHubStore({
        repo: 'howardchung/data',
        token: 'ghp_script',
        filePath: 'finpulse-pwa/synced-default.json',
        fetchImpl: (async (input: string | URL | Request) => {
          const url = String(input);
          if (url.includes('/contents/finpulse-pwa/synced-default.json')) {
            return new Response(
              JSON.stringify({ message: 'This API returns blobs up to 1 MB in size.', code: 'too_large' }),
              { status: 403 }
            );
          }
          if (url.includes('/contents/finpulse-pwa?ref=main')) {
            return new Response(
              JSON.stringify([{ name: 'synced-default.json', sha: 'sha-403-big', type: 'file' }]),
              { status: 200 }
            );
          }
          if (url === 'https://api.github.com/repos/howardchung/data/git/blobs/sha-403-big') {
            return new Response(
              JSON.stringify({ sha: 'sha-403-big', content: encoded, encoding: 'base64' }),
              { status: 200 }
            );
          }
          return new Response('Unexpected', { status: 500 });
        }) as typeof fetch,
      });

      const pulled403 = await store403.pull();
      expect(pulled403).toEqual({ state: statePayload, sha: 'sha-403-big' });
    });
  });
});
