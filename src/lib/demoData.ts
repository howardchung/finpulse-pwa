import type { Account, AppState, CategoryRule, NetWorthSnapshot, Transaction } from '../types';
import { DEFAULT_CATEGORIES, matchCategory, normalizeMerchant } from './categories';
import { DEFAULT_TAX_CONFIG, getDefaultTaxYear } from './tax';

const DEMO_RULES: CategoryRule[] = [
  ['dividend', 'investment_inc'],
  ['interest earned', 'investment_inc'],
  ['credit card payment', 'transfer'],
  ['autopay', 'transfer'],
  ['irs', 'transfer'],
  ['payroll', 'salary'],
  ['consulting', 'freelance'],
  ['apartments rent', 'housing'],
  ['pg&e', 'utilities'],
  ['xfinity', 'utilities'],
  ['geico', 'transport'],
  ['trader joe', 'groceries'],
  ['whole foods', 'groceries'],
  ['costco', 'groceries'],
  ['starbucks', 'dining'],
  ['chipotle', 'dining'],
  ['tst*', 'dining'],
  ['sweetgreen', 'dining'],
  ['doordash', 'dining'],
  ['blue bottle', 'dining'],
  ['shell', 'transport'],
  ['uber', 'transport'],
  ['chevron', 'transport'],
  ['netflix', 'entertainment'],
  ['spotify', 'entertainment'],
  ['apple.com/bill', 'entertainment'],
  ['amazon web services', 'business_fixed'],
  ['figma', 'business_fixed'],
  ['amzn', 'shopping'],
  ['target', 'shopping'],
  ['cvs', 'healthcare'],
  ['delta air', 'travel'],
  ['airbnb', 'travel'],
  ['donation', 'charity'],
].map(([pattern, categoryId], i) => ({
  id: `demo-rule-${i}`,
  pattern,
  categoryId,
  matchField: 'any',
}));

/**
 * Generates a realistic 12-month SimpleFIN-shaped demo dataset so the user
 * can immediately explore transactions, net worth, monthly cash flow,
 * category/merchant aggregations, and federal tax estimates before connecting
 * their own SimpleFIN Bridge token.
 */
export function createDemoState(referenceDate: Date = new Date()): AppState {
  const accounts: Account[] = [
    {
      id: 'sf_chk_01',
      name: 'Everyday Checking',
      institution: 'Mercury Personal Bank',
      currency: 'USD',
      balance: 14820.45,
      availableBalance: 14510.0,
      balanceDate: Math.floor(referenceDate.getTime() / 1000),
      type: 'checking',
    },
    {
      id: 'sf_sav_02',
      name: 'High-Yield Savings (4.35%)',
      institution: 'Ally Bank',
      currency: 'USD',
      balance: 38450.0,
      availableBalance: 38450.0,
      balanceDate: Math.floor(referenceDate.getTime() / 1000),
      type: 'savings',
    },
    {
      id: 'sf_inv_03',
      name: 'Individual Brokerage',
      institution: 'Vanguard',
      currency: 'USD',
      balance: 94280.6,
      balanceDate: Math.floor(referenceDate.getTime() / 1000),
      type: 'investment',
      holdings: [
        {
          id: 'demo_h_vti',
          symbol: 'VTI',
          description: 'Vanguard Total Stock Market ETF',
          shares: 185,
          marketValue: 53650.0,
          costBasis: 42180.0,
          currency: 'USD',
        },
        {
          id: 'demo_h_vxus',
          symbol: 'VXUS',
          description: 'Vanguard Total International Stock ETF',
          shares: 290,
          marketValue: 18270.0,
          costBasis: 16240.0,
          currency: 'USD',
        },
        {
          id: 'demo_h_bnd',
          symbol: 'BND',
          description: 'Vanguard Total Bond Market ETF',
          shares: 160,
          marketValue: 11680.0,
          costBasis: 12160.0,
          currency: 'USD',
        },
        {
          id: 'demo_h_aapl',
          symbol: 'AAPL',
          description: 'Apple Inc.',
          shares: 32,
          marketValue: 7360.0,
          costBasis: 5120.0,
          currency: 'USD',
        },
        {
          id: 'demo_h_vmfxx',
          symbol: 'VMFXX',
          description: 'Vanguard Federal Money Market Fund',
          shares: 3320.6,
          marketValue: 3320.6,
          costBasis: 3320.6,
          currency: 'USD',
        },
      ],
    },
    {
      id: 'sf_cc_04',
      name: 'Sapphire Reserve Visa',
      institution: 'Chase',
      currency: 'USD',
      balance: -2145.8,
      balanceDate: Math.floor(referenceDate.getTime() / 1000),
      type: 'credit',
    },
    {
      id: 'sf_loan_05',
      name: 'Auto Loan (3.9%)',
      institution: 'Pacific Credit Union',
      currency: 'USD',
      balance: -11850.0,
      balanceDate: Math.floor(referenceDate.getTime() / 1000),
      type: 'loan',
    },
  ];

  const transactions: Transaction[] = [];
  let seq = 1;

  const pushTx = (
    account: Account,
    year: number,
    month0: number,
    day: number,
    amount: number,
    description: string,
    payee = '',
    pending = false
  ) => {
    const safeDay = Math.min(day, new Date(year, month0 + 1, 0).getDate());
    const d = new Date(year, month0, safeDay, 12, 0, 0);
    if (d.getTime() > referenceDate.getTime()) return;

    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const timestamp = Math.floor(d.getTime() / 1000);
    const merchant = normalizeMerchant(description, payee);
    const categoryId = matchCategory(
      { accountId: account.id, description, payee, merchant, amount },
      DEMO_RULES
    );

    transactions.push({
      id: `demo_tx_${seq++}`,
      accountId: account.id,
      accountName: account.name,
      date,
      timestamp,
      amount: Math.round(amount * 100) / 100,
      description,
      payee,
      merchant,
      pending,
      categoryId,
    });
  };

  const chk = accounts[0];
  const sav = accounts[1];
  const inv = accounts[2];
  const cc = accounts[3];

  // Deterministic pseudo-random helper
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let mOffset = 11; mOffset >= 0; mOffset--) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - mOffset, 1);
    const y = d.getFullYear();
    const m = d.getMonth();

    // Biweekly Salary (W-2)
    pushTx(chk, y, m, 1, 4150.0, 'GUSTO PAYROLL DIRECT DEPOSIT', 'Acme Tech Corp');
    pushTx(chk, y, m, 15, 4150.0, 'GUSTO PAYROLL DIRECT DEPOSIT', 'Acme Tech Corp');

    // Periodic Freelance / 1099 income
    if (m % 2 === 0 || m === 11) {
      pushTx(chk, y, m, 18, 1650 + Math.round(rand() * 750), 'STRIPE PAYOUT CONSULTING INVOICE', 'Stripe Consulting');
    }

    // Monthly Interest & Quarterly Dividends
    pushTx(sav, y, m, 28, 122 + mOffset * -1.2 + rand() * 8, 'ALLY INTEREST EARNED', 'Ally Bank');
    if (m % 3 === 2) {
      pushTx(inv, y, m, 25, 340 + rand() * 60, 'VANGUARD VTI DIVIDEND REINVEST', 'Vanguard');
    }

    // Housing
    pushTx(chk, y, m, 2, -2350.0, 'AVALON BAY APARTMENTS RENT', 'Avalon Bay');

    // Utilities & Insurance
    pushTx(chk, y, m, 6, -(118 + rand() * 48), 'PG&E ELECTRIC & GAS', 'PG&E');
    pushTx(cc, y, m, 8, -79.99, 'XFINITY COMCAST INTERNET', 'Xfinity');
    pushTx(cc, y, m, 12, -168.5, 'GEICO AUTO INSURANCE', 'GEICO');

    // Groceries (4x/mo)
    pushTx(cc, y, m, 3, -(98 + rand() * 45), "TRADER JOE'S #142 SAN FRANCISCO CA");
    pushTx(cc, y, m, 10, -(125 + rand() * 55), 'WHOLE FOODS MARKET #10284');
    pushTx(cc, y, m, 17, -(84 + rand() * 40), "TRADER JOE'S #088 CA");
    pushTx(cc, y, m, 24, -(145 + rand() * 65), 'COSTCO WHSE #0471');

    // Dining & Coffee
    pushTx(cc, y, m, 4, -(7.45 + rand() * 5), 'STARBUCKS STORE #09211');
    pushTx(cc, y, m, 9, -(18.5 + rand() * 14), 'CHIPOTLE 2194');
    pushTx(cc, y, m, 14, -(64 + rand() * 42), 'TST* NOPA BISTRO SAN FRANCISCO');
    pushTx(cc, y, m, 20, -(21 + rand() * 12), 'SWEETGREEN #041');
    pushTx(cc, y, m, 26, -(46 + rand() * 28), 'DD *DOORDASH LOCAL PIZZA');

    // Transport
    pushTx(cc, y, m, 7, -(54 + rand() * 16), 'SHELL OIL 574421');
    pushTx(cc, y, m, 16, -(24 + rand() * 18), 'UBER *TRIP');
    pushTx(cc, y, m, 22, -(49 + rand() * 14), 'CHEVRON 009182');

    // Subscriptions
    pushTx(cc, y, m, 5, -22.99, 'NETFLIX.COM');
    pushTx(cc, y, m, 11, -11.99, 'SPOTIFY USA');
    pushTx(cc, y, m, 19, -9.99, 'APPLE.COM/BILL');

    // Shopping
    pushTx(cc, y, m, 13, -(42 + rand() * 95), 'AMZN MKTP US*2K819A1');
    if (m % 2 === 1) {
      pushTx(cc, y, m, 21, -(55 + rand() * 75), 'TARGET 00021842');
    }

    // Business expenses (for 1099 side income)
    pushTx(cc, y, m, 15, -(48 + rand() * 22), 'AMAZON WEB SERVICES', 'AWS');
    if (m % 3 === 0) {
      pushTx(cc, y, m, 18, -15.0, 'FIGMA PROFESSIONAL', 'Figma');
    }

    // Healthcare / Travel / Charity occasionally
    if (m % 3 === 1) {
      pushTx(cc, y, m, 19, -(35 + rand() * 60), 'CVS/PHARMACY #09122');
    }
    if (m === 3 || m === 7 || m === 10) {
      pushTx(cc, y, m, 14, -(385 + rand() * 190), 'DELTA AIR LINES 006231');
      pushTx(cc, y, m, 15, -(290 + rand() * 140), 'AIRBNB *HMK9281');
    }
    if (m === 5 || m === 10) {
      pushTx(cc, y, m, 23, -250.0, 'SF MARIN FOOD BANK DONATION', 'Food Bank');
    }

    // Quarterly Estimated Tax Payment
    if (m === 3 || m === 5 || m === 8) {
      pushTx(chk, y, m, 14, -1250.0, 'IRS USATAXPYMT ESTIMATED TAX', 'IRS');
    }

    // Credit card payment (Transfer — excluded from income/spend)
    pushTx(chk, y, m, 27, -2100.0, 'CHASE CREDIT CARD AUTOPAY TRANSFER', 'Chase');
    pushTx(cc, y, m, 27, 2100.0, 'CREDIT CARD PAYMENT THANK YOU', 'Chase');
  }

  // Add a realistic pending transaction for today
  pushTx(cc, referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate(), -14.85, 'BLUE BOTTLE COFFEE', 'Blue Bottle Coffee', true);

  transactions.sort((a, b) => b.timestamp - a.timestamp);

  // Build smooth realistic 12-month historical net worth snapshots
  const snapshots: NetWorthSnapshot[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const lastDay = i === 0 ? referenceDate.getDate() : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const progress = (11 - i) / 11;
    const assets = Math.round((118500 + progress * 29051.05 + Math.sin(i * 1.1) * 1400) * 100) / 100;
    const liabilities = Math.round((18400 - progress * 4404.2 + Math.cos(i) * 350) * 100) / 100;
    snapshots.push({
      date: dateStr,
      assets,
      liabilities,
      netWorth: Math.round((assets - liabilities) * 100) / 100,
      source: 'sync',
      owner: 'Default',
    });
  }

  // Ensure the latest snapshot matches exact current account totals
  snapshots[snapshots.length - 1] = {
    date: snapshots[snapshots.length - 1].date,
    assets: 147551.05,
    liabilities: 13995.8,
    netWorth: 133555.25,
    source: 'sync',
    owner: 'Default',
  };

  // Pending demo transactions live in their own list, mirroring the synced files:
  // `transactions` holds posted entries only so totals exclude pending items.
  const pendingTransactions = transactions.filter((t) => t.pending);
  const postedTransactions = transactions.filter((t) => !t.pending);

  return {
    version: 1,
    accessUrl: '',
    demoMode: true,
    lastSyncedAt: referenceDate.getTime(),
    syncErrors: [],
    accounts,
    transactions: postedTransactions,
    pendingTransactions,
    categories: DEFAULT_CATEGORIES,
    rules: DEMO_RULES.map((r) => ({ ...r })),
    snapshots,
    taxConfig: {
      ...DEFAULT_TAX_CONFIG,
      taxYear: getDefaultTaxYear(referenceDate),
    },
  };
}
