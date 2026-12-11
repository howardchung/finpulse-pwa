import { describe, expect, it } from 'vitest';
import {
  projectNetWorth,
  type NetWorthProjectionInputs,
} from '../lib/projection';

const baseInputs: NetWorthProjectionInputs = {
  currentAge: 30,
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

    expect(projection.points.map((p) => p.age)).toEqual([30, 31, 32, 33, 34, 35]);
    // Age 31 (working): 100k * 1.10 + (50k - 20k) = 140k
    expect(projection.points[1].netWorth).toBe(140000);
    expect(projection.points[1].income).toBe(50000);
    // Age 32 (retired): 140k * 1.10 + (0 - 20k) = 134k
    expect(projection.points[2].netWorth).toBe(134000);
    expect(projection.points[2].income).toBe(0);
    expect(projection.points[2].retired).toBe(true);

    expect(projection.atRetirement?.age).toBe(32);
    expect(projection.atRetirement?.netWorth).toBe(134000);
    expect(projection.final.age).toBe(35);
    expect(projection.final.year).toBe(2031);
    expect(projection.final.netWorth).toBe(112154);
    // Zero inflation: nominal and today's dollars agree.
    expect(projection.final.netWorthReal).toBe(112154);
    expect(projection.depletionAge).toBeNull();
  });

  it('indexes Social Security and expenses by inflation and reports real balances', () => {
    const projection = projectNetWorth(
      {
        currentAge: 64,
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
    expect(projection.points[1].socialSecurity).toBe(22000);
    expect(projection.points[1].income).toBe(0);
    expect(projection.points[1].netWorth).toBe(22000);
    expect(projection.points[1].netWorthReal).toBe(20000);
  });

  it('starts Social Security at its own start age, leaving a gap after retirement', () => {
    const projection = projectNetWorth(
      {
        currentAge: 64,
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
    expect(projection.points[1].income).toBe(0);
    expect(projection.points[1].socialSecurity).toBe(0);
    expect(projection.points[2].socialSecurity).toBe(0);
    expect(projection.points[3].age).toBe(67);
    expect(projection.points[3].socialSecurity).toBe(20000);
    expect(projection.points[3].netWorth).toBe(20000);
    expect(projection.atRetirement?.age).toBe(65);

    // A non-finite start age falls back to 67.
    const fallback = projectNetWorth(
      {
        currentAge: 64,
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

    expect(projection.points[1].income).toBe(55000);
    expect(projection.points[1].expenses).toBe(22000);
    expect(projection.points[1].cashFlow).toBe(33000);
    expect(projection.points[2].income).toBe(60500);
    expect(projection.atRetirement).toBeNull();
  });

  it('reports the first age net worth goes negative', () => {
    const projection = projectNetWorth(
      {
        currentAge: 64,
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

    expect(projection.points[1].netWorth).toBe(4000);
    expect(projection.points[2].netWorth).toBe(-2000);
    expect(projection.depletionAge).toBe(66);
    expect(projection.final.netWorth).toBeLessThan(0);
  });

  it('clamps invalid horizons and non-finite inputs instead of producing NaN', () => {
    const noYears = projectNetWorth(
      { ...baseInputs, planToAge: 20, annualIncome: Number.NaN, expectedReturnPct: Number.NaN },
      2026
    );
    expect(noYears.points).toHaveLength(1);
    expect(noYears.final.netWorth).toBe(100000);
    expect(Number.isNaN(noYears.final.netWorthReal)).toBe(false);

    const negativeMoney = projectNetWorth(
      { ...baseInputs, annualIncome: -5000, annualExpenses: -1, annualSocialSecurity: -1 },
      2026
    );
    expect(negativeMoney.points[1].income).toBe(0);
    expect(negativeMoney.points[1].expenses).toBe(0);
  });
});
