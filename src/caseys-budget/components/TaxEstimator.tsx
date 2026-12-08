import { useMemo, useState } from 'react';
import { Calculator, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { formatCurrency, type BudgetItem } from '../lib/sheet';
import {
  deriveTaxDefaultsFromBudget,
  estimateAnnualTaxes,
  getSelectableTaxYears,
  getTaxParamsForYear,
  type TaxInputs,
} from '../lib/taxes';

interface TaxEstimatorProps {
  items: BudgetItem[];
}

function parseNumInput(val: string): number {
  const cleaned = val.replace(/[^0-9.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function TaxEstimator({ items }: TaxEstimatorProps) {
  const selectableYears = useMemo(() => getSelectableTaxYears(), []);
  const sheetDefaults = useMemo(() => deriveTaxDefaultsFromBudget(items), [items]);
  const [overrides, setOverrides] = useState<Partial<TaxInputs>>({});
  const [showBrackets, setShowBrackets] = useState(false);

  const inputs: TaxInputs = useMemo(
    () => ({ ...sheetDefaults, ...overrides }),
    [sheetDefaults, overrides]
  );

  const yearParams = useMemo(() => getTaxParamsForYear(inputs.taxYear), [inputs.taxYear]);
  const estimate = useMemo(() => estimateAnnualTaxes(inputs), [inputs]);
  const isModified = Object.keys(overrides).length > 0;

  const update = <K extends keyof TaxInputs>(key: K, value: TaxInputs[K]) => {
    setOverrides((prev) => ({ ...prev, [key]: value }));
  };

  const incomeShare =
    estimate.totalTax > 0 ? (estimate.federalIncomeTax / estimate.totalTax) * 100 : 0;
  const seShare =
    estimate.totalTax > 0 ? (estimate.selfEmploymentTax / estimate.totalTax) * 100 : 0;
  const stateShare =
    estimate.totalTax > 0 ? (estimate.stateIncomeTax / estimate.totalTax) * 100 : 0;

  return (
    <section id="taxes" className="card section-card">
      <div className="section-header section-header-row">
        <div>
          <h2 className="section-title">
            <span className="title-with-icon">
              <Calculator size={18} aria-hidden="true" />
              {inputs.taxYear} Annual Tax Estimator
            </span>
          </h2>
          <p className="section-subtitle">
            Single filer, pre-filled from your Budget sheet — adjust income or deductions to model scenarios
          </p>
        </div>

        <div className="tax-header-controls">
          <div className="filter-pills" role="tablist" aria-label="Tax year">
            {selectableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                role="tab"
                aria-selected={inputs.taxYear === yr}
                className={inputs.taxYear === yr ? 'pill pill-active' : 'pill'}
                onClick={() => update('taxYear', yr)}
              >
                {yr}
                {getTaxParamsForYear(yr).isProjected ? ' (est.)' : ''}
              </button>
            ))}
          </div>

          {isModified && (
            <button
              type="button"
              className="text-btn"
              onClick={() => setOverrides({})}
              title="Reset inputs back to sheet values"
            >
              <RotateCcw size={13} />
              Reset to sheet
            </button>
          )}
        </div>
      </div>

      {/* Top KPI strip */}
      <div className="tax-kpi-grid">
        <div className="tax-kpi-card tax-kpi-primary">
          <span className="tax-kpi-label">Estimated {inputs.taxYear} Tax</span>
          <span className="tax-kpi-value">{formatCurrency(estimate.totalTax)}</span>
          <span className="tax-kpi-sub">
            {formatPct(estimate.effectiveRateOnProfit)} of net profit ·{' '}
            {Math.round(estimate.marginalRate * 100)}% bracket
          </span>
        </div>

        <div className="tax-kpi-card">
          <span className="tax-kpi-label">Monthly Set-Aside</span>
          <span className="tax-kpi-value">{formatCurrency(estimate.monthlySetAside)}</span>
          <span className="tax-kpi-sub">
            {formatCurrency(estimate.quarterlyEstimatedTax)} / quarter
          </span>
        </div>

        <div className="tax-kpi-card">
          <span className="tax-kpi-label">Federal Income Tax</span>
          <span className="tax-kpi-value">{formatCurrency(estimate.federalIncomeTax)}</span>
          <span className="tax-kpi-sub">
            On {formatCurrency(estimate.taxableIncome)} taxable
          </span>
        </div>

        <div className="tax-kpi-card">
          <span className="tax-kpi-label">Self-Employment Tax</span>
          <span className="tax-kpi-value">{formatCurrency(estimate.selfEmploymentTax)}</span>
          <span className="tax-kpi-sub">
            SS {formatCurrency(estimate.socialSecurityTax)} · Med{' '}
            {formatCurrency(estimate.medicareTax + estimate.additionalMedicareTax)}
          </span>
        </div>
      </div>

      {/* Visual composition bar */}
      {estimate.totalTax > 0 && (
        <div className="tax-bar-wrap">
          <div className="tax-bar-track" aria-label="Tax breakdown bar">
            <div
              className="tax-bar-seg tax-bar-income"
              style={{ width: `${incomeShare}%` }}
              title={`Federal Income Tax: ${formatCurrency(estimate.federalIncomeTax)}`}
            />
            <div
              className="tax-bar-seg tax-bar-se"
              style={{ width: `${seShare}%` }}
              title={`Self-Employment Tax: ${formatCurrency(estimate.selfEmploymentTax)}`}
            />
            {stateShare > 0 && (
              <div
                className="tax-bar-seg tax-bar-state"
                style={{ width: `${stateShare}%` }}
                title={`State Income Tax: ${formatCurrency(estimate.stateIncomeTax)}`}
              />
            )}
          </div>
          <div className="tax-bar-legend">
            <span className="legend-item">
              <span className="legend-dot tax-bar-income" />
              Income Tax ({Math.round(incomeShare)}%)
            </span>
            <span className="legend-item">
              <span className="legend-dot tax-bar-se" />
              Self-Employment ({Math.round(seShare)}%)
            </span>
            {stateShare > 0 && (
              <span className="legend-item">
                <span className="legend-dot tax-bar-state" />
                State ({Math.round(stateShare)}%)
              </span>
            )}
          </div>
        </div>
      )}

      {/* Inputs + Deductions Waterfall */}
      <div className="tax-body-grid">
        <div className="tax-panel">
          <h3 className="tax-panel-title">Income &amp; Deductions</h3>

          <div className="tax-inputs-grid">
            <label className="tax-field">
              <span>Gross Annual Income</span>
              <div className="tax-input-wrap">
                <span className="tax-input-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={inputs.grossIncome}
                  onChange={(e) => update('grossIncome', parseNumInput(e.target.value))}
                />
              </div>
            </label>

            <label className="tax-field">
              <span>Business Expenses (Sched. C)</span>
              <div className="tax-input-wrap">
                <span className="tax-input-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  step={250}
                  value={inputs.businessDeductions}
                  onChange={(e) => update('businessDeductions', parseNumInput(e.target.value))}
                />
              </div>
            </label>

            <label className="tax-field">
              <span>SE Health Insurance</span>
              <div className="tax-input-wrap">
                <span className="tax-input-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={inputs.healthInsuranceDeduction}
                  onChange={(e) =>
                    update('healthInsuranceDeduction', parseNumInput(e.target.value))
                  }
                />
              </div>
            </label>

            <label className="tax-field">
              <span>Solo 401(k) / Retirement</span>
              <div className="tax-input-wrap">
                <span className="tax-input-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={inputs.retirementContribution}
                  onChange={(e) =>
                    update('retirementContribution', parseNumInput(e.target.value))
                  }
                />
              </div>
            </label>

            <label className="tax-field">
              <span>Other Deductions (HSA, home office…)</span>
              <div className="tax-input-wrap">
                <span className="tax-input-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  step={250}
                  value={inputs.otherDeductions}
                  onChange={(e) => update('otherDeductions', parseNumInput(e.target.value))}
                />
              </div>
            </label>

            <label className="tax-field">
              <span>State Income Tax Rate</span>
              <div className="tax-input-wrap">
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.5}
                  value={inputs.stateTaxRatePct}
                  onChange={(e) => update('stateTaxRatePct', parseNumInput(e.target.value))}
                />
                <span className="tax-input-suffix">%</span>
              </div>
            </label>
          </div>

          <div className="tax-toggles">
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={inputs.includeQbiDeduction}
                onChange={(e) => update('includeQbiDeduction', e.target.checked)}
              />
              <span>Include 20% QBI deduction (Sec. 199A w/ SSTB phase-out)</span>
            </label>

            <label className="toggle-label">
              <input
                type="checkbox"
                checked={inputs.useItemizedDeduction}
                onChange={(e) => update('useItemizedDeduction', e.target.checked)}
              />
              <span>
                Use itemized deduction instead of{' '}
                {formatCurrency(yearParams.standardDeduction)} standard
              </span>
            </label>

            {inputs.useItemizedDeduction && (
              <label className="tax-field tax-field-inline">
                <span>Itemized Deduction Amount</span>
                <div className="tax-input-wrap">
                  <span className="tax-input-prefix">$</span>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={inputs.itemizedDeduction}
                    onChange={(e) => update('itemizedDeduction', parseNumInput(e.target.value))}
                  />
                </div>
              </label>
            )}
          </div>
        </div>

        <div className="tax-panel">
          <h3 className="tax-panel-title">Calculation Breakdown</h3>

          <div className="tax-waterfall">
            <div className="waterfall-row waterfall-strong">
              <span>Gross Annual Income</span>
              <span>{formatCurrency(estimate.grossIncome)}</span>
            </div>
            <div className="waterfall-row waterfall-deduct">
              <span>− Business Deductions</span>
              <span>−{formatCurrency(estimate.businessDeductions)}</span>
            </div>
            <div className="waterfall-row waterfall-subtotal">
              <span>Net Business Profit</span>
              <span>{formatCurrency(estimate.netBusinessProfit)}</span>
            </div>
            <div className="waterfall-row waterfall-deduct">
              <span>− ½ Self-Employment Tax</span>
              <span>−{formatCurrency(estimate.deductibleHalfSeTax)}</span>
            </div>
            {estimate.healthInsuranceDeduction > 0 && (
              <div className="waterfall-row waterfall-deduct">
                <span>− SE Health Insurance</span>
                <span>−{formatCurrency(estimate.healthInsuranceDeduction)}</span>
              </div>
            )}
            {estimate.retirementContribution > 0 && (
              <div className="waterfall-row waterfall-deduct">
                <span>− Solo 401(k) / Retirement</span>
                <span>−{formatCurrency(estimate.retirementContribution)}</span>
              </div>
            )}
            {estimate.otherDeductions > 0 && (
              <div className="waterfall-row waterfall-deduct">
                <span>− Other Deductions</span>
                <span>−{formatCurrency(estimate.otherDeductions)}</span>
              </div>
            )}
            <div className="waterfall-row waterfall-deduct">
              <span>
                − {inputs.useItemizedDeduction ? 'Itemized' : 'Standard'} Deduction
              </span>
              <span>−{formatCurrency(estimate.appliedPersonalDeduction)}</span>
            </div>
            {inputs.includeQbiDeduction && (
              <div className="waterfall-row waterfall-deduct">
                <span>− QBI Deduction (20%)</span>
                <span>−{formatCurrency(estimate.qbiDeduction)}</span>
              </div>
            )}
            <div className="waterfall-row waterfall-subtotal">
              <span>Estimated Taxable Income</span>
              <span>{formatCurrency(estimate.taxableIncome)}</span>
            </div>
            <div className="waterfall-row">
              <span>Federal Income Tax</span>
              <span>{formatCurrency(estimate.federalIncomeTax)}</span>
            </div>
            <div className="waterfall-row">
              <span>Self-Employment Tax (15.3% on 92.35%)</span>
              <span>{formatCurrency(estimate.selfEmploymentTax)}</span>
            </div>
            {estimate.stateIncomeTax > 0 && (
              <div className="waterfall-row">
                <span>State Income Tax ({inputs.stateTaxRatePct}%)</span>
                <span>{formatCurrency(estimate.stateIncomeTax)}</span>
              </div>
            )}
            <div className="waterfall-row waterfall-total">
              <span>Total Estimated {inputs.taxYear} Tax</span>
              <span>{formatCurrency(estimate.totalTax)}</span>
            </div>
          </div>

          {estimate.brackets.length > 0 && (
            <div className="tax-brackets-wrap">
              <button
                type="button"
                className="reserve-toggle-btn"
                onClick={() => setShowBrackets((v) => !v)}
                aria-expanded={showBrackets}
              >
                <span>{showBrackets ? 'Hide' : 'View'} federal tax bracket breakdown</span>
                {showBrackets ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showBrackets && (
                <div className="brackets-list">
                  {estimate.brackets.map((b) => (
                    <div key={b.rate} className="bracket-row">
                      <span>
                        <strong>{Math.round(b.rate * 100)}%</strong> on{' '}
                        {formatCurrency(b.taxableInBracket)}
                      </span>
                      <span>{formatCurrency(b.tax)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <p className="tax-disclaimer">
        Estimate uses {inputs.taxYear} Single federal tax brackets, standard deduction, and Schedule
        SE rules{yearParams.isProjected ? ` (${inputs.taxYear} inflation-projected)` : ''} (for
        planning only — confirm quarterly payments with your CPA).
      </p>
    </section>
  );
}
