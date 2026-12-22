import React, { useMemo, useState } from 'react';
import { Briefcase, Search } from 'lucide-react';
import type { Account } from '../types';
import { aggregateHoldings, formatShares } from '../lib/holdings';
import { formatCurrency, formatPercent, formatSignedCurrency } from '../lib/format';

interface HoldingsSectionProps {
  accounts: Account[];
}

const ALLOCATION_COLORS = [
  '#4f46e5',
  '#10b981',
  '#0ea5e9',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#94a3b8',
];

export const HoldingsSection: React.FC<HoldingsSectionProps> = ({ accounts }) => {
  const [groupMode, setGroupMode] = useState<'symbol' | 'account'>('symbol');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const investmentAccounts = useMemo(
    () => accounts.filter((a) => a.type === 'investment' || (a.holdings && a.holdings.length > 0)),
    [accounts]
  );

  const allSummary = useMemo(() => aggregateHoldings(accounts), [accounts]);

  const filteredAccounts = useMemo(() => {
    if (accountFilter === 'all') return accounts;
    return accounts.filter((a) => a.id === accountFilter);
  }, [accounts, accountFilter]);

  const summary = useMemo(() => aggregateHoldings(filteredAccounts), [filteredAccounts]);

  const query = search.trim().toLowerCase();

  const visibleBySymbol = useMemo(() => {
    if (!query) return summary.bySymbol;
    return summary.bySymbol.filter(
      (row) =>
        row.symbol.toLowerCase().includes(query) ||
        row.description.toLowerCase().includes(query) ||
        row.accountNames.some((n) => n.toLowerCase().includes(query))
    );
  }, [summary.bySymbol, query]);

  const visiblePositions = useMemo(() => {
    if (!query) return summary.positions;
    return summary.positions.filter(
      (row) =>
        row.holding.symbol.toLowerCase().includes(query) ||
        row.holding.description.toLowerCase().includes(query) ||
        row.accountName.toLowerCase().includes(query) ||
        row.institution.toLowerCase().includes(query)
    );
  }, [summary.positions, query]);

  const allocationSlices = useMemo(() => {
    if (summary.bySymbol.length === 0 || summary.totalMarketValue <= 0) return [];
    const top = summary.bySymbol.slice(0, 6).map((item, idx) => ({
      label: item.symbol !== '—' ? item.symbol : item.description.slice(0, 12),
      value: item.marketValue,
      pct: item.allocationPct,
      color: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length],
    }));
    if (summary.bySymbol.length > 6) {
      const rest = summary.bySymbol.slice(6);
      const restValue = rest.reduce((s, r) => s + r.marketValue, 0);
      const restPct = (restValue / summary.totalMarketValue) * 100;
      if (restValue > 0) {
        top.push({
          label: `Other (${rest.length})`,
          value: restValue,
          pct: restPct,
          color: ALLOCATION_COLORS[6],
        });
      }
    }
    return top;
  }, [summary.bySymbol, summary.totalMarketValue]);

  // If the user has no investment accounts and no holdings at all, don't clutter Net Worth.
  if (investmentAccounts.length === 0 && allSummary.positionCount === 0) {
    return null;
  }

  const topHolding = summary.bySymbol[0];
  const hasPartialCostBasisCoverage =
    summary.totalCostBasis !== undefined &&
    summary.totalMarketValue > 0 &&
    summary.costBasisCoverageValue < summary.totalMarketValue - 0.01;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Briefcase size={16} /> Investment Holdings
          </h3>
          <p className="card-subtitle">
            {allSummary.positionCount > 0
              ? `${summary.uniqueSymbolCount} ${summary.uniqueSymbolCount === 1 ? 'security' : 'securities'} · ${summary.positionCount} ${summary.positionCount === 1 ? 'position' : 'positions'} across ${summary.accountsWithHoldings.length} ${summary.accountsWithHoldings.length === 1 ? 'account' : 'accounts'}`
              : 'Synced investment positions from SimpleFIN Bridge'}
          </p>
        </div>

        {allSummary.positionCount > 0 && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              alignItems: 'center',
              minWidth: 0,
              maxWidth: '100%',
            }}
          >
            {allSummary.accountsWithHoldings.length > 1 && (
              <select
                className="select"
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                aria-label="Filter holdings by account"
                style={{ fontSize: 12, padding: '5px 8px' }}
              >
                <option value="all">
                  All Accounts ({allSummary.accountsWithHoldings.length})
                </option>
                {allSummary.accountsWithHoldings.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.count})
                  </option>
                ))}
              </select>
            )}
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className={`btn btn-sm ${groupMode === 'symbol' ? 'btn-primary' : ''}`}
                onClick={() => setGroupMode('symbol')}
              >
                By Symbol
              </button>
              <button
                type="button"
                className={`btn btn-sm ${groupMode === 'account' ? 'btn-primary' : ''}`}
                onClick={() => setGroupMode('account')}
              >
                By Account
              </button>
            </div>
          </div>
        )}
      </div>

      {allSummary.positionCount === 0 ? (
        <div
          style={{
            padding: '16px 14px',
            background: 'var(--surface-subtle)',
            borderRadius: 10,
            fontSize: 13,
            color: 'var(--text-muted)',
          }}
        >
          No holdings data has been synced yet for your {investmentAccounts.length} investment{' '}
          {investmentAccounts.length === 1 ? 'account' : 'accounts'}. Holdings will appear here
          automatically after the next SimpleFIN sync for brokerages that report positions.
        </div>
      ) : (
        <>
          <div className="kpi-grid" style={{ marginBottom: 16 }}>
            <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
              <div className="kpi-label">Total Holdings Value</div>
              <div className="kpi-value num">{formatCurrency(summary.totalMarketValue)}</div>
              <div className="kpi-meta num">
                {summary.positionCount} {summary.positionCount === 1 ? 'position' : 'positions'} ·{' '}
                {summary.accountsWithHoldings.length}{' '}
                {summary.accountsWithHoldings.length === 1 ? 'account' : 'accounts'}
              </div>
            </div>

            <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
              <div className="kpi-label">Unrealized Gain / Loss</div>
              <div
                className={`kpi-value num ${
                  summary.totalGainDollar !== undefined
                    ? summary.totalGainDollar >= 0
                      ? 'text-emerald'
                      : 'text-rose'
                    : ''
                }`}
              >
                {summary.totalGainDollar !== undefined
                  ? formatSignedCurrency(summary.totalGainDollar)
                  : '—'}
              </div>
              <div className="kpi-meta num">
                {summary.totalGainPct !== undefined ? (
                  <>
                    {summary.totalGainPct >= 0 ? '+' : ''}
                    {formatPercent(summary.totalGainPct)} on{' '}
                    {formatCurrency(summary.totalCostBasis || 0, true)} basis
                    {hasPartialCostBasisCoverage ? ' (partial)' : ''}
                  </>
                ) : (
                  'Cost basis not reported'
                )}
              </div>
            </div>

            <div className="kpi-card" style={{ background: 'var(--surface-subtle)' }}>
              <div className="kpi-label">Top Holding</div>
              <div className="kpi-value num">
                {topHolding
                  ? topHolding.symbol !== '—'
                    ? topHolding.symbol
                    : topHolding.description.slice(0, 14)
                  : '—'}
              </div>
              <div className="kpi-meta num">
                {topHolding
                  ? `${formatPercent(topHolding.allocationPct)} · ${formatCurrency(topHolding.marketValue, true)}`
                  : 'No positions'}
              </div>
            </div>
          </div>

          {allocationSlices.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div
                style={{
                  display: 'flex',
                  height: 10,
                  borderRadius: 999,
                  overflow: 'hidden',
                  background: 'var(--surface-subtle)',
                  gap: 1,
                }}
                aria-label="Portfolio allocation by holding"
              >
                {allocationSlices.map((slice) => (
                  <div
                    key={slice.label}
                    style={{
                      width: `${Math.max(slice.pct, 0.5)}%`,
                      background: slice.color,
                    }}
                    title={`${slice.label}: ${formatPercent(slice.pct)} (${formatCurrency(slice.value)})`}
                  />
                ))}
              </div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '6px 14px',
                  marginTop: 8,
                  fontSize: 12,
                  color: 'var(--text-muted)',
                }}
              >
                {allocationSlices.map((slice) => (
                  <span
                    key={slice.label}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: slice.color,
                        display: 'inline-block',
                      }}
                    />
                    <strong style={{ color: 'var(--text)' }}>{slice.label}</strong>
                    <span className="num">{formatPercent(slice.pct)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {summary.positionCount > 6 && (
            <div style={{ position: 'relative', maxWidth: 320, marginBottom: 12 }}>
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
                style={{ width: '100%', paddingLeft: 32, fontSize: 12.5 }}
                placeholder="Filter by symbol, name, or account..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Security</th>
                  {groupMode === 'account' && <th>Account</th>}
                  <th className="text-right">Shares</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Market Value</th>
                  <th className="text-right">Cost Basis</th>
                  <th className="text-right">Gain / Loss</th>
                  <th className="text-right">Weight</th>
                </tr>
              </thead>
              <tbody>
                {groupMode === 'symbol'
                  ? visibleBySymbol.map((row) => (
                      <tr key={row.key}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700 }}>{row.symbol}</span>
                            {row.accountNames.length > 1 && (
                              <span className="badge">{row.accountNames.length} accts</span>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                            {row.description}
                            {row.accountNames.length > 0 ? ` · ${row.accountNames.join(', ')}` : ''}
                          </div>
                        </td>
                        <td className="text-right num">{formatShares(row.shares)}</td>
                        <td className="text-right num text-muted">
                          {row.unitPrice !== undefined ? formatCurrency(row.unitPrice) : '—'}
                        </td>
                        <td className="text-right num" style={{ fontWeight: 700 }}>
                          {formatCurrency(row.marketValue)}
                        </td>
                        <td className="text-right num text-muted">
                          {row.totalCostBasis !== undefined
                            ? formatCurrency(row.totalCostBasis)
                            : '—'}
                        </td>
                        <td
                          className={`text-right num ${
                            row.gainDollar !== undefined
                              ? row.gainDollar >= 0
                                ? 'text-emerald'
                                : 'text-rose'
                              : 'text-muted'
                          }`}
                          style={{ fontWeight: row.gainDollar !== undefined ? 600 : 400 }}
                        >
                          {row.gainDollar !== undefined ? (
                            <>
                              <div>{formatSignedCurrency(row.gainDollar)}</div>
                              {row.gainPct !== undefined && (
                                <div style={{ fontSize: 11, fontWeight: 500 }}>
                                  {row.gainPct >= 0 ? '+' : ''}
                                  {formatPercent(row.gainPct)}
                                </div>
                              )}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="text-right num text-muted">
                          {formatPercent(row.allocationPct)}
                        </td>
                      </tr>
                    ))
                  : visiblePositions.map((row) => (
                      <tr key={row.key}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{row.holding.symbol || '—'}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                            {row.holding.description}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 500, fontSize: 12.5 }}>{row.accountName}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {row.institution}
                          </div>
                        </td>
                        <td className="text-right num">{formatShares(row.holding.shares)}</td>
                        <td className="text-right num text-muted">
                          {row.unitPrice !== undefined ? formatCurrency(row.unitPrice) : '—'}
                        </td>
                        <td className="text-right num" style={{ fontWeight: 700 }}>
                          {formatCurrency(row.holding.marketValue)}
                        </td>
                        <td className="text-right num text-muted">
                          {row.totalCostBasis !== undefined
                            ? formatCurrency(row.totalCostBasis)
                            : '—'}
                        </td>
                        <td
                          className={`text-right num ${
                            row.gainDollar !== undefined
                              ? row.gainDollar >= 0
                                ? 'text-emerald'
                                : 'text-rose'
                              : 'text-muted'
                          }`}
                          style={{ fontWeight: row.gainDollar !== undefined ? 600 : 400 }}
                        >
                          {row.gainDollar !== undefined ? (
                            <>
                              <div>{formatSignedCurrency(row.gainDollar)}</div>
                              {row.gainPct !== undefined && (
                                <div style={{ fontSize: 11, fontWeight: 500 }}>
                                  {row.gainPct >= 0 ? '+' : ''}
                                  {formatPercent(row.gainPct)}
                                </div>
                              )}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="text-right num text-muted">
                          {formatPercent(row.allocationPct)}
                        </td>
                      </tr>
                    ))}
                {((groupMode === 'symbol' && visibleBySymbol.length === 0) ||
                  (groupMode === 'account' && visiblePositions.length === 0)) && (
                  <tr>
                    <td
                      colSpan={groupMode === 'account' ? 8 : 7}
                      className="text-muted"
                      style={{ textAlign: 'center', padding: 18 }}
                    >
                      No holdings match “{search}”.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
