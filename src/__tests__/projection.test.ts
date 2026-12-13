import { describe, expect, it } from 'vitest';
import {
  projectNetWorth,
  type NetWorthProjectionInputs,
} from '../lib/projection';

const baseInputs: NetWorthProjectionInputs = {
  // Age 30 during the 2026 reference year used below.
  birthYear: 1996,
  retirementAge: 32,
  socialSecurityStartAge: 67,
  planToAge: 35,
  currentNetWorth: 100000,
  annualIncome: 50000,
  annualExpenses: 20000,
  annualSocialSecurity: 0,
  expectedReturnPct: 10,
  inflationPct: 0,
};

// Most tests pin the reference date to Jan 1 of the reference year, so
// the current year is entirely remaining (fraction 1) and the math
// stays in whole years. The fractional-year test passes mid-year.
const jan1 = (year: number) => new Date(year, 0, 1);

describe('future net worth projection', () => {
  it('grows the starting balance, adds yearly cash flow, and stops income at retirement', () => {
    const projection = projectNetWorth(baseInputs, 2026, jan1(2026));

    // First point is today in the current year (age reached in 2026);
    // later points are Jan 1 balances, age = year - birthYear.
    expect(projection.points.map((p) => p.age)).toEqual([30, 31, 32, 33, 34, 35]);
    expect(projection.points.map((p) => p.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031]);
    expect(projection.points[0].netWorth).toBe(100000);
    // At Jan 1 the whole year remains, so first-row flows are a full year.
    // Its growth is a full year on the $100k balance ($10k) plus mid-year
    // growth on the $30k cash flow ($30k * (sqrt(1.10) - 1) ~= $1,464).
    expect(projection.points[0]).toMatchObject({
      income: 50000,
      expenses: 20000,
      cashFlow: 30000,
      growth: 11464.27,
    });
    // Age 31 row is the Jan 1, 2027 balance: $100k * 1.10 + $30k *
    // sqrt(1.10) = 141,464.27. Its own flows/growth are 2027's, shown
    // on this row and credited into the next Jan 1 balance.
    const age31 = projection.points.find((p) => p.age === 31);
    expect(age31?.netWorth).toBe(141464.27);
    expect(age31?.income).toBe(50000);
    expect(age31?.growth).toBe(15610.69);
    // Age 32 (retired) row: Jan 1, 2028 balance, and 2028 itself has
    // no income (its negative cash flow grows mid-year too).
    const age32 = projection.points.find((p) => p.age === 32);
    expect(age32?.netWorth).toBe(187074.96);
    expect(age32?.income).toBe(0);
    expect(age32?.growth).toBe(17731.32);
    expect(age32?.retired).toBe(true);

    // Each balance reconciles forward: next = this + growth + cash flow.
    for (let i = 1; i < projection.points.length; i += 1) {
      const prev = projection.points[i - 1];
      expect(projection.points[i].netWorth).toBeCloseTo(prev.netWorth + prev.growth + prev.cashFlow, 1);
    }

    expect(projection.atRetirement?.age).toBe(32);
    expect(projection.atRetirement?.netWorth).toBe(187074.96);
    expect(projection.final.age).toBe(35);
    expect(projection.final.year).toBe(2031);
    expect(projection.final.netWorth).toBe(179565.62);
    // Zero inflation: nominal and today's dollars agree.
    expect(projection.final.netWorthReal).toBe(179565.62);
    expect(projection.depletionAge).toBeNull();
  });

  it('indexes Social Security and expenses by inflation and reports real balances', () => {
    const projection = projectNetWorth(
      {
        birthYear: 1962,
        retirementAge: 65,
        socialSecurityStartAge: 65,
        planToAge: 66,
        currentNetWorth: 0,
        annualIncome: 10000,
        annualExpenses: 0,
        annualSocialSecurity: 20000,
        expectedReturnPct: 0,
        inflationPct: 10,
      },
      2026,
      jan1(2026)
    );

    // Age 65 row (2027): Jan 1 balance is the current year's $10k of
    // income; 2027's Social Security is $20k inflated one year.
    const age65 = projection.points.find((p) => p.age === 65);
    expect(age65?.socialSecurity).toBe(22000);
    expect(age65?.income).toBe(0);
    expect(age65?.netWorth).toBe(10000);
    expect(age65?.netWorthReal).toBe(9090.91);
    // Age 66 row (2028): Jan 1 balance includes 2027's Social Security.
    const age66 = projection.points.find((p) => p.age === 66);
    expect(age66?.netWorth).toBe(32000);
    expect(age66?.netWorthReal).toBe(26446.28);
  });

  it('starts Social Security at its own start age, leaving a gap after retirement', () => {
    const projection = projectNetWorth(
      {
        birthYear: 1962,
        retirementAge: 65,
        socialSecurityStartAge: 67,
        planToAge: 68,
        currentNetWorth: 0,
        annualIncome: 10000,
        annualExpenses: 0,
        annualSocialSecurity: 20000,
        expectedReturnPct: 0,
        inflationPct: 0,
      },
      2026,
      jan1(2026)
    );

    // Ages 65-66: retired, but Social Security has not started yet.
    const age65 = projection.points.find((p) => p.age === 65);
    expect(age65?.income).toBe(0);
    expect(age65?.socialSecurity).toBe(0);
    expect(projection.points.find((p) => p.age === 66)?.socialSecurity).toBe(0);
    const age67 = projection.points.find((p) => p.age === 67);
    expect(age67?.socialSecurity).toBe(20000);
    // Jan 1, 2030 (age 68 row) is the first balance containing a year of
    // Social Security (2029's, from the age-67 row above).
    expect(projection.points.find((p) => p.age === 68)?.netWorth).toBe(30000);
    expect(projection.atRetirement?.age).toBe(65);

    // A non-finite start age falls back to 67.
    const fallback = projectNetWorth(
      {
        birthYear: 1962,
        retirementAge: 65,
        socialSecurityStartAge: Number.NaN,
        planToAge: 68,
        currentNetWorth: 0,
        annualIncome: 0,
        annualExpenses: 0,
        annualSocialSecurity: 20000,
        expectedReturnPct: 0,
        inflationPct: 0,
      },
      2026,
      jan1(2026)
    );
    expect(fallback.points.find((p) => p.socialSecurity > 0)?.age).toBe(67);
  });

  it('inflates working income and expenses while employed', () => {
    const projection = projectNetWorth(
      {
        ...baseInputs,
        retirementAge: 65,
        planToAge: 32,
        expectedReturnPct: 0,
        inflationPct: 10,
      },
      2026,
      jan1(2026)
    );

    const age31 = projection.points.find((p) => p.age === 31);
    expect(age31?.income).toBe(55000);
    expect(age31?.expenses).toBe(22000);
    expect(age31?.cashFlow).toBe(33000);
    expect(projection.points.find((p) => p.age === 32)?.income).toBe(60500);
    expect(projection.atRetirement).toBeNull();
  });

  it('reports the first age net worth goes negative', () => {
    const projection = projectNetWorth(
      {
        birthYear: 1962,
        retirementAge: 65,
        socialSecurityStartAge: 67,
        planToAge: 70,
        currentNetWorth: 10000,
        annualIncome: 0,
        annualExpenses: 6000,
        annualSocialSecurity: 0,
        expectedReturnPct: 0,
        inflationPct: 0,
      },
      2026,
      jan1(2026)
    );

    expect(projection.points.find((p) => p.age === 65)?.netWorth).toBe(4000);
    expect(projection.points.find((p) => p.age === 66)?.netWorth).toBe(-2000);
    expect(projection.depletionAge).toBe(66);
    expect(projection.final.netWorth).toBeLessThan(0);
  });

  it('anchors ages to birthYear so the calendar mapping survives year rollover', () => {
    const in2026 = projectNetWorth(baseInputs, 2026, jan1(2026));
    const in2027 = projectNetWorth(baseInputs, 2027, jan1(2027));

    // First point is today in the current year; age is the age reached
    // during that calendar year (year - birthYear).
    expect(in2026.points[0]).toMatchObject({ age: 30, year: 2026 });
    expect(in2026.points[1]).toMatchObject({ age: 31, year: 2027 });
    // One year later the same birthYear starts one age older...
    expect(in2027.points[0]).toMatchObject({ age: 31, year: 2027 });
    expect(in2027.points[1]).toMatchObject({ age: 32, year: 2028 });
    // ...but each age still lands in the same calendar year.
    expect(in2027.atRetirement).toMatchObject({ age: 32, year: 2028 });
    expect(in2027.final).toMatchObject({ age: 35, year: 2031 });

    // A non-finite birth year falls back to age 40 in the reference year,
    // which is past the plan horizon, leaving only today's point.
    const fallback = projectNetWorth({ ...baseInputs, birthYear: Number.NaN }, 2026, jan1(2026));
    expect(fallback.points[0]).toMatchObject({ age: 40, year: 2026 });
    expect(fallback.final).toMatchObject({ age: 40, year: 2026, netWorth: 100000 });
  });

  it("shows today's balance first, with remaining-year flows scaled into Jan 1 next year", () => {
    const yearStart = new Date(2028, 0, 1).getTime();
    const yearEnd = new Date(2029, 0, 1).getTime();
    const midYear = new Date(yearStart + (yearEnd - yearStart) / 2);
    const inputs: NetWorthProjectionInputs = {
      birthYear: 1996, // turns 32 during 2028
      retirementAge: 65,
      socialSecurityStartAge: 67,
      planToAge: 33,
      currentNetWorth: 130000,
      annualIncome: 100000,
      annualExpenses: 40000,
      annualSocialSecurity: 0,
      expectedReturnPct: 0,
      inflationPct: 0,
    };

    const projection = projectNetWorth(inputs, 2028, midYear);

    // Half the year remains: today's $130k balance, with income/expenses
    // scaled to the remaining half ($50k / $20k, cash flow $30k).
    expect(projection.points[0]).toMatchObject({
      age: 32,
      year: 2028,
      netWorth: 130000,
      income: 50000,
      expenses: 20000,
      cashFlow: 30000,
      growth: 0,
    });
    // Jan 1, 2029: today's balance plus the remaining cash flow (zero
    // growth), with 2029's full-year flows shown on the row.
    expect(projection.points[1]).toMatchObject({
      age: 33,
      year: 2029,
      netWorth: 160000,
      income: 100000,
      expenses: 40000,
      cashFlow: 60000,
    });

    // With 10% growth, growth over the remaining half year is shown on
    // the first row, including mid-period growth on the remaining
    // flows: 130k * (sqrt(1.10) - 1) ~= $6,345 on the balance plus
    // 30k * ((1.10)^0.25 - 1) ~= $723 on the flows.
    const grown = projectNetWorth({ ...inputs, expectedReturnPct: 10 }, 2028, midYear);
    expect(grown.points[0].netWorth).toBe(130000);
    expect(grown.points[0].growth).toBeCloseTo(7068.56, 1);
    // Jan 1, 2029: 130k * sqrt(1.10) + 30k * (1.10)^0.25 ~= 167,069.
    expect(grown.points[1].netWorth).toBeCloseTo(167068.56, 1);
    expect(grown.points[1].growth).toBeCloseTo(19635.39, 1);
  });

  it('clamps invalid horizons and non-finite inputs instead of producing NaN', () => {
    const noYears = projectNetWorth(
      { ...baseInputs, planToAge: 20, annualIncome: Number.NaN, expectedReturnPct: Number.NaN },
      2026,
      jan1(2026)
    );
    // Plan horizon before the starting age: today's point only.
    expect(noYears.points).toHaveLength(1);
    expect(noYears.final.netWorth).toBe(100000);
    expect(Number.isNaN(noYears.final.netWorthReal)).toBe(false);

    const negativeMoney = projectNetWorth(
      { ...baseInputs, annualIncome: -5000, annualExpenses: -1, annualSocialSecurity: -1 },
      2026,
      jan1(2026)
    );
    const age31 = negativeMoney.points.find((p) => p.age === 31);
    expect(age31?.income).toBe(0);
    expect(age31?.expenses).toBe(0);
  });
});
