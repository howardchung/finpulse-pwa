import type { NetWorthProjectionConfig } from './lib/projection';

export type { NetWorthProjectionConfig };

export interface SimpleFinOrg {
  domain?: string;
  'sfin-url'?: string;
  name?: string;
  url?: string;
  id?: string;
}

export interface SimpleFinTransaction {
  id: string;
  posted: number;
  amount: string;
  description: string;
  payee?: string;
  memo?: string;
  transacted_at?: number;
  pending?: boolean;
}

export interface SimpleFinHolding {
  id?: string;
  created?: number;
  currency?: string;
  cost_basis?: string | number;
  description?: string;
  market_value?: string | number;
  purchase_price?: string | number;
  shares?: string | number;
  symbol?: string;
}

export interface SimpleFinAccount {
  id: string;
  name: string;
  currency: string;
  balance: string;
  'available-balance'?: string;
  'balance-date'?: number;
  org?: SimpleFinOrg;
  conn_id?: string;
  transactions?: SimpleFinTransaction[];
  holdings?: SimpleFinHolding[];
}

export interface SimpleFinSyncResponse {
  accounts: SimpleFinAccount[];
  errors: string[];
  errlist?: Array<{ code?: string; msg?: string }>;
  connections?: Array<{ conn_id?: string; name?: string; org_id?: string }>;
  syncedAt: number;
}

export type AccountType =
  | 'checking'
  | 'savings'
  | 'credit'
  | 'investment'
  | 'real_estate'
  | 'loan'
  | 'other';

export interface PropertyMeta {
  address: string;
  city?: string;
  zip?: string;
  pin?: string;
  landValue?: number;
  improvementValue?: number;
  propertyUse?: string;
  lotSqFt?: number;
  source: 'king_county' | 'manual';
  lastAssessedAt?: number;
}

/**
 * Latest King County Assessor valuation for a property, stored in the owning
 * user's `synced-<owner>.json` by the daily refresh job keyed by manual account id.
 */
export interface PropertyValuation {
  pin: string;
  address: string;
  city: string;
  zip: string;
  landValue: number;
  improvementValue: number;
  totalValue: number;
  propertyUse: string;
  lotSqFt: number;
  fetchedAt: number;
}

export interface Holding {
  id: string;
  symbol: string;
  description: string;
  shares: number;
  marketValue: number;
  costBasis?: number;
  purchasePrice?: number;
  currency: string;
  created?: number;
}

export interface Account {
  id: string;
  name: string;
  institution: string;
  currency: string;
  balance: number;
  availableBalance?: number;
  balanceDate: number;
  type: AccountType;
  owner?: string;
  /** True for pre-tax / tax-advantaged accounts (e.g. 401(k), IRA, Roth, HSA, 529) whose dividends/interest are exempt from current federal income tax. */
  pretax?: boolean;
  isManual?: boolean;
  propertyMeta?: PropertyMeta;
  holdings?: Holding[];
}

export type CategoryKind = 'income' | 'expense' | 'transfer';

export type TaxTag =
  | 'w2'
  | '1099'
  | 'investment'
  | 'charity'
  | 'mortgage_interest'
  | 'state_local_tax'
  | 'retirement'
  | 'hsa'
  | 'business_expense';

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  color: string;
  monthlyBudget?: number;
  taxTag?: TaxTag;
}

export type RuleAmountSign = 'inflow' | 'outflow';

export interface CategoryRule {
  id: string;
  /** Optional text pattern; may be empty when accountId or an amount filter is set. */
  pattern: string;
  categoryId: string;
  matchField: 'any' | 'merchant' | 'description';
  /** Optional account ID filter (exact match on tx.accountId). */
  accountId?: string;
  /** Optional direction filter: inflow (amount > 0) or outflow (amount < 0). */
  amountSign?: RuleAmountSign;
  /** Optional minimum absolute dollar amount (inclusive). */
  amountMin?: number;
  /** Optional maximum absolute dollar amount (inclusive). */
  amountMax?: number;
}

export interface TransactionSplit {
  id: string;
  amount: number; // signed, same sign as parent transaction
  categoryId: string;
  memo?: string;
}

export interface Transaction {
  id: string;
  accountId: string;
  accountName: string;
  date: string; // YYYY-MM-DD
  timestamp: number; // unix seconds
  amount: number; // positive = inflow, negative = outflow
  description: string;
  payee: string;
  merchant: string;
  memo?: string;
  pending: boolean;
  categoryId: string;
  manualCategory?: boolean;
  splits?: TransactionSplit[];
}

export interface NetWorthSnapshot {
  date: string; // YYYY-MM-DD
  assets: number;
  liabilities: number;
  netWorth: number;
  investments?: number;
  source: 'sync' | 'manual';
  // Account owner the snapshot was recorded for. New sync/manual snapshots
  // are per-owner; undefined means a legacy household snapshot (or a manual
  // snapshot logged from the All view), which only the All series uses.
  owner?: string;
}

export type FilingStatus = 'single' | 'mfj' | 'mfs' | 'hoh';

export interface TaxConfig {
  taxYear: number;
  filingStatus: FilingStatus;
  annualizeYtd: boolean;
  useTrackedIncome: boolean;
  manualW2Income: number;
  manual1099Income: number;
  manualBusinessExpenses: number;
  manualInvestmentIncome: number; // Ordinary interest & non-qualified dividends
  manualQualifiedDividends?: number; // Qualified dividends (0%/15%/20%)
  shortTermCapGains?: number; // Realized short-term capital gains/losses (ordinary rates)
  longTermCapGains?: number; // Realized long-term capital gains/losses (0%/15%/20%)
  preTax401k: number;
  preTaxHsa: number;
  preTaxHealth: number;
  seHealthInsuranceDeduction?: number; // SE-attributable health premiums (capped, reduces QBI base)
  seRetirementContribution?: number; // SE-attributable retirement (Solo 401k/SEP; reduces QBI base)
  deductionMode: 'standard' | 'itemized';
  includeQbiDeduction?: boolean; // Sec. 199A QBI deduction; optional for saved configs (<unset> = enabled)
  itemizedCharity: number;
  itemizedMortgageInterest: number;
  itemizedSalt: number;
  taxCredits: number;
  withholdingAndPaid: number;
}

export interface AccountOverride {
  type?: AccountType;
  owner?: string;
  pretax?: boolean;
}

/**
 * Raw SimpleFIN-synced data for ONE owner, stored in `synced-<owner>.json`
 * (e.g. `synced-default.json`) on the GitHub `data` branch. Written exclusively
 * by the daily GitHub Actions refresh job. Accounts in these files carry no
 * `owner` — ownership lives in `user.json` (`accountOverrides` /
 * `manualAccounts`) and determines which owner's file an account belongs to.
 */
export interface SyncedState {
  version: number;
  revision?: number;
  demoMode: boolean;
  lastSyncedAt: number | null;
  syncErrors: string[];
  accounts: Account[];
  /** Posted (settled) transactions only. Pending transactions live in `pendingTransactions`. */
  transactions: Transaction[];
  /** Pending (not yet posted) transactions, kept separate from `transactions` so they never pollute spending/income totals. */
  pendingTransactions?: Transaction[];
  snapshots: NetWorthSnapshot[];
  propertyValues?: Record<string, PropertyValuation>; // manual account id -> latest King County valuation
}

/**
 * User-authored settings, overrides, rules, and manual entries stored in `user.json`
 * on the GitHub `data` branch. Written exclusively by the PWA. This is also the
 * sole owner of account ownership: `accountOverrides` (synced accounts) and
 * `manualAccounts[].owner` (manual accounts) determine each account's owner and
 * therefore which per-owner `synced-<owner>.json` file it lands in.
 */
export interface UserState {
  version: number;
  revision?: number;
  backgroundSyncEnabled?: boolean;
  /** Display name of the default user (always the first/fallback owner). Defaults to "Default" when unset. */
  defaultOwnerName?: string;
  owners?: string[];
  categories: Category[];
  rules: CategoryRule[];
  categoryOverrides: Record<string, string>; // txId -> categoryId
  transactionSplits?: Record<string, TransactionSplit[]>; // txId -> split parts (2+)
  accountOverrides: Record<string, AccountOverride>; // syncedAccountId -> { type, owner }
  manualAccounts: Account[];
  manualSnapshots: NetWorthSnapshot[];
  investmentYtdStartBalance?: number;
  investmentYtdContributions?: number;
  taxConfig: TaxConfig; // shared/global fallback (used by "All" and owners without their own config)
  taxConfigs?: Record<string, TaxConfig>; // owner -> tax config
  categoryBudgets?: Record<string, Record<string, number | null>>; // owner -> categoryId -> budget (null = explicitly cleared)
  projectionConfig?: NetWorthProjectionConfig; // shared Future Net Worth assumptions (fallback)
  projectionConfigs?: Record<string, NetWorthProjectionConfig>; // owner -> Future Net Worth assumptions
}

export interface AppState {
  version: number;
  accessUrl: string;
  demoMode: boolean;
  backgroundSyncEnabled?: boolean;
  lastSyncedAt: number | null;
  syncErrors: string[];
  accounts: Account[];
  /** Display name of the default user (always the first/fallback owner). Defaults to "Default" when unset. */
  defaultOwnerName?: string;
  owners?: string[];
  /** Posted (settled) transactions only — the list all analytics run against. */
  transactions: Transaction[];
  /** Pending (not yet posted) transactions, viewed separately; excluded from all totals. */
  pendingTransactions?: Transaction[];
  categories: Category[];
  rules: CategoryRule[];
  categoryOverrides?: Record<string, string>;
  transactionSplits?: Record<string, TransactionSplit[]>;
  snapshots: NetWorthSnapshot[];
  investmentYtdStartBalance?: number;
  investmentYtdContributions?: number;
  taxConfig: TaxConfig; // shared/global fallback (used by "All" and owners without their own config)
  taxConfigs?: Record<string, TaxConfig>; // owner -> tax config
  categoryBudgets?: Record<string, Record<string, number | null>>; // owner -> categoryId -> budget (null = explicitly cleared)
  projectionConfig?: NetWorthProjectionConfig; // shared Future Net Worth assumptions (fallback)
  projectionConfigs?: Record<string, NetWorthProjectionConfig>; // owner -> Future Net Worth assumptions
  propertyValues?: Record<string, PropertyValuation>; // manual account id -> latest King County valuation
}
