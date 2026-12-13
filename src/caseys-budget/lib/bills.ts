import type { BudgetItem } from './sheet';

export interface BillItem {
  id: string;
  name: string;
  amountDue: number;
  monthlyEquivalent: number;
  type: string;
  cadence: string;
  whenLabel: string;
  sortDay: number;
  autopay: boolean;
  recurring: boolean;
  card: string;
  account: string;
  notes: string;
  isPeriodic: boolean;
}

const MONTH_ALIASES: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getDueMonths(when: string, cadence: string): number[] {
  const lower = when.trim().toLowerCase();
  const cad = cadence.trim().toLowerCase();

  if (cad === 'quarterly' && lower === 'end') {
    return [2, 5, 8, 11];
  }

  if (!lower) return [];

  const found = new Set<number>();
  const tokens = lower.split(/[^a-z]+/).filter(Boolean);
  for (const token of tokens) {
    if (token in MONTH_ALIASES) {
      found.add(MONTH_ALIASES[token]);
    }
  }
  return Array.from(found).sort((a, b) => a - b);
}

function parseDueYear(when: string): number | null {
  const match = when.match(/\b((?:19|20)\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function parseCycleMonths(cadence: string, dueMonthsCount: number): number | null {
  const cad = cadence.trim().toLowerCase();

  const yearMatch = cad.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y)\b/);
  if (yearMatch) {
    const years = Number(yearMatch[1]);
    if (Number.isFinite(years) && years > 0) {
      return Math.max(1, Math.round(years * 12));
    }
  }

  const monthMatch = cad.match(/(\d+)\s*(?:months?|mos?)\b/);
  if (monthMatch) {
    const months = Number(monthMatch[1]);
    if (Number.isFinite(months) && months > 0) {
      return Math.max(1, months);
    }
  }

  if (cad.includes('quinquennial')) return 60;
  if (cad.includes('quadrennial')) return 48;
  if (cad.includes('triennial')) return 36;
  if (cad.includes('biennial')) return 24;
  if (cad === 'semiannually' || cad === 'semi-annually' || cad === 'semiannual') return 6;
  if (cad === 'quarterly') return 3;
  if (cad === 'annually' || cad === 'annual' || cad === 'yearly') return 12;

  if (dueMonthsCount > 0) {
    return Math.max(1, Math.round(12 / dueMonthsCount));
  }
  return null;
}

function matchesMonthAndYear(
  when: string,
  cadence: string,
  monthIndex0: number,
  year: number
): boolean {
  const dueMonths = getDueMonths(when, cadence);
  if (!dueMonths.includes(monthIndex0)) return false;

  const cycleMonths = parseCycleMonths(cadence, dueMonths.length);
  const dueYear = parseDueYear(when);
  if (cycleMonths && cycleMonths > 12 && dueYear !== null) {
    const targetTotal = year * 12 + monthIndex0;
    const anchorTotal = dueYear * 12 + monthIndex0;
    return (((targetTotal - anchorTotal) % cycleMonths) + cycleMonths) % cycleMonths === 0;
  }

  return true;
}

function periodicAmountDue(item: BudgetItem): number {
  const dueMonths = getDueMonths(item.when, item.cadence);
  const cycleMonths = parseCycleMonths(item.cadence, dueMonths.length);
  if (cycleMonths && cycleMonths > 12) {
    return item.annual > 0 ? item.annual * (cycleMonths / 12) : item.monthly * cycleMonths;
  }
  const cad = item.cadence.trim().toLowerCase();
  if (cad === 'semiannually' || cad === 'semi-annually') return item.annual / 2;
  if (cad === 'quarterly') return item.annual / 4;
  return item.annual;
}

function isPeriodicCadence(cadence: string): boolean {
  const cad = cadence.trim().toLowerCase();
  return (
    cad === 'semiannually' ||
    cad === 'semi-annually' ||
    cad === 'annually' ||
    cad === 'annual' ||
    cad === 'yearly' ||
    cad === 'quarterly' ||
    cad.includes('year') ||
    cad.includes('yr') ||
    cad.includes('biennial') ||
    cad.includes('triennial') ||
    cad.includes('quadrennial') ||
    cad.includes('quinquennial') ||
    /\d+\s*(?:months?|mos?|y)\b/.test(cad)
  );
}

export function getBillsForMonth(
  items: BudgetItem[],
  monthIndex0: number,
  year = new Date().getFullYear()
): BillItem[] {
  const bills: BillItem[] = [];

  for (const item of items) {
    if (item.type.toLowerCase() === 'income') continue;
    if (item.monthly <= 0 && item.annual <= 0) continue;

    const cad = item.cadence.trim().toLowerCase();

    if (cad === 'monthly') {
      const dayNum = Number(item.when);
      const hasDay = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31;
      bills.push({
        id: item.id,
        name: item.name,
        amountDue: item.monthly,
        monthlyEquivalent: item.monthly,
        type: item.type || 'Other',
        cadence: item.cadence,
        whenLabel: hasDay ? `Due ${ordinal(dayNum)}` : 'Monthly',
        sortDay: hasDay ? dayNum : 32,
        autopay: item.autopay,
        recurring: item.recurring,
        card: item.card,
        account: item.account,
        notes: item.notes,
        isPeriodic: false,
      });
    } else if (
      isPeriodicCadence(item.cadence) &&
      matchesMonthAndYear(item.when, item.cadence, monthIndex0, year)
    ) {
      bills.push({
        id: item.id,
        name: item.name,
        amountDue: periodicAmountDue(item),
        monthlyEquivalent: item.monthly,
        type: item.type || 'Other',
        cadence: item.cadence,
        whenLabel: item.when ? `${item.cadence} (${item.when})` : item.cadence,
        sortDay: 33,
        autopay: item.autopay,
        recurring: item.recurring,
        card: item.card,
        account: item.account,
        notes: item.notes,
        isPeriodic: true,
      });
    }
  }

  const typeOrder = (t: string) => {
    const l = t.toLowerCase();
    if (l === 'business') return 0;
    if (l === 'personal') return 1;
    if (l === 'taxes') return 2;
    return 3;
  };

  bills.sort((a, b) => {
    if (a.sortDay !== b.sortDay) return a.sortDay - b.sortDay;
    const tDiff = typeOrder(a.type) - typeOrder(b.type);
    if (tDiff !== 0) return tDiff;
    return b.amountDue - a.amountDue;
  });

  return bills;
}

export interface ReserveLineItem {
  id: string;
  name: string;
  monthly: number;
  accrued: number;
  monthsSaved: number;
  cycleMonths: number;
  nextDueMonth: string | null;
  paidThisMonth: boolean;
  scheduled: boolean;
}

export interface PersonalCheckingReserve {
  monthName: string;
  scheduledTotal: number;
  unscheduledMonthlyTotal: number;
  scheduledItems: ReserveLineItem[];
  unscheduledItems: ReserveLineItem[];
}

export interface PersonalOutflowBreakdown {
  total: number;
  monthlyBills: number;
  ongoingSpend: number;
  reserveMonthly: number;
}

function isPersonalReserveItem(item: BudgetItem): boolean {
  if (item.type.trim().toLowerCase() !== 'personal') return false;
  const cad = item.cadence.trim().toLowerCase();
  if (cad === 'monthly') return false;
  const isPersonalSaving = item.account.trim().toLowerCase() === 'personalsaving';
  const isNonMonthly = cad !== 'ongoing';
  return isPersonalSaving || isNonMonthly;
}

export function getPersonalOutflowBreakdown(items: BudgetItem[]): PersonalOutflowBreakdown {
  let monthlyBills = 0;
  let ongoingSpend = 0;
  let reserveMonthly = 0;

  for (const item of items) {
    if (item.type.trim().toLowerCase() !== 'personal') continue;
    const cad = item.cadence.trim().toLowerCase();
    if (cad === 'monthly') {
      monthlyBills += item.monthly;
    } else if (isPersonalReserveItem(item)) {
      reserveMonthly += item.monthly;
    } else {
      ongoingSpend += item.monthly;
    }
  }

  return {
    total: monthlyBills + ongoingSpend + reserveMonthly,
    monthlyBills,
    ongoingSpend,
    reserveMonthly,
  };
}

export function getPersonalCheckingReserve(
  items: BudgetItem[],
  monthIndex0: number,
  currentYear = new Date().getFullYear()
): PersonalCheckingReserve {
  const scheduledItems: ReserveLineItem[] = [];
  const unscheduledItems: ReserveLineItem[] = [];

  for (const item of items) {
    if (item.monthly <= 0) continue;
    if (!isPersonalReserveItem(item)) continue;

    const dueMonths = getDueMonths(item.when, item.cadence);
    if (dueMonths.length > 0) {
      const cycleMonths = parseCycleMonths(item.cadence, dueMonths.length) ?? Math.max(1, Math.round(12 / dueMonths.length));
      const dueYear = parseDueYear(item.when);

      if (cycleMonths > 12 && dueYear !== null) {
        const currentTotal = currentYear * 12 + monthIndex0;
        let bestMonthsSaved = Number.POSITIVE_INFINITY;
        let bestNextTotal = currentTotal + cycleMonths;

        for (const d of dueMonths) {
          const anchorTotal = dueYear * 12 + d;
          const monthsUntilDue = (((anchorTotal - currentTotal) % cycleMonths) + cycleMonths) % cycleMonths;
          const saved = monthsUntilDue === 0 ? 0 : cycleMonths - monthsUntilDue;
          const nextTotal = monthsUntilDue === 0 ? currentTotal + cycleMonths : currentTotal + monthsUntilDue;

          if (saved < bestMonthsSaved) {
            bestMonthsSaved = saved;
            bestNextTotal = nextTotal;
          }
        }

        const monthsSaved = bestMonthsSaved;
        const paidThisMonth = monthsSaved === 0;
        const accrued = monthsSaved * item.monthly;
        const nextDueYear = Math.floor(bestNextTotal / 12);
        const nextDueIdx = bestNextTotal % 12;

        scheduledItems.push({
          id: item.id,
          name: item.name,
          monthly: item.monthly,
          accrued,
          monthsSaved,
          cycleMonths,
          nextDueMonth: `${SHORT_MONTHS[nextDueIdx]} ${nextDueYear}`,
          paidThisMonth,
          scheduled: true,
        });
      } else {
        // Months elapsed since most recent due month (0 if due in current month)
        const monthsSaved = Math.min(
          ...dueMonths.map((d) => (monthIndex0 - d + 12) % 12)
        );
        const paidThisMonth = monthsSaved === 0;
        const accrued = monthsSaved * item.monthly;

        // Next upcoming due month strictly after current month
        let minAhead = 13;
        let nextDueIdx = dueMonths[0];
        for (const d of dueMonths) {
          const ahead = (d - monthIndex0 + 12) % 12 || 12;
          if (ahead < minAhead) {
            minAhead = ahead;
            nextDueIdx = d;
          }
        }

        scheduledItems.push({
          id: item.id,
          name: item.name,
          monthly: item.monthly,
          accrued,
          monthsSaved,
          cycleMonths,
          nextDueMonth: SHORT_MONTHS[nextDueIdx],
          paidThisMonth,
          scheduled: true,
        });
      }
    } else {
      unscheduledItems.push({
        id: item.id,
        name: item.name,
        monthly: item.monthly,
        accrued: item.monthly,
        monthsSaved: 1,
        cycleMonths: 1,
        nextDueMonth: null,
        paidThisMonth: false,
        scheduled: false,
      });
    }
  }

  scheduledItems.sort((a, b) => b.accrued - a.accrued || b.monthly - a.monthly);
  unscheduledItems.sort((a, b) => b.monthly - a.monthly);

  const scheduledTotal = scheduledItems.reduce((s, i) => s + i.accrued, 0);
  const unscheduledMonthlyTotal = unscheduledItems.reduce((s, i) => s + i.monthly, 0);

  return {
    monthName: SHORT_MONTHS[monthIndex0] ?? '',
    scheduledTotal,
    unscheduledMonthlyTotal,
    scheduledItems,
    unscheduledItems,
  };
}

export function monthKey(year: number, monthIndex0: number): string {
  return `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;
}

export function formatMonthYear(year: number, monthIndex0: number): string {
  return new Date(year, monthIndex0, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}
