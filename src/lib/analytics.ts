import type { Account, Category, NetWorthSnapshot, Transaction } from '../types';
import { expandTransactionSplits, type ExpandedTransaction } from './splits';

export interface MonthlyCashFlowPoint {
  month: string; // YYYY-MM
  label: string; // e.g., "Jan 26"
  income: number;
  spend: number;
  net: number;
  savingsRate: number; // 0..100
}

export interface CategoryAggregate {
  categoryId: string;
  name: string;
  color: string;
  kind: Category['kind'];
  total: number;
  count: number;
  average: number;
  percentOfTotal: number;
  monthlyBudget?: number;
  transactions: ExpandedTransaction[];
}

export interface MerchantAggregate {
  merchant: string;
  primaryCategoryId: string;
  primaryCategoryName: string;
  primaryCategoryColor: string;
  total: number;
  count: number;
  average: number;
  percentOfTotal: number;
  transactions: ExpandedTransaction[];
}

export type TimeframeKey = 'this_month' | 'last_month' | '3m' | '6m' | 'ytd' | '12m' | 'all';

export function getDateRangeForTimeframe(
  timeframe: TimeframeKey,
  referenceDate: Date = new Date()
): { start: string; end: string } {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth(); // 0-indexed

  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const end = toIso(referenceDate);

  switch (timeframe) {
    case 'this_month':
      return { start: toIso(new Date(year, month, 1)), end };
    case 'last_month': {
      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0);
      return { start: toIso(startDate), end: toIso(endDate) };
    }
    case '3m':
      return { start: toIso(new Date(year, month - 2, 1)), end };
    case '6m':
      return { start: toIso(new Date(year, month - 5, 1)), end };
    case 'ytd':
      return { start: `${year}-01-01`, end };
    case '12m':
      return { start: toIso(new Date(year, month - 11, 1)), end };
    case 'all':
    default:
      return { start: '1970-01-01', end: '2999-12-31' };
  }
}

export function filterTransactionsByTimeframe(
  transactions: Transaction[],
  timeframe: TimeframeKey,
  referenceDate: Date = new Date()
): Transaction[] {
  const { start, end } = getDateRangeForTimeframe(timeframe, referenceDate);
  return transactions.filter((t) => t.date >= start && t.date <= end);
}

/**
 * Returns the number of calendar months represented by a timeframe, used to
 * scale monthly category budgets for multi-month views.
 * For `'all'`, counts inclusive calendar months from the earliest to latest
 * transaction date (at least 1).
 */
export function getMonthsForTimeframe(
  timeframe: TimeframeKey,
  transactions: Transaction[] = [],
  referenceDate: Date = new Date()
): number {
  switch (timeframe) {
    case 'this_month':
    case 'last_month':
      return 1;
    case '3m':
      return 3;
    case '6m':
      return 6;
    case 'ytd':
      return referenceDate.getMonth() + 1;
    case '12m':
      return 12;
    case 'all':
    default: {
      let minYm: string | null = null;
      let maxYm: string | null = null;
      for (const tx of transactions) {
        if (!tx.date || !/^\d{4}-\d{2}/.test(tx.date)) continue;
        const ym = tx.date.slice(0, 7);
        if (minYm === null || ym < minYm) minYm = ym;
        if (maxYm === null || ym > maxYm) maxYm = ym;
      }
      if (!minYm || !maxYm) return 1;
      const [minY, minM] = minYm.split('-').map(Number);
      const [maxY, maxM] = maxYm.split('-').map(Number);
      const span = (maxY - minY) * 12 + (maxM - minM) + 1;
      return Math.max(1, span);
    }
  }
}

/**
 * Sums the monthly budgets of all expense categories with a positive finite
 * `monthlyBudget`, scaled by the number of months in the timeframe.
 */
export function computeTotalBudgetForTimeframe(
  categories: Category[],
  months: number
): number {
  if (!Number.isFinite(months) || months <= 0) return 0;
  const monthlyTotal = categories.reduce((sum, cat) => {
    if (
      cat.kind === 'expense' &&
      typeof cat.monthlyBudget === 'number' &&
      Number.isFinite(cat.monthlyBudget) &&
      cat.monthlyBudget > 0
    ) {
      return sum + cat.monthlyBudget;
    }
    return sum;
  }, 0);
  return Math.round(monthlyTotal * months * 100) / 100;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Number(m) - 1;
  if (idx < 0 || idx > 11) return ym;
  return `${MONTH_SHORT[idx]} '${y.slice(2)}`;
}

/**
 * Computes monthly income, spending, net cash flow, and savings rate.
 * Excludes transfer categories so internal moves & CC payments don't double-count.
 * Refunds on expense categories net against spend, so spend is signed and can be
 * negative in a month with more refunds than purchases.
 */
export function computeMonthlyCashFlow(
  transactions: Transaction[],
  categories: Category[],
  monthsCount: number = 12,
  referenceDate: Date = new Date()
): MonthlyCashFlowPoint[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const buckets = new Map<string, { income: number; spend: number }>();

  // Pre-seed the last N months so empty months still appear cleanly on charts
  for (let i = monthsCount - 1; i >= 0; i--) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, { income: 0, spend: 0 });
  }

  for (const tx of expandTransactionSplits(transactions)) {
    const key = tx.date.slice(0, 7);
    const bucket = buckets.get(key);
    if (!bucket) continue;

    const cat = catMap.get(tx.categoryId);
    // Signed contributions make this order-independent: a refund always nets
    // against spend instead of being clamped away based on processing order.
    bucket.income += flowAmount(tx, cat, 'income') ?? 0;
    bucket.spend += flowAmount(tx, cat, 'expense') ?? 0;
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, { income, spend }]) => {
      const net = income - spend;
      const savingsRate = income > 0 ? Math.round((net / income) * 1000) / 10 : 0;
      return {
        month,
        label: formatMonthLabel(month),
        income: Math.round(income * 100) / 100,
        spend: Math.round(spend * 100) / 100,
        net: Math.round(net * 100) / 100,
        savingsRate,
      };
    });
}

/**
 * Signed amount a transaction contributes to a flow mode. Shared by the
 * category & merchant aggregations so both net refunds exactly like
 * `computeMonthlyCashFlow`:
 * - Transfers are excluded.
 * - Expense mode: outflows plus positive amounts booked to an expense category
 *   (refunds/reimbursements) contribute as negative spend.
 * - Income mode: inflows not booked to an expense category, so a refund is not
 *   double-counted as income.
 * Returns null when the transaction does not belong to the flow.
 */
function flowAmount(
  tx: Transaction,
  cat: Category | undefined,
  mode: 'expense' | 'income'
): number | null {
  if (cat?.kind === 'transfer') return null;
  if (mode === 'expense') {
    if (tx.amount < 0) return -tx.amount;
    return tx.amount > 0 && cat?.kind === 'expense' ? -tx.amount : null;
  }
  return tx.amount > 0 && cat?.kind !== 'expense' ? tx.amount : null;
}

export interface CashFlowSummary {
  income: number;
  spend: number;
  net: number;
  savingsRate: number;
}

/**
 * Signed income/spend summary for an arbitrary set of transactions. Shares
 * `flowAmount` with `computeMonthlyCashFlow` and the category/merchant
 * aggregations so refund attribution is identical everywhere.
 */
export function summarizeCashFlow(
  transactions: Transaction[],
  categories: Category[]
): CashFlowSummary {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  let income = 0;
  let spend = 0;

  for (const tx of expandTransactionSplits(transactions)) {
    const cat = catMap.get(tx.categoryId);
    income += flowAmount(tx, cat, 'income') ?? 0;
    spend += flowAmount(tx, cat, 'expense') ?? 0;
  }

  const net = income - spend;
  return {
    income: Math.round(income * 100) / 100,
    spend: Math.round(spend * 100) / 100,
    net: Math.round(net * 100) / 100,
    savingsRate: income > 0 ? Math.round((net / income) * 1000) / 10 : 0,
  };
}

export interface AggregationOptions {
  excludeCategoryIds?: ReadonlySet<string>;
}

/**
 * Aggregates transactions by category for expenses or income. Refunds on
 * expense categories net against spend instead of being ignored or counted as
 * income; transfers are always excluded.
 */
export function aggregateByCategory(
  transactions: Transaction[],
  categories: Category[],
  mode: 'expense' | 'income' = 'expense',
  options?: AggregationOptions
): CategoryAggregate[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const excluded = options?.excludeCategoryIds;
  const groups = new Map<string, ExpandedTransaction[]>();

  for (const tx of expandTransactionSplits(transactions)) {
    if (excluded?.has(tx.categoryId)) continue;
    const cat = catMap.get(tx.categoryId);
    if (flowAmount(tx, cat, mode) === null) continue;

    const list = groups.get(tx.categoryId) || [];
    list.push(tx);
    groups.set(tx.categoryId, list);
  }

  let grandTotal = 0;
  const rows: CategoryAggregate[] = [];

  for (const [categoryId, txs] of groups.entries()) {
    const cat = catMap.get(categoryId) || {
      id: categoryId,
      name: 'Uncategorized',
      kind: mode,
      color: '#94a3b8',
    };
    const total = txs.reduce((sum, t) => {
      const amount = flowAmount(t, catMap.get(t.categoryId), mode);
      return sum + (amount ?? 0);
    }, 0);
    grandTotal += total;
    rows.push({
      categoryId,
      name: cat.name,
      color: cat.color,
      kind: cat.kind,
      total: Math.round(total * 100) / 100,
      count: txs.length,
      average: Math.round((total / txs.length) * 100) / 100,
      percentOfTotal: 0,
      monthlyBudget: cat.monthlyBudget,
      transactions: txs.sort((a, b) => b.timestamp - a.timestamp),
    });
  }

  return rows
    .map((r) => ({
      ...r,
      percentOfTotal: grandTotal > 0 ? Math.round((r.total / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Aggregates transactions by normalized merchant name for expenses or income.
 * Uses the same refund-netting rules as `aggregateByCategory` so both views
 * report identical totals.
 */
export function aggregateByMerchant(
  transactions: Transaction[],
  categories: Category[],
  mode: 'expense' | 'income' = 'expense',
  options?: AggregationOptions
): MerchantAggregate[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const excluded = options?.excludeCategoryIds;
  const groups = new Map<string, ExpandedTransaction[]>();

  for (const tx of expandTransactionSplits(transactions)) {
    if (excluded?.has(tx.categoryId)) continue;
    const cat = catMap.get(tx.categoryId);
    if (flowAmount(tx, cat, mode) === null) continue;

    const key = tx.merchant || 'Unknown Merchant';
    const list = groups.get(key) || [];
    list.push(tx);
    groups.set(key, list);
  }

  let grandTotal = 0;
  const rows: MerchantAggregate[] = [];

  for (const [merchant, txs] of groups.entries()) {
    const total = txs.reduce((sum, t) => {
      const amount = flowAmount(t, catMap.get(t.categoryId), mode);
      return sum + (amount ?? 0);
    }, 0);
    grandTotal += total;

    // Pick most frequent category for this merchant
    const catCounts = new Map<string, number>();
    for (const t of txs) {
      catCounts.set(t.categoryId, (catCounts.get(t.categoryId) || 0) + 1);
    }
    let primaryCategoryId = 'uncategorized';
    let bestCount = -1;
    for (const [cid, count] of catCounts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        primaryCategoryId = cid;
      }
    }
    const primaryCat = catMap.get(primaryCategoryId);

    const distinctTxCount = new Set(txs.map((t) => t.parentTransactionId ?? t.id)).size;

    rows.push({
      merchant,
      primaryCategoryId,
      primaryCategoryName: primaryCat?.name || 'Uncategorized',
      primaryCategoryColor: primaryCat?.color || '#94a3b8',
      total: Math.round(total * 100) / 100,
      count: distinctTxCount,
      average: Math.round((total / distinctTxCount) * 100) / 100,
      percentOfTotal: 0,
      transactions: txs.sort((a, b) => b.timestamp - a.timestamp),
    });
  }

  return rows
    .map((r) => ({
      ...r,
      percentOfTotal: grandTotal > 0 ? Math.round((r.total / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Computes current Assets, Liabilities, and Net Worth from accounts.
 */
export function computeCurrentNetWorth(accounts: Account[]): {
  assets: number;
  liabilities: number;
  netWorth: number;
} {
  let assets = 0;
  let liabilities = 0;

  for (const acc of accounts) {
    const isLiabilityType = acc.type === 'credit' || acc.type === 'loan';
    if (isLiabilityType || acc.balance < 0) {
      liabilities += Math.abs(acc.balance);
    } else {
      assets += acc.balance;
    }
  }

  return {
    assets: Math.round(assets * 100) / 100,
    liabilities: Math.round(liabilities * 100) / 100,
    netWorth: Math.round((assets - liabilities) * 100) / 100,
  };
}

/**
 * Builds the Net Worth Over Time series from recorded snapshots only:
 * daily per-owner SimpleFIN sync snapshots and user-added manual snapshots.
 * No points are reconstructed from account balances or transaction history,
 * so periods without a sync/manual snapshot simply have no points.
 *
 * Snapshots are deduplicated by (date, owner) — the last entry for a key
 * wins. For `owner === 'All'` (the default), per-owner snapshots on the
 * same date are summed into one household point; legacy household
 * snapshots (no owner) are used for dates with no per-owner snapshots, and
 * a manual household snapshot overrides per-owner values for its date.
 * For a specific owner, only that owner's snapshots are returned (legacy
 * household snapshots are excluded, as their totals span all owners).
 *
 * When `monthsCount` is positive, the series is limited to the last
 * `monthsCount` calendar months including the reference month; a
 * non-positive `monthsCount` returns all recorded snapshots.
 */
export function buildNetWorthSeries(
  snapshots: NetWorthSnapshot[],
  monthsCount: number = 12,
  referenceDate: Date = new Date(),
  owner: string = 'All'
): NetWorthSnapshot[] {
  const byKey = new Map<string, NetWorthSnapshot>();
  for (const snap of snapshots ?? []) {
    byKey.set(`${snap.date}|${snap.owner ?? ''}`, snap);
  }

  const byDate = new Map<string, NetWorthSnapshot[]>();
  for (const snap of byKey.values()) {
    const list = byDate.get(snap.date) || [];
    list.push(snap);
    byDate.set(snap.date, list);
  }

  const series: NetWorthSnapshot[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const entries = byDate.get(date) || [];
    const household = entries.find((s) => !s.owner);
    const perOwner = entries.filter((s) => s.owner);

    if (owner === 'All') {
      if (household?.source === 'manual') {
        series.push(household);
      } else if (perOwner.length > 0) {
        const assets = Math.round(perOwner.reduce((sum, s) => sum + s.assets, 0) * 100) / 100;
        const liabilities =
          Math.round(perOwner.reduce((sum, s) => sum + s.liabilities, 0) * 100) / 100;
        const withInvestments = perOwner.filter((s) => typeof s.investments === 'number');
        series.push({
          date,
          assets,
          liabilities,
          netWorth: Math.round((assets - liabilities) * 100) / 100,
          ...(withInvestments.length > 0
            ? {
                investments:
                  Math.round(
                    withInvestments.reduce((sum, s) => sum + (s.investments as number), 0) * 100
                  ) / 100,
              }
            : {}),
          source: perOwner.some((s) => s.source === 'manual') ? 'manual' : 'sync',
        });
      } else if (household) {
        series.push(household);
      }
    } else {
      const own = perOwner.find((s) => s.owner === owner);
      if (own) series.push(own);
    }
  }

  if (!Number.isFinite(monthsCount) || monthsCount <= 0) return series;

  const cutoff = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth() - (monthsCount - 1),
    1
  );
  const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-01`;
  return series.filter((s) => s.date >= cutoffStr);
}

export interface Sp500Point {
  date: string;
  close: number;
  pctReturn: number;
}

export interface InvestmentYtdSummary {
  year: number;
  investmentAccountCount: number;
  currentValue: number;
  ytdStartValue: number;
  usedManualStart: boolean;
  netContributions: number;
  usedManualContributions: boolean;
  totalBalanceChange: number;
  ytdGainDollar: number; // Market gain (excludes net external contributions)
  ytdReturnPct: number; // Modified Dietz contribution-adjusted % return
  series: Array<{
    date: string;
    investmentsPct: number | null;
    sp500Pct: number | null;
  }>;
}

const INTERNAL_INVESTMENT_FLOW_RE =
  /(dividend|interest|reinvest|distribution|buy\s+shares|investment\s+buy|investment\s+sell|you\s+sold|you\s+bought|redemption\s+from\s+core|redemption\s+into|purchase\s+into\s+fidelity|morning\s+trade|\bspaxx\b|\bfdrxx\b)/i;

function isExternalInvestmentCashFlow(tx: Transaction): boolean {
  const hay = `${tx.description} ${tx.payee} ${tx.merchant}`;
  return !INTERNAL_INVESTMENT_FLOW_RE.test(hay);
}

/**
 * Computes contribution-adjusted (Modified Dietz) YTD performance of accounts with
 * type === 'investment' and aligns it against an S&P 500 YTD daily return series.
 */
export function computeInvestmentYtdPerformance(
  accounts: Account[],
  transactions: Transaction[],
  snapshots: NetWorthSnapshot[],
  sp500Series: Sp500Point[],
  manualYtdStartBalance?: number,
  manualYtdContributions?: number,
  referenceDate: Date = new Date()
): InvestmentYtdSummary {
  const year = referenceDate.getFullYear();
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const yearStartMs = new Date(year, 0, 1).getTime();
  const refMs = Math.max(yearStartMs + 86400000, referenceDate.getTime());
  const totalPeriodMs = refMs - yearStartMs;

  const invAccounts = accounts.filter((a) => a.type === 'investment');
  const invIds = new Set(invAccounts.map((a) => a.id));
  const currentValue =
    Math.round(invAccounts.reduce((sum, a) => sum + a.balance, 0) * 100) / 100;

  const ytdInvTxs = transactions
    .filter((t) => invIds.has(t.accountId) && t.date >= yearStart)
    .sort((a, b) => a.date.localeCompare(b.date));

  const externalFlows = ytdInvTxs.filter(isExternalInvestmentCashFlow);

  // Determine YTD starting investment value
  let ytdStartValue = 0;
  let usedManualStart = false;

  if (typeof manualYtdStartBalance === 'number' && manualYtdStartBalance > 0) {
    ytdStartValue = manualYtdStartBalance;
    usedManualStart = true;
  } else {
    const ytdSnaps = snapshots
      .filter((s) => s.date >= yearStart && typeof s.investments === 'number' && s.investments > 0)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (ytdSnaps.length > 0 && ytdSnaps[0].investments) {
      ytdStartValue = ytdSnaps[0].investments;
    } else {
      const ytdInvTxSum = ytdInvTxs.reduce((sum, t) => sum + t.amount, 0);
      ytdStartValue = Math.max(0, Math.round((currentValue - ytdInvTxSum) * 100) / 100);
    }
  }

  // Compute net external contributions & Modified Dietz time-weighted capital
  let netContributions = 0;
  let weightedContributions = 0;
  let usedManualContributions = false;

  if (typeof manualYtdContributions === 'number' && Number.isFinite(manualYtdContributions)) {
    netContributions = Math.round(manualYtdContributions * 100) / 100;
    weightedContributions = netContributions * 0.5;
    usedManualContributions = true;
  } else {
    for (const tx of externalFlows) {
      netContributions += tx.amount;
      const txMs = Math.min(refMs, Math.max(yearStartMs, tx.timestamp * 1000));
      const weight = (refMs - txMs) / totalPeriodMs;
      weightedContributions += tx.amount * weight;
    }
    netContributions = Math.round(netContributions * 100) / 100;
  }

  const totalBalanceChange = Math.round((currentValue - ytdStartValue) * 100) / 100;
  const ytdGainDollar = Math.round((currentValue - ytdStartValue - netContributions) * 100) / 100;
  const avgCapital = ytdStartValue + weightedContributions;
  const ytdReturnPct =
    avgCapital > 0 ? Math.round((ytdGainDollar / avgCapital) * 10000) / 100 : 0;

  // Build YTD comparison series against S&P 500 (strictly scoped to current calendar year)
  const dateMap = new Map<string, { investmentsPct: number | null; sp500Pct: number | null }>();

  const ytdSp500Series = sp500Series.filter(
    (pt) => pt.date >= yearStart && pt.date <= yearEnd
  );

  const spPoints =
    ytdSp500Series.length > 55
      ? ytdSp500Series.filter((_, i) => i === 0 || i === ytdSp500Series.length - 1 || i % 5 === 0)
      : ytdSp500Series;

  for (const pt of spPoints) {
    dateMap.set(pt.date, { investmentsPct: null, sp500Pct: pt.pctReturn });
  }

  const todayStr = `${year}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}-${String(
    referenceDate.getDate()
  ).padStart(2, '0')}`;

  const startDateAnchor = spPoints[0]?.date || yearStart;
  const lastSpDate = spPoints[spPoints.length - 1]?.date;
  const endDateAnchor = lastSpDate && lastSpDate > todayStr ? lastSpDate : todayStr;

  const recordedInvPoints = new Map<string, number>();
  recordedInvPoints.set(startDateAnchor, 0);

  for (const s of snapshots) {
    if (s.date >= yearStart && s.date <= yearEnd && typeof s.investments === 'number' && ytdStartValue > 0) {
      const snapMs = new Date(`${s.date}T12:00:00`).getTime();
      const elapsedRatio = Math.min(1, Math.max(0, (snapMs - yearStartMs) / totalPeriodMs));
      const contribToDate = usedManualContributions
        ? netContributions * elapsedRatio
        : externalFlows.filter((f) => f.date <= s.date).reduce((sum, f) => sum + f.amount, 0);
      const denom = ytdStartValue + contribToDate * 0.5;
      if (denom > 0) {
        const pct = Math.round(((s.investments - ytdStartValue - contribToDate) / denom) * 10000) / 100;
        recordedInvPoints.set(s.date, pct);
      }
    }
  }
  recordedInvPoints.set(endDateAnchor, ytdReturnPct);

  for (const [d, pct] of recordedInvPoints.entries()) {
    const existing = dateMap.get(d);
    if (existing) {
      existing.investmentsPct = pct;
    } else {
      dateMap.set(d, { investmentsPct: pct, sp500Pct: null });
    }
  }

  const series = Array.from(dateMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, vals]) => ({ date, ...vals }));

  return {
    year,
    investmentAccountCount: invAccounts.length,
    currentValue,
    ytdStartValue,
    usedManualStart,
    netContributions,
    usedManualContributions,
    totalBalanceChange,
    ytdGainDollar,
    ytdReturnPct,
    series,
  };
}
