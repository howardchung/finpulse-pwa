import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AppState } from '../types';
import { computeMonthlyCashFlow, computeCurrentNetWorth } from '../lib/analytics';
import {
  projectNetWorth,
  type NetWorthProjectionConfig,
} from '../lib/projection';
import { formatCurrency, formatSignedCurrency } from '../lib/format';

interface FutureNetWorthViewProps {
  state: AppState;
  selectedOwner: string;
  onUpdateProjectionConfig: (patch: Partial<NetWorthProjectionConfig>) => void;
}

type ProjectionFormInputs = NetWorthProjectionConfig;

// Pre-user.json persistence location; used only as a one-time migration
// underlay when no saved (GitHub) config exists yet.
const LEGACY_STORAGE_KEY = 'finpulse-future-net-worth-inputs-v2';

function legacyStoredInputs(): Partial<ProjectionFormInputs> {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<ProjectionFormInputs>;
  } catch {
    return {};
  }
}

function mergeConfigOver(
  base: ProjectionFormInputs,
  overlay: Partial<ProjectionFormInputs> | undefined
): ProjectionFormInputs {
  if (!overlay) return base;
  const merged = { ...base };
  (Object.keys(base) as Array<keyof ProjectionFormInputs>).forEach((key) => {
    const value = overlay[key];
    if (typeof value === 'number' && Number.isFinite(value)) merged[key] = value;
  });
  return merged;
}

function defaultFormInputs(state: AppState): ProjectionFormInputs {
  const cashFlow12 = computeMonthlyCashFlow(state.transactions, state.categories, 12);
  const derivedIncome = cashFlow12.reduce((sum, m) => sum + m.income, 0);
  const derivedExpenses = cashFlow12.reduce((sum, m) => sum + m.spend, 0);

  const defaults: ProjectionFormInputs = {
    // Default to age 40 in the current calendar year.
    birthYear: new Date().getFullYear() - 40,
    retirementAge: 65,
    socialSecurityStartAge: 67,
    planToAge: 100,
    annualIncome: derivedIncome > 0 ? Math.round(derivedIncome) : state.transactions.length > 0 ? 0 : 100000,
    annualExpenses:
      derivedExpenses > 0 ? Math.round(derivedExpenses) : state.transactions.length > 0 ? 0 : 70000,
    annualSocialSecurity: 36000,
    expectedReturnPct: 7,
    inflationPct: 3,
  };

  return defaults;
}

function formatAxisCurrency(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${Math.round(value / 1_000)}k`;
  return `$${Math.round(value)}`;
}

export const FutureNetWorthView: React.FC<FutureNetWorthViewProps> = ({
  state,
  selectedOwner,
  onUpdateProjectionConfig,
}) => {
  // Effective config: derived defaults, then legacy localStorage values (only
  // when nothing is saved yet), then the saved GitHub user.json config for
  // this owner scope (resolved by App into state.projectionConfig).
  const form = useMemo<ProjectionFormInputs>(() => {
    const defaults = defaultFormInputs(state);
    const withLegacy = state.projectionConfig ? defaults : mergeConfigOver(defaults, legacyStoredInputs());
    return mergeConfigOver(withLegacy, state.projectionConfig);
  }, [state]);

  const currentNetWorth = useMemo(() => computeCurrentNetWorth(state.accounts).netWorth, [state.accounts]);

  const projection = useMemo(
    () => projectNetWorth({ ...form, currentNetWorth }),
    [form, currentNetWorth]
  );

  const numChange =
    (key: keyof ProjectionFormInputs) => (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = Number(e.target.value);
      onUpdateProjectionConfig({ ...form, [key]: Number.isFinite(val) ? val : 0 });
    };

  const scopeLabel = selectedOwner === 'All' ? 'All accounts' : `${selectedOwner}'s accounts`;
  const atRetirement = projection.atRetirement;
  const final = projection.final;
  const socialSecurityStart = projection.points.find((p) => p.age >= form.socialSecurityStartAge) ?? null;

  const numField = (
    label: string,
    key: keyof ProjectionFormInputs,
    options: { step?: number; min?: number; max?: number } = {}
  ) => (
    <div className="field">
      <label>{label}</label>
      <input
        type="number"
        className="input"
        value={form[key]}
        onChange={numChange(key)}
        step={options.step ?? 1}
        min={options.min}
        max={options.max}
      />
    </div>
  );

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Projected at Retirement</div>
          <div className="kpi-value num">
            {atRetirement ? formatCurrency(atRetirement.netWorth, true) : '—'}
          </div>
          <div className="kpi-meta num">
            {atRetirement
              ? `Age ${atRetirement.age} (${atRetirement.year}) · ${formatCurrency(atRetirement.netWorthReal, true)} in today's $`
              : `Retirement age ${form.retirementAge} is beyond the plan horizon`}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Projected at Age {final.age} (Today's $)</div>
          <div className="kpi-value num">{formatCurrency(final.netWorthReal, true)}</div>
          <div className="kpi-meta num">
            Nominal {formatCurrency(final.netWorth, true)} · {final.year}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Starting Net Worth</div>
          <div className="kpi-value num">{formatCurrency(currentNetWorth, true)}</div>
          <div className="kpi-meta">{scopeLabel}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            {projection.depletionAge !== null ? 'Projected to Run Out' : 'Plan Through Age'}
          </div>
          <div
            className={`kpi-value num ${
              projection.depletionAge !== null ? 'text-rose' : 'text-emerald'
            }`}
          >
            {projection.depletionAge !== null ? `Age ${projection.depletionAge}` : `Age ${final.age}`}
          </div>
          <div className="kpi-meta">
            {projection.depletionAge !== null
              ? 'First year net worth goes negative'
              : 'Net worth stays positive through the plan'}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Projected Net Worth Over Time</h3>
            <p className="card-subtitle">
              Nominal projection vs. purchasing power in today's dollars
            </p>
          </div>
        </div>
        <div style={{ width: '100%', height: 340 }}>
          <ResponsiveContainer>
            <AreaChart data={projection.points}>
              <defs>
                <linearGradient id="projNominalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="age"
                type="number"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(v) => `Age ${v}`}
                tick={{ fontSize: 12, fill: '#64748b' }}
              />
              <YAxis
                tickFormatter={formatAxisCurrency}
                tick={{ fontSize: 12, fill: '#64748b' }}
                width={58}
              />
              <Tooltip formatter={(val) => formatCurrency(Number(val))} />
              <Legend />
              {atRetirement && (
                <ReferenceLine
                  x={atRetirement.age}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  label={{ value: 'Retirement', position: 'insideTopRight', fill: '#b45309', fontSize: 11 }}
                />
              )}
              {socialSecurityStart && socialSecurityStart.age !== atRetirement?.age && (
                <ReferenceLine
                  x={socialSecurityStart.age}
                  stroke="#10b981"
                  strokeDasharray="4 4"
                  label={{ value: 'Social Security', position: 'insideTopLeft', fill: '#047857', fontSize: 11 }}
                />
              )}
              <Area
                type="monotone"
                dataKey="netWorth"
                name="Nominal Net Worth"
                stroke="#4f46e5"
                strokeWidth={2.5}
                fill="url(#projNominalGrad)"
              />
              <Area
                type="monotone"
                dataKey="netWorthReal"
                name="Today's Dollars"
                stroke="#10b981"
                strokeWidth={2}
                fill="none"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Balance by Year</h3>
            <p className="card-subtitle">
              Balance today for the current year, then on Jan 1 of each later year — nominal and in today's
              dollars. Income/expenses are for the year shown.
            </p>
          </div>
        </div>
        <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Year</th>
                <th className="text-right">Age</th>
                <th className="text-right">Balance (Net Worth)</th>
                <th className="text-right">Balance (Today's $)</th>
                <th className="text-right">Income</th>
                <th className="text-right">Social Security</th>
                <th className="text-right">Expenses</th>
                <th className="text-right">Cash Flow</th>
              </tr>
            </thead>
            <tbody>
              {projection.points.map((point, idx) => (
                <tr key={point.year} style={point.retired ? { background: 'var(--surface-subtle)' } : undefined}>
                  <td className="num" style={{ fontWeight: 600 }}>
                    {point.year}
                    {idx === 0 && <span className="text-muted"> (today)</span>}
                  </td>
                  <td className="text-right num">{point.age}</td>
                  <td className="text-right num" style={{ fontWeight: 700 }}>
                    {formatCurrency(point.netWorth)}
                  </td>
                  <td className="text-right num text-muted">{formatCurrency(point.netWorthReal)}</td>
                  <td className="text-right num text-emerald">{formatCurrency(point.income)}</td>
                  <td className="text-right num text-emerald">{formatCurrency(point.socialSecurity)}</td>
                  <td className="text-right num">{formatCurrency(point.expenses)}</td>
                  <td
                    className={`text-right num ${point.cashFlow >= 0 ? 'text-emerald' : 'text-rose'}`}
                    style={{ fontWeight: 600 }}
                  >
                    {formatSignedCurrency(point.cashFlow)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Projection Inputs</h3>
              <p className="card-subtitle">
                Starting net worth ({formatCurrency(currentNetWorth, true)}) comes from {scopeLabel.toLowerCase()} ·
                changes are saved to GitHub (user.json)
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid">
              {numField('Birth Year', 'birthYear', { min: 1900, max: new Date().getFullYear() })}
              {numField('Retirement Age', 'retirementAge', { min: 0, max: 120 })}
              {numField('Social Security Start Age', 'socialSecurityStartAge', { min: 0, max: 120 })}
              {numField('Social Security ($/year from start age)', 'annualSocialSecurity', { min: 0, step: 1000 })}
              {numField('Plan Through Age', 'planToAge', { min: 0, max: 120 })}
              {numField('Income ($/year, before retirement)', 'annualIncome', { min: 0, step: 1000 })}
              {numField('Expenses ($/year, today)', 'annualExpenses', { min: 0, step: 1000 })}
              {numField('Expected Investment Growth (%/year)', 'expectedReturnPct', { step: 0.5 })}
              {numField('Inflation (%/year)', 'inflationPct', { step: 0.5 })}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Assumptions</h3>
            </div>
          </div>
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              fontSize: 12.5,
              lineHeight: 1.7,
              color: 'var(--text-muted)',
            }}
          >
            <li>Income stops at retirement age; Social Security starts at the Social Security start age (the gap between them is funded by the portfolio).</li>
            <li>Income before retirement, expenses at every age, and Social Security all rise with inflation.</li>
            <li>Investment growth is nominal; the green series deflates by cumulative inflation to show today's purchasing power.</li>
            <li>Balances are shown on Jan 1, except the first (current-year) row, which is today's balance. Each row's income/expenses are that calendar year's, added after that year's growth (end-of-year saving), so they land in the next Jan 1 balance.</li>
            <li>The first row's income/expenses are scaled to the part of the year remaining, and growth into Jan 1 of next year is scaled the same way.</li>
            <li>Taxes, contribution limits, and changes in saving behavior are not modeled.</li>
          </ul>
        </div>
      </div>

    </>
  );
};
