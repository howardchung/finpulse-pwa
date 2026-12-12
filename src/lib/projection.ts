/**
 * Deterministic future net worth projection.
 *
 * Model (annual steps, all money inputs in today's dollars):
 * - A point's `age` is the age reached during its calendar `year`
 *   (`year - birthYear`), so Year and Age in the table line up. The
 *   first point is the current year at today's balance (as of the
 *   reference date). Every later point is the balance on Jan 1 of its
 *   year. A point's income/Social Security/expense columns are that
 *   calendar year's amounts.
 * - The first point's flows cover only the remainder of the current
 *   year: annual income/Social Security/expenses scaled by the
 *   remaining fraction of the year (`1 - elapsed`), at today's
 *   dollars, subject to the retirement/Social Security status of the
 *   age reached this year. The step into Jan 1 of next year therefore
 *   applies fractional growth, `(1 + g)^remaining`, to today's
 *   balance, then adds that remaining cash flow.
 * - Each later step into a Jan 1 point applies one year of growth at
 *   `expectedReturnPct` to the prior balance, then adds the prior
 *   year's cash flow (end-of-year saving, so a year's saving earns no
 *   growth until the following year). A Jan 1 balance thus does not
 *   yet include its own year's flows; they land in the next Jan 1.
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
  /** Age reached during calendar year `year` (`year - birthYear`). */
  age: number;
  /**
   * Calendar year of this point. The balance is today's balance for
   * the first (current) year and the Jan 1 balance for later years.
   */
  year: number;
  /** Nominal projected net worth today, or on Jan 1 of `year`. */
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
  referenceYear: number = new Date().getFullYear(),
  referenceDate: Date = new Date()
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

  // First point is today, in the current year. Its flows are the
  // remainder of this year still to come: current-year income/Social
  // Security/expenses (status by the age reached this year) at today's
  // dollars, scaled by the fraction of the year remaining.
  const yearStartMs = new Date(year0, 0, 1).getTime();
  const yearEndMs = new Date(year0 + 1, 0, 1).getTime();
  const referenceMs = referenceDate?.getTime();
  const elapsedFraction = Number.isFinite(referenceMs)
    ? Math.min(1, Math.max(0, (referenceMs - yearStartMs) / (yearEndMs - yearStartMs)))
    : 0;
  const remainingFraction = 1 - elapsedFraction;
  const remainingIncome =
    startingAge >= retirementAge ? 0 : annualIncome * remainingFraction;
  const remainingSocialSecurity =
    startingAge >= socialSecurityStartAge ? annualSocialSecurity * remainingFraction : 0;
  const remainingExpenses = annualExpenses * remainingFraction;
  const remainingCashFlow = remainingIncome + remainingSocialSecurity - remainingExpenses;

  const points: NetWorthProjectionPoint[] = [
    {
      // First point: today's balance in the current year.
      age: startingAge,
      year: year0,
      netWorth: round2(startBalance),
      netWorthReal: round2(startBalance),
      income: round2(remainingIncome),
      socialSecurity: round2(remainingSocialSecurity),
      expenses: round2(remainingExpenses),
      cashFlow: round2(remainingCashFlow),
      retired: startingAge >= retirementAge,
    },
  ];

  let balance = startBalance;
  // Cash flow that carries the balance into the next point: the
  // remaining current-year flow for the step to Jan 1 next year, then
  // each full year's flow for the step after it.
  let prevCashFlow = remainingCashFlow;
  let depletionAge: number | null = null;

  for (let age = startingAge + 1; age <= planToAge; age += 1) {
    const t = age - startingAge;
    const inflationFactor = Math.pow(1 + inflation, t);
    const retired = age >= retirementAge;

    const income = retired ? 0 : annualIncome * inflationFactor;
    const socialSecurity = age >= socialSecurityStartAge ? annualSocialSecurity * inflationFactor : 0;
    const expenses = annualExpenses * inflationFactor;
    const cashFlow = income + socialSecurity - expenses;

    // Jan 1 balance of this year: the prior balance grown over the
    // elapsed period (only the remainder of the current year for the
    // first step, a full year thereafter), plus the prior year's flow.
    const growthPeriod = t === 1 ? remainingFraction : 1;
    balance = balance * Math.pow(1 + growth, growthPeriod) + prevCashFlow;
    if (depletionAge === null && balance < 0) depletionAge = age;

    points.push({
      age,
      // Jan 1 of the year in which `age` is reached; this year's own
      // flows (above) land in the next point's balance.
      year: year0 + t,
      netWorth: round2(balance),
      // Deflated by the years from the reference date to this Jan 1.
      netWorthReal: round2(balance / Math.pow(1 + inflation, t - elapsedFraction)),
      income: round2(income),
      socialSecurity: round2(socialSecurity),
      expenses: round2(expenses),
      cashFlow: round2(cashFlow),
      retired,
    });
    prevCashFlow = cashFlow;
  }

  return {
    points,
    atRetirement: points.find((p) => p.age >= retirementAge) ?? null,
    final: points[points.length - 1],
    depletionAge,
  };
}
