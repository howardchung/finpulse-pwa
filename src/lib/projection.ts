/**
 * Deterministic future net worth projection.
 *
 * Model (annual steps, all money inputs in today's dollars):
 * - Points are balances on Jan 1 of their year. The first point is
 *   Jan 1 of next year at the current net worth (today is treated as
 *   year-end, so the days until Jan 1 are ignored).
 * - Each step into a Jan 1 point applies one year of growth at
 *   `expectedReturnPct` to the prior balance, then adds the just-completed
 *   year's cash flow (end-of-year saving, so a year's saving earns no
 *   growth until the following year). The income/Social Security/expense
 *   columns on a point are that just-completed year's amounts.
 * - Before retirement age the household earns `annualIncome`; income
 *   stops at retirement age, while `annualSocialSecurity` starts at
 *   `socialSecurityStartAge` (which may be later, creating a gap years
 *   funded only by the portfolio, or earlier, overlapping income).
 * - Income, expenses, and Social Security are all indexed to inflation.
 * - `expectedReturnPct` is treated as a nominal return, so each year's
 *   point also carries `netWorthReal`: the nominal balance deflated back
 *   to today's dollars by cumulative inflation.
 * - Taxes, contribution limits, and changing savings behavior are ignored.
 */

/** User-configurable projection assumptions (persisted in `user.json`). */
export interface NetWorthProjectionConfig {
  /**
   * Birth year. The age reached in a given calendar year is
   * `year - birthYear`, so projections stay correctly anchored as time
   * passes without manual updates. Only the year is stored (no birthdate).
   */
  birthYear: number;
  /** Age at which income stops. */
  retirementAge: number;
  /** Age at which Social Security begins. */
  socialSecurityStartAge: number;
  /** Project through this age (inclusive). */
  planToAge: number;
  /** Annual pre-retirement income in today's dollars. */
  annualIncome: number;
  /** Annual expenses in today's dollars (all years). */
  annualExpenses: number;
  /** Annual Social Security benefit from its start age, in today's dollars. */
  annualSocialSecurity: number;
  /** Expected annual investment growth, percent (nominal). */
  expectedReturnPct: number;
  /** Expected annual inflation, percent. */
  inflationPct: number;
}

export interface NetWorthProjectionInputs extends NetWorthProjectionConfig {
  /** Starting net worth in today's dollars (may be negative). */
  currentNetWorth: number;
}

export interface NetWorthProjectionPoint {
  /** Age reached during the calendar year just completed before this Jan 1. */
  age: number;
  /** Calendar year of this Jan 1 balance. */
  year: number;
  /** Nominal projected net worth on Jan 1 of `year`. */
  netWorth: number;
  /** Net worth in today's dollars (nominal deflated by cumulative inflation). */
  netWorthReal: number;
  income: number;
  socialSecurity: number;
  expenses: number;
  cashFlow: number;
  retired: boolean;
}

export interface NetWorthProjection {
  points: NetWorthProjectionPoint[];
  /** First point at/after retirement age, or null if retirement is past the plan horizon. */
  atRetirement: NetWorthProjectionPoint | null;
  final: NetWorthProjectionPoint;
  /** First age at which projected net worth goes negative, or null if it never does. */
  depletionAge: number | null;
}

const MAX_AGE = 120;
const MAX_MONEY = 1e12;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampAge(value: number, fallback: number): number {
  return Math.min(MAX_AGE, Math.max(0, Math.round(finiteOr(value, fallback))));
}

function clampMoney(value: number): number {
  return Math.min(MAX_MONEY, Math.max(0, finiteOr(value, 0)));
}

function clampPct(value: number): number {
  // Percent values outside -50%..100%/yr produce nonsense compounding.
  return Math.min(100, Math.max(-50, finiteOr(value, 0)));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function projectNetWorth(
  inputs: NetWorthProjectionInputs,
  referenceYear: number = new Date().getFullYear()
): NetWorthProjection {
  const year0 = Number.isFinite(referenceYear) ? Math.round(referenceYear) : new Date().getFullYear();
  // Age reached during the reference year; a missing/invalid birth year
  // falls back to age 40 in the reference year.
  const birthYear = Math.round(finiteOr(inputs.birthYear, year0 - 40));
  const startingAge = clampAge(year0 - birthYear, 40);
  const planToAge = Math.max(startingAge, clampAge(inputs.planToAge, 100));
  const retirementAge = clampAge(inputs.retirementAge, 65);
  const socialSecurityStartAge = clampAge(inputs.socialSecurityStartAge, 67);
  const startBalance = Math.min(MAX_MONEY, Math.max(-MAX_MONEY, finiteOr(inputs.currentNetWorth, 0)));
  const annualIncome = clampMoney(inputs.annualIncome);
  const annualExpenses = clampMoney(inputs.annualExpenses);
  const annualSocialSecurity = clampMoney(inputs.annualSocialSecurity);
  const growth = clampPct(inputs.expectedReturnPct) / 100;
  const inflation = clampPct(inputs.inflationPct) / 100;

  const points: NetWorthProjectionPoint[] = [
    {
      age: startingAge,
      // First point: Jan 1 of next year, at today's balance.
      year: year0 + 1,
      netWorth: round2(startBalance),
      netWorthReal: round2(startBalance),
      income: 0,
      socialSecurity: 0,
      expenses: 0,
      cashFlow: 0,
      retired: startingAge >= retirementAge,
    },
  ];

  let balance = startBalance;
  let depletionAge: number | null = null;

  for (let age = startingAge + 1; age <= planToAge; age += 1) {
    const t = age - startingAge;
    const inflationFactor = Math.pow(1 + inflation, t);
    const retired = age >= retirementAge;

    const income = retired ? 0 : annualIncome * inflationFactor;
    const socialSecurity = age >= socialSecurityStartAge ? annualSocialSecurity * inflationFactor : 0;
    const expenses = annualExpenses * inflationFactor;
    const cashFlow = income + socialSecurity - expenses;

    balance = balance * (1 + growth) + cashFlow;
    if (depletionAge === null && balance < 0) depletionAge = age;

    points.push({
      age,
      // Jan 1 balance after the just-completed year (age `age` was reached
      // during that year).
      year: year0 + t + 1,
      netWorth: round2(balance),
      netWorthReal: round2(balance / inflationFactor),
      income: round2(income),
      socialSecurity: round2(socialSecurity),
      expenses: round2(expenses),
      cashFlow: round2(cashFlow),
      retired,
    });
  }

  return {
    points,
    atRetirement: points.find((p) => p.age >= retirementAge) ?? null,
    final: points[points.length - 1],
    depletionAge,
  };
}
