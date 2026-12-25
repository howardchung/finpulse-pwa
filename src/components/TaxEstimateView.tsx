import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronRight, Info } from 'lucide-react';
import type { AppState, FilingStatus, TaxConfig } from '../types';
import { AVAILABLE_TAX_YEARS, calculateFederalTax, extractYtdTaxMetrics } from '../lib/tax';
import { formatCurrency, formatPercent } from '../lib/format';

interface TaxEstimateViewProps {
  state: AppState;
  onUpdateTaxConfig: (patch: Partial<TaxConfig>) => void;
}

const FILING_LABELS: Record<FilingStatus, string> = {
  single: 'Single',
  mfj: 'Married Filing Jointly',
  mfs: 'Married Filing Separately',
  hoh: 'Head of Household',
};

export const TaxEstimateView: React.FC<TaxEstimateViewProps> = ({
  state,
  onUpdateTaxConfig,
}) => {
  const cfg = state.taxConfig;
  const [showOrdinaryDetail, setShowOrdinaryDetail] = useState(false);

  const ytd = useMemo(
    () => extractYtdTaxMetrics(state.transactions, state.categories, cfg.taxYear, state.accounts),
    [state.transactions, state.categories, cfg.taxYear, state.accounts]
  );

  const est = useMemo(() => calculateFederalTax(cfg, ytd), [cfg, ytd]);

  const activeBrackets = est.brackets.filter((b) => b.taxableInBracket > 0 || b.rate <= est.marginalRate);

  const numChange = (key: keyof TaxConfig) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    onUpdateTaxConfig({ [key]: Number.isFinite(val) ? val : 0 });
  };

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Est. Federal Tax ({cfg.taxYear})</div>
          <div className="kpi-value num">{formatCurrency(est.totalEstimatedTax, true)}</div>
          <div className="kpi-meta num">
            Ord. {formatCurrency(est.ordinaryIncomeTax, true)}
            {est.qualifiedDividendTax > 0 ? ` + Div ${formatCurrency(est.qualifiedDividendTax, true)}` : ''}
            {est.niitTax > 0 ? ` + NIIT ${formatCurrency(est.niitTax, true)}` : ''}
            {est.selfEmploymentTax > 0 ? ` + SE ${formatCurrency(est.selfEmploymentTax, true)}` : ''}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Effective Tax Rate</div>
          <div className="kpi-value num">{formatPercent(est.effectiveRate * 100)}</div>
          <div className="kpi-meta">
            Marginal bracket: <strong>{Math.round(est.marginalRate * 100)}%</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Taxable Income</div>
          <div className="kpi-value num">{formatCurrency(est.taxableIncome, true)}</div>
          <div className="kpi-meta num">
            AGI {formatCurrency(est.agi, true)} − {formatCurrency(est.deductionApplied, true)} deduction
            {est.qbiDeduction > 0 ? ` − ${formatCurrency(est.qbiDeduction, true)} QBI` : ''}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            {est.balanceDue > 0 ? 'Est. Remaining Tax Due' : 'Est. Federal Refund'}
          </div>
          <div
            className={`kpi-value num ${est.balanceDue > 0 ? 'text-rose' : 'text-emerald'}`}
          >
            {formatCurrency(Math.abs(est.balanceDue), true)}
          </div>
          <div className="kpi-meta num">
            {est.balanceDue > 0
              ? `~${formatCurrency(est.quarterlyEstimate, true)} / quarter`
              : `Withheld & paid: ${formatCurrency(est.withholdingAndPaid, true)}`}
          </div>
        </div>
      </div>

      <div className="grid-2">
        {/* Tax Inputs */}
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Tax Profile & Inputs</h3>
              <p className="card-subtitle">
                Automatically incorporates categorized W-2, 1099, Investment & Charity transactions
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid">
              <div className="field">
                <label>Tax Year</label>
                <select
                  className="select"
                  value={cfg.taxYear}
                  onChange={(e) => onUpdateTaxConfig({ taxYear: Number(e.target.value) })}
                >
                  {AVAILABLE_TAX_YEARS.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Filing Status</label>
                <select
                  className="select"
                  value={cfg.filingStatus}
                  onChange={(e) => onUpdateTaxConfig({ filingStatus: e.target.value as FilingStatus })}
                >
                  {(Object.keys(FILING_LABELS) as FilingStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {FILING_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              style={{
                padding: 12,
                background: 'var(--surface-subtle)',
                borderRadius: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={cfg.useTrackedIncome}
                  onChange={(e) => onUpdateTaxConfig({ useTrackedIncome: e.target.checked })}
                />
                Auto-pull income from tracked SimpleFIN transactions ({ytd.monthsObserved} mo observed)
              </label>
              {cfg.useTrackedIncome && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer', paddingLeft: 22 }}>
                  <input
                    type="checkbox"
                    checked={cfg.annualizeYtd}
                    onChange={(e) => onUpdateTaxConfig({ annualizeYtd: e.target.checked })}
                  />
                  Annualize YTD income to full 12-month projection (×{ytd.annualizationFactor.toFixed(2)})
                </label>
              )}
              {cfg.useTrackedIncome && ytd.exemptInvestmentIncome > 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 22 }}>
                  Exempted <strong className="num">{formatCurrency(ytd.exemptInvestmentIncome)}</strong> YTD in dividends/interest from pre-tax accounts.
                </div>
              )}
            </div>

            {!cfg.useTrackedIncome && (
              <div className="form-grid">
                <div className="field">
                  <label>W-2 / Salary Income ($)</label>
                  <input type="number" className="input" value={cfg.manualW2Income} onChange={numChange('manualW2Income')} />
                </div>
                <div className="field">
                  <label>1099 / Freelance Gross ($)</label>
                  <input type="number" className="input" value={cfg.manual1099Income} onChange={numChange('manual1099Income')} />
                </div>
                <div className="field">
                  <label>Business Expenses ($)</label>
                  <input type="number" className="input" value={cfg.manualBusinessExpenses} onChange={numChange('manualBusinessExpenses')} />
                </div>
                <div className="field">
                  <label>Ordinary Interest & Non-Qual. Divs ($)</label>
                  <input type="number" className="input" value={cfg.manualInvestmentIncome} onChange={numChange('manualInvestmentIncome')} />
                </div>
                <div className="field">
                  <label>Qualified Dividends ($)</label>
                  <input type="number" className="input" value={cfg.manualQualifiedDividends ?? 0} onChange={numChange('manualQualifiedDividends')} />
                </div>
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>Short-Term Capital Gains / Loss ($)</label>
                <input
                  type="number"
                  className="input"
                  placeholder="0 (negative for loss)"
                  value={cfg.shortTermCapGains ?? 0}
                  onChange={numChange('shortTermCapGains')}
                />
              </div>
              <div className="field">
                <label>Long-Term Capital Gains / Loss ($)</label>
                <input
                  type="number"
                  className="input"
                  placeholder="0 (negative for loss)"
                  value={cfg.longTermCapGains ?? 0}
                  onChange={numChange('longTermCapGains')}
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Pre-tax 401(k) / Trad IRA ($)</label>
                <input type="number" className="input" value={cfg.preTax401k} onChange={numChange('preTax401k')} />
              </div>
              <div className="field">
                <label>HSA Contributions ($)</label>
                <input type="number" className="input" value={cfg.preTaxHsa} onChange={numChange('preTaxHsa')} />
              </div>
              <div className="field">
                <label>Pre-tax Health Premiums ($)</label>
                <input type="number" className="input" value={cfg.preTaxHealth} onChange={numChange('preTaxHealth')} />
              </div>
              <div className="field">
                <label>Federal Credits (e.g. Child) ($)</label>
                <input type="number" className="input" value={cfg.taxCredits} onChange={numChange('taxCredits')} />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Deduction Method</label>
                <select
                  className="select"
                  value={cfg.deductionMode}
                  onChange={(e) =>
                    onUpdateTaxConfig({ deductionMode: e.target.value as 'standard' | 'itemized' })
                  }
                >
                  <option value="standard">
                    Standard ({formatCurrency(est.standardDeduction, true)})
                  </option>
                  <option value="itemized">
                    Itemized ({formatCurrency(est.itemizedDeduction, true)})
                  </option>
                </select>
              </div>
              <div className="field">
                <label>W-2 Federal Withholding ($)</label>
                <input
                  type="number"
                  className="input"
                  value={cfg.withholdingAndPaid}
                  onChange={numChange('withholdingAndPaid')}
                />
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={cfg.includeQbiDeduction !== false}
                onChange={(e) => onUpdateTaxConfig({ includeQbiDeduction: e.target.checked })}
              />
              Include 20% QBI deduction (Sec. 199A w/ SSTB phase-out)
            </label>

            {cfg.deductionMode === 'itemized' && (
              <div className="form-grid">
                <div className="field">
                  <label>Mortgage Interest ($)</label>
                  <input
                    type="number"
                    className="input"
                    value={cfg.itemizedMortgageInterest}
                    onChange={numChange('itemizedMortgageInterest')}
                  />
                </div>
                <div className="field">
                  <label>State & Local Taxes (SALT) ($)</label>
                  <input
                    type="number"
                    className="input"
                    value={cfg.itemizedSalt}
                    onChange={numChange('itemizedSalt')}
                  />
                </div>
                <div className="field">
                  <label>Charitable Donations ($)</label>
                  <input
                    type="number"
                    className="input"
                    value={cfg.itemizedCharity}
                    onChange={numChange('itemizedCharity')}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bracket Chart & Summary */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Tax by Progressive Bracket</h3>
                <p className="card-subtitle">
                  How your {formatCurrency(est.taxableIncome, true)} taxable income is taxed across {cfg.taxYear} brackets
                </p>
              </div>
            </div>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={activeBrackets}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                  <YAxis
                    tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    width={52}
                  />
                  <Tooltip
                    formatter={(val, name) => [
                      formatCurrency(Number(val)),
                      name === 'taxInBracket' ? 'Tax Owed' : 'Taxable Income',
                    ]}
                  />
                  <Bar dataKey="taxInBracket" name="taxInBracket" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Federal Tax Calculation Summary</h3>
            </div>
            <table>
              <tbody>
                <tr>
                  <td>W-2 & Other Income</td>
                  <td className="text-right num">{formatCurrency(est.w2Income)}</td>
                </tr>
                <tr>
                  <td>1099 / Self-Employment Income</td>
                  <td className="text-right num">{formatCurrency(est.selfEmploymentGross)}</td>
                </tr>
                <tr>
                  <td className="text-muted">1099 / Business Expenses</td>
                  <td className="text-right num text-emerald">−{formatCurrency(est.businessExpenses)}</td>
                </tr>
                <tr>
                  <td>Ordinary Interest & Non-Qual. Dividends</td>
                  <td className="text-right num">{formatCurrency(est.investmentIncome)}</td>
                </tr>
                <tr>
                  <td>Qualified Dividends (0% / 15% / 20%)</td>
                  <td className="text-right num">{formatCurrency(est.qualifiedDividends)}</td>
                </tr>
                {est.shortTermCapGains > 0 && (
                  <tr>
                    <td>Short-Term Capital Gains (Ordinary)</td>
                    <td className="text-right num">{formatCurrency(est.shortTermCapGains)}</td>
                  </tr>
                )}
                {est.longTermCapGains > 0 && (
                  <tr>
                    <td>Long-Term Capital Gains (0% / 15% / 20%)</td>
                    <td className="text-right num">{formatCurrency(est.longTermCapGains)}</td>
                  </tr>
                )}
                {est.capitalLossDeduction > 0 && (
                  <tr>
                    <td className="text-muted">Capital Loss Deduction (capped)</td>
                    <td className="text-right num text-emerald">
                      −{formatCurrency(est.capitalLossDeduction)}
                    </td>
                  </tr>
                )}
                <tr>
                  <td><strong>Gross Income</strong></td>
                  <td className="text-right num"><strong>{formatCurrency(est.grossIncome)}</strong></td>
                </tr>
                <tr>
                  <td className="text-muted">Pre-tax Deductions & 50% SE Tax</td>
                  <td className="text-right num text-emerald">−{formatCurrency(est.aboveTheLineDeductions)}</td>
                </tr>
                <tr>
                  <td><strong>Adjusted Gross Income (AGI)</strong></td>
                  <td className="text-right num"><strong>{formatCurrency(est.agi)}</strong></td>
                </tr>
                <tr>
                  <td className="text-muted">
                    {est.effectiveDeductionMode === 'standard' ? 'Standard' : 'Itemized'} Deduction
                  </td>
                  <td className="text-right num text-emerald">−{formatCurrency(est.deductionApplied)}</td>
                </tr>
                {est.qbiDeduction > 0 && (
                  <tr>
                    <td className="text-muted">QBI Deduction (20%, Sec. 199A)</td>
                    <td className="text-right num text-emerald">−{formatCurrency(est.qbiDeduction)}</td>
                  </tr>
                )}
                <tr>
                  <td><strong>Taxable Income</strong></td>
                  <td className="text-right num"><strong>{formatCurrency(est.taxableIncome)}</strong></td>
                </tr>
                <tr
                  className="clickable"
                  onClick={() => setShowOrdinaryDetail((v) => !v)}
                  title="Click to expand bracket-by-bracket calculation"
                >
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                      {showOrdinaryDetail ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      Federal Ordinary Income Tax
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                        ({showOrdinaryDetail ? 'hide' : 'details'})
                      </span>
                    </span>
                  </td>
                  <td className="text-right num">{formatCurrency(est.ordinaryIncomeTax)}</td>
                </tr>
                {showOrdinaryDetail && (
                  <tr>
                    <td colSpan={2} style={{ padding: '10px 14px', background: 'var(--surface-subtle)' }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
                        Ordinary taxable income:{' '}
                        <strong className="num" style={{ color: 'var(--text)' }}>
                          {formatCurrency(est.ordinaryTaxableIncome)}
                        </strong>
                        {(est.qualifiedDividends + est.longTermCapGains) > 0 && (
                          <span>
                            {' '}
                            (Total taxable {formatCurrency(est.taxableIncome)} −{' '}
                            {formatCurrency(
                              Math.min(est.qualifiedDividends + est.longTermCapGains, est.taxableIncome)
                            )}{' '}
                            qualified divs &amp; LTCG taxed separately)
                          </span>
                        )}
                      </div>
                      <table style={{ fontSize: 12 }}>
                        <thead>
                          <tr>
                            <th style={{ padding: '6px 8px' }}>Bracket</th>
                            <th style={{ padding: '6px 8px' }}>Income Range</th>
                            <th className="text-right" style={{ padding: '6px 8px' }}>
                              Taxed Amount
                            </th>
                            <th className="text-right" style={{ padding: '6px 8px' }}>
                              Tax
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {est.brackets
                            .filter((b) => b.taxableInBracket > 0)
                            .map((b) => (
                              <tr key={b.label}>
                                <td style={{ padding: '6px 8px', fontWeight: 600 }}>{b.label}</td>
                                <td className="num text-muted" style={{ padding: '6px 8px' }}>
                                  {formatCurrency(b.min, true)} –{' '}
                                  {Number.isFinite(b.max) ? formatCurrency(b.max, true) : '∞'}
                                </td>
                                <td className="text-right num" style={{ padding: '6px 8px' }}>
                                  {formatCurrency(b.taxableInBracket)} × {b.label}
                                </td>
                                <td
                                  className="text-right num"
                                  style={{ padding: '6px 8px', fontWeight: 600 }}
                                >
                                  {formatCurrency(b.taxInBracket)}
                                </td>
                              </tr>
                            ))}
                          {est.ordinaryTaxableIncome === 0 && (
                            <tr>
                              <td colSpan={4} className="text-muted" style={{ padding: '6px 8px' }}>
                                $0 ordinary taxable income after deductions.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
                {(est.qualifiedDividends + est.longTermCapGains) > 0 && (
                  <tr>
                    <td>Qualified Divs &amp; LTCG Tax (0% / 15% / 20%)</td>
                    <td className="text-right num">{formatCurrency(est.qualifiedDividendTax)}</td>
                  </tr>
                )}
                {est.niitTax > 0 && (
                  <tr>
                    <td>Net Investment Income Tax (3.8% NIIT)</td>
                    <td className="text-right num">{formatCurrency(est.niitTax)}</td>
                  </tr>
                )}
                {est.selfEmploymentTax > 0 && (
                  <tr>
                    <td>Self-Employment Tax (15.3% Schedule SE)</td>
                    <td className="text-right num">{formatCurrency(est.selfEmploymentTax)}</td>
                  </tr>
                )}
                {est.credits > 0 && (
                  <tr>
                    <td className="text-muted">Tax Credits</td>
                    <td className="text-right num text-emerald">−{formatCurrency(est.credits)}</td>
                  </tr>
                )}
                <tr>
                  <td><strong>Total Estimated Federal Tax</strong></td>
                  <td className="text-right num"><strong>{formatCurrency(est.totalEstimatedTax)}</strong></td>
                </tr>
                <tr>
                  <td className="text-muted">Withholding & Estimated Payments</td>
                  <td className="text-right num text-emerald">−{formatCurrency(est.withholdingAndPaid)}</td>
                </tr>
                <tr>
                  <td><strong>{est.balanceDue > 0 ? 'Estimated Balance Due' : 'Estimated Refund'}</strong></td>
                  <td
                    className={`text-right num ${est.balanceDue > 0 ? 'text-rose' : 'text-emerald'}`}
                    style={{ fontWeight: 700, fontSize: 15 }}
                  >
                    {formatCurrency(Math.abs(est.balanceDue))}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="banner banner-info" style={{ fontSize: 12 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Info size={15} />
          <strong>Planning Estimate Only:</strong> Uses {cfg.taxYear} IRS federal ordinary brackets, stacked 0%/15%/20% qualified dividend brackets, 3.8% Net Investment Income Tax (NIIT), standard/itemized deductions, the 20% QBI deduction (Sec. 199A, simplified SSTB phase-out on net 1099 profit less pre-tax and ½ SE tax deductions), and Schedule SE self-employment tax rules. State taxes and AMT are not modeled. Consult a CPA for filing advice.
        </span>
      </div>
    </>
  );
};
