import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, matchCategory, normalizeMerchant } from '../lib/categories';
import {
  aggregateByCategory,
  aggregateByMerchant,
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeInvestmentYtdPerformance,
  computeMonthlyCashFlow,
} from '../lib/analytics';
import {
  AVAILABLE_TAX_YEARS,
  calculateFederalTax,
  DEFAULT_TAX_CONFIG,
  extractYtdTaxMetrics,
} from '../lib/tax';
import { createDemoState } from '../lib/demoData';
import { extractGitHubConfigFromUrl } from '../lib/githubClient';
import { buildKingCountyWhereClause } from '../lib/property';
import {
  composeAppState,
  extractSyncedState,
  extractUserState,
  replayCategorization,
} from '../lib/stateSplit';
import {
  buildSimpleFinAccountsRequest,
  decodeSetupToken,
  mergeSimpleFinIntoSyncedState,
  runSimpleFinSyncOnState,
  validateHttpsUrl,
} from '../../scripts/sync';
import { mergeConflictingStates, type RevisionedAppState } from '../../scripts/merge';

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

  it('prioritizes user rules over default rules', () => {
    const customRules = [
      { id: 'u1', pattern: 'amazon', categoryId: 'business_exp', matchField: 'any' as const },
    ];
    const cat = matchCategory(
      { description: 'AMZN MKTP US', payee: '', merchant: 'Amazon', amount: -89.5 },
      customRules
    );
    expect(cat).toBe('business_exp');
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

  it('computes current net worth and builds historical series', () => {
    const nw = computeCurrentNetWorth(demo.accounts);
    expect(nw.assets).toBeGreaterThan(100000);
    expect(nw.liabilities).toBeGreaterThan(10000);
    expect(nw.netWorth).toBeCloseTo(nw.assets - nw.liabilities, 2);

    const series = buildNetWorthSeries(demo.accounts, demo.transactions, demo.snapshots, 12, new Date(2026, 11, 5));
    expect(series.length).toBeGreaterThanOrEqual(12);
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
  });

  it('smart-merges stale client edits with newer GitHub Actions syncs', () => {
    const initial = createDemoState() as unknown as RevisionedAppState;
    const firstTx = initial.transactions[0];

    const serverUpdated: RevisionedAppState = {
      ...initial,
      revision: 2,
      lastSyncedAt: Date.now() + 10000,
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
        { id: 'r_client', pattern: 'acme', categoryId: 'business_exp', matchField: 'any' },
      ],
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

describe('Two-file split (synced.json + user.json)', () => {
  it('migrates legacy state into SyncedState + UserState and replays manual categoryOverrides', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const tx0 = demo.transactions[0];
    const tx1 = demo.transactions[1];
    const legacy = {
      ...demo,
      demoMode: false,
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
        { id: 'r1', pattern: tx1.merchant, categoryId: 'business_exp', matchField: 'merchant' as const },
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

    // synced.json should not contain manual accounts, manual snapshots, or inline manualCategory flags
    expect(synced.accounts.some((a) => a.isManual)).toBe(false);
    expect(synced.snapshots.some((s) => s.source === 'manual')).toBe(false);
    expect(synced.transactions.some((t) => t.manualCategory)).toBe(false);

    // user.json should capture categoryOverrides, accountOverrides, manualAccounts, manualSnapshots
    expect(user.categoryOverrides[tx0.id]).toBe('charity');
    expect(user.accountOverrides[demo.accounts[0].id]).toEqual({ type: 'savings', owner: 'Casey' });
    expect(user.manualAccounts.map((a) => a.id)).toEqual(['manual_home_1']);
    expect(user.manualSnapshots.map((s) => s.date)).toEqual(['2025-01-01']);

    // Replaying user.json over synced.json restores everything deterministically
    const composed = composeAppState(synced, user);
    const replayedTx0 = composed.transactions.find((t) => t.id === tx0.id);
    const replayedTx1 = composed.transactions.find((t) => t.id === tx1.id);
    expect(replayedTx0?.categoryId).toBe('charity');
    expect(replayedTx0?.manualCategory).toBe(true);
    expect(replayedTx1?.categoryId).toBe('business_exp');
    expect(replayedTx1?.manualCategory).toBeUndefined();

    const firstAcc = composed.accounts.find((a) => a.id === demo.accounts[0].id);
    expect(firstAcc?.owner).toBe('Casey');
    expect(firstAcc?.type).toBe('savings');
    expect(composed.accounts.some((a) => a.id === 'manual_home_1')).toBe(true);
    expect(composed.snapshots.some((s) => s.date === '2025-01-01' && s.source === 'manual')).toBe(true);
  });

  it('replayCategorization clears manualCategory when an override is removed', () => {
    const demo = createDemoState(new Date('2026-06-15T12:00:00Z'));
    const tx = { ...demo.transactions[0], categoryId: 'charity', manualCategory: true };
    const replayed = replayCategorization([tx], [], {});
    expect(replayed[0].manualCategory).toBeUndefined();
    expect(replayed[0].categoryId).toBe(matchCategory(tx, []));
  });

  it('mergeSimpleFinIntoSyncedState keeps synced.json clean while including manual accounts in net worth snapshot', () => {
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

    // synced.json has only the SimpleFIN account (not the manual house)
    expect(nextSynced.accounts.map((a) => a.id)).toEqual(['acc_chk']);
    // Today's net worth snapshot includes the manual house ($10k + $500k = $510k)
    expect(nextSynced.snapshots[0].assets).toBe(510000);
    expect(nextSynced.snapshots[0].netWorth).toBe(510000);
    // Raw transaction has no manualCategory flag
    expect(nextSynced.transactions[0].manualCategory).toBeUndefined();
  });
});
