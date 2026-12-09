import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Calendar,
  Zap,
  Info,
} from 'lucide-react';
import { formatCompactCurrency, type BudgetItem } from '../lib/sheet';
import { formatMonthYear, getBillsForMonth, monthKey } from '../lib/bills';

interface BillsChecklistProps {
  items: BudgetItem[];
}

type TypeFilter = 'all' | 'business' | 'personal' | 'taxes';

const STORAGE_KEY = 'caseys-budget-bills-checked-v1';

function loadCheckedState(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function BillsChecklist({ items }: BillsChecklistProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [monthIndex, setMonthIndex] = useState(now.getMonth());
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [hideAutopay, setHideAutopay] = useState(false);
  const [checkedByMonth, setCheckedByMonth] = useState<Record<string, string[]>>(() =>
    loadCheckedState()
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(checkedByMonth));
    } catch {
      // Ignore storage quota errors
    }
  }, [checkedByMonth]);

  const currentMonthKey = monthKey(year, monthIndex);
  const checkedSet = useMemo(
    () => new Set(checkedByMonth[currentMonthKey] ?? []),
    [checkedByMonth, currentMonthKey]
  );

  const monthBills = useMemo(
    () => getBillsForMonth(items, monthIndex, year),
    [items, monthIndex, year]
  );

  const filteredBills = useMemo(() => {
    return monthBills.filter((bill) => {
      if (typeFilter !== 'all' && bill.type.toLowerCase() !== typeFilter) return false;
      if (hideAutopay && bill.autopay) return false;
      return true;
    });
  }, [monthBills, typeFilter, hideAutopay]);

  const stats = useMemo(() => {
    const totalCount = filteredBills.length;
    let paidCount = 0;
    let totalAmount = 0;
    let paidAmount = 0;

    for (const bill of filteredBills) {
      totalAmount += bill.amountDue;
      if (checkedSet.has(bill.id)) {
        paidCount++;
        paidAmount += bill.amountDue;
      }
    }

    const pct = totalCount > 0 ? Math.round((paidCount / totalCount) * 100) : 0;
    return { totalCount, paidCount, totalAmount, paidAmount, pct };
  }, [filteredBills, checkedSet]);

  const countsByType = useMemo(() => {
    const counts = { all: monthBills.length, business: 0, personal: 0, taxes: 0 };
    for (const b of monthBills) {
      const t = b.type.toLowerCase();
      if (t === 'business') counts.business++;
      else if (t === 'personal') counts.personal++;
      else if (t === 'taxes') counts.taxes++;
    }
    return counts;
  }, [monthBills]);

  const toggleBill = (billId: string) => {
    setCheckedByMonth((prev) => {
      const existing = new Set(prev[currentMonthKey] ?? []);
      if (existing.has(billId)) existing.delete(billId);
      else existing.add(billId);
      return { ...prev, [currentMonthKey]: Array.from(existing) };
    });
    if ('vibrate' in navigator) {
      navigator.vibrate?.(12);
    }
  };

  const resetMonth = () => {
    setCheckedByMonth((prev) => {
      const next = { ...prev };
      delete next[currentMonthKey];
      return next;
    });
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(year, monthIndex + delta, 1);
    setYear(d.getFullYear());
    setMonthIndex(d.getMonth());
  };

  const badgeClass = (type: string) => {
    const l = type.toLowerCase();
    if (l === 'business') return 'badge badge-business';
    if (l === 'personal') return 'badge badge-personal';
    if (l === 'taxes') return 'badge badge-taxes';
    return 'badge badge-neutral';
  };

  return (
    <section id="bills" className="card section-card">
      <div className="section-header section-header-row">
        <div>
          <h2 className="section-title">Bills Checklist</h2>
          <p className="section-subtitle">
            Monthly &amp; due-this-month bills saved per month on this device
          </p>
        </div>

        <div className="month-stepper" aria-label="Select month">
          <button
            type="button"
            className="icon-btn"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="month-stepper-label">{formatMonthYear(year, monthIndex)}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="bills-progress-box">
        <div className="bills-progress-top">
          <span className="bills-progress-count">
            <strong>{stats.paidCount}</strong> of <strong>{stats.totalCount}</strong> paid
          </span>
          <span className="bills-progress-money">
            {formatCompactCurrency(stats.paidAmount)}{' '}
            <span className="muted-inline">/ {formatCompactCurrency(stats.totalAmount)}</span>
          </span>
        </div>
        <div className="progress-track" role="progressbar" aria-valuenow={stats.pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-fill" style={{ width: `${stats.pct}%` }} />
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-pills" role="tablist" aria-label="Filter bills by type">
          {(
            [
              ['all', `All (${countsByType.all})`],
              ['business', `Business (${countsByType.business})`],
              ['personal', `Personal (${countsByType.personal})`],
              ['taxes', `Taxes (${countsByType.taxes})`],
            ] as [TypeFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={typeFilter === key}
              className={typeFilter === key ? 'pill pill-active' : 'pill'}
              onClick={() => setTypeFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="filter-actions">
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={hideAutopay}
              onChange={(e) => setHideAutopay(e.target.checked)}
            />
            <span>Hide autopay</span>
          </label>
          {stats.paidCount > 0 && (
            <button
              type="button"
              className="text-btn"
              onClick={resetMonth}
              title="Uncheck all bills for this month"
            >
              <RotateCcw size={13} />
              Reset
            </button>
          )}
        </div>
      </div>

      <ul className="bills-list">
        {filteredBills.map((bill) => {
          const isChecked = checkedSet.has(bill.id);
          return (
            <li key={bill.id} className={isChecked ? 'bill-row bill-row-paid' : 'bill-row'}>
              <button
                type="button"
                className="bill-btn"
                onClick={() => toggleBill(bill.id)}
                aria-pressed={isChecked}
              >
                <span className={isChecked ? 'checkbox checkbox-checked' : 'checkbox'} aria-hidden="true">
                  {isChecked && <Check size={14} strokeWidth={3} />}
                </span>

                <div className="bill-body">
                  <div className="bill-top-line">
                    <span className="bill-name">{bill.name}</span>
                    <span className="bill-amount">{formatCompactCurrency(bill.amountDue)}</span>
                  </div>

                  <div className="bill-meta-line">
                    <span className={badgeClass(bill.type)}>{bill.type}</span>
                    <span className="bill-meta-text">
                      <Calendar size={11} aria-hidden="true" />
                      {bill.whenLabel}
                    </span>
                    {bill.card && <span className="bill-meta-text">{bill.card}</span>}
                    {bill.autopay && (
                      <span className="badge badge-autopay">
                        <Zap size={10} aria-hidden="true" />
                        Autopay
                      </span>
                    )}
                    {bill.isPeriodic && (
                      <span className="badge badge-periodic">Due this month</span>
                    )}
                  </div>

                  {bill.notes && (
                    <div className="bill-note">
                      <Info size={11} aria-hidden="true" />
                      <span>{bill.notes}</span>
                    </div>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
