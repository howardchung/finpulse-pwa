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
import { Check, Pencil, Plus, X } from 'lucide-react';
import type { AppState, NetWorthSnapshot } from '../types';
import {
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeInvestmentYtdPerformance,
  type Sp500Point,
} from '../lib/analytics';
import { formatCurrency, formatPercent, formatSignedCurrency } from '../lib/format';
import { fetchSp500YtdFromGitHub } from '../lib/storage';

interface NetWorthViewProps {
  state: AppState;
  selectedOwner: string;
  onAddManualSnapshot: (snapshot: NetWorthSnapshot) => void;
  onUpdateInvestmentYtdBaseline: (
    startBalance: number | undefined,
    contributions: number | undefined
  ) => void;
}

export const NetWorthView: React.FC<NetWorthViewProps> = ({
  state,
  selectedOwner,
  onAddManualSnapshot,
  onUpdateInvestmentYtdBaseline,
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

  const relativeToSp500 =
    sp500 !== null ? Math.round((invYtd.ytdReturnPct - sp500.ytdReturnPct) * 100) / 100 : null;

  const series = useMemo(
    () => buildNetWorthSeries(state.snapshots, rangeMonths, new Date(), selectedOwner),
    [state.snapshots, rangeMonths, selectedOwner]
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
            <AreaChart data={series}>
              <defs>
                <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(v) => v.slice(5, 7) + '/' + v.slice(2, 4)}
                tick={{ fontSize: 12, fill: '#64748b' }}
              />
              <YAxis
                tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                tick={{ fontSize: 12, fill: '#64748b' }}
                width={58}
              />
              <Tooltip formatter={(val) => formatCurrency(Number(val))} />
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
                sp500 && sp500.ytdReturnPct >= 0 ? 'text-emerald' : sp500 ? 'text-rose' : ''
              }`}
            >
              {sp500Loading
                ? 'Loading...'
                : sp500
                ? `${sp500.ytdReturnPct >= 0 ? '+' : ''}${formatPercent(sp500.ytdReturnPct)}`
                : 'Unavailable'}
            </div>
            <div className="kpi-meta num">
              {sp500
                ? `${sp500.basePrice.toLocaleString()} → ${sp500.currentPrice.toLocaleString()}`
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
            <LineChart data={invYtd.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(v) => v.slice(5, 7) + '/' + v.slice(8, 10)}
                tick={{ fontSize: 11, fill: '#64748b' }}
              />
              <YAxis
                tickFormatter={(v) => `${v >= 0 ? '+' : ''}${v}%`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                width={54}
              />
              <ReferenceLine y={0} stroke="#cbd5e1" />
              <Tooltip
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
                dot={false}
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
    </>
  );
};
