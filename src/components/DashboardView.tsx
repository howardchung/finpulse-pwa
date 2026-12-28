import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Receipt, TrendingUp } from 'lucide-react';
import type { Account, AccountType, AppState } from '../types';
import {
  aggregateByCategory,
  buildNetWorthSeries,
  computeCurrentNetWorth,
  computeMonthlyCashFlow,
  filterTransactionsByTimeframe,
  summarizeCashFlow,
} from '../lib/analytics';
import {
  formatChartDateLabel,
  formatChartMonthYear,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
  parseIsoDateLocal,
} from '../lib/format';
import { isTransactionSplit } from '../lib/splits';
import { AccountsSection } from './AccountsSection';
import { resolveDefaultOwnerName } from '../lib/stateSplit';

interface DashboardViewProps {
  state: AppState;
  allAccounts: Account[];
  ownerOptions: string[];
  selectedOwner: string;
  onNavigate: (tab: string) => void;
  onOpenSync: () => void;
  onUpdateAccountType: (accountId: string, type: AccountType) => void;
  onUpdateAccountOwner: (accountId: string, owner: string) => void;
  onUpdateAccountPretax: (accountId: string, pretax: boolean) => void;
  onAddOwner: (name: string) => boolean;
  onRenameDefaultOwner: (name: string) => boolean;
  onDeleteOwner: (name: string) => boolean;
  onAddManualAccount: (account: Omit<Account, 'id' | 'balanceDate' | 'isManual'>) => void;
  onUpdateManualAccount: (
    accountId: string,
    patch: Partial<Pick<Account, 'name' | 'balance' | 'propertyMeta'>>
  ) => void;
  onDeleteManualAccount: (accountId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  state,
  allAccounts,
  ownerOptions,
  selectedOwner,
  onNavigate,
  onOpenSync,
  onUpdateAccountType,
  onUpdateAccountOwner,
  onUpdateAccountPretax,
  onAddOwner,
  onRenameDefaultOwner,
  onDeleteOwner,
  onAddManualAccount,
  onUpdateManualAccount,
  onDeleteManualAccount,
}) => {
  const nw = useMemo(() => computeCurrentNetWorth(state.accounts), [state.accounts]);

  const nwSeries = useMemo(
    () => buildNetWorthSeries(state.snapshots, 12, new Date(), selectedOwner),
    [state.snapshots, selectedOwner]
  );

  const nwChartData = useMemo(
    () => nwSeries.map((s) => ({ ...s, time: parseIsoDateLocal(s.date) })),
    [nwSeries]
  );

  // Snapshots are recorded daily, so compare the current net worth against
  // the latest snapshot at least ~1 month before the most recent snapshot
  // (not simply the previous day's snapshot).
  const nwMoM = useMemo(() => {
    if (nwSeries.length < 2) return { diff: 0, pct: 0 };
    const curr = nw.netWorth;
    const last = nwSeries[nwSeries.length - 1];
    const [y, m, d] = last.date.split('-').map(Number);
    const target = new Date(y, m - 1, d);
    target.setMonth(target.getMonth() - 1);
    const targetStr = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    const prevSnap =
      [...nwSeries].reverse().find((s) => s.date <= targetStr) ?? nwSeries[0];
    const prev = prevSnap.netWorth;
    const diff = curr - prev;
    const pct = prev !== 0 ? (diff / Math.abs(prev)) * 100 : 0;
    return { diff, pct };
  }, [nwSeries, nw.netWorth]);

  // YTD monthly series: January through the current month of this year.
  const cashFlowYtd = useMemo(
    () =>
      computeMonthlyCashFlow(
        state.transactions,
        state.categories,
        new Date().getMonth() + 1
      ),
    [state.transactions, state.categories]
  );

  const currentMonthCF = cashFlowYtd[cashFlowYtd.length - 1] || {
    income: 0,
    spend: 0,
    net: 0,
    savingsRate: 0,
    label: 'This Month',
  };

  const ytdSummary = useMemo(() => {
    const ytdTxs = filterTransactionsByTimeframe(state.transactions, 'ytd');
    return {
      year: new Date().getFullYear(),
      ...summarizeCashFlow(ytdTxs, state.categories),
    };
  }, [state.transactions, state.categories]);

  const ytdSpendCats = useMemo(() => {
    const txs = filterTransactionsByTimeframe(state.transactions, 'ytd');
    return aggregateByCategory(txs, state.categories, 'expense').slice(0, 10);
  }, [state.transactions, state.categories]);

  const catMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const recentTxs = state.transactions.slice(0, 7);
  const pendingTxs = state.pendingTransactions || [];

  return (
    <>
      {state.demoMode && (
        <div className="banner banner-warn">
          <div>
            <strong>Demo Mode:</strong> Exploring 12 months of sample SimpleFIN financial data. Connect your own SimpleFIN Bridge token to sync live accounts.
          </div>
          <button className="btn btn-primary btn-sm" onClick={onOpenSync}>
            Connect SimpleFIN
          </button>
        </div>
      )}

      {/* Top KPI Row */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Net Worth</span>
            <TrendingUp size={15} color="#4f46e5" />
          </div>
          <div className="kpi-value num">{formatCurrency(nw.netWorth)}</div>
          <div className="kpi-meta num">
            <span className={nwMoM.diff >= 0 ? 'text-emerald' : 'text-rose'} style={{ fontWeight: 600 }}>
              {formatSignedCurrency(nwMoM.diff)} ({nwMoM.pct >= 0 ? '+' : ''}
              {formatPercent(nwMoM.pct)})
            </span>{' '}
            vs last month
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Income ({currentMonthCF.label})</span>
            <ArrowUpRight size={15} color="#10b981" />
          </div>
          <div className="kpi-value num text-emerald">{formatCurrency(currentMonthCF.income)}</div>
          <div className="kpi-meta num">
            Net saved: <strong>{formatSignedCurrency(currentMonthCF.net)}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Spending ({currentMonthCF.label})</span>
            <ArrowDownRight size={15} color="#ef4444" />
          </div>
          <div className="kpi-value num">{formatCurrency(currentMonthCF.spend)}</div>
          <div className="kpi-meta num">
            Savings rate: <strong>{formatPercent(currentMonthCF.savingsRate)}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>YTD Income ({ytdSummary.year})</span>
            <ArrowUpRight size={15} color="#10b981" />
          </div>
          <div className="kpi-value num text-emerald">{formatCurrency(ytdSummary.income)}</div>
          <div className="kpi-meta num">
            YTD Net: <strong>{formatSignedCurrency(ytdSummary.net)}</strong>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>YTD Spending ({ytdSummary.year})</span>
            <ArrowDownRight size={15} color="#ef4444" />
          </div>
          <div className="kpi-value num">{formatCurrency(ytdSummary.spend)}</div>
          <div className="kpi-meta num">
            YTD Savings rate: <strong>{formatPercent(ytdSummary.savingsRate)}</strong>
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Net Worth Trend</h3>
              <p className="card-subtitle">
                Assets {formatCurrency(nw.assets, true)} · Liabilities {formatCurrency(nw.liabilities, true)}
              </p>
            </div>
            <button className="btn btn-sm" onClick={() => onNavigate('networth')}>
              Details
            </button>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <AreaChart data={nwChartData}>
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
                  tick={{ fontSize: 11, fill: '#64748b' }}
                />
                <YAxis tickFormatter={(v) => `$${Math.round(v / 1000)}k`} tick={{ fontSize: 11, fill: '#64748b' }} width={52} />
                <Tooltip
                  labelFormatter={(v) => formatChartDateLabel(Number(v))}
                  formatter={(val) => formatCurrency(Number(val))}
                />
                <Area type="monotone" dataKey="netWorth" name="Net Worth" stroke="#4f46e5" strokeWidth={2.5} fill="url(#nwGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Monthly Income vs. Spend</h3>
              <p className="card-subtitle">
                YTD {ytdSummary.year} (excluding internal transfers)
              </p>
            </div>
            <button className="btn btn-sm" onClick={() => onNavigate('cashflow')}>
              Cash Flow
            </button>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={cashFlowYtd}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tickFormatter={(v) => `$${Math.round(v / 1000)}k`} tick={{ fontSize: 11, fill: '#64748b' }} width={52} />
                <Tooltip formatter={(val) => formatCurrency(Number(val))} />
                <Bar dataKey="income" name="Income" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="spend" name="Spend" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Transactions + Top Spending (YTD) */}
      <div className="grid-3-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Recent Transactions</h3>
              <p className="card-subtitle">
                {state.transactions.length} posted transactions
                {pendingTxs.length > 0 && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '0 2px', height: 'auto', fontSize: 12 }}
                      onClick={() => onNavigate('transactions')}
                    >
                      <span className="badge badge-amber">
                        {pendingTxs.length} pending — view separately
                      </span>
                    </button>
                  </>
                )}
              </p>
            </div>
            <button className="btn btn-sm" onClick={() => onNavigate('transactions')}>
              <Receipt size={13} /> View All
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Merchant</th>
                  <th>Category</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {recentTxs.map((tx) => {
                  const cat = catMap.get(tx.categoryId);
                  const split = isTransactionSplit(tx);
                  return (
                    <tr key={tx.id}>
                      <td className="num text-muted" style={{ whiteSpace: 'nowrap' }}>
                        {tx.date.slice(5)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{tx.merchant}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {tx.accountName}
                          {tx.pending ? ' · Pending' : ''}
                        </div>
                      </td>
                      <td>
                        {split ? (
                          <span
                            className="badge"
                            title={tx.splits!
                              .map(
                                (s) =>
                                  `${catMap.get(s.categoryId)?.name || s.categoryId}: ${formatCurrency(
                                    Math.abs(s.amount)
                                  )}`
                              )
                              .join(', ')}
                          >
                            <span style={{ display: 'inline-flex', gap: 2 }}>
                              {tx.splits!.slice(0, 3).map((s) => (
                                <span
                                  key={s.id}
                                  className="cat-dot"
                                  style={{ background: catMap.get(s.categoryId)?.color || '#94a3b8' }}
                                />
                              ))}
                            </span>
                            Split ({tx.splits!.length})
                          </span>
                        ) : (
                          <span className="badge">
                            <span className="cat-dot" style={{ background: cat?.color || '#94a3b8' }} />
                            {cat?.name || 'Uncategorized'}
                          </span>
                        )}
                      </td>
                      <td
                        className={`text-right num ${tx.amount >= 0 ? 'text-emerald' : ''}`}
                        style={{ fontWeight: 600, whiteSpace: 'nowrap' }}
                      >
                        {formatSignedCurrency(tx.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Top Spending (YTD)</h3>
                <p className="card-subtitle">By category</p>
              </div>
              <button className="btn btn-sm" onClick={() => onNavigate('breakdown')}>
                Breakdown
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {ytdSpendCats.map((cat) => (
                <div key={cat.categoryId}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                      <span className="cat-dot" style={{ background: cat.color }} />
                      {cat.name}
                    </span>
                    <span
                      className={`num${cat.total < 0 ? ' text-emerald' : ''}`}
                      style={{ fontWeight: 600 }}
                    >
                      {formatCurrency(cat.total)}{' '}
                      <span className="text-muted" style={{ fontWeight: 400, fontSize: 11 }}>
                        ({cat.percentOfTotal}%)
                      </span>
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.max(0, Math.min(100, cat.percentOfTotal))}%`,
                        background: cat.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <AccountsSection
        state={state}
        allAccounts={allAccounts}
        ownerOptions={ownerOptions}
        selectedOwner={selectedOwner}
        onOpenSync={onOpenSync}
        onUpdateAccountType={onUpdateAccountType}
        onUpdateAccountOwner={onUpdateAccountOwner}
        onUpdateAccountPretax={onUpdateAccountPretax}
        onAddOwner={onAddOwner}
        onRenameDefaultOwner={onRenameDefaultOwner}
        onDeleteOwner={onDeleteOwner}
        defaultOwnerName={resolveDefaultOwnerName(state)}
        onAddManualAccount={onAddManualAccount}
        onUpdateManualAccount={onUpdateManualAccount}
        onDeleteManualAccount={onDeleteManualAccount}
      />
    </>
  );
};
