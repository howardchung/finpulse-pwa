import type { Account, Category, NetWorthSnapshot, Transaction } from '../types';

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
  transactions: Transaction[];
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
  transactions: Transaction[];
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

  for (const tx of transactions) {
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

  for (const tx of transactions) {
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

/**
 * Aggregates transactions by category for expenses or income. Refunds on
 * expense categories net against spend instead of being ignored or counted as
 * income; transfers are always excluded.
 */
export function aggregateByCategory(
  transactions: Transaction[],
  categories: Category[],
  mode: 'expense' | 'income' = 'expense'
): CategoryAggregate[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, Transaction[]>();

  for (const tx of transactions) {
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
  mode: 'expense' | 'income' = 'expense'
): MerchantAggregate[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, Transaction[]>();

  for (const tx of transactions) {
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

    rows.push({
      merchant,
      primaryCategoryId,
      primaryCategoryName: primaryCat?.name || 'Uncategorized',
      primaryCategoryColor: primaryCat?.color || '#94a3b8',
      total: Math.round(total * 100) / 100,
      count: txs.length,
      average: Math.round((total / txs.length) * 100) / 100,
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
 * Builds a complete Net Worth Over Time series by combining:
 * 1. Back-calculated monthly points from current account balances & transaction history
 * 2. Recorded SimpleFIN sync snapshots & user-added manual historical snapshots
 */
export function buildNetWorthSeries(
  accounts: Account[],
  transactions: Transaction[],
  snapshots: NetWorthSnapshot[],
  monthsCount: number = 12,
  referenceDate: Date = new Date()
): NetWorthSnapshot[] {
  const byDate = new Map<string, NetWorthSnapshot>();

  // Back-calculate end-of-month balances from current account balances
  const runningBalances = new Map<string, number>();
  for (const acc of accounts) {
    const signed =
      (acc.type === 'credit' || acc.type === 'loan') && acc.balance > 0
        ? -acc.balance
        : acc.balance;
    runningBalances.set(acc.id, signed);
  }

  // Group transactions by YYYY-MM descending
  const txByMonth = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    const ym = tx.date.slice(0, 7);
    const list = txByMonth.get(ym) || [];
    list.push(tx);
    txByMonth.set(ym, list);
  }

  const monthKeys: string[] = [];
  for (let i = 0; i < monthsCount; i++) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthKeys.push(ym);
  }

  for (let i = 0; i < monthKeys.length; i++) {
    const ym = monthKeys[i];
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const dateStr =
      i === 0
        ? `${referenceDate.getFullYear()}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}-${String(referenceDate.getDate()).padStart(2, '0')}`
        : `${ym}-${String(lastDay).padStart(2, '0')}`;

    let assets = 0;
    let liabilities = 0;
    for (const [, bal] of runningBalances.entries()) {
      if (bal >= 0) assets += bal;
      else liabilities += Math.abs(bal);
    }

    byDate.set(dateStr, {
      date: dateStr,
      assets: Math.round(assets * 100) / 100,
      liabilities: Math.round(liabilities * 100) / 100,
      netWorth: Math.round((assets - liabilities) * 100) / 100,
      source: 'reconstructed',
    });

    // Undo this month's transactions to step backward to the prior month
    const monthTxs = txByMonth.get(ym) || [];
    for (const tx of monthTxs) {
      if (runningBalances.has(tx.accountId)) {
        runningBalances.set(tx.accountId, (runningBalances.get(tx.accountId) || 0) - tx.amount);
      }
    }
  }

  // Overlay recorded sync & manual snapshots (higher authority)
  for (const snap of snapshots) {
    byDate.set(snap.date, snap);
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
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

  // Build YTD comparison series against S&P 500
  const dateMap = new Map<string, { investmentsPct: number | null; sp500Pct: number | null }>();

  const spPoints =
    sp500Series.length > 55
      ? sp500Series.filter((_, i) => i === 0 || i === sp500Series.length - 1 || i % 5 === 0)
      : sp500Series;

  for (const pt of spPoints) {
    dateMap.set(pt.date, { investmentsPct: null, sp500Pct: pt.pctReturn });
  }

  const todayStr = `${year}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}-${String(
    referenceDate.getDate()
  ).padStart(2, '0')}`;

  const startDateAnchor = spPoints[0]?.date || yearStart;
  const endDateAnchor = spPoints[spPoints.length - 1]?.date || todayStr;

  const recordedInvPoints = new Map<string, number>();
  recordedInvPoints.set(startDateAnchor, 0);

  for (const s of snapshots) {
    if (s.date >= yearStart && typeof s.investments === 'number' && ytdStartValue > 0) {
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
