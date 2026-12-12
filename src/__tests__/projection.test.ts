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

describe('future net worth projection', () => {
  it('grows the starting balance, adds yearly cash flow, and stops income at retirement', () => {
    const projection = projectNetWorth(baseInputs, 2026);

    // First point is Jan 1 of the current year (back-solved, age 29 turning
    // in 2025); the starting balance lands on Jan 1, 2027 at age 30.
    expect(projection.points.map((p) => p.age)).toEqual([29, 30, 31, 32, 33, 34, 35]);
    expect(projection.points.map((p) => p.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032]);
    expect(projection.points[1].netWorth).toBe(100000);
    // Age 31 (working): 100k * 1.10 + (50k - 20k) = 140k on Jan 1, 2028.
    const age31 = projection.points.find((p) => p.age === 31);
    expect(age31?.netWorth).toBe(140000);
    expect(age31?.income).toBe(50000);
    // Age 32 (retired): 140k * 1.10 + (0 - 20k) = 134k
    const age32 = projection.points.find((p) => p.age === 32);
    expect(age32?.netWorth).toBe(134000);
    expect(age32?.income).toBe(0);
    expect(age32?.retired).toBe(true);

    expect(projection.atRetirement?.age).toBe(32);
    expect(projection.atRetirement?.netWorth).toBe(134000);
    expect(projection.final.age).toBe(35);
    expect(projection.final.year).toBe(2032);
    expect(projection.final.netWorth).toBe(112154);
    // Zero inflation: nominal and today's dollars agree.
    expect(projection.final.netWorthReal).toBe(112154);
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
      2026
    );

    // Age 65: Social Security of $20k in today's dollars inflated one year.
    const age65 = projection.points.find((p) => p.age === 65);
    expect(age65?.socialSecurity).toBe(22000);
    expect(age65?.income).toBe(0);
    expect(age65?.netWorth).toBe(22000);
    expect(age65?.netWorthReal).toBe(20000);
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
      2026
    );

    // Ages 65-66: retired, but Social Security has not started yet.
    const age65 = projection.points.find((p) => p.age === 65);
    expect(age65?.income).toBe(0);
    expect(age65?.socialSecurity).toBe(0);
    expect(projection.points.find((p) => p.age === 66)?.socialSecurity).toBe(0);
    const age67 = projection.points.find((p) => p.age === 67);
    expect(age67?.socialSecurity).toBe(20000);
    expect(age67?.netWorth).toBe(20000);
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
      2026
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
      2026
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
      2026
    );

    expect(projection.points.find((p) => p.age === 65)?.netWorth).toBe(4000);
    expect(projection.points.find((p) => p.age === 66)?.netWorth).toBe(-2000);
    expect(projection.depletionAge).toBe(66);
    expect(projection.final.netWorth).toBeLessThan(0);
  });

  it('anchors ages to birthYear so the calendar mapping survives year rollover', () => {
    const in2026 = projectNetWorth(baseInputs, 2026);
    const in2027 = projectNetWorth(baseInputs, 2027);

    // First point is Jan 1 of the current year; today's balance (starting
    // age) lands on Jan 1 next year.
    expect(in2026.points[0]).toMatchObject({ age: 29, year: 2026 });
    expect(in2026.points[1]).toMatchObject({ age: 30, year: 2027 });
    // One year later the same birthYear starts one age older...
    expect(in2027.points[1]).toMatchObject({ age: 31, year: 2028 });
    // ...but each Jan 1 balance lands in the same calendar year.
    expect(in2027.atRetirement).toMatchObject({ age: 32, year: 2029 });
    expect(in2027.final).toMatchObject({ age: 35, year: 2032 });

    // A non-finite birth year falls back to age 40 in the reference year.
    const fallback = projectNetWorth({ ...baseInputs, birthYear: Number.NaN }, 2026);
    expect(fallback.points[0]).toMatchObject({ age: 39, year: 2026 });
    expect(fallback.points[1]).toMatchObject({ age: 40, year: 2027 });
  });

  it('back-solves Jan 1 of the current year from scaled year-to-date flows', () => {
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

    // Half the year elapsed: scaled income $50k, expenses $20k, cash flow $30k.
    // Zero growth: Jan 1 balance = $130k - $30k = $100k, at age turning in 2027.
    expect(projection.points[0]).toMatchObject({
      age: 31,
      year: 2028,
      netWorth: 100000,
      income: 50000,
      expenses: 20000,
      cashFlow: 30000,
    });
    // Jan 1, 2029 carries today's balance with no completed projected year.
    expect(projection.points[1]).toMatchObject({ age: 32, year: 2029, netWorth: 130000, cashFlow: 0 });

    // With 10% growth the back-solve also reverses half a year of growth:
    // (130k - 30k) / sqrt(1.10) ~= 95,346.
    const grown = projectNetWorth({ ...inputs, expectedReturnPct: 10 }, 2028, midYear);
    expect(grown.points[0].netWorth).toBeCloseTo(95346.26, 0);
  });

  it('clamps invalid horizons and non-finite inputs instead of producing NaN', () => {
    const noYears = projectNetWorth(
      { ...baseInputs, planToAge: 20, annualIncome: Number.NaN, expectedReturnPct: Number.NaN },
      2026
    );
    // Jan 1 current-year estimate + Jan 1 next-year starting point only.
    expect(noYears.points).toHaveLength(2);
    expect(noYears.final.netWorth).toBe(100000);
    expect(Number.isNaN(noYears.final.netWorthReal)).toBe(false);

    const negativeMoney = projectNetWorth(
      { ...baseInputs, annualIncome: -5000, annualExpenses: -1, annualSocialSecurity: -1 },
      2026
    );
    const age31 = negativeMoney.points.find((p) => p.age === 31);
    expect(age31?.income).toBe(0);
    expect(age31?.expenses).toBe(0);
  });
});
