import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, Pencil, Plus, Rocket, X } from 'lucide-react';
import type { AppState, NetWorthSnapshot } from '../types';
import {
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeInvestmentYtdPerformance,
  computeMonthlyCashFlow,
  type Sp500Point,
} from '../lib/analytics';
import {
  formatChartDateLabel,
  formatChartMonthDay,
  formatChartMonthYear,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
  parseIsoDateLocal,
} from '../lib/format';
import { fetchSp500YtdFromGitHub } from '../lib/storage';
import { projectNetWorth, type NetWorthProjectionConfig } from '../lib/projection';
import { HoldingsSection } from './HoldingsSection';

interface NetWorthViewProps {
  state: AppState;
  selectedOwner: string;
  onAddManualSnapshot: (snapshot: NetWorthSnapshot) => void;
  onUpdateInvestmentYtdBaseline: (
    startBalance: number | undefined,
    contributions: number | undefined
  ) => void;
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

export const NetWorthView: React.FC<NetWorthViewProps> = ({
  state,
  selectedOwner,
  onAddManualSnapshot,
  onUpdateInvestmentYtdBaseline,
  onUpdateProjectionConfig,
}) => {
  // Months of snapshots to show; 0 = All Time
  const [rangeMonths, setRangeMonths] = useState<number>(12);
  const [showAddSnapshot, setShowAddSnapshot] = useState(false);
  // Snapshot form
  const [snapDate, setSnapDate] = useState(new Date().toISOString().slice(0, 10));
  const [snapAssets, setSnapAssets] = useState('');
  const [snapLiabilities, setSnapLiabilities] = useState('');

  // S&P 500 YTD benchmark state
  const [sp500, setSp500] = useState<{
    year?: number;
    basePrice: number;
    currentPrice: number;
    ytdReturnPct: number;
    series: Sp500Point[];
  } | null>(null);
  const [sp500Loading, setSp500Loading] = useState(true);
  const [sp500Error, setSp500Error] = useState<string | null>(null);
  const [editingYtdStart, setEditingYtdStart] = useState(false);
  const [ytdStartInput, setYtdStartInput] = useState(
    state.investmentYtdStartBalance ? String(state.investmentYtdStartBalance) : ''
  );
  const [ytdContribInput, setYtdContribInput] = useState(
    state.investmentYtdContributions !== undefined ? String(state.investmentYtdContributions) : ''
  );

  useEffect(() => {
    let cancelled = false;
    fetchSp500YtdFromGitHub<{
      year?: number;
      basePrice: number;
      currentPrice: number;
      ytdReturnPct: number;
      series: Sp500Point[];
    }>()
      .then((d) => {
        if (!cancelled) {
          setSp500(d);
          setSp500Error(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSp500Error(err instanceof Error ? err.message : 'Unable to load S&P 500 data');
        }
      })
      .finally(() => {
        if (!cancelled) setSp500Loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [state.lastSyncedAt]);

  const nw = useMemo(() => computeCurrentNetWorth(state.accounts), [state.accounts]);

  // Future Net Worth projection (rendered below the historical sections).
  // Effective config: derived defaults, then legacy localStorage values (only
  // when nothing is saved yet), then the saved GitHub user.json config for
  // this owner scope (resolved by App into state.projectionConfig).
  const form = useMemo<ProjectionFormInputs>(() => {
    const defaults = defaultFormInputs(state);
    const withLegacy = state.projectionConfig ? defaults : mergeConfigOver(defaults, legacyStoredInputs());
    return mergeConfigOver(withLegacy, state.projectionConfig);
  }, [state]);

  const currentNetWorth = nw.netWorth;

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

  // Aggregated snapshot series for the selected owner scope (per-owner
  // snapshots summed for All), used for the investment YTD points
  const scopedSnapshots = useMemo(
    () => buildNetWorthSeries(state.snapshots, 0, new Date(), selectedOwner),
    [state.snapshots, selectedOwner]
  );

  const invYtd = useMemo(
    () =>
      computeInvestmentYtdPerformance(
        state.accounts,
        state.transactions,
        scopedSnapshots,
        sp500?.series || [],
        state.investmentYtdStartBalance,
        state.investmentYtdContributions
      ),
    [
      state.accounts,
      state.transactions,
      scopedSnapshots,
      sp500,
      state.investmentYtdStartBalance,
      state.investmentYtdContributions,
    ]
  );

  const currentYearSp500 = useMemo(() => {
    if (!sp500) return null;
    const yearPrefix = `${invYtd.year}-`;
    const hasCurrentYearPoints = sp500.series.some((pt) => pt.date.startsWith(yearPrefix));
    return sp500.year === invYtd.year || hasCurrentYearPoints ? sp500 : null;
  }, [sp500, invYtd.year]);

  const relativeToSp500 =
    currentYearSp500 !== null
      ? Math.round((invYtd.ytdReturnPct - currentYearSp500.ytdReturnPct) * 100) / 100
      : null;

  const invYtdChartData = useMemo(
    () => invYtd.series.map((p) => ({ ...p, time: parseIsoDateLocal(p.date) })),
    [invYtd.series]
  );

  const sp500ChartPointCount = useMemo(
    () => invYtdChartData.filter((p) => p.sp500Pct !== null).length,
    [invYtdChartData]
  );

  const series = useMemo(
    () => buildNetWorthSeries(state.snapshots, rangeMonths, new Date(), selectedOwner),
    [state.snapshots, rangeMonths, selectedOwner]
  );

  const chartData = useMemo(
    () => series.map((s) => ({ ...s, time: parseIsoDateLocal(s.date) })),
    [series]
  );

  const change = useMemo(() => {
    if (series.length < 2) return { diff: 0, pct: 0 };
    const first = series[0].netWorth;
    const last = series[series.length - 1].netWorth;
    const diff = last - first;
    const pct = first !== 0 ? (diff / Math.abs(first)) * 100 : 0;
    return { diff, pct };
  }, [series]);

  const assetsAccounts = state.accounts.filter(
    (a) => a.type !== 'credit' && a.type !== 'loan' && a.balance >= 0
  );
  const liabilityAccounts = state.accounts.filter(
    (a) => a.type === 'credit' || a.type === 'loan' || a.balance < 0
  );

  const handleAddSnapshot = (e: React.FormEvent) => {
    e.preventDefault();
    const a = Number(snapAssets);
    const l = Number(snapLiabilities || 0);
    if (!snapDate || !Number.isFinite(a) || !Number.isFinite(l)) return;
    onAddManualSnapshot({
      date: snapDate,
      assets: a,
      liabilities: Math.abs(l),
      netWorth: a - Math.abs(l),
      source: 'manual',
      ...(selectedOwner === 'All' ? {} : { owner: selectedOwner }),
    });
    setSnapAssets('');
    setSnapLiabilities('');
    setShowAddSnapshot(false);
  };

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Net Worth</div>
          <div className="kpi-value num">{formatCurrency(nw.netWorth)}</div>
          <div className="kpi-meta num">
            <span className={change.diff >= 0 ? 'text-emerald' : 'text-rose'} style={{ fontWeight: 600 }}>
              {formatSignedCurrency(change.diff)} ({change.pct >= 0 ? '+' : ''}
              {formatPercent(change.pct)})
            </span>{' '}
            {rangeMonths === 0 ? 'over all time' : `over ${rangeMonths}M`}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Assets</div>
          <div className="kpi-value num text-emerald">{formatCurrency(nw.assets)}</div>
          <div className="kpi-meta">{assetsAccounts.length} asset accounts</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Liabilities</div>
          <div className="kpi-value num text-rose">{formatCurrency(nw.liabilities)}</div>
          <div className="kpi-meta">{liabilityAccounts.length} liability accounts</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Net Worth Over Time</h3>
            <p className="card-subtitle">Tracks net worth across synced snapshots</p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="segmented">
              {(
                [
                  { months: 3, label: '3M' },
                  { months: 6, label: '6M' },
                  { months: 12, label: '12M' },
                  { months: 0, label: 'All Time' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  className={rangeMonths === opt.months ? 'active' : ''}
                  onClick={() => setRangeMonths(opt.months)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button className="btn btn-sm" onClick={() => setShowAddSnapshot((v) => !v)}>
              <Plus size={13} /> Log Snapshot
            </button>
          </div>
        </div>

        {showAddSnapshot && (
          <form
            onSubmit={handleAddSnapshot}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              padding: 14,
              background: 'var(--surface-subtle)',
              borderRadius: 10,
              marginBottom: 16,
              alignItems: 'flex-end',
            }}
          >
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                className="input"
                value={snapDate}
                onChange={(e) => setSnapDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Total Assets ($)</label>
              <input
                type="number"
                step="0.01"
                className="input"
                placeholder="140000"
                value={snapAssets}
                onChange={(e) => setSnapAssets(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Total Liabilities ($)</label>
              <input
                type="number"
                step="0.01"
                className="input"
                placeholder="15000"
                value={snapLiabilities}
                onChange={(e) => setSnapLiabilities(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              Save Snapshot
            </button>
          </form>
        )}

        {series.length === 0 && (
          <div className="banner banner-info" style={{ marginBottom: 16 }}>
            No net worth snapshots recorded yet. Snapshots are saved on each daily sync — or use
            Log Snapshot to add one manually.
          </div>
        )}

        <div style={{ width: '100%', height: 320 }}>
          <ResponsiveContainer>
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="time"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(v) => formatChartMonthYear(Number(v))}
                tick={{ fontSize: 12, fill: '#64748b' }}
              />
              <YAxis
                tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                tick={{ fontSize: 12, fill: '#64748b' }}
                width={58}
              />
              <Tooltip
                labelFormatter={(v) => formatChartDateLabel(Number(v))}
                formatter={(val) => formatCurrency(Number(val))}
              />
              <Area
                type="monotone"
                dataKey="netWorth"
                name="Net Worth"
                stroke="#4f46e5"
                strokeWidth={2.5}
                fill="url(#nwGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Investments YTD vs S&P 500 Benchmark */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Investments YTD vs. S&amp;P 500 ({invYtd.year})</h3>
            <p className="card-subtitle">
              Contribution-adjusted return (Modified Dietz) across {invYtd.investmentAccountCount} investment account
              {invYtd.investmentAccountCount === 1 ? '' : 's'} · Jan 1 {formatCurrency(invYtd.ytdStartValue, true)}
              {' · '}Net contributions {formatSignedCurrency(invYtd.netContributions)}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {editingYtdStart ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const sv = ytdStartInput.trim();
                  const cv = ytdContribInput.trim();
                  const startNum = sv ? Number(sv) : undefined;
                  const contribNum = cv ? Number(cv) : undefined;
                  onUpdateInvestmentYtdBaseline(
                    startNum !== undefined && Number.isFinite(startNum) && startNum > 0
                      ? startNum
                      : undefined,
                    contribNum !== undefined && Number.isFinite(contribNum)
                      ? contribNum
                      : undefined
                  );
                  setEditingYtdStart(false);
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
              >
                <input
                  type="number"
                  step="0.01"
                  className="input num"
                  style={{ width: 130, padding: '5px 8px' }}
                  placeholder="Jan 1 value ($)"
                  title="Jan 1 Investment Value ($)"
                  value={ytdStartInput}
                  onChange={(e) => setYtdStartInput(e.target.value)}
                  autoFocus
                />
                <input
                  type="number"
                  step="0.01"
                  className="input num"
                  style={{ width: 145, padding: '5px 8px' }}
                  placeholder="YTD net contrib ($)"
                  title="YTD Net Contributions minus Withdrawals ($)"
                  value={ytdContribInput}
                  onChange={(e) => setYtdContribInput(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm">
                  <Check size={13} /> Save
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEditingYtdStart(false)}
                >
                  <X size={13} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setYtdStartInput(
                    state.investmentYtdStartBalance
                      ? String(state.investmentYtdStartBalance)
                      : String(Math.round(invYtd.ytdStartValue))
                  );
                  setYtdContribInput(
                    state.investmentYtdContributions !== undefined
                      ? String(state.investmentYtdContributions)
                      : String(Math.round(invYtd.netContributions))
                  );
                  setEditingYtdStart(true);
                }}
              >
                <Pencil size={12} /> Set Jan 1 &amp; Contributions
              </button>
            )}
          </div>
        </div>

        <div className="kpi-grid" style={{ marginBottom: 16 }}>
          <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
            <div className="kpi-label">Your Investments YTD (Market Return)</div>
            <div
              className={`kpi-value num ${invYtd.ytdReturnPct >= 0 ? 'text-emerald' : 'text-rose'}`}
            >
              {invYtd.ytdReturnPct >= 0 ? '+' : ''}
              {formatPercent(invYtd.ytdReturnPct)}
            </div>
            <div className="kpi-meta num">
              Market gain {formatSignedCurrency(invYtd.ytdGainDollar)} · Contrib{' '}
              {formatSignedCurrency(invYtd.netContributions)}
            </div>
          </div>

          <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
            <div className="kpi-label">S&amp;P 500 (^GSPC) YTD</div>
            <div
              className={`kpi-value num ${
                currentYearSp500 && currentYearSp500.ytdReturnPct >= 0
                  ? 'text-emerald'
                  : currentYearSp500
                  ? 'text-rose'
                  : ''
              }`}
            >
              {sp500Loading
                ? 'Loading...'
                : currentYearSp500
                ? `${currentYearSp500.ytdReturnPct >= 0 ? '+' : ''}${formatPercent(currentYearSp500.ytdReturnPct)}`
                : sp500
                ? '—'
                : 'Unavailable'}
            </div>
            <div className="kpi-meta num">
              {currentYearSp500
                ? `${currentYearSp500.basePrice.toLocaleString()} → ${currentYearSp500.currentPrice.toLocaleString()}`
                : sp500
                ? `Awaiting ${invYtd.year} trading data`
                : sp500Error || 'Live benchmark'}
            </div>
          </div>

          <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
            <div className="kpi-label">Relative vs. S&amp;P 500</div>
            <div
              className={`kpi-value num ${
                relativeToSp500 !== null
                  ? relativeToSp500 >= 0
                    ? 'text-emerald'
                    : 'text-rose'
                  : ''
              }`}
            >
              {relativeToSp500 !== null
                ? `${relativeToSp500 >= 0 ? '+' : ''}${formatPercent(relativeToSp500)}`
                : '—'}
            </div>
            <div className="kpi-meta">
              {relativeToSp500 !== null
                ? relativeToSp500 >= 0
                  ? 'Outperforming S&P 500'
                  : 'Trailing S&P 500'
                : 'Awaiting benchmark'}
            </div>
          </div>
        </div>

        <div style={{ width: '100%', height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={invYtdChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="time"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(v) => formatChartMonthDay(Number(v))}
                tick={{ fontSize: 11, fill: '#64748b' }}
              />
              <YAxis
                tickFormatter={(v) => `${v >= 0 ? '+' : ''}${v}%`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                width={54}
              />
              <ReferenceLine y={0} stroke="#cbd5e1" />
              <Tooltip
                labelFormatter={(v) => formatChartDateLabel(Number(v))}
                formatter={(val, name) => [
                  `${Number(val) >= 0 ? '+' : ''}${Number(val).toFixed(2)}%`,
                  name,
                ]}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="sp500Pct"
                name="S&P 500 (% YTD)"
                stroke="#10b981"
                strokeWidth={2}
                dot={sp500ChartPointCount === 1 ? { r: 3 } : false}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="investmentsPct"
                name="Your Investments (% YTD)"
                stroke="#4f46e5"
                strokeWidth={2.5}
                dot={{ r: 3 }}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <HoldingsSection accounts={state.accounts} />

      <div style={{ marginTop: 16, paddingTop: 20, borderTop: '1px solid var(--border)' }}>
        <h2 className="card-title" style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Rocket size={18} /> Future Net Worth
        </h2>
        <p className="card-subtitle">
          Projected from today&rsquo;s balance using the assumptions below — nominal and in today&rsquo;s dollars
        </p>
      </div>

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
              dollars. Income/expenses and growth are for the year shown; together with the balance they
              give the next Jan 1 balance.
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
                <th className="text-right">Growth</th>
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
                  <td
                    className={`text-right num ${point.growth >= 0 ? 'text-emerald' : 'text-rose'}`}
                  >
                    {formatSignedCurrency(point.growth)}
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
            <li>Balances are shown on Jan 1, except the first (current-year) row, which is today's balance. Each row's income/expenses are that calendar year's and are assumed received evenly through the year, so they earn half a year's growth in the year received.</li>
            <li>The Growth column is the year's investment growth — on the starting balance plus that mid-year growth on the year's cash flow (including income/Social Security savings) — credited into the next Jan 1 balance: next balance = this balance + growth + cash flow.</li>
            <li>The first row's income/expenses are scaled to the part of the year remaining, and its growth covers that remaining period (half-period on the remaining flows).</li>
            <li>Taxes, contribution limits, and changes in saving behavior are not modeled.</li>
          </ul>
        </div>
      </div>
    </>
  );
};
