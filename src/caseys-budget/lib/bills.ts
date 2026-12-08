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

function matchesMonth(when: string, cadence: string, monthIndex0: number): boolean {
  return getDueMonths(when, cadence).includes(monthIndex0);
}

function periodicAmountDue(item: BudgetItem): number {
  const cad = item.cadence.trim().toLowerCase();
  if (cad === 'semiannually') return item.annual / 2;
  if (cad === 'quarterly') return item.annual / 4;
  return item.annual;
}

export function getBillsForMonth(items: BudgetItem[], monthIndex0: number): BillItem[] {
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
      (cad === 'semiannually' || cad === 'annually' || cad === 'quarterly' || cad.includes('year')) &&
      matchesMonth(item.when, item.cadence, monthIndex0)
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

export function getPersonalCheckingReserve(
  items: BudgetItem[],
  monthIndex0: number
): PersonalCheckingReserve {
  const scheduledItems: ReserveLineItem[] = [];
  const unscheduledItems: ReserveLineItem[] = [];

  for (const item of items) {
    if (item.type.toLowerCase() !== 'personal') continue;
    if (item.monthly <= 0) continue;

    const cad = item.cadence.trim().toLowerCase();
    if (cad === 'monthly') continue;

    const isPersonalSaving = item.account.trim().toLowerCase() === 'personalsaving';
    const isNonMonthly = cad !== 'ongoing';

    if (!isPersonalSaving && !isNonMonthly) continue;

    const dueMonths = getDueMonths(item.when, item.cadence);
    if (dueMonths.length > 0) {
      const cycleMonths = Math.max(1, Math.round(12 / dueMonths.length));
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
