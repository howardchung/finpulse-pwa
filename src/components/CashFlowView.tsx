import React, { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AppState } from '../types';
import { computeMonthlyCashFlow } from '../lib/analytics';
import { formatCurrency, formatPercent, formatSignedCurrency } from '../lib/format';

interface CashFlowViewProps {
  state: AppState;
}

export const CashFlowView: React.FC<CashFlowViewProps> = ({ state }) => {
  const [months, setMonths] = useState<6 | 12>(12);

  const series = useMemo(
    () => computeMonthlyCashFlow(state.transactions, state.categories, months),
    [state.transactions, state.categories, months]
  );

  const summary = useMemo(() => {
    const active = series.filter((m) => m.income !== 0 || m.spend !== 0);
    const divisor = Math.max(1, active.length);
    const totalIncome = series.reduce((s, m) => s + m.income, 0);
    const totalSpend = series.reduce((s, m) => s + m.spend, 0);
    const totalNet = totalIncome - totalSpend;
    const savingsRate = totalIncome > 0 ? (totalNet / totalIncome) * 100 : 0;

    return {
      totalIncome,
      totalSpend,
      totalNet,
      avgIncome: totalIncome / divisor,
      avgSpend: totalSpend / divisor,
      avgNet: totalNet / divisor,
      savingsRate,
    };
  }, [series]);

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Avg Monthly Income</div>
          <div className="kpi-value num text-emerald">{formatCurrency(summary.avgIncome)}</div>
          <div className="kpi-meta num">Total {formatCurrency(summary.totalIncome, true)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Avg Monthly Spend</div>
          <div className="kpi-value num text-rose">{formatCurrency(summary.avgSpend)}</div>
          <div className="kpi-meta num">Total {formatCurrency(summary.totalSpend, true)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Avg Monthly Net</div>
          <div
            className={`kpi-value num ${summary.avgNet >= 0 ? 'text-emerald' : 'text-rose'}`}
          >
            {formatSignedCurrency(summary.avgNet)}
          </div>
          <div className="kpi-meta num">Total {formatSignedCurrency(summary.totalNet)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Overall Savings Rate</div>
          <div className="kpi-value num">{formatPercent(summary.savingsRate)}</div>
          <div className="kpi-meta">Over last {months} months</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Monthly Income vs. Spend</h3>
            <p className="card-subtitle">
              Grouped monthly totals with net cash flow trend (internal transfers excluded)
            </p>
          </div>
          <div className="segmented">
            <button className={months === 6 ? 'active' : ''} onClick={() => setMonths(6)}>
              6 Months
            </button>
            <button className={months === 12 ? 'active' : ''} onClick={() => setMonths(12)}>
              12 Months
            </button>
          </div>
        </div>

        <div style={{ width: '100%', height: 340 }}>
          <ResponsiveContainer>
            <ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
              <YAxis
                tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                tick={{ fontSize: 12, fill: '#64748b' }}
                width={56}
              />
              <Tooltip formatter={(val) => formatCurrency(Number(val))} />
              <Legend />
              <Bar dataKey="income" name="Income" fill="#10b981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="spend" name="Spend" fill="#ef4444" radius={[4, 4, 0, 0]} />
              <Line
                type="monotone"
                dataKey="net"
                name="Net Cash Flow"
                stroke="#4f46e5"
                strokeWidth={2.5}
                dot={{ r: 3.5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Monthly Breakdown</h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th className="text-right">Income</th>
                <th className="text-right">Spend</th>
                <th className="text-right">Net Cash Flow</th>
                <th className="text-right">Savings Rate</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((row) => (
                <tr key={row.month}>
                  <td style={{ fontWeight: 600 }}>{row.label}</td>
                  <td className="text-right num text-emerald">{formatCurrency(row.income)}</td>
                  <td className="text-right num">{formatCurrency(row.spend)}</td>
                  <td
                    className={`text-right num ${row.net >= 0 ? 'text-emerald' : 'text-rose'}`}
                    style={{ fontWeight: 600 }}
                  >
                    {formatSignedCurrency(row.net)}
                  </td>
                  <td className="text-right num">
                    <span
                      className={`badge ${
                        row.savingsRate >= 20
                          ? 'badge-emerald'
                          : row.savingsRate >= 0
                          ? ''
                          : 'badge-rose'
                      }`}
                    >
                      {formatPercent(row.savingsRate)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};
