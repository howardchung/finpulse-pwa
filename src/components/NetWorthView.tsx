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
import {
  AlertCircle,
  Building2,
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Account, AccountType, AppState, NetWorthSnapshot } from '../types';
import {
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeInvestmentYtdPerformance,
  type Sp500Point,
} from '../lib/analytics';
import { formatCurrency, formatPercent, formatSignedCurrency } from '../lib/format';
import {
  lookupKingCountyProperty,
  type KingCountyPropertyResult,
} from '../lib/property';
import { fetchSp500YtdFromGitHub } from '../lib/storage';

interface NetWorthViewProps {
  state: AppState;
  allAccounts: Account[];
  ownerOptions: string[];
  selectedOwner: string;
  onUpdateAccountType: (accountId: string, type: AccountType) => void;
  onUpdateAccountOwner: (accountId: string, owner: string) => void;
  onAddManualAccount: (account: Omit<Account, 'id' | 'balanceDate' | 'isManual'>) => void;
  onUpdateManualAccount: (
    accountId: string,
    patch: Partial<Pick<Account, 'name' | 'balance' | 'propertyMeta'>>
  ) => void;
  onDeleteManualAccount: (accountId: string) => void;
  onAddManualSnapshot: (snapshot: NetWorthSnapshot) => void;
  onUpdateInvestmentYtdBaseline: (
    startBalance: number | undefined,
    contributions: number | undefined
  ) => void;
}

export const NetWorthView: React.FC<NetWorthViewProps> = ({
  state,
  allAccounts,
  ownerOptions,
  selectedOwner,
  onUpdateAccountType,
  onUpdateAccountOwner,
  onAddManualAccount,
  onUpdateManualAccount,
  onDeleteManualAccount,
  onAddManualSnapshot,
  onUpdateInvestmentYtdBaseline,
}) => {
  // Months of snapshots to show; 0 = All Time
  const [rangeMonths, setRangeMonths] = useState<number>(12);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [showKingCounty, setShowKingCounty] = useState(false);
  const [showAddSnapshot, setShowAddSnapshot] = useState(false);
  const [showAllAccountsTable, setShowAllAccountsTable] = useState(false);

  // Manual account form
  const [newAccName, setNewAccName] = useState('');
  const [newAccInst, setNewAccInst] = useState('');
  const [newAccType, setNewAccType] = useState<AccountType>('investment');
  const [newAccOwner, setNewAccOwner] = useState<string>(
    selectedOwner === 'All' ? 'Howard' : selectedOwner
  );
  const [newAccBalance, setNewAccBalance] = useState('');

  // King County property lookup form
  const [kcQuery, setKcQuery] = useState('');
  const [kcLoading, setKcLoading] = useState(false);
  const [kcError, setKcError] = useState<string | null>(null);
  const [kcResults, setKcResults] = useState<KingCountyPropertyResult[]>([]);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  // Inline balance edit for manual accounts
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBalance, setEditingBalance] = useState('');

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

  const handleAddAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(newAccBalance);
    if (!newAccName.trim() || !Number.isFinite(num)) return;
    const signedBal =
      (newAccType === 'credit' || newAccType === 'loan') && num > 0 ? -num : num;
    onAddManualAccount({
      name: newAccName.trim(),
      institution: newAccInst.trim() || 'Manual Account',
      currency: 'USD',
      balance: signedBal,
      type: newAccType,
      owner: newAccOwner,
    });
    setNewAccName('');
    setNewAccInst('');
    setNewAccBalance('');
    setShowAddAccount(false);
  };

  const handleKingCountyLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setKcError(null);
    setKcResults([]);
    if (!kcQuery.trim()) return;

    setKcLoading(true);
    try {
      const results = await lookupKingCountyProperty(kcQuery.trim());
      if (results.length === 0) {
        setKcError(
          'No matching King County parcels found. Try just the street number & name (e.g. "400 Broad St") or the 10-digit Parcel ID (PIN).'
        );
      } else {
        setKcResults(results);
      }
    } catch (err) {
      setKcError(err instanceof Error ? err.message : 'King County lookup failed');
    } finally {
      setKcLoading(false);
    }
  };

  const handleAddKingCountyProperty = (prop: KingCountyPropertyResult) => {
    onAddManualAccount({
      name: prop.address || `Parcel ${prop.pin}`,
      institution: 'King County Assessor',
      currency: 'USD',
      balance: prop.totalValue,
      type: 'real_estate',
      propertyMeta: {
        address: prop.address,
        city: prop.city,
        zip: prop.zip,
        pin: prop.pin,
        landValue: prop.landValue,
        improvementValue: prop.improvementValue,
        propertyUse: prop.propertyUse,
        lotSqFt: prop.lotSqFt,
        source: 'king_county',
        lastAssessedAt: prop.fetchedAt,
      },
    });
    setKcResults([]);
    setKcQuery('');
    setShowKingCounty(false);
  };

  const handleRefreshKingCounty = async (acc: Account) => {
    const query = acc.propertyMeta?.pin || acc.propertyMeta?.address;
    if (!query) return;
    setRefreshingId(acc.id);
    try {
      const results = await lookupKingCountyProperty(query);
      if (results.length > 0) {
        const latest = results[0];
        onUpdateManualAccount(acc.id, {
          balance: latest.totalValue,
          propertyMeta: {
            ...(acc.propertyMeta || { address: latest.address, source: 'king_county' }),
            address: latest.address || acc.propertyMeta?.address || '',
            city: latest.city,
            zip: latest.zip,
            pin: latest.pin,
            landValue: latest.landValue,
            improvementValue: latest.improvementValue,
            propertyUse: latest.propertyUse,
            lotSqFt: latest.lotSqFt,
            source: 'king_county',
            lastAssessedAt: latest.fetchedAt,
          },
        });
      }
    } catch {
      // Keep existing balance on network failure
    } finally {
      setRefreshingId(null);
    }
  };

  const handleSaveInlineBalance = (acc: Account) => {
    const num = Number(editingBalance);
    if (!Number.isFinite(num)) return;
    const signedBal =
      (acc.type === 'credit' || acc.type === 'loan') && num > 0 ? -num : num;
    onUpdateManualAccount(acc.id, {
      balance: signedBal,
      // A manual balance edit is newer than the last daily King County pull;
      // keep it until the next daily valuation refresh.
      ...(acc.propertyMeta?.source === 'king_county'
        ? { propertyMeta: { ...acc.propertyMeta, lastAssessedAt: Date.now() } }
        : {}),
    });
    setEditingId(null);
  };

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

      {/* Accounts Breakdown */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Accounts &amp; Real Estate</h3>
            <p className="card-subtitle">
              Assign account owners ({ownerOptions.join(', ')}), look up King County real estate, or add manual accounts
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {selectedOwner !== 'All' && (
              <button
                className="btn btn-sm"
                onClick={() => setShowAllAccountsTable((v) => !v)}
              >
                {showAllAccountsTable
                  ? `Showing All (${allAccounts.length})`
                  : `Show All (${allAccounts.length}) to Assign Owners`}
              </button>
            )}
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setShowKingCounty((v) => !v);
                setShowAddAccount(false);
              }}
            >
              <Building2 size={13} /> Add Real Estate (King County)
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setShowAddAccount((v) => !v);
                setShowKingCounty(false);
              }}
            >
              <Plus size={13} /> Add Manual Account
            </button>
          </div>
        </div>

        {/* King County Assessor Lookup Panel */}
        {showKingCounty && (
          <div
            style={{
              padding: 16,
              background: 'var(--surface-subtle)',
              borderRadius: 12,
              marginBottom: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div>
              <strong style={{ fontSize: 14 }}>King County Assessor Property Lookup</strong>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                Fetches official appraised land + building values directly from the public King County GIS Assessor API (no API key needed).
              </div>
            </div>

            <form
              onSubmit={handleKingCountyLookup}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <div style={{ position: 'relative', flex: '1 1 260px' }}>
                <Search
                  size={14}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#94a3b8',
                  }}
                />
                <input
                  className="input"
                  style={{ width: '100%', paddingLeft: 32 }}
                  placeholder='Street address (e.g. "400 Broad St, Seattle 98109") or 10-digit PIN'
                  value={kcQuery}
                  onChange={(e) => setKcQuery(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={kcLoading}>
                {kcLoading ? <RefreshCw size={13} className="spin" /> : <Search size={13} />}
                {kcLoading ? 'Searching...' : 'Lookup Assessor Value'}
              </button>
            </form>

            {kcError && (
              <div className="banner banner-error" style={{ padding: '8px 12px', fontSize: 12 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertCircle size={14} /> {kcError}
                </span>
              </div>
            )}

            {kcResults.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
                  Found {kcResults.length} matching parcel{kcResults.length === 1 ? '' : 's'}:
                </div>
                {kcResults.map((prop) => (
                  <div
                    key={prop.pin + prop.address}
                    style={{
                      background: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {prop.address}
                        {prop.city ? `, ${prop.city}` : ''} {prop.zip}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        PIN: <span className="num">{prop.pin}</span>
                        {prop.propertyUse ? ` · ${prop.propertyUse}` : ''}
                        {prop.lotSqFt > 0 ? ` · ${prop.lotSqFt.toLocaleString()} sq ft lot` : ''}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }} className="num">
                        Land: {formatCurrency(prop.landValue, true)} · Building:{' '}
                        {formatCurrency(prop.improvementValue, true)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Appraised Value</div>
                        <div className="num text-emerald" style={{ fontWeight: 700, fontSize: 16 }}>
                          {formatCurrency(prop.totalValue, true)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleAddKingCountyProperty(prop)}
                      >
                        <Plus size={13} /> Add to Net Worth
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Manual Account Panel */}
        {showAddAccount && (
          <form
            onSubmit={handleAddAccount}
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
              <label>Account / Property Name</label>
              <input
                className="input"
                placeholder="e.g., 401(k) or Primary Home"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Institution / Source</label>
              <input
                className="input"
                placeholder="e.g., Fidelity or Manual"
                value={newAccInst}
                onChange={(e) => setNewAccInst(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Type</label>
              <select
                className="select"
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as AccountType)}
              >
                <option value="checking">Checking (Asset)</option>
                <option value="savings">Savings (Asset)</option>
                <option value="investment">Investment (Asset)</option>
                <option value="real_estate">Real Estate (Asset)</option>
                <option value="credit">Credit Card (Liability)</option>
                <option value="loan">Loan / Mortgage (Liability)</option>
              </select>
            </div>
            <div className="field">
              <label>Owner</label>
              <select
                className="select"
                value={newAccOwner}
                onChange={(e) => setNewAccOwner(e.target.value)}
              >
                {ownerOptions.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Current Value / Balance ($)</label>
              <input
                type="number"
                step="0.01"
                className="input"
                placeholder="45000"
                value={newAccBalance}
                onChange={(e) => setNewAccBalance(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm">
              Add Account
            </button>
          </form>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Account / Property</th>
                <th>Owner</th>
                <th>Type</th>
                <th className="text-right">Balance / Value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(showAllAccountsTable ? allAccounts : state.accounts).map((acc) => {
                const isLiab = acc.type === 'credit' || acc.type === 'loan' || acc.balance < 0;
                const isEditing = editingId === acc.id;
                return (
                  <tr key={acc.id}>
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {acc.name}
                        {acc.propertyMeta?.source === 'king_county' ? (
                          <span className="badge badge-emerald">King County</span>
                        ) : acc.isManual ? (
                          <span className="badge">Manual</span>
                        ) : null}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {acc.institution}
                        {acc.propertyMeta?.pin ? ` · PIN ${acc.propertyMeta.pin}` : ''}
                        {acc.propertyMeta?.landValue !== undefined
                          ? ` · Land ${formatCurrency(acc.propertyMeta.landValue, true)} + Bldg ${formatCurrency(acc.propertyMeta.improvementValue || 0, true)}`
                          : ''}
                      </div>
                    </td>
                    <td>
                      <select
                        className="cat-select"
                        value={acc.owner || 'Howard'}
                        onChange={(e) => onUpdateAccountOwner(acc.id, e.target.value)}
                        aria-label={`Owner for ${acc.name}`}
                      >
                        {ownerOptions.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        className="cat-select"
                        value={acc.type}
                        onChange={(e) => onUpdateAccountType(acc.id, e.target.value as AccountType)}
                      >
                        <option value="checking">Checking</option>
                        <option value="savings">Savings</option>
                        <option value="investment">Investment</option>
                        <option value="real_estate">Real Estate</option>
                        <option value="credit">Credit Card</option>
                        <option value="loan">Loan / Mortgage</option>
                        <option value="other">Other</option>
                      </select>
                    </td>
                    <td
                      className={`text-right num ${isLiab ? 'text-rose' : 'text-emerald'}`}
                      style={{ fontWeight: 700 }}
                    >
                      {isEditing ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type="number"
                            step="0.01"
                            className="input num"
                            style={{ width: 115, padding: '4px 8px', textAlign: 'right' }}
                            value={editingBalance}
                            onChange={(e) => setEditingBalance(e.target.value)}
                            autoFocus
                          />
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => handleSaveInlineBalance(acc)}
                            aria-label="Save balance"
                          >
                            <Check size={13} />
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel edit"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        formatCurrency(acc.balance)
                      )}
                    </td>
                    <td className="text-right" style={{ whiteSpace: 'nowrap' }}>
                      {acc.propertyMeta?.source === 'king_county' && (
                        <button
                          className="btn btn-ghost btn-sm"
                          title="Refresh appraised value from King County Assessor"
                          onClick={() => handleRefreshKingCounty(acc)}
                          disabled={refreshingId === acc.id}
                          aria-label={`Refresh ${acc.name} from King County`}
                        >
                          <RefreshCw
                            size={14}
                            className={refreshingId === acc.id ? 'spin' : ''}
                          />
                        </button>
                      )}
                      {acc.isManual && !isEditing && (
                        <button
                          className="btn btn-ghost btn-sm"
                          title="Edit value / balance"
                          onClick={() => {
                            setEditingId(acc.id);
                            setEditingBalance(String(Math.abs(acc.balance)));
                          }}
                          aria-label={`Edit ${acc.name}`}
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                      {acc.isManual && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => onDeleteManualAccount(acc.id)}
                          aria-label={`Delete ${acc.name}`}
                        >
                          <Trash2 size={14} color="#ef4444" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};
