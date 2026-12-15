import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  BarChart3,
  Calculator,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gift,
  KeyRound,
  Landmark,
  PiggyBank,
  Search,
  Target,
  WifiOff,
  X,
} from 'lucide-react';
import type { AppState } from '../types';
import {
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  isGitHubConfigured,
  loadGitHubConfig,
  saveGitHubConfig,
} from '../lib/githubClient';
import {
  fetchBudgetData,
  formatCurrency,
  loadCachedBudgetData,
  SPREADSHEET_LINK,
  type BudgetData,
} from './lib/sheet';
import { getPersonalCheckingReserve, getPersonalOutflowBreakdown } from './lib/bills';
import {
  aggregateSpending,
  buildOwnerFinanceDataFromAppState,
  extractAccountBalances,
  FINPULSE_BRANCH,
  FINPULSE_PATH_PREFIX,
  FINPULSE_REPO,
  TARGET_OWNER,
} from './lib/ownerApi';
import {
  evaluateHabitScorecard,
  fetchWishlistData,
  loadCachedWishlistData,
  type WishlistData,
} from './lib/wishlist';
import { MonthlyRewardCard } from './components/MonthlyRewardCard';
import { QuickSearch } from './components/QuickSearch';
import { BillsChecklist } from './components/BillsChecklist';
import { SpendingBreakdown } from './components/SpendingBreakdown';
import { TaxEstimator } from './components/TaxEstimator';
import './caseys-budget.css';

interface CaseysBudgetViewProps {
  state: AppState;
  isOffline: boolean;
  onPullFromGitHub: () => Promise<void>;
}

function formatSyncTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

function scrollToSection(id: string): void {
  const el = document.getElementById(id);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export const CaseysBudgetView: React.FC<CaseysBudgetViewProps> = ({
  state,
  isOffline,
  onPullFromGitHub,
}) => {
  const [data, setData] = useState<BudgetData | null>(() => loadCachedBudgetData());
  const [wishlistData, setWishlistData] = useState<WishlistData | null>(() =>
    loadCachedWishlistData()
  );
  const [githubToken, setGithubToken] = useState<string>(() => loadGitHubConfig().token);
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [loading, setLoading] = useState<boolean>(() => !loadCachedBudgetData());
  const [ownerLoading, setOwnerLoading] = useState<boolean>(false);
  const [wishlistLoading, setWishlistLoading] = useState<boolean>(() => !loadCachedWishlistData());
  const [error, setError] = useState<string | null>(null);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [showReserveDetails, setShowReserveDetails] = useState(false);

  // Set page title, manifest, icon, and mobile status-bar theme color while in focused Casey's Budget mode
  // so iOS "Add to Home Screen" saves /caseys-budget/ with Casey's Budget branding instead of FinPulse's root start_url.
  useEffect(() => {
    const prevTitle = document.title;
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = themeMeta?.getAttribute('content') || '#0f172a';
    const appleTitleMeta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    const prevAppleTitle = appleTitleMeta?.getAttribute('content') || 'FinPulse';
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const prevManifest = manifestLink?.getAttribute('href') || '/manifest.webmanifest';
    const touchIconLink = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    const prevTouchIcon = touchIconLink?.getAttribute('href') || '/icon.svg';

    document.title = "Casey's Budget";
    if (themeMeta) themeMeta.setAttribute('content', '#1b4332');
    if (appleTitleMeta) appleTitleMeta.setAttribute('content', "Casey's Budget");
    if (manifestLink) manifestLink.setAttribute('href', '/caseys-budget.webmanifest');
    if (touchIconLink) touchIconLink.setAttribute('href', '/caseys-budget-apple-touch-icon.png');

    return () => {
      document.title = prevTitle;
      if (themeMeta) themeMeta.setAttribute('content', prevTheme);
      if (appleTitleMeta) appleTitleMeta.setAttribute('content', prevAppleTitle);
      if (manifestLink) manifestLink.setAttribute('href', prevManifest);
      if (touchIconLink) touchIconLink.setAttribute('href', prevTouchIcon);
    };
  }, []);

  const hasBankData = Boolean(githubToken) && !state.demoMode;
  // Always Casey — never FinPulse's selected owner or any forwarded owner.
  const ownerData = useMemo(
    () => (hasBankData ? buildOwnerFinanceDataFromAppState(state, TARGET_OWNER) : null),
    [hasBankData, state]
  );

  const now = new Date();
  const currentMonthIndex = now.getMonth();
  const currentYear = now.getFullYear();
  const personalReserve = useMemo(
    () => (data ? getPersonalCheckingReserve(data.items, currentMonthIndex, currentYear) : null),
    [data, currentMonthIndex, currentYear]
  );

  const personalOutflows = useMemo(
    () => (data ? getPersonalOutflowBreakdown(data.items) : null),
    [data]
  );

  const liveBalances = useMemo(
    () => (ownerData ? extractAccountBalances(ownerData.accounts) : null),
    [ownerData]
  );

  const currentYearMonth = `${currentYear}-${String(currentMonthIndex + 1).padStart(2, '0')}`;

  const currentMonthSpending = useMemo(() => {
    if (!ownerData || !data) return null;
    const monthTxs = ownerData.transactions.filter(
      (tx) => tx.date && tx.date.slice(0, 7) === currentYearMonth
    );
    return aggregateSpending(monthTxs, data.items, currentYearMonth);
  }, [ownerData, data, currentYearMonth]);

  const habitScorecard = useMemo(
    () =>
      evaluateHabitScorecard({
        hasBankData,
        businessChecking: liveBalances?.businessChecking ?? null,
        businessTarget: data?.targetEndOfMonthBalance ?? 0,
        personalChecking: liveBalances?.personalChecking ?? null,
        personalReserveTarget: personalReserve?.scheduledTotal ?? null,
        creditCardDebt: liveBalances?.creditCardDebt ?? null,
        monthlySpending: currentMonthSpending,
      }),
    [hasBankData, liveBalances, data, personalReserve, currentMonthSpending]
  );

  const syncAll = useCallback(
    async (isManual = false) => {
      setError(null);
      setOwnerError(null);
      setWishlistError(null);

      const shouldPullBank = isGitHubConfigured() && isManual;
      if (shouldPullBank) setOwnerLoading(true);

      const [sheetRes, bankRes, wishlistRes] = await Promise.allSettled([
        fetchBudgetData(),
        shouldPullBank ? onPullFromGitHub() : Promise.resolve(),
        fetchWishlistData(),
      ]);

      if (sheetRes.status === 'fulfilled') {
        setData(sheetRes.value);
      } else {
        const msg =
          sheetRes.reason instanceof Error
            ? sheetRes.reason.message
            : 'Unable to fetch budget sheet';
        setError(msg);
      }

      if (bankRes.status === 'rejected') {
        const msg =
          bankRes.reason instanceof Error
            ? bankRes.reason.message
            : 'Unable to fetch bank data';
        setOwnerError(msg);
      }

      if (wishlistRes.status === 'fulfilled') {
        setWishlistData(wishlistRes.value);
      } else {
        const msg =
          wishlistRes.reason instanceof Error
            ? wishlistRes.reason.message
            : 'Unable to fetch wishlist';
        setWishlistError(msg);
      }

      setLoading(false);
      setOwnerLoading(false);
      setWishlistLoading(false);
    },
    [onPullFromGitHub]
  );

  useEffect(() => {
    void syncAll(false);
  }, [syncAll]);

  const openTokenModal = () => {
    setTokenDraft(githubToken);
    setShowTokenModal(true);
  };

  const handleSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tokenDraft.trim();
    const currentCfg = loadGitHubConfig();
    saveGitHubConfig({
      repo: currentCfg.repo || DEFAULT_GITHUB_REPO,
      branch: currentCfg.branch || DEFAULT_GITHUB_BRANCH,
      token: cleaned,
    });
    setGithubToken(cleaned);
    setShowTokenModal(false);
    setOwnerError(null);
    if (!cleaned) return;
    setOwnerLoading(true);
    try {
      await onPullFromGitHub();
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : 'Unable to fetch bank data');
    } finally {
      setOwnerLoading(false);
    }
  };

  const handleClearToken = () => {
    const currentCfg = loadGitHubConfig();
    saveGitHubConfig({
      repo: currentCfg.repo || DEFAULT_GITHUB_REPO,
      branch: currentCfg.branch || DEFAULT_GITHUB_BRANCH,
      token: '',
    });
    setGithubToken('');
    setTokenDraft('');
    setOwnerError(null);
    setShowTokenModal(false);
  };

  return (
    <div className="caseys-budget-root">
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand">
              <div className="brand-mark" aria-hidden="true">
                $
              </div>
              <div>
                <h1 className="brand-title">Casey&rsquo;s Budget</h1>
                <div className="brand-status">
                  {isOffline ? (
                    <span className="status-offline">
                      <WifiOff size={12} /> Offline cache
                    </span>
                  ) : data ? (
                    <span>Synced {formatSyncTime(data.fetchedAt)}</span>
                  ) : (
                    <span>Connecting to sheet…</span>
                  )}
                </div>
              </div>
            </div>

            <div className="topbar-actions">
              <button
                type="button"
                className={githubToken ? 'icon-pill-btn icon-pill-connected' : 'icon-pill-btn'}
                onClick={openTokenModal}
                title={
                  githubToken
                    ? 'GitHub token connected (click to update)'
                    : 'Connect GitHub token for bank data'
                }
              >
                <KeyRound size={15} />
                <span className="hide-xs">{githubToken ? 'Bank' : 'Connect'}</span>
              </button>
              <a
                href={SPREADSHEET_LINK}
                target="_blank"
                rel="noreferrer"
                className="icon-pill-btn"
                title="Open Google Sheet"
              >
                <ExternalLink size={15} />
                <span className="hide-xs">Sheet</span>
              </a>
            </div>
          </div>

          <nav className="jump-nav" aria-label="Jump to section">
            <button type="button" className="jump-link" onClick={() => scrollToSection('targets')}>
              <Target size={14} /> Targets
            </button>
            <button type="button" className="jump-link" onClick={() => scrollToSection('reward')}>
              <Gift size={14} /> Reward
            </button>
            <button type="button" className="jump-link" onClick={() => scrollToSection('search')}>
              <Search size={14} /> Lookup
            </button>
            <button type="button" className="jump-link" onClick={() => scrollToSection('bills')}>
              <CheckSquare size={14} /> Bills
            </button>
            <button type="button" className="jump-link" onClick={() => scrollToSection('spending')}>
              <BarChart3 size={14} /> Spending
            </button>
            <button type="button" className="jump-link" onClick={() => scrollToSection('taxes')}>
              <Calculator size={14} /> Taxes
            </button>
          </nav>
        </header>

        <main className="main-content">
          {error && (
            <div className="alert-banner" role="alert">
              <span>
                {data
                  ? `Couldn't refresh live sheet (${error}). Showing cached data.`
                  : `Couldn't load budget sheet: ${error}`}
              </span>
              <button type="button" className="alert-retry" onClick={() => void syncAll(true)}>
                Retry
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="loading-grid">
              <div className="skeleton skeleton-hero" />
              <div className="skeleton skeleton-hero" />
              <div className="skeleton skeleton-card" />
            </div>
          ) : data ? (
            <>
              <section id="targets" className="flow-hero" aria-label="Monthly cash flow and balance targets">
                <article className="hero-card hero-card-primary flow-account-card">
                  <div className="hero-card-eyebrow">
                    <Landmark size={16} aria-hidden="true" />
                    <span>Business Checking vs. Target</span>
                  </div>
                  {liveBalances?.businessChecking !== null &&
                  liveBalances?.businessChecking !== undefined ? (
                    <>
                      <div className="hero-balance-compare">
                        <span className="hero-amount">
                          {formatCurrency(liveBalances.businessChecking)}
                        </span>
                        <span className="hero-target-of">
                          / {formatCurrency(data.targetEndOfMonthBalance)} target
                        </span>
                      </div>
                      {(() => {
                        const diff = liveBalances.businessChecking - data.targetEndOfMonthBalance;
                        const pct =
                          data.targetEndOfMonthBalance > 0
                            ? Math.min(
                                100,
                                Math.max(
                                  0,
                                  Math.round(
                                    (liveBalances.businessChecking /
                                      data.targetEndOfMonthBalance) *
                                      100
                                  )
                                )
                              )
                            : 0;
                        return (
                          <div className="hero-meter">
                            <div className="hero-meter-track hero-meter-track-light">
                              <div
                                className="hero-meter-fill hero-meter-fill-light"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="hero-meter-meta">
                              <span>{pct}% of target</span>
                              <span>
                                {diff >= 0
                                  ? `+${formatCurrency(diff)} above target`
                                  : `${formatCurrency(Math.abs(diff))} to go`}
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div className="hero-amount">
                      {formatCurrency(data.targetEndOfMonthBalance)}
                    </div>
                  )}
                  <p className="hero-caption">{data.targetEndOfMonthNote}</p>

                  {(() => {
                    const total = data.targetEndOfMonthBalance;
                    const biz = data.businessMonthlyTotal;
                    const tax = data.taxesMonthlyTotal ?? 0;
                    const xfer = data.transferToPersonal;
                    const pctOf = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
                    const widthOf = (v: number) => (total > 0 ? (v / total) * 100 : 0);

                    return (
                      <div className="flow-outflows flow-outflows-light">
                        <div className="flow-outflows-header">
                          <span>Monthly outflows</span>
                          <span>{formatCurrency(total)}/mo</span>
                        </div>
                        <div className="flow-seg-bar flow-seg-bar-light" aria-hidden="true">
                          {biz > 0 && (
                            <span
                              className="flow-seg flow-seg-biz"
                              style={{ width: `${widthOf(biz)}%` }}
                            />
                          )}
                          {tax > 0 && (
                            <span
                              className="flow-seg flow-seg-tax"
                              style={{ width: `${widthOf(tax)}%` }}
                            />
                          )}
                          {xfer > 0 && (
                            <span
                              className="flow-seg flow-seg-xfer"
                              style={{ width: `${widthOf(xfer)}%` }}
                            />
                          )}
                        </div>
                        <div className="flow-outflow-list">
                          <div className="flow-outflow-row">
                            <span className="flow-outflow-label">
                              <span className="flow-dot flow-dot-biz" aria-hidden="true" />
                              Business expenses
                            </span>
                            <span className="flow-outflow-val">
                              {formatCurrency(biz)}
                              <span className="flow-outflow-pct">{pctOf(biz)}%</span>
                            </span>
                          </div>
                          <div className="flow-outflow-row">
                            <span className="flow-outflow-label">
                              <span className="flow-dot flow-dot-tax" aria-hidden="true" />
                              Taxes set-aside
                            </span>
                            <span className="flow-outflow-val">
                              {formatCurrency(tax)}
                              <span className="flow-outflow-pct">{pctOf(tax)}%</span>
                            </span>
                          </div>
                          <div className="flow-outflow-row flow-outflow-row-highlight">
                            <span className="flow-outflow-label">
                              <span className="flow-dot flow-dot-xfer" aria-hidden="true" />
                              Transfer to Personal
                            </span>
                            <span className="flow-outflow-val">
                              {formatCurrency(xfer)}
                              <span className="flow-outflow-pct">{pctOf(xfer)}%</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </article>

                <div
                  className="flow-bridge"
                  role="region"
                  aria-label="Start-of-month personal transfer"
                  title={data.transferToPersonalNote}
                >
                  <span className="flow-bridge-line" aria-hidden="true" />
                  <div className="flow-bridge-pill">
                    <span className="flow-bridge-eyebrow">Start of month</span>
                    <span className="flow-bridge-amount">
                      {formatCurrency(data.transferToPersonal)}
                    </span>
                    <span className="flow-bridge-dir">
                      <span>Transfer</span>
                      <ArrowRight size={14} className="flow-arrow-desktop" aria-hidden="true" />
                      <ArrowDown size={14} className="flow-arrow-mobile" aria-hidden="true" />
                    </span>
                  </div>
                  <span className="flow-bridge-line" aria-hidden="true" />
                </div>

                {personalReserve && (
                  <article className="hero-card hero-card-reserve flow-account-card">
                    <div className="hero-card-eyebrow hero-eyebrow-reserve">
                      <PiggyBank size={16} aria-hidden="true" />
                      <span>Personal Checking vs. {personalReserve.monthName} Target</span>
                    </div>
                    {liveBalances?.personalChecking !== null &&
                    liveBalances?.personalChecking !== undefined ? (
                      <>
                        <div className="hero-balance-compare">
                          <span className="hero-amount hero-amount-dark">
                            {formatCurrency(liveBalances.personalChecking)}
                          </span>
                          <span className="hero-target-of hero-target-of-dark">
                            / {formatCurrency(personalReserve.scheduledTotal)} target
                          </span>
                        </div>
                        {(() => {
                          const target = personalReserve.scheduledTotal;
                          const diff = liveBalances.personalChecking - target;
                          const pct =
                            target > 0
                              ? Math.min(
                                  100,
                                  Math.max(
                                    0,
                                    Math.round((liveBalances.personalChecking / target) * 100)
                                  )
                                )
                              : 100;
                          return (
                            <div className="hero-meter">
                              <div className="hero-meter-track">
                                <div
                                  className={
                                    diff >= 0
                                      ? 'hero-meter-fill hero-meter-fill-ok'
                                      : 'hero-meter-fill hero-meter-fill-warn'
                                  }
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="hero-meter-meta hero-meter-meta-dark">
                                <span>
                                  {diff >= 0
                                    ? `+${formatCurrency(diff)} above leftover target`
                                    : `${formatCurrency(Math.abs(diff))} below target`}
                                </span>
                                {liveBalances.personalSavings > 0 && (
                                  <span>
                                    Savings {formatCurrency(liveBalances.personalSavings)}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </>
                    ) : (
                      <div className="hero-amount hero-amount-dark">
                        {formatCurrency(personalReserve.scheduledTotal)}
                      </div>
                    )}
                    <p className="hero-caption hero-caption-dark">
                      Accrued reserve for upcoming non-monthly personal bills
                      {personalReserve.unscheduledMonthlyTotal > 0
                        ? ` (+${formatCurrency(personalReserve.unscheduledMonthlyTotal)}/mo for unscheduled items)`
                        : ''}
                    </p>

                    {personalOutflows && personalOutflows.total > 0 && (() => {
                      const total = personalOutflows.total;
                      const bills = personalOutflows.monthlyBills;
                      const ongoing = personalOutflows.ongoingSpend;
                      const reserve = personalOutflows.reserveMonthly;
                      const pctOf = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
                      const widthOf = (v: number) => (total > 0 ? (v / total) * 100 : 0);

                      return (
                        <div className="flow-outflows flow-outflows-dark">
                          <div className="flow-outflows-header">
                            <span>Monthly outflows (from transfer)</span>
                            <span>{formatCurrency(total)}/mo</span>
                          </div>
                          <div className="flow-seg-bar" aria-hidden="true">
                            {bills > 0 && (
                              <span
                                className="flow-seg flow-seg-bills"
                                style={{ width: `${widthOf(bills)}%` }}
                              />
                            )}
                            {ongoing > 0 && (
                              <span
                                className="flow-seg flow-seg-ongoing"
                                style={{ width: `${widthOf(ongoing)}%` }}
                              />
                            )}
                            {reserve > 0 && (
                              <span
                                className="flow-seg flow-seg-reserve"
                                style={{ width: `${widthOf(reserve)}%` }}
                              />
                            )}
                          </div>
                          <div className="flow-outflow-list">
                            {bills > 0 && (
                              <div className="flow-outflow-row">
                                <span className="flow-outflow-label">
                                  <span className="flow-dot flow-dot-bills" aria-hidden="true" />
                                  Monthly bills
                                </span>
                                <span className="flow-outflow-val">
                                  {formatCurrency(bills)}
                                  <span className="flow-outflow-pct">{pctOf(bills)}%</span>
                                </span>
                              </div>
                            )}
                            {ongoing > 0 && (
                              <div className="flow-outflow-row">
                                <span className="flow-outflow-label">
                                  <span className="flow-dot flow-dot-ongoing" aria-hidden="true" />
                                  Ongoing spend
                                </span>
                                <span className="flow-outflow-val">
                                  {formatCurrency(ongoing)}
                                  <span className="flow-outflow-pct">{pctOf(ongoing)}%</span>
                                </span>
                              </div>
                            )}
                            {reserve > 0 && (
                              <div className="flow-outflow-row">
                                <span className="flow-outflow-label">
                                  <span className="flow-dot flow-dot-reserve" aria-hidden="true" />
                                  Non-monthly reserve
                                </span>
                                <span className="flow-outflow-val">
                                  +{formatCurrency(reserve)}
                                  <span className="flow-outflow-pct">{pctOf(reserve)}%</span>
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="hero-breakdown hero-breakdown-dark hero-breakdown-action">
                      <button
                        type="button"
                        className="reserve-toggle-btn"
                        onClick={() => setShowReserveDetails((v) => !v)}
                        aria-expanded={showReserveDetails}
                      >
                        <span>
                          {showReserveDetails ? 'Hide' : 'View'} non-monthly bill breakdown
                        </span>
                        {showReserveDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </button>
                    </div>

                    {showReserveDetails && (
                      <div className="reserve-breakdown-list">
                        {personalReserve.scheduledItems.map((item) => (
                          <div key={item.id} className="reserve-row">
                            <div className="reserve-row-left">
                              <span className="reserve-row-name">{item.name}</span>
                              <span className="reserve-row-meta">
                                {item.paidThisMonth
                                  ? `Paid in ${personalReserve.monthName} · resets`
                                  : `Due ${item.nextDueMonth} · ${item.monthsSaved}/${item.cycleMonths} mos saved`}
                              </span>
                            </div>
                            <span className="reserve-row-amt">
                              {formatCurrency(item.accrued)}
                            </span>
                          </div>
                        ))}

                        {personalReserve.unscheduledItems.length > 0 && (
                          <div className="reserve-unscheduled-group">
                            <div className="reserve-unscheduled-header">
                              Unscheduled items (+
                              {formatCurrency(personalReserve.unscheduledMonthlyTotal)}/mo)
                            </div>
                            {personalReserve.unscheduledItems.map((item) => (
                              <div key={item.id} className="reserve-row reserve-row-muted">
                                <span className="reserve-row-name">{item.name}</span>
                                <span className="reserve-row-amt">
                                  {formatCurrency(item.monthly)}/mo
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                )}
              </section>

              <MonthlyRewardCard
                items={wishlistData?.items ?? []}
                scorecard={habitScorecard}
                loading={wishlistLoading}
                error={wishlistError}
              />

              <QuickSearch items={data.items} />

              <div className="two-col-desktop">
                <BillsChecklist items={data.items} />
                <SpendingBreakdown
                  transactions={ownerData?.transactions ?? []}
                  budgetItems={data.items}
                  loading={ownerLoading}
                  error={ownerError}
                  needsToken={!githubToken}
                  onConfigureToken={openTokenModal}
                />
              </div>

              <TaxEstimator items={data.items} />
            </>
          ) : null}
        </main>

        {showTokenModal && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="github-token-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowTokenModal(false);
            }}
          >
            <div className="modal-card">
              <div className="modal-header">
                <h2 id="github-token-title" className="section-title">
                  Connect Bank Data
                </h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowTokenModal(false)}
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
              <p className="section-subtitle">
                Enter a fine-grained GitHub Personal Access Token with{' '}
                <strong>Contents: Read</strong> access to <code>{FINPULSE_REPO}</code> (branch{' '}
                <code>{FINPULSE_BRANCH}</code>, directory <code>{FINPULSE_PATH_PREFIX}/</code>).
                Stored only in this browser&rsquo;s localStorage.
              </p>
              <form onSubmit={handleSaveToken} className="modal-form">
                <label className="tax-field">
                  <span>GitHub Personal Access Token</span>
                  <div className="tax-input-wrap">
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="github_pat_…"
                      value={tokenDraft}
                      onChange={(e) => setTokenDraft(e.target.value)}
                      autoFocus
                    />
                  </div>
                </label>
                <div className="modal-actions">
                  {githubToken && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handleClearToken}
                    >
                      Disconnect
                    </button>
                  )}
                  <button type="submit" className="btn-primary">
                    Save &amp; Sync
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
