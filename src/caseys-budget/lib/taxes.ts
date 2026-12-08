import taxParamsJson from '../data/taxParams.json';
import type { BudgetItem } from './sheet';

export interface YearTaxParams {
  ssWageBase: number;
  standardDeduction: number;
  qbiPhaseoutStart: number;
  qbiPhaseoutWidth: number;
  brackets: Array<{ rate: number; upTo: number | null }>;
  isProjected?: boolean;
}

export const TAX_PARAMS_BY_YEAR: Record<string, YearTaxParams> = taxParamsJson;

export function getSelectableTaxYears(referenceYear = new Date().getFullYear()): number[] {
  return [referenceYear, referenceYear + 1];
}

export function getTaxParamsForYear(year: number): YearTaxParams {
  const direct = TAX_PARAMS_BY_YEAR[String(year)];
  if (direct) return direct;

  const availableYears = Object.keys(TAX_PARAMS_BY_YEAR)
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  // Fall back to the nearest available year in taxParams.json
  let closest = availableYears[availableYears.length - 1];
  for (const y of availableYears) {
    if (Math.abs(y - year) <= Math.abs(closest - year)) {
      closest = y;
    }
  }
  return { ...TAX_PARAMS_BY_YEAR[String(closest)], isProjected: true };
}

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
  stateTaxRatePct: number;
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
  stateIncomeTax: number;
  totalTax: number;
  monthlySetAside: number;
  quarterlyEstimatedTax: number;
  marginalRate: number;
  effectiveRateOnProfit: number;
  effectiveRateOnGross: number;
  brackets: TaxBracketSlice[];
}

const SE_EARNINGS_FACTOR = 0.9235;
const SS_RATE = 0.124;
const MEDICARE_RATE = 0.029;
const ADDL_MEDICARE_RATE = 0.009;
const ADDL_MEDICARE_THRESHOLD_SINGLE = 200000;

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
    } else if (type === 'business') {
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
    stateTaxRatePct: 0,
  };
}

export function estimateAnnualTaxes(inputs: TaxInputs): TaxEstimate {
  const params = getTaxParamsForYear(inputs.taxYear);
  const grossIncome = Math.max(0, inputs.grossIncome);
  const businessDeductions = Math.max(0, inputs.businessDeductions);
  const netBusinessProfit = Math.max(0, grossIncome - businessDeductions);

  // 1. Self-Employment Tax (Schedule SE)
  const seTaxableEarnings = netBusinessProfit * SE_EARNINGS_FACTOR;
  const socialSecurityTax = Math.min(seTaxableEarnings, params.ssWageBase) * SS_RATE;
  const medicareTax = seTaxableEarnings * MEDICARE_RATE;
  const addlMedicareBase = Math.max(0, seTaxableEarnings - ADDL_MEDICARE_THRESHOLD_SINGLE);
  const additionalMedicareTax = addlMedicareBase * ADDL_MEDICARE_RATE;
  const selfEmploymentTax = socialSecurityTax + medicareTax + additionalMedicareTax;

  // Deductible half of SE tax excludes the 0.9% Additional Medicare Tax
  const deductibleHalfSeTax = (socialSecurityTax + medicareTax) * 0.5;

  // 2. Above-the-line deductions -> AGI
  const healthInsuranceDeduction = Math.min(
    Math.max(0, inputs.healthInsuranceDeduction),
    Math.max(0, netBusinessProfit - deductibleHalfSeTax)
  );
  const retirementContribution = Math.max(0, inputs.retirementContribution);
  const otherDeductions = Math.max(0, inputs.otherDeductions);

  const agi = Math.max(
    0,
    netBusinessProfit -
      deductibleHalfSeTax -
      healthInsuranceDeduction -
      retirementContribution -
      otherDeductions
  );

  // 3. Standard or Itemized Deduction (Single)
  const standardDeduction = params.standardDeduction;
  const appliedPersonalDeduction = inputs.useItemizedDeduction
    ? Math.max(0, inputs.itemizedDeduction)
    : standardDeduction;

  const taxableIncomeBeforeQbi = Math.max(0, agi - appliedPersonalDeduction);

  // 4. QBI Deduction (Section 199A — 20% of QBI, capped at 20% of taxable income, with SSTB phase-out)
  let qbiDeduction = 0;
  if (inputs.includeQbiDeduction && taxableIncomeBeforeQbi > 0) {
    const qbiBase = Math.max(
      0,
      netBusinessProfit - deductibleHalfSeTax - healthInsuranceDeduction - retirementContribution
    );
    let phaseFactor = 1;
    if (taxableIncomeBeforeQbi > params.qbiPhaseoutStart) {
      phaseFactor = Math.max(
        0,
        1 - (taxableIncomeBeforeQbi - params.qbiPhaseoutStart) / params.qbiPhaseoutWidth
      );
    }
    const rawQbi = Math.min(qbiBase * 0.2, taxableIncomeBeforeQbi * 0.2);
    qbiDeduction = rawQbi * phaseFactor;
  }

  const taxableIncome = Math.max(0, taxableIncomeBeforeQbi - qbiDeduction);

  // 5. Federal Income Tax (Progressive Single Brackets)
  const brackets: TaxBracketSlice[] = [];
  let federalIncomeTax = 0;
  let marginalRate = params.brackets[0].rate;
  let prevCap = 0;

  for (const b of params.brackets) {
    if (taxableIncome <= prevCap) break;
    const cap = b.upTo ?? Infinity;
    const taxableInBracket = Math.min(taxableIncome, cap) - prevCap;
    const tax = taxableInBracket * b.rate;
    brackets.push({
      rate: b.rate,
      from: prevCap,
      to: cap,
      taxableInBracket,
      tax,
    });
    federalIncomeTax += tax;
    marginalRate = b.rate;
    prevCap = cap;
  }

  // 6. Optional State Income Tax (flat effective % on taxable income)
  const stateRate = Math.max(0, inputs.stateTaxRatePct) / 100;
  const stateIncomeTax = taxableIncome * stateRate;

  const totalTax = federalIncomeTax + selfEmploymentTax + stateIncomeTax;
  const totalDeductions =
    businessDeductions +
    deductibleHalfSeTax +
    healthInsuranceDeduction +
    retirementContribution +
    otherDeductions +
    appliedPersonalDeduction +
    qbiDeduction;

  return {
    taxYear: inputs.taxYear,
    grossIncome,
    businessDeductions,
    netBusinessProfit,
    seTaxableEarnings,
    socialSecurityTax,
    medicareTax,
    additionalMedicareTax,
    selfEmploymentTax,
    deductibleHalfSeTax,
    healthInsuranceDeduction,
    retirementContribution,
    otherDeductions,
    agi,
    standardDeduction,
    appliedPersonalDeduction,
    qbiDeduction,
    totalDeductions,
    taxableIncome,
    federalIncomeTax,
    stateIncomeTax,
    totalTax,
    monthlySetAside: totalTax / 12,
    quarterlyEstimatedTax: totalTax / 4,
    marginalRate,
    effectiveRateOnProfit: netBusinessProfit > 0 ? totalTax / netBusinessProfit : 0,
    effectiveRateOnGross: grossIncome > 0 ? totalTax / grossIncome : 0,
    brackets,
  };
}
