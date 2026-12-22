import { describe, expect, it } from 'vitest';
import { createDemoState } from '../lib/demoData';
import { mergeSimpleFinPayload, parseSimpleFinHoldings } from '../lib/simplefin';
import {
  aggregateHoldings,
  computeHoldingMetrics,
  formatShares,
  resolveTotalCostBasis,
} from '../lib/holdings';
import {
  composeAppState,
  extractSyncedState,
  extractUserState,
  mergeSyncedStates,
  splitSyncedState,
} from '../lib/stateSplit';
import {
  mergePersistedSyncedStates,
  mergeSimpleFinIntoSyncedState,
  mergeSimpleFinPayloadOnServer,
  parseSimpleFinHoldingsServer,
  splitPersistedSyncedState,
  type PersistedSyncedState,
} from '../../scripts/sync';

describe('SimpleFIN holdings parsing & persistence', () => {
  it('parses SimpleFIN holdings strings/numbers and sorts by marketValue descending', () => {
    const parsed = parseSimpleFinHoldings(
      [
        {
          id: 'h_small',
          symbol: 'VXUS',
          description: 'Vanguard Total Intl Stock ETF',
          shares: '100.5',
          market_value: '6300.25',
          cost_basis: '5500.00',
          purchase_price: '0.00',
          currency: 'USD',
          created: 1700000000,
        },
        {
          id: 'h_large',
          symbol: 'VTI',
          description: 'Vanguard Total Stock Market ETF',
          shares: '50',
          market_value: '14500.00',
          cost_basis: '11000.00',
        },
      ],
      'acc_inv',
      'USD'
    );

    expect(parsed).toHaveLength(2);
    expect(parsed![0]).toMatchObject({
      id: 'h_large',
      symbol: 'VTI',
      shares: 50,
      marketValue: 14500,
      costBasis: 11000,
      currency: 'USD',
    });
    expect(parsed![1]).toMatchObject({
      id: 'h_small',
      symbol: 'VXUS',
      shares: 100.5,
      marketValue: 6300.25,
      costBasis: 5500,
      purchasePrice: 0,
      created: 1700000000,
    });
  });

  it('returns undefined when holdings array is empty or missing', () => {
    expect(parseSimpleFinHoldings(undefined, 'acc_1')).toBeUndefined();
    expect(parseSimpleFinHoldings([], 'acc_1')).toBeUndefined();
    expect(parseSimpleFinHoldingsServer(undefined, 'acc_1')).toBeUndefined();
    expect(parseSimpleFinHoldingsServer([], 'acc_1')).toBeUndefined();
  });

  it('merges holdings into AppState on client sync and infers investment account type', () => {
    const base = createDemoState(new Date('2026-06-01T12:00:00Z'));
    const next = mergeSimpleFinPayload(
      base,
      {
        accounts: [
          {
            id: 'acc_new_broker',
            name: 'Taxable Account',
            currency: 'USD',
            balance: '20000.00',
            org: { name: 'Custom Broker' },
            holdings: [
              {
                id: 'pos_1',
                symbol: 'VOO',
                description: 'Vanguard S&P 500 ETF',
                shares: '40',
                market_value: '20000.00',
                cost_basis: '16000.00',
              },
            ],
          },
        ],
        errors: [],
        syncedAt: Date.now(),
      },
      'https://user:pass@bridge.simplefin.org/simplefin'
    );

    const acc = next.accounts.find((a) => a.id === 'acc_new_broker');
    expect(acc).toBeDefined();
    expect(acc!.type).toBe('investment');
    expect(acc!.holdings).toHaveLength(1);
    expect(acc!.holdings![0]).toMatchObject({
      symbol: 'VOO',
      shares: 40,
      marketValue: 20000,
      costBasis: 16000,
    });
  });

  it('persists holdings through server split sync, per-owner split/merge, and composeAppState', () => {
    const prevSynced: PersistedSyncedState = {
      version: 1,
      demoMode: false,
      lastSyncedAt: null,
      syncErrors: [],
      accounts: [],
      transactions: [],
      pendingTransactions: [],
      snapshots: [],
    };
    const userHint = {
      version: 1,
      defaultOwnerName: 'Alice',
      owners: ['Bob'],
      accountOverrides: {
        acc_bob_ira: { owner: 'Bob', type: 'investment' },
      },
      manualAccounts: [],
    };

    const synced = mergeSimpleFinIntoSyncedState(
      prevSynced,
      {
        accounts: [
          {
            id: 'acc_bob_ira',
            name: 'Roth IRA',
            currency: 'USD',
            balance: '12500.00',
            org: { name: 'Fidelity' },
            holdings: [
              {
                id: 'fskax_1',
                symbol: 'FSKAX',
                description: 'Fidelity Total Market Index Fund',
                shares: '80',
                market_value: '12500.00',
                cost_basis: '10000.00',
              },
            ],
          },
          {
            id: 'acc_alice_chk',
            name: 'Checking',
            currency: 'USD',
            balance: '3000.00',
            org: { name: 'Bank' },
          },
        ],
      },
      Date.UTC(2026, 5, 1),
      userHint
    );

    // Split into per-owner synced files and merge back
    const parts = splitPersistedSyncedState(synced, userHint);
    const bobPart = parts.find((p) => p.owner === 'Bob');
    const alicePart = parts.find((p) => p.owner === 'Alice');

    expect(bobPart?.state.accounts).toHaveLength(1);
    expect(bobPart?.state.accounts[0].holdings).toHaveLength(1);
    expect(bobPart?.state.accounts[0].holdings![0].symbol).toBe('FSKAX');
    expect(alicePart?.state.accounts[0].holdings).toBeUndefined();

    const remerged = mergePersistedSyncedStates(parts);
    const bobAcc = remerged.accounts.find((a) => a.id === 'acc_bob_ira');
    expect(bobAcc?.holdings).toHaveLength(1);
    expect(bobAcc?.holdings![0].marketValue).toBe(12500);

    // Also verify PWA stateSplit round-trip preserves holdings
    const demo = createDemoState(new Date('2026-06-01T12:00:00Z'));
    const extractedSynced = extractSyncedState(demo);
    const extractedUser = extractUserState(demo);
    const clientParts = splitSyncedState(extractedSynced, extractedUser);
    const clientMerged = mergeSyncedStates(clientParts);
    const recomposed = composeAppState(clientMerged, extractedUser);
    const demoInv = recomposed.accounts.find((a) => a.id === 'sf_inv_03');
    expect(demoInv?.holdings?.length).toBeGreaterThan(0);

    // Also verify mergeSimpleFinPayloadOnServer
    const serverMerged = mergeSimpleFinPayloadOnServer(
      {
        version: 1,
        accessUrl: '',
        demoMode: false,
        lastSyncedAt: null,
        syncErrors: [],
        accounts: [],
        transactions: [],
        categories: [],
        rules: [],
        snapshots: [],
        taxConfig: {},
      },
      {
        accounts: [
          {
            id: 'acc_srv_inv',
            name: '401k',
            balance: '50000',
            holdings: [
              {
                symbol: 'FXAIX',
                description: 'Fidelity 500 Index',
                shares: '250',
                market_value: '50000',
                cost_basis: '40000',
              },
            ],
          },
        ],
      },
      Date.UTC(2026, 5, 1)
    );
    expect(serverMerged.accounts[0].holdings).toHaveLength(1);
    expect(serverMerged.accounts[0].holdings![0].symbol).toBe('FXAIX');
  });
});

describe('Holdings analytics & cost basis resolution', () => {
  it('resolves total vs per-share cost basis and omits missing/zero cost basis', () => {
    expect(
      resolveTotalCostBasis({
        id: '1',
        symbol: 'VTI',
        description: 'VTI',
        shares: 10,
        marketValue: 2500,
        costBasis: 2000,
        currency: 'USD',
      })
    ).toBe(2000);

    // Per-share cost basis matching purchasePrice
    expect(
      resolveTotalCostBasis({
        id: '2',
        symbol: 'VTI',
        description: 'VTI',
        shares: 10,
        marketValue: 2500,
        costBasis: 200,
        purchasePrice: 200,
        currency: 'USD',
      })
    ).toBe(2000);

    // Zero or undefined cost basis without purchasePrice -> unknown
    expect(
      resolveTotalCostBasis({
        id: '3',
        symbol: 'VTI',
        description: 'VTI',
        shares: 10,
        marketValue: 2500,
        costBasis: 0,
        currency: 'USD',
      })
    ).toBeUndefined();

    // Fidelity / Robinhood convention: costBasis is 0, purchasePrice is per-share average cost
    expect(
      resolveTotalCostBasis({
        id: '4',
        symbol: 'VOO',
        description: 'Vanguard 500 Index Fund',
        shares: 187.136,
        marketValue: 125512.11,
        costBasis: 0,
        purchasePrice: 557.4941,
        currency: 'USD',
      })
    ).toBe(104327.22);

    // Zero shares with purchasePrice -> unknown
    expect(
      resolveTotalCostBasis({
        id: '5',
        symbol: 'SPAXX',
        description: 'Fidelity Government Money Market Fund',
        shares: 0,
        marketValue: 0,
        costBasis: 0,
        purchasePrice: 1,
        currency: 'USD',
      })
    ).toBeUndefined();

    // Per-share costBasis with purchasePrice: 0 (e.g. Merrill Edge / IRA feeds)
    expect(
      resolveTotalCostBasis({
        id: '6',
        symbol: 'FXAIX',
        description: 'Fidelity 500 Index Fund',
        shares: 600.297,
        marketValue: 152157.28,
        costBasis: 239.32991,
        purchasePrice: 0,
        currency: 'USD',
      })
    ).toBe(143669.03);

    // Fractional share total costBasis stays total
    expect(
      resolveTotalCostBasis({
        id: '7',
        symbol: 'SPYM',
        description: 'SPDR Portfolio S&P 500 ETF',
        shares: 0.67551,
        marketValue: 58.06,
        costBasis: 61.08,
        purchasePrice: 0,
        currency: 'USD',
      })
    ).toBe(61.08);
  });

  it('aggregates holdings across multiple accounts by symbol and computes accurate partial-basis gains', () => {
    const summary = aggregateHoldings([
      {
        id: 'acc_1',
        name: 'Taxable',
        institution: 'Vanguard',
        currency: 'USD',
        balance: 15000,
        balanceDate: 1700000000,
        type: 'investment',
        holdings: [
          {
            id: 'h1',
            symbol: 'vti',
            description: 'Vanguard Total Stock Market ETF',
            shares: 40,
            marketValue: 10000,
            costBasis: 8000,
            currency: 'USD',
          },
          {
            id: 'h2',
            symbol: 'BND',
            description: 'Vanguard Total Bond Market ETF',
            shares: 50,
            marketValue: 5000,
            currency: 'USD', // no cost basis reported
          },
        ],
      },
      {
        id: 'acc_2',
        name: 'Roth IRA',
        institution: 'Fidelity',
        currency: 'USD',
        balance: 5000,
        balanceDate: 1700000000,
        type: 'investment',
        holdings: [
          {
            id: 'h3',
            symbol: 'VTI',
            description: 'Vanguard Total Stock Market ETF',
            shares: 20,
            marketValue: 5000,
            costBasis: 4000,
            currency: 'USD',
          },
        ],
      },
    ]);

    expect(summary.totalMarketValue).toBe(20000);
    expect(summary.positionCount).toBe(3);
    expect(summary.uniqueSymbolCount).toBe(2);
    expect(summary.accountsWithHoldings).toHaveLength(2);

    // Total gain is computed only across positions with cost basis (15,000 MV vs 12,000 basis)
    expect(summary.totalCostBasis).toBe(12000);
    expect(summary.costBasisCoverageValue).toBe(15000);
    expect(summary.totalGainDollar).toBe(3000);
    expect(summary.totalGainPct).toBeCloseTo(25, 4);

    // Combined VTI row
    const vti = summary.bySymbol.find((s) => s.symbol === 'VTI');
    expect(vti).toBeDefined();
    expect(vti!.shares).toBe(60);
    expect(vti!.marketValue).toBe(15000);
    expect(vti!.totalCostBasis).toBe(12000);
    expect(vti!.gainDollar).toBe(3000);
    expect(vti!.allocationPct).toBeCloseTo(75, 4);
    expect(vti!.accountNames).toEqual(['Taxable', 'Roth IRA']);

    // BND row has no cost basis
    const bnd = summary.bySymbol.find((s) => s.symbol === 'BND');
    expect(bnd?.totalCostBasis).toBeUndefined();
    expect(bnd?.gainDollar).toBeUndefined();
  });

  it('formats shares and computes single-holding metrics cleanly', () => {
    expect(formatShares(100)).toBe('100');
    expect(formatShares(12.34567)).toBe('12.3457');
    expect(formatShares(0.5)).toBe('0.5');

    const m = computeHoldingMetrics(
      {
        id: 'x',
        symbol: 'AAPL',
        description: 'Apple Inc.',
        shares: 10,
        marketValue: 2300,
        costBasis: 2000,
        currency: 'USD',
      },
      10000
    );
    expect(m.unitPrice).toBe(230);
    expect(m.gainDollar).toBe(300);
    expect(m.gainPct).toBeCloseTo(15, 4);
    expect(m.allocationPct).toBeCloseTo(23, 4);
  });
});
