import type { Account, Category, FilingStatus, TaxConfig, Transaction } from '../types';
import rawTaxParams from '../data/federal-tax-params.json';
import { expandTransactionSplits } from './splits';

interface RawTaxBracket {
  rate: number;
  min: number;
  max: number | null;
}

interface TaxBracket {
  rate: number;
  min: number;
  max: number; // Infinity for top bracket
}

interface RawYearTaxParams {
  standardDeduction: Record<FilingStatus, number>;
  brackets: Record<FilingStatus, RawTaxBracket[]>;
  qualifiedDivBrackets: Record<FilingStatus, RawTaxBracket[]>;
  ssWageBase: number;
  saltCap: number;
  qbiPhaseoutStart: Record<FilingStatus, number>;
  qbiPhaseoutWidth: Record<FilingStatus, number>;
  additionalMedicareThreshold: Record<FilingStatus, number>;
  niitThreshold: Record<FilingStatus, number>;
}

export interface YearTaxParams {
  standardDeduction: Record<FilingStatus, number>;
  brackets: Record<FilingStatus, TaxBracket[]>;
  qualifiedDivBrackets: Record<FilingStatus, TaxBracket[]>;
  ssWageBase: number;
  saltCap: number;
  qbiPhaseoutStart: Record<FilingStatus, number>;
  qbiPhaseoutWidth: Record<FilingStatus, number>;
  additionalMedicareThreshold: Record<FilingStatus, number>;
  niitThreshold: Record<FilingStatus, number>;
}

function hydrateBrackets(
  raw: Record<FilingStatus, RawTaxBracket[]>
): Record<FilingStatus, TaxBracket[]> {
  const statuses: FilingStatus[] = ['single', 'mfj', 'mfs', 'hoh'];
  const out = {} as Record<FilingStatus, TaxBracket[]>;
  for (const status of statuses) {
    out[status] = raw[status].map((b) => ({
      rate: b.rate,
      min: b.min,
      max: b.max === null ? Infinity : b.max,
    }));
  }
  return out;
}

/**
 * Loaded from src/data/federal-tax-params.json for easy annual updates.
 * Add a new year key (e.g. "2028") to that JSON file to support additional tax years.
 */
export const TAX_PARAMS: Record<number, YearTaxParams> = Object.fromEntries(
  Object.entries(rawTaxParams as Record<string, RawYearTaxParams>).map(([year, p]) => [
    Number(year),
    {
      ...p,
      brackets: hydrateBrackets(p.brackets),
      qualifiedDivBrackets: hydrateBrackets(p.qualifiedDivBrackets),
    },
  ])
);

export const AVAILABLE_TAX_YEARS: number[] = Object.keys(TAX_PARAMS)
  .map(Number)
  .sort((a, b) => b - a);

export function getTaxParamsForYear(year: number): { year: number; params: YearTaxParams } {
  if (TAX_PARAMS[year]) {
    return { year, params: TAX_PARAMS[year] };
  }
  const fallbackYear = AVAILABLE_TAX_YEARS[0];
  return { year: fallbackYear, params: TAX_PARAMS[fallbackYear] };
}

export function getDefaultTaxYear(referenceDate: Date = new Date()): number {
  const year = referenceDate.getFullYear();
  return (
    AVAILABLE_TAX_YEARS.find((y) => y <= year) ??
    AVAILABLE_TAX_YEARS[AVAILABLE_TAX_YEARS.length - 1]
  );
}

export interface YtdTaxMetrics {
  w2Income: number;
  freelanceIncome: number;
  businessExpenses: number;
  investmentIncome: number; // Ordinary interest & non-qualified dividends
  qualifiedDividends: number; // Detected dividend distributions
  exemptInvestmentIncome: number; // Dividends & interest in pre-tax / tax-advantaged accounts (exempt)
  otherIncome: number;
  charityDonations: number;
  monthsObserved: number;
  annualizationFactor: number;
}

export interface BracketBreakdown {
  rate: number;
  label: string;
  min: number;
  max: number;
  taxableInBracket: number;
  taxInBracket: number;
}

export interface FederalTaxEstimate {
  taxYear: number;
  filingStatus: FilingStatus;
  w2Income: number;
  selfEmploymentGross: number;
  businessExpenses: number;
  selfEmploymentNet: number;
  investmentIncome: number; // Ordinary interest & non-qualified dividends
  qualifiedDividends: number;
  shortTermCapGains: number; // Net positive STCG taxed at ordinary rates
  longTermCapGains: number; // Net positive LTCG taxed at 0%/15%/20%
  capitalLossDeduction: number; // Net capital loss deduction (up to $3,000 / $1,500 MFS)
  grossIncome: number;
  halfSeTaxDeduction: number;
  seHealthInsuranceDeduction: number; // Applied (capped) SE health deduction
  seRetirementContribution: number; // Applied SE retirement contribution
  aboveTheLineDeductions: number;
  agi: number;
  standardDeduction: number;
  itemizedDeduction: number;
  deductionApplied: number;
  effectiveDeductionMode: 'standard' | 'itemized';
  qbiDeduction: number; // Sec. 199A QBI deduction (20%), subtracted after standard/itemized
  taxableIncome: number;
  ordinaryTaxableIncome: number;
  ordinaryIncomeTax: number;
  qualifiedDividendTax: number;
  niitTax: number;
  selfEmploymentTax: number; // Social Security + Medicare only (excludes additional Medicare)
  socialSecurityTax: number;
  medicareTax: number;
  additionalMedicareTax: number;
  totalTaxBeforeCredits: number;
  credits: number;
  totalEstimatedTax: number;
  withholdingAndPaid: number;
  balanceDue: number; // positive = owe, negative = refund
  quarterlyEstimate: number;
  effectiveRate: number; // 0..1
  marginalRate: number; // 0..1
  brackets: BracketBreakdown[];
}

export const DEFAULT_TAX_CONFIG: TaxConfig = {
  taxYear: getDefaultTaxYear(),
  filingStatus: 'single',
  annualizeYtd: true,
  useTrackedIncome: true,
  manualW2Income: 115000,
  manual1099Income: 18000,
  manualBusinessExpenses: 2500,
  manualInvestmentIncome: 1400,
  manualQualifiedDividends: 2200,
  shortTermCapGains: 0,
  longTermCapGains: 0,
  preTax401k: 12000,
  preTaxHsa: 3000,
  preTaxHealth: 2400,
  seHealthInsuranceDeduction: 0,
  seRetirementContribution: 0,
  deductionMode: 'standard',
  includeQbiDeduction: true,
  itemizedCharity: 0,
  itemizedMortgageInterest: 0,
  itemizedSalt: 8500,
  taxCredits: 0,
  withholdingAndPaid: 16500,
};

export function extractYtdTaxMetrics(
  transactions: Transaction[],
  categories: Category[],
  taxYear: number,
  accounts?: Account[]
): YtdTaxMetrics {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const pretaxAccountIds = new Set(
    (accounts || []).filter((a) => a.pretax).map((a) => a.id)
  );
  const yearPrefix = `${taxYear}-`;
  const yearTxs = expandTransactionSplits(transactions).filter((t) =>
    t.date.startsWith(yearPrefix)
  );

  let w2Income = 0;
  let freelanceIncome = 0;
  let businessExpenses = 0;
  let investmentIncome = 0;
  let qualifiedDividends = 0;
  let exemptInvestmentIncome = 0;
  let otherIncome = 0;
  let charityDonations = 0;

  const months = new Set<string>();

  for (const tx of yearTxs) {
    months.add(tx.date.slice(0, 7));
    const cat = catMap.get(tx.categoryId);
    if (!cat || cat.kind === 'transfer') continue;

    if (cat.taxTag === 'w2' && tx.amount > 0) {
      w2Income += tx.amount;
    } else if (cat.taxTag === '1099' && tx.amount > 0) {
      freelanceIncome += tx.amount;
    } else if (cat.taxTag === 'investment' && tx.amount > 0) {
      if (pretaxAccountIds.has(tx.accountId)) {
        exemptInvestmentIncome += tx.amount;
        continue;
      }
      const text = `${tx.description} ${tx.payee} ${tx.merchant}`.toLowerCase();
      if (/\b(div|dividend|reinvest)\b/i.test(text)) {
        qualifiedDividends += tx.amount;
      } else {
        investmentIncome += tx.amount;
      }
    } else if (cat.kind === 'income' && tx.amount > 0) {
      otherIncome += tx.amount;
    } else if (cat.taxTag === 'business_expense' && tx.amount < 0) {
      businessExpenses += Math.abs(tx.amount);
    } else if (cat.taxTag === 'charity' && tx.amount < 0) {
      charityDonations += Math.abs(tx.amount);
    }
  }

  const monthsObserved = Math.max(1, months.size);
  const annualizationFactor = monthsObserved < 12 ? 12 / monthsObserved : 1;

  return {
    w2Income,
    freelanceIncome,
    businessExpenses,
    investmentIncome,
    qualifiedDividends,
    exemptInvestmentIncome,
    otherIncome,
    charityDonations,
    monthsObserved,
    annualizationFactor,
  };
}

export function calculateFederalTax(
  config: TaxConfig,
  ytd: YtdTaxMetrics
): FederalTaxEstimate {
  const { year: resolvedYear, params } = getTaxParamsForYear(config.taxYear);
  const factor = config.useTrackedIncome && config.annualizeYtd ? ytd.annualizationFactor : 1;

  const w2Income = config.useTrackedIncome
    ? Math.round((ytd.w2Income + ytd.otherIncome) * factor)
    : Math.max(0, config.manualW2Income);

  const selfEmploymentGross = config.useTrackedIncome
    ? Math.round(ytd.freelanceIncome * factor)
    : Math.max(0, config.manual1099Income);

  const businessExpenses = config.useTrackedIncome
    ? Math.round(ytd.businessExpenses * factor)
    : Math.max(0, config.manualBusinessExpenses);

  const selfEmploymentNet = Math.max(0, selfEmploymentGross - businessExpenses);

  const investmentIncome = config.useTrackedIncome
    ? Math.round(ytd.investmentIncome * factor)
    : Math.max(0, config.manualInvestmentIncome);

  const qualifiedDividends = config.useTrackedIncome
    ? Math.round(ytd.qualifiedDividends * factor)
    : Math.max(0, config.manualQualifiedDividends ?? 0);

  // Schedule D Capital Gains / Losses Netting (always applied from inputs)
  const rawStcg = Number.isFinite(config.shortTermCapGains) ? (config.shortTermCapGains as number) : 0;
  const rawLtcg = Number.isFinite(config.longTermCapGains) ? (config.longTermCapGains as number) : 0;
  const combinedCapGain = rawStcg + rawLtcg;

  let shortTermCapGains = 0;
  let longTermCapGains = 0;
  let capitalLossDeduction = 0;

  if (combinedCapGain < 0) {
    const lossCap = config.filingStatus === 'mfs' ? 1500 : 3000;
    capitalLossDeduction = Math.min(Math.abs(combinedCapGain), lossCap);
  } else if (rawStcg >= 0 && rawLtcg >= 0) {
    shortTermCapGains = rawStcg;
    longTermCapGains = rawLtcg;
  } else if (rawStcg < 0) {
    // ST loss offsets LT gain
    longTermCapGains = combinedCapGain;
  } else {
    // LT loss offsets ST gain
    shortTermCapGains = combinedCapGain;
  }

  // Self-Employment Tax (Schedule SE)
  let selfEmploymentTax = 0;
  let socialSecurityTax = 0;
  let medicareTax = 0;
  if (selfEmploymentNet >= 400) {
    const seTaxable = selfEmploymentNet * 0.9235;
    const remainingSsRoom = Math.max(0, params.ssWageBase - w2Income);
    const ssTaxable = Math.min(seTaxable, remainingSsRoom);
    socialSecurityTax = ssTaxable * 0.124;
    medicareTax = seTaxable * 0.029;
    selfEmploymentTax = socialSecurityTax + medicareTax;
  }

  const halfSeTaxDeduction = selfEmploymentTax * 0.5;

  // SE-attributable deductions (e.g. Casey's SE health insurance / Solo 401k): health is
  // capped at net SE profit less the half-SE deduction, and both reduce the QBI base below.
  const seRetirementContribution = Math.max(0, config.seRetirementContribution ?? 0);
  const seHealthInsuranceDeduction = Math.min(
    Math.max(0, config.seHealthInsuranceDeduction ?? 0),
    Math.max(0, selfEmploymentNet - halfSeTaxDeduction)
  );

  // Additional Medicare Tax (0.9% over filing threshold on W-2 + SE)
  const medThreshold = params.additionalMedicareThreshold[config.filingStatus];
  const totalEarned = w2Income + selfEmploymentNet * 0.9235;
  const additionalMedicareTax = Math.max(0, totalEarned - medThreshold) * 0.009;

  const grossIncome = Math.max(
    0,
    w2Income +
      selfEmploymentNet +
      investmentIncome +
      qualifiedDividends +
      shortTermCapGains +
      longTermCapGains -
      capitalLossDeduction
  );
  const preTax401k = Math.max(0, config.preTax401k);
  const preTaxHsa = Math.max(0, config.preTaxHsa);
  const preTaxHealth = Math.max(0, config.preTaxHealth);
  const aboveTheLineDeductions =
    preTax401k +
    preTaxHsa +
    preTaxHealth +
    seHealthInsuranceDeduction +
    seRetirementContribution +
    halfSeTaxDeduction;

  const agi = Math.max(0, grossIncome - aboveTheLineDeductions);

  // Net Investment Income Tax (3.8% NIIT on lesser of net investment income or MAGI over threshold)
  const niitThreshold = params.niitThreshold[config.filingStatus];
  const totalNetInvestmentIncome = Math.max(
    0,
    investmentIncome + qualifiedDividends + shortTermCapGains + longTermCapGains - capitalLossDeduction
  );
  const niitBase = Math.min(totalNetInvestmentIncome, Math.max(0, agi - niitThreshold));
  const niitTax = niitBase * 0.038;

  const standardDeduction = params.standardDeduction[config.filingStatus];
  const charity =
    config.itemizedCharity > 0
      ? config.itemizedCharity
      : Math.round(ytd.charityDonations * factor);
  const cappedSalt = Math.min(Math.max(0, config.itemizedSalt), params.saltCap);
  const itemizedDeduction =
    Math.max(0, charity) +
    Math.max(0, config.itemizedMortgageInterest) +
    cappedSalt;

  const effectiveDeductionMode =
    config.deductionMode === 'itemized' ? 'itemized' : 'standard';
  const deductionApplied =
    effectiveDeductionMode === 'itemized' ? itemizedDeduction : standardDeduction;

  const taxableIncomeBeforeQbi = Math.max(0, agi - deductionApplied);

  // QBI Deduction (Section 199A — 20% of QBI, capped at 20% of taxable income before QBI, with SSTB phase-out).
  // QBI base is net self-employment profit less all pre-tax deductions: the deductible half of
  // SE tax, generic pre-tax 401(k)/HSA/health amounts, and any SE health/retirement amounts.
  // Toggle includeQbiDeduction off if not eligible.
  let qbiDeduction = 0;
  if (config.includeQbiDeduction !== false && taxableIncomeBeforeQbi > 0 && selfEmploymentNet > 0) {
    const qbiBase = Math.max(
      0,
      selfEmploymentNet -
        halfSeTaxDeduction -
        seHealthInsuranceDeduction -
        seRetirementContribution -
        preTax401k -
        preTaxHsa -
        preTaxHealth
    );
    const phaseStart = params.qbiPhaseoutStart[config.filingStatus];
    const phaseWidth = params.qbiPhaseoutWidth[config.filingStatus];
    const phaseFactor =
      taxableIncomeBeforeQbi > phaseStart
        ? Math.max(0, 1 - (taxableIncomeBeforeQbi - phaseStart) / phaseWidth)
        : 1;
    const rawQbi = Math.min(qbiBase * 0.2, taxableIncomeBeforeQbi * 0.2);
    qbiDeduction = rawQbi * phaseFactor;
  }

  const taxableIncome = Math.max(0, taxableIncomeBeforeQbi - qbiDeduction);

  // Stack qualified dividends + net LTCG on top of ordinary taxable income per IRS QDCG Worksheet
  const preferentialIncome = qualifiedDividends + longTermCapGains;
  const qualifiedDivsTaxable = Math.min(preferentialIncome, taxableIncome);
  const ordinaryTaxableIncome = Math.max(0, taxableIncome - qualifiedDivsTaxable);

  // Progressive ordinary income tax brackets
  const schedule = params.brackets[config.filingStatus];
  let ordinaryIncomeTax = 0;
  let marginalRate = schedule[0].rate;
  const brackets: BracketBreakdown[] = [];

  for (const b of schedule) {
    const taxableInBracket = Math.max(0, Math.min(ordinaryTaxableIncome, b.max) - b.min);
    const taxInBracket = taxableInBracket * b.rate;
    if (taxableInBracket > 0) {
      marginalRate = b.rate;
    }
    ordinaryIncomeTax += taxInBracket;
    brackets.push({
      rate: b.rate,
      label: `${Math.round(b.rate * 100)}%`,
      min: b.min,
      max: b.max,
      taxableInBracket,
      taxInBracket,
    });
  }

  // Preferential 0% / 15% / 20% Qualified Dividend brackets stacked above ordinaryTaxableIncome
  const qdSchedule = params.qualifiedDivBrackets[config.filingStatus];
  let qualifiedDividendTax = 0;
  if (qualifiedDivsTaxable > 0) {
    const stackBottom = ordinaryTaxableIncome;
    const stackTop = taxableIncome;
    for (const qb of qdSchedule) {
      const overlap = Math.max(0, Math.min(stackTop, qb.max) - Math.max(stackBottom, qb.min));
      qualifiedDividendTax += overlap * qb.rate;
    }
  }

  const totalTaxBeforeCredits =
    ordinaryIncomeTax + qualifiedDividendTax + niitTax + selfEmploymentTax + additionalMedicareTax;
  const credits = Math.max(0, config.taxCredits);
  const totalEstimatedTax = Math.max(0, totalTaxBeforeCredits - credits);

  const withholdingAndPaid = Math.max(0, config.withholdingAndPaid);
  const balanceDue = totalEstimatedTax - withholdingAndPaid;
  const quarterlyEstimate = Math.max(0, balanceDue / 4);
  const effectiveRate = grossIncome > 0 ? totalEstimatedTax / grossIncome : 0;

  return {
    taxYear: resolvedYear,
    filingStatus: config.filingStatus,
    w2Income,
    selfEmploymentGross,
    businessExpenses,
    selfEmploymentNet,
    investmentIncome,
    qualifiedDividends,
    shortTermCapGains,
    longTermCapGains,
    capitalLossDeduction,
    grossIncome,
    halfSeTaxDeduction,
    seHealthInsuranceDeduction,
    seRetirementContribution,
    aboveTheLineDeductions,
    agi,
    standardDeduction,
    itemizedDeduction,
    deductionApplied,
    effectiveDeductionMode,
    qbiDeduction,
    taxableIncome,
    ordinaryTaxableIncome,
    ordinaryIncomeTax,
    qualifiedDividendTax,
    niitTax,
    selfEmploymentTax,
    socialSecurityTax,
    medicareTax,
    additionalMedicareTax,
    totalTaxBeforeCredits,
    credits,
    totalEstimatedTax,
    withholdingAndPaid,
    balanceDue,
    quarterlyEstimate,
    effectiveRate,
    marginalRate,
    brackets,
  };
}
