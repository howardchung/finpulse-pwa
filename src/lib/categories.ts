import type { Category, CategoryRule, Transaction } from '../types';
import rawDefaultRules from '../data/default-category-rules.json';

export const DEFAULT_CATEGORIES: Category[] = [
  // Income
  { id: 'salary', name: 'Salary & W-2', kind: 'income', color: '#10b981', taxTag: 'w2' },
  { id: 'freelance', name: 'Freelance & 1099', kind: 'income', color: '#14b8a6', taxTag: '1099' },
  { id: 'investment_inc', name: 'Interest & Dividends', kind: 'income', color: '#06b6d4', taxTag: 'investment' },
  { id: 'other_income', name: 'Other Income', kind: 'income', color: '#22c55e' },

  // Expenses
  { id: 'housing', name: 'Housing & Rent', kind: 'expense', color: '#6366f1', monthlyBudget: 2400 },
  { id: 'groceries', name: 'Groceries', kind: 'expense', color: '#f59e0b', monthlyBudget: 650 },
  { id: 'dining', name: 'Dining', kind: 'expense', color: '#f97316', monthlyBudget: 400 },
  { id: 'utilities', name: 'Utilities & Internet', kind: 'expense', color: '#3b82f6', monthlyBudget: 250 },
  { id: 'transport', name: 'Transportation', kind: 'expense', color: '#8b5cf6', monthlyBudget: 300 },
  { id: 'healthcare', name: 'Healthcare', kind: 'expense', color: '#ec4899', monthlyBudget: 200 },
  { id: 'shopping', name: 'Shopping', kind: 'expense', color: '#e11d48', monthlyBudget: 450 },
  { id: 'entertainment', name: 'Entertainment', kind: 'expense', color: '#d946ef', monthlyBudget: 200 },
  { id: 'travel', name: 'Travel', kind: 'expense', color: '#0ea5e9', monthlyBudget: 350 },
  { id: 'business_fixed', name: 'Business', kind: 'expense', color: '#0f766e', taxTag: 'business_expense' },
  { id: 'business_nonfixed', name: 'Business Goods', kind: 'expense', color: '#0891b2', taxTag: 'business_expense' },
  { id: 'charity', name: 'Charity & Giving', kind: 'expense', color: '#84cc16', taxTag: 'charity' },
  { id: 'uncategorized', name: 'Uncategorized', kind: 'expense', color: '#94a3b8' },

  // Transfers (excluded from income/spend totals)
  { id: 'transfer', name: 'Transfers & Payments', kind: 'transfer', color: '#475569' },
];

const DEFAULT_CATEGORY_MAP = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));

/**
 * Keeps built-in category definitions (name, kind, color, taxTag) in sync with
 * DEFAULT_CATEGORIES on load, while preserving user-configured monthlyBudget,
 * custom categories, and deleted built-in categories.
 */
export function syncDefaultCategories(categories: Category[]): Category[] {
  let changed = false;
  const next = categories.map((cat) => {
    const def = DEFAULT_CATEGORY_MAP.get(cat.id);
    if (!def) return cat;
    if (
      cat.name === def.name &&
      cat.kind === def.kind &&
      cat.color === def.color &&
      cat.taxTag === def.taxTag
    ) {
      return cat;
    }
    changed = true;
    return {
      ...cat,
      name: def.name,
      kind: def.kind,
      color: def.color,
      taxTag: def.taxTag,
    };
  });
  return changed ? next : categories;
}

export const DEFAULT_RULES: CategoryRule[] = (
  rawDefaultRules as Array<{ pattern: string; categoryId: string }>
).map((r, i) => ({
  id: `default-${i}`,
  pattern: r.pattern,
  categoryId: r.categoryId,
  matchField: 'any',
}));

const PREFIX_PATTERNS = [
  /^(pos\s+debit|ach\s+debit|ach\s+credit|debit\s+card\s+purchase|checkcard|purchase\s+authorized\s+on\s+\d+\/\d+)\s+/i,
  /^(sq\s*\*|tst\s*\*|sp\s+|pp\s*\*|paypal\s*\*|dd\s*\*|chk\s*\*)/i,
];

const CANONICAL_MERCHANTS: Array<[RegExp, string]> = [
  [/amzn\s*mktp|amazon\.com|amazon\s+prime/i, 'Amazon'],
  [/amazon\s+web\s+services|aws\s+cloud/i, 'Amazon Web Services'],
  [/trader\s+joe/i, "Trader Joe's"],
  [/whole\s+foods/i, 'Whole Foods Market'],
  [/starbucks/i, 'Starbucks'],
  [/chipotle/i, 'Chipotle'],
  [/uber\s+eats/i, 'Uber Eats'],
  [/\buber\b/i, 'Uber'],
  [/\blyft\b/i, 'Lyft'],
  [/netflix/i, 'Netflix'],
  [/spotify/i, 'Spotify'],
  [/apple\.com\/bill/i, 'Apple Services'],
  [/costco/i, 'Costco'],
  [/target/i, 'Target'],
  [/shell\s+oil|\bshell\b/i, 'Shell'],
  [/chevron/i, 'Chevron'],
  [/pg&e/i, 'PG&E'],
  [/comcast|xfinity/i, 'Xfinity / Comcast'],
  [/delta\s+air/i, 'Delta Air Lines'],
  [/airbnb/i, 'Airbnb'],
];

/**
 * Normalizes noisy bank transaction descriptions into clean merchant names
 * for consistent merchant-level aggregation.
 */
export function normalizeMerchant(description: string, payee?: string): string {
  const raw = (payee && payee.trim().length > 1 ? payee : description || '').trim();
  if (!raw) return 'Unknown Merchant';

  for (const [regex, canonical] of CANONICAL_MERCHANTS) {
    if (regex.test(raw)) return canonical;
  }

  let cleaned = raw;
  for (const prefix of PREFIX_PATTERNS) {
    cleaned = cleaned.replace(prefix, '');
  }

  // Strip store numbers (#1234), trailing reference codes, and state/zip tails
  cleaned = cleaned
    .replace(/#\s*\d+/g, '')
    .replace(/\*[A-Z0-9]{4,}/gi, '')
    .replace(/\b\d{4,}\b/g, '')
    .replace(/\s+(CA|NY|TX|WA|IL|MA|FL|CO|OR|GA|NC|VA|PA|OH|US)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned) return raw.slice(0, 32);

  // Title-case ALL CAPS bank descriptions
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 3) {
    cleaned = cleaned
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  return cleaned.slice(0, 40);
}

/**
 * Matches a transaction against user-defined rules (highest priority) and default rules.
 */
export function matchCategory(
  tx: Pick<Transaction, 'description' | 'payee' | 'merchant' | 'amount'>,
  rules: CategoryRule[]
): string {
  const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const desc = norm(tx.description || '');
  const payee = norm(tx.payee || '');
  const merchant = norm(tx.merchant || '');
  const combined = `${desc} ${payee} ${merchant}`;

  const matchesRule = (rule: CategoryRule): boolean => {
    const pat = rule.pattern.trim().toLowerCase();
    if (!pat) return false;
    if (rule.matchField === 'merchant') return merchant.includes(pat);
    if (rule.matchField === 'description') return desc.includes(pat);
    return combined.includes(pat);
  };

  // User rules take priority over the hardcoded specials below, matching the
  // server-side matcher (matchCategoryServer in scripts/sync.ts).
  for (const rule of rules) {
    if (matchesRule(rule)) return rule.categoryId;
  }

  // Exact "Payment" credit card / loan payment descriptions are transfers, not income
  if (desc.trim() === 'payment' || merchant.trim() === 'payment') {
    return 'transfer';
  }

  // Positive inflows from Stripe are Other Income (even if description contains "transfer")
  if (tx.amount > 0 && combined.includes('stripe')) {
    return 'other_income';
  }

  for (const rule of DEFAULT_RULES) {
    if (matchesRule(rule)) return rule.categoryId;
  }

  return tx.amount > 0 ? 'other_income' : 'uncategorized';
}
