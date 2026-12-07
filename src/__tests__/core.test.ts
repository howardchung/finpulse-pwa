import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import {
  buildKingCountyWhereClause,
  buildSimpleFinAccountsRequest,
  createAppServer,
  decodeSetupToken,
  validateHttpsUrl,
} from '../../server/index';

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

describe('Server state persistence API', () => {
  it('persists and retrieves app state via GET/PUT /api/state', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finpulse-test-'));
    const dataFile = path.join(tmpDir, 'state.json');
    const srv = createAppServer({ dataFile });

    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Initially empty
      const initial = await fetch(`${base}/api/state`).then((r) => r.json());
      expect(initial.exists).toBe(false);

      // Save demo state
      const demo = createDemoState();
      const putRes = await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: demo }),
      });
      expect(putRes.status).toBe(200);

      // Read back persisted state
      const loaded = await fetch(`${base}/api/state`).then((r) => r.json());
      expect(loaded.exists).toBe(true);
      expect(loaded.state.accounts.length).toBe(demo.accounts.length);
      expect(loaded.state.transactions.length).toBe(demo.transactions.length);

      // Verify owner-only file permissions (0600)
      const mode = fs.statSync(dataFile).mode & 0o777;
      expect(mode).toBe(0o600);
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs background SimpleFIN sync, preserves manual accounts, and updates disk state', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finpulse-bgsync-'));
    const dataFile = path.join(tmpDir, 'state.json');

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

    const srv = createAppServer({
      dataFile,
      fetchImpl: mockFetch,
      enableBackgroundSync: true,
      syncIntervalHours: 24,
    });

    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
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

      await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: seedState }),
      });

      const bgRes = await fetch(`${base}/api/simplefin/background-sync`, {
        method: 'POST',
      }).then((r) => r.json());

      expect(bgRes.accountsCount).toBe(2); // Live Checking + preserved Primary Residence
      expect(bgRes.transactionsCount).toBe(1);

      const loaded = await fetch(`${base}/api/state`).then((r) => r.json());
      expect(loaded.state.accounts.some((a: { id: string }) => a.id === 'manual_home_1')).toBe(true);
      expect(loaded.state.transactions[0].categoryId).toBe('groceries');
      expect(loaded.state.snapshots[loaded.state.snapshots.length - 1].netWorth).toBe(855200);
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('smart-merges stale client writes with newer server background syncs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finpulse-merge-'));
    const dataFile = path.join(tmpDir, 'state.json');
    const srv = createAppServer({ dataFile, enableBackgroundSync: false });

    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const initial = createDemoState();
      const firstTx = initial.transactions[0];

      // 1. Save revision 1
      const r1 = await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: initial }),
      }).then((r) => r.json());
      expect(r1.revision).toBe(1);

      // 2. Simulate overnight server sync updating to revision 2 with a new transaction
      const serverUpdated = {
        ...initial,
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
      const r2 = await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: serverUpdated, baseRevision: 1 }),
      }).then((r) => r.json());
      expect(r2.revision).toBe(2);
      expect(r2.merged).toBe(false);

      // 3. Stale client (still at baseRevision 1) edits a category & adds a rule
      const staleClientState = {
        ...initial,
        rules: [
          { id: 'r_client', pattern: 'acme', categoryId: 'business_exp' as const, matchField: 'any' as const },
        ],
        transactions: initial.transactions.map((t) =>
          t.id === firstTx.id ? { ...t, categoryId: 'travel', manualCategory: true } : t
        ),
      };
      const r3 = await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: staleClientState, baseRevision: 1 }),
      }).then((r) => r.json());

      expect(r3.merged).toBe(true);
      expect(r3.revision).toBe(3);
      // Overnight server transaction was NOT wiped out
      expect(r3.state.transactions.some((t: { id: string }) => t.id === 'overnight_tx_999')).toBe(true);
      // Client's manual category edit and new rule WERE preserved
      const mergedFirst = r3.state.transactions.find((t: { id: string }) => t.id === firstTx.id);
      expect(mergedFirst.categoryId).toBe('travel');
      expect(mergedFirst.manualCategory).toBe(true);
      expect(r3.state.rules.some((r: { pattern: string }) => r.pattern === 'acme')).toBe(true);
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves owner-scoped balances and transactions via /api/owners/:owner with optional API key', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finpulse-owner-api-'));
    const dataFile = path.join(tmpDir, 'state.json');
    const srv = createAppServer({
      dataFile,
      enableBackgroundSync: false,
      externalApiKey: 'secret-test-key',
    });

    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const demo = createDemoState();
      const seeded = {
        ...demo,
        accounts: [
          { ...demo.accounts[0], id: 'acc_howard', name: 'Howard Checking', balance: 5000, owner: 'Howard' },
          { ...demo.accounts[1], id: 'acc_casey_chk', name: 'Casey Checking', balance: 3200, owner: 'Casey' },
          { ...demo.accounts[3], id: 'acc_casey_cc', name: 'Casey Card', balance: -450, type: 'credit' as const, owner: 'Casey' },
        ],
        transactions: [
          { ...demo.transactions[0], id: 't_h', accountId: 'acc_howard', accountName: 'Howard Checking', amount: -50 },
          { ...demo.transactions[1], id: 't_c1', accountId: 'acc_casey_chk', accountName: 'Casey Checking', date: '2026-12-05', amount: -25, categoryId: 'dining' },
          { ...demo.transactions[2], id: 't_c2', accountId: 'acc_casey_cc', accountName: 'Casey Card', date: '2026-11-10', amount: -80, categoryId: 'groceries' },
        ],
      };

      await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: seeded }),
      });

      // Missing API key -> 401
      const unauth = await fetch(`${base}/api/owners/Casey`);
      expect(unauth.status).toBe(401);

      // Valid Bearer key -> returns ONLY Casey's accounts & transactions
      const res = await fetch(`${base}/api/owners/Casey`, {
        headers: { Authorization: 'Bearer secret-test-key' },
      }).then((r) => r.json());

      expect(res.summary.accountCount).toBe(2);
      expect(res.summary.assets).toBe(3200);
      expect(res.summary.liabilities).toBe(450);
      expect(res.summary.netWorth).toBe(2750);
      expect(res.transactions).toHaveLength(2);
      expect(res.transactions.every((t: { id: string }) => t.id !== 't_h')).toBe(true);

      // Date filter on /transactions sub-route
      const txRes = await fetch(`${base}/api/owners/casey/transactions?startDate=2026-12-01`, {
        headers: { 'X-API-Key': 'secret-test-key' },
      }).then((r) => r.json());
      expect(txRes.count).toBe(1);
      expect(txRes.transactions[0].id).toBe('t_c1');
      expect(txRes.transactions[0].categoryName).toBe('Dining & Drinks');
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('operates purely in memory with GitHub store without writing state.json to disk', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finpulse-memgh-'));
    const dataFile = path.join(tmpDir, 'should-not-exist.json');

    let remoteState: Record<string, unknown> | null = createDemoState() as unknown as Record<string, unknown>;
    let pushCount = 0;

    const mockGitHubStore = {
      enabled: true,
      repo: 'howardchung/finpulse-data',
      pull: async () => (remoteState ? { state: remoteState, sha: 'sha-1' } : null),
      push: async (s: Record<string, unknown>) => {
        remoteState = s;
        pushCount++;
      },
      schedulePush: (s: Record<string, unknown>) => {
        remoteState = s;
        pushCount++;
      },
      flush: async () => {},
      close: () => {},
    };

    const srv = createAppServer({
      dataFile,
      enableBackgroundSync: false,
      githubStore: mockGitHubStore,
    });

    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      expect(health.storageMode).toBe('memory+github');

      const loaded = await fetch(`${base}/api/state`).then((r) => r.json());
      expect(loaded.exists).toBe(true);
      expect(loaded.storageMode).toBe('memory+github');

      // PUT updates memory + triggers GitHub push, never touches disk
      const putRes = await fetch(`${base}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: loaded.state, baseRevision: loaded.revision }),
      }).then((r) => r.json());
      expect(putRes.ok).toBe(true);
      expect(pushCount).toBe(1);
      expect(fs.existsSync(dataFile)).toBe(false);
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
