import type { BudgetItem } from './sheet';
import type { TaxConfig } from '../../types';
import { calculateFederalTax, type YtdTaxMetrics } from '../../lib/tax';

export interface TaxInputs {
  taxYear: number;
  grossIncome: number;
  businessDeductions: number;
  healthInsuranceDeduction: number;
  retirementContribution: number;
  otherDeductions: number;
  useItemizedDeduction: boolean;
  itemizedDeduction: number;
  includeQbiDeduction: boolean;
}

export interface TaxBracketSlice {
  rate: number;
  from: number;
  to: number;
  taxableInBracket: number;
  tax: number;
}

export interface TaxEstimate {
  taxYear: number;
  grossIncome: number;
  businessDeductions: number;
  netBusinessProfit: number;
  seTaxableEarnings: number;
  socialSecurityTax: number;
  medicareTax: number;
  additionalMedicareTax: number;
  selfEmploymentTax: number;
  deductibleHalfSeTax: number;
  healthInsuranceDeduction: number;
  retirementContribution: number;
  otherDeductions: number;
  agi: number;
  standardDeduction: number;
  appliedPersonalDeduction: number;
  qbiDeduction: number;
  totalDeductions: number;
  taxableIncome: number;
  federalIncomeTax: number;
  totalTax: number;
  monthlySetAside: number;
  quarterlyEstimatedTax: number;
  marginalRate: number;
  effectiveRateOnProfit: number;
  effectiveRateOnGross: number;
  brackets: TaxBracketSlice[];
}

export function getSelectableTaxYears(referenceYear = new Date().getFullYear()): number[] {
  return [referenceYear, referenceYear + 1];
}

export function deriveTaxDefaultsFromBudget(
  items: BudgetItem[],
  referenceYear = new Date().getFullYear()
): TaxInputs {
  let grossIncome = 0;
  let businessDeductions = 0;
  let healthInsuranceDeduction = 0;
  let retirementContribution = 0;

  for (const item of items) {
    const type = item.type.trim().toLowerCase();
    const name = item.name.trim().toLowerCase();
    const annual = item.annual || item.monthly * 12;

    if (type === 'income') {
      grossIncome += Math.abs(annual);
    } else if (type === 'business' || type.startsWith('business ') || type.startsWith('business-')) {
      businessDeductions += Math.max(0, annual);
    } else if (name.includes('health insurance')) {
      healthInsuranceDeduction += Math.max(0, annual);
    } else if (name.includes('401k') || name.includes('retirement') || name.includes('sep ira')) {
      retirementContribution += Math.max(0, annual);
    }
  }

  return {
    taxYear: referenceYear,
    grossIncome: Math.round(grossIncome),
    businessDeductions: Math.round(businessDeductions),
    healthInsuranceDeduction: Math.round(healthInsuranceDeduction),
    retirementContribution: Math.round(retirementContribution),
    otherDeductions: 0,
    useItemizedDeduction: false,
    itemizedDeduction: 0,
    includeQbiDeduction: true,
  };
}

/**
 * Casey's estimator shares the main app's federal tax parameters
 * (src/data/federal-tax-params.json) and calculator (calculateFederalTax).
 * Her sheet-derived inputs map onto a manual, Single, self-employment-only
 * TaxConfig; the set-aside figures stay Casey-local below.
 */
const EMPTY_YTD: YtdTaxMetrics = {
  w2Income: 0,
  freelanceIncome: 0,
  businessExpenses: 0,
  investmentIncome: 0,
  qualifiedDividends: 0,
  otherIncome: 0,
  charityDonations: 0,
  monthsObserved: 0,
  annualizationFactor: 1,
};

function toFederalTaxConfig(inputs: TaxInputs): TaxConfig {
  return {
    taxYear: inputs.taxYear,
    filingStatus: 'single',
    annualizeYtd: false,
    useTrackedIncome: false,
    manualW2Income: 0,
    // Casey's gross income is entirely business (Schedule C) income
    manual1099Income: Math.max(0, inputs.grossIncome),
    manualBusinessExpenses: Math.max(0, inputs.businessDeductions),
    manualInvestmentIncome: 0,
    manualQualifiedDividends: 0,
    shortTermCapGains: 0,
    longTermCapGains: 0,
    preTax401k: 0,
    // "Other deductions" enter as a generic pre-tax amount (above-the-line, reduces QBI base)
    preTaxHsa: Math.max(0, inputs.otherDeductions),
    preTaxHealth: 0,
    seHealthInsuranceDeduction: Math.max(0, inputs.healthInsuranceDeduction),
    seRetirementContribution: Math.max(0, inputs.retirementContribution),
    deductionMode: inputs.useItemizedDeduction ? 'itemized' : 'standard',
    includeQbiDeduction: inputs.includeQbiDeduction,
    // Casey's itemized amount is a lump sum; carry it in the charity bucket
    // with SALT/mortgage zeroed so the shared itemized total matches exactly
    itemizedCharity: Math.max(0, inputs.itemizedDeduction),
    itemizedMortgageInterest: 0,
    itemizedSalt: 0,
    taxCredits: 0,
    withholdingAndPaid: 0,
  };
}

const SE_EARNINGS_FACTOR = 0.9235;

export function estimateAnnualTaxes(inputs: TaxInputs): TaxEstimate {
  const fed = calculateFederalTax(toFederalTaxConfig(inputs), EMPTY_YTD);

  const grossIncome = Math.max(0, inputs.grossIncome);
  const businessDeductions = Math.max(0, inputs.businessDeductions);
  const netBusinessProfit = fed.selfEmploymentNet;
  const otherDeductions = Math.max(0, inputs.otherDeductions);

  // Casey-local semantics: her selfEmploymentTax total includes the 0.9%
  // Additional Medicare Tax, which the shared estimate reports separately
  const selfEmploymentTax = fed.selfEmploymentTax + fed.additionalMedicareTax;
  const federalIncomeTax = fed.ordinaryIncomeTax + fed.qualifiedDividendTax;

  const totalTax = federalIncomeTax + selfEmploymentTax;

  const totalDeductions =
    businessDeductions +
    fed.halfSeTaxDeduction +
    fed.seHealthInsuranceDeduction +
    fed.seRetirementContribution +
    otherDeductions +
    fed.deductionApplied +
    fed.qbiDeduction;

  return {
    taxYear: inputs.taxYear,
    grossIncome,
    businessDeductions,
    netBusinessProfit,
    seTaxableEarnings: netBusinessProfit * SE_EARNINGS_FACTOR,
    socialSecurityTax: fed.socialSecurityTax,
    medicareTax: fed.medicareTax,
    additionalMedicareTax: fed.additionalMedicareTax,
    selfEmploymentTax,
    deductibleHalfSeTax: fed.halfSeTaxDeduction,
    healthInsuranceDeduction: fed.seHealthInsuranceDeduction,
    retirementContribution: fed.seRetirementContribution,
    otherDeductions,
    agi: fed.agi,
    standardDeduction: fed.standardDeduction,
    appliedPersonalDeduction: fed.deductionApplied,
    qbiDeduction: fed.qbiDeduction,
    totalDeductions,
    taxableIncome: fed.taxableIncome,
    federalIncomeTax,
    totalTax,
    monthlySetAside: totalTax / 12,
    quarterlyEstimatedTax: totalTax / 4,
    marginalRate: fed.marginalRate,
    effectiveRateOnProfit: netBusinessProfit > 0 ? totalTax / netBusinessProfit : 0,
    effectiveRateOnGross: grossIncome > 0 ? totalTax / grossIncome : 0,
    brackets: fed.brackets
      .filter((b) => b.taxableInBracket > 0)
      .map((b) => ({
        rate: b.rate,
        from: b.min,
        to: b.max,
        taxableInBracket: b.taxableInBracket,
        tax: b.taxInBracket,
      })),
  };
}
