import type { Account, Holding } from '../types';

export interface HoldingMetrics {
  unitPrice?: number;
  totalCostBasis?: number;
  gainDollar?: number;
  gainPct?: number;
  allocationPct: number;
}

export interface AccountHoldingRow extends HoldingMetrics {
  key: string;
  holding: Holding;
  accountId: string;
  accountName: string;
  institution: string;
  owner?: string;
}

export interface AggregatedSymbolHolding extends HoldingMetrics {
  key: string;
  symbol: string;
  description: string;
  currency: string;
  shares: number;
  marketValue: number;
  accountIds: string[];
  accountNames: string[];
  positionCount: number;
  hasPartialCostBasis: boolean;
}

export interface HoldingsAccountSummary {
  id: string;
  name: string;
  institution: string;
  balance: number;
  holdingsValue: number;
  count: number;
}

export interface HoldingsSummary {
  positions: AccountHoldingRow[];
  bySymbol: AggregatedSymbolHolding[];
  accountsWithHoldings: HoldingsAccountSummary[];
  totalMarketValue: number;
  totalCostBasis?: number;
  costBasisCoverageValue: number;
  totalGainDollar?: number;
  totalGainPct?: number;
  positionCount: number;
  uniqueSymbolCount: number;
}

/**
 * Formats share counts cleanly (up to 4 decimal places, stripping trailing zeros).
 */
export function formatShares(shares: number): string {
  if (!Number.isFinite(shares)) return '0';
  const rounded = Math.round(shares * 10000) / 10000;
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

/**
 * Resolves total position cost basis from a SimpleFIN holding.
 * Brokerages through SimpleFIN Bridge vary in how they populate basis fields:
 * - Some (e.g. Fidelity, Robinhood) report `cost_basis: 0` and provide per-share
 *   average cost in `purchase_price` -> total basis is `purchasePrice * shares`.
 * - Some report total position cost in `cost_basis`.
 * - Others (e.g. Merrill Edge) report per-share cost in `cost_basis` (either
 *   matching `purchase_price`, or with `purchase_price: 0` where `cost_basis`
 *   sits near the per-share price rather than the position's market value).
 * Returns `undefined` when neither cost basis nor purchase price is available.
 */
export function resolveTotalCostBasis(holding: Holding): number | undefined {
  const { costBasis, purchasePrice, shares, marketValue } = holding;
  const hasCostBasis = costBasis !== undefined && Number.isFinite(costBasis) && costBasis > 0;
  const hasPurchasePrice =
    purchasePrice !== undefined && Number.isFinite(purchasePrice) && purchasePrice > 0;
  const hasShares = Number.isFinite(shares) && shares > 0;

  if (!hasCostBasis) {
    if (hasPurchasePrice && hasShares) {
      return Math.round(purchasePrice * shares * 100) / 100;
    }
    return undefined;
  }

  if (
    hasPurchasePrice &&
    shares > 1 &&
    Math.abs(costBasis - purchasePrice) / purchasePrice < 0.01
  ) {
    return Math.round(costBasis * shares * 100) / 100;
  }

  // Some brokerages populate per-share cost in `cost_basis` while leaving
  // `purchase_price` at 0/unset. Detect that when the position has multiple
  // shares, treating `costBasis` as total would imply an extreme (>= 10x)
  // discrepancy from market value, and `costBasis` sits near the unit price.
  if (!hasPurchasePrice && shares >= 5 && Number.isFinite(marketValue) && marketValue > 0) {
    const unitPrice = marketValue / shares;
    const ratioToUnitPrice = costBasis / unitPrice;
    if (marketValue / costBasis >= 10 && ratioToUnitPrice >= 0.25 && ratioToUnitPrice <= 4) {
      return Math.round(costBasis * shares * 100) / 100;
    }
  }

  return Math.round(costBasis * 100) / 100;
}

export function computeHoldingMetrics(
  holding: Holding,
  totalPortfolioValue: number
): HoldingMetrics {
  const unitPrice =
    holding.shares > 0 && Number.isFinite(holding.marketValue / holding.shares)
      ? holding.marketValue / holding.shares
      : undefined;
  const totalCostBasis = resolveTotalCostBasis(holding);
  const gainDollar =
    totalCostBasis !== undefined
      ? Math.round((holding.marketValue - totalCostBasis) * 100) / 100
      : undefined;
  const gainPct =
    totalCostBasis !== undefined && totalCostBasis > 0 && gainDollar !== undefined
      ? (gainDollar / totalCostBasis) * 100
      : undefined;
  const allocationPct =
    totalPortfolioValue > 0 ? (holding.marketValue / totalPortfolioValue) * 100 : 0;

  return {
    unitPrice,
    totalCostBasis,
    gainDollar,
    gainPct,
    allocationPct,
  };
}

/**
 * Flattens and aggregates investment holdings across the given accounts.
 */
export function aggregateHoldings(accounts: Account[]): HoldingsSummary {
  const rawEntries: Array<{ account: Account; holding: Holding }> = [];
  const accountsWithHoldings: HoldingsAccountSummary[] = [];

  for (const acc of accounts) {
    if (!acc.holdings || acc.holdings.length === 0) continue;
    let holdingsValue = 0;
    for (const h of acc.holdings) {
      rawEntries.push({ account: acc, holding: h });
      holdingsValue += h.marketValue;
    }
    accountsWithHoldings.push({
      id: acc.id,
      name: acc.name,
      institution: acc.institution,
      balance: acc.balance,
      holdingsValue: Math.round(holdingsValue * 100) / 100,
      count: acc.holdings.length,
    });
  }

  accountsWithHoldings.sort((a, b) => b.holdingsValue - a.holdingsValue);

  const totalMarketValue =
    Math.round(rawEntries.reduce((sum, e) => sum + e.holding.marketValue, 0) * 100) / 100;

  let costBasisSum = 0;
  let costBasisCoverageValue = 0;
  let hasAnyCostBasis = false;

  const positions: AccountHoldingRow[] = rawEntries
    .map(({ account, holding }, idx) => {
      const metrics = computeHoldingMetrics(holding, totalMarketValue);
      if (metrics.totalCostBasis !== undefined) {
        hasAnyCostBasis = true;
        costBasisSum += metrics.totalCostBasis;
        costBasisCoverageValue += holding.marketValue;
      }
      return {
        key: `${account.id}:${holding.id}:${idx}`,
        holding,
        accountId: account.id,
        accountName: account.name,
        institution: account.institution,
        owner: account.owner,
        ...metrics,
      };
    })
    .sort(
      (a, b) =>
        b.holding.marketValue - a.holding.marketValue ||
        a.holding.symbol.localeCompare(b.holding.symbol)
    );

  // Group by normalized ticker symbol (or description when symbol is missing)
  const symbolMap = new Map<
    string,
    {
      symbol: string;
      description: string;
      currency: string;
      shares: number;
      marketValue: number;
      costBasisSum: number;
      costBasisCoverageValue: number;
      costBasisCount: number;
      positionCount: number;
      accountIds: Set<string>;
      accountNames: Set<string>;
    }
  >();

  for (const pos of positions) {
    const sym = pos.holding.symbol.trim().toUpperCase();
    const groupKey = sym || `DESC:${pos.holding.description.trim().toLowerCase()}`;
    let entry = symbolMap.get(groupKey);
    if (!entry) {
      entry = {
        symbol: sym || '—',
        description: pos.holding.description,
        currency: pos.holding.currency || 'USD',
        shares: 0,
        marketValue: 0,
        costBasisSum: 0,
        costBasisCoverageValue: 0,
        costBasisCount: 0,
        positionCount: 0,
        accountIds: new Set<string>(),
        accountNames: new Set<string>(),
      };
      symbolMap.set(groupKey, entry);
    }
    entry.shares += pos.holding.shares;
    entry.marketValue += pos.holding.marketValue;
    entry.positionCount += 1;
    entry.accountIds.add(pos.accountId);
    entry.accountNames.add(pos.accountName);
    if (pos.totalCostBasis !== undefined) {
      entry.costBasisSum += pos.totalCostBasis;
      entry.costBasisCoverageValue += pos.holding.marketValue;
      entry.costBasisCount += 1;
    }
  }

  const bySymbol: AggregatedSymbolHolding[] = Array.from(symbolMap.entries())
    .map(([key, g]) => {
      const marketValue = Math.round(g.marketValue * 100) / 100;
      const totalCostBasis =
        g.costBasisCount > 0 ? Math.round(g.costBasisSum * 100) / 100 : undefined;
      const gainDollar =
        totalCostBasis !== undefined
          ? Math.round((g.costBasisCoverageValue - totalCostBasis) * 100) / 100
          : undefined;
      const gainPct =
        totalCostBasis !== undefined && totalCostBasis > 0 && gainDollar !== undefined
          ? (gainDollar / totalCostBasis) * 100
          : undefined;
      const unitPrice =
        g.shares > 0 && Number.isFinite(marketValue / g.shares)
          ? marketValue / g.shares
          : undefined;
      const allocationPct = totalMarketValue > 0 ? (marketValue / totalMarketValue) * 100 : 0;

      return {
        key,
        symbol: g.symbol,
        description: g.description,
        currency: g.currency,
        shares: g.shares,
        marketValue,
        unitPrice,
        totalCostBasis,
        gainDollar,
        gainPct,
        allocationPct,
        accountIds: Array.from(g.accountIds),
        accountNames: Array.from(g.accountNames),
        positionCount: g.positionCount,
        hasPartialCostBasis: g.costBasisCount > 0 && g.costBasisCount < g.positionCount,
      };
    })
    .sort((a, b) => b.marketValue - a.marketValue || a.symbol.localeCompare(b.symbol));

  const totalCostBasis = hasAnyCostBasis ? Math.round(costBasisSum * 100) / 100 : undefined;
  const roundedCoverage = Math.round(costBasisCoverageValue * 100) / 100;
  const totalGainDollar =
    totalCostBasis !== undefined
      ? Math.round((roundedCoverage - totalCostBasis) * 100) / 100
      : undefined;
  const totalGainPct =
    totalCostBasis !== undefined && totalCostBasis > 0 && totalGainDollar !== undefined
      ? (totalGainDollar / totalCostBasis) * 100
      : undefined;

  return {
    positions,
    bySymbol,
    accountsWithHoldings,
    totalMarketValue,
    totalCostBasis,
    costBasisCoverageValue: roundedCoverage,
    totalGainDollar,
    totalGainPct,
    positionCount: positions.length,
    uniqueSymbolCount: bySymbol.length,
  };
}
