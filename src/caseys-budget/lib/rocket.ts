import type { RocketCategorySummary } from './sheet';

export type RocketView = '6m' | '12m' | string;

export interface RocketMetric {
  target: number;
  fullPeriodTarget: number;
  actual: number | null;
  avgMonthly: number | null;
  delta: number | null;
  recordedCount: number;
  windowSize: number;
}

export function getRecordedMonths(
  months: string[],
  categories: RocketCategorySummary[],
  grandTotal: RocketCategorySummary | null
): string[] {
  return months.filter(
    (m) =>
      categories.some((c) => c.actuals[m] !== null && c.actuals[m] !== undefined) ||
      (grandTotal?.actuals[m] !== null && grandTotal?.actuals[m] !== undefined)
  );
}

export function getWindowMonths(
  months: string[],
  categories: RocketCategorySummary[],
  grandTotal: RocketCategorySummary | null,
  view: RocketView
): string[] {
  if (view === '6m' || view === '12m') {
    const windowSize = view === '6m' ? 6 : 12;
    const recorded = getRecordedMonths(months, categories, grandTotal);
    return recorded.slice(-windowSize);
  }
  return view ? [view] : [];
}

export function computeRocketMetric(
  summary: RocketCategorySummary,
  windowMonths: string[],
  view: RocketView
): RocketMetric {
  if (view !== '6m' && view !== '12m') {
    const actual = view ? (summary.actuals[view] ?? null) : null;
    const target = summary.monthlyTarget;
    return {
      target,
      fullPeriodTarget: target,
      actual,
      avgMonthly: null,
      delta: actual !== null ? actual - target : null,
      recordedCount: actual !== null ? 1 : 0,
      windowSize: 1,
    };
  }

  const windowSize = view === '6m' ? 6 : 12;
  const fullPeriodTarget =
    view === '12m' ? summary.annualTarget : summary.monthlyTarget * 6;

  let sum = 0;
  let recordedCount = 0;
  for (const m of windowMonths) {
    const val = summary.actuals[m];
    if (val !== null && val !== undefined) {
      sum += val;
      recordedCount++;
    }
  }

  const target =
    recordedCount === 0
      ? fullPeriodTarget
      : recordedCount === 12 && view === '12m'
        ? summary.annualTarget
        : summary.monthlyTarget * recordedCount;

  const actual = recordedCount > 0 ? sum : null;
  const avgMonthly = recordedCount > 1 && actual !== null ? actual / recordedCount : null;
  const delta = actual !== null ? actual - target : null;

  return {
    target,
    fullPeriodTarget,
    actual,
    avgMonthly,
    delta,
    recordedCount,
    windowSize,
  };
}
