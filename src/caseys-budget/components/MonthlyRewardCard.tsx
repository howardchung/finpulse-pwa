import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gift,
  Lock,
  Sparkles,
} from 'lucide-react';
import { formatCurrency } from '../lib/sheet';
import {
  buildRewards,
  WISHLIST_REPO_URL,
  type WishlistItem,
} from '../lib/wishlist';

interface MonthlyRewardCardProps {
  items: WishlistItem[];
  baseTarget: number;
  currentBalance: number | null;
  loading?: boolean;
  error?: string | null;
}

export function MonthlyRewardCard({
  items,
  baseTarget,
  currentBalance,
  loading,
  error,
}: MonthlyRewardCardProps) {
  const [showAllRewards, setShowAllRewards] = useState(false);

  const progress = useMemo(
    () => buildRewards(items, baseTarget, currentBalance),
    [items, baseTarget, currentBalance]
  );

  const monthName = new Date().toLocaleDateString('en-US', { month: 'long' });
  const featured = progress.earnedReward ?? progress.nextReward;
  const isUnlocked = progress.earnedReward !== null;

  // The progress bar spans the full reward ladder, from the base target to
  // the most expensive reward's unlock balance, with a marker at each
  // reward's own unlock balance. Fill is how far the current balance has
  // travelled along that span (0% below the base target, 100% at the top).
  const barStart = progress.baseTarget;
  const barEnd = Math.max(barStart, ...progress.rewards.map((r) => r.requiredBalance));
  const barSpan = barEnd - barStart;
  const markerPct = (requiredBalance: number): number =>
    barSpan > 0 ? Math.min(100, Math.max(0, ((requiredBalance - barStart) / barSpan) * 100)) : 0;
  const barPct =
    currentBalance === null
      ? 0
      : barSpan > 0
        ? Math.min(100, Math.max(0, Math.round(((currentBalance - barStart) / barSpan) * 100)))
        : currentBalance >= barEnd
          ? 100
          : 0;

  const rewardBar = (
    <div className="progress-track reward-progress-track">
      <div className="progress-fill" style={{ width: `${barPct}%` }} />
      {progress.rewards.map((reward) => {
        const isNext = progress.nextReward?.item.id === reward.item.id;
        return (
          <span
            key={reward.item.id}
            className={
              isNext
                ? 'reward-marker reward-marker-next'
                : reward.unlocked
                  ? 'reward-marker reward-marker-unlocked'
                  : 'reward-marker'
            }
            style={{ left: `${markerPct(reward.requiredBalance)}%` }}
            title={`${reward.item.title} — unlocks at ${formatCurrency(reward.requiredBalance)}${
              reward.item.price !== null ? ` (${formatCurrency(reward.item.price)} value)` : ''
            }`}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );

  return (
    <section id="reward" className="card section-card reward-card">
      <div className="section-header section-header-row">
        <div>
          <h2 className="section-title">
            <span className="title-with-icon">
              <Gift size={18} aria-hidden="true" />
              {monthName} Reward
            </span>
          </h2>
          <p className="section-subtitle">
            Rewards unlock in price order as your Business Checking balance grows above target —
            each one adds its own cushion, growing exponentially with its price, on top of the
            previous reward&rsquo;s
          </p>
        </div>

        <a
          href={WISHLIST_REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="icon-pill-btn"
          title="Open Wishlist Vault"
        >
          <ExternalLink size={14} />
          <span>Wishlist</span>
        </a>
      </div>

      {loading && progress.rewards.length === 0 && (
        <div className="skeleton skeleton-hero" aria-label="Loading monthly rewards" />
      )}

      {error && progress.rewards.length === 0 && (
        <div className="empty-state">
          <p>Couldn&rsquo;t load wishlist rewards ({error}).</p>
        </div>
      )}

      {!loading && !error && progress.rewards.length === 0 && (
        <div className="empty-state">
          <p>No reward-eligible items found in wishlist-vault yet.</p>
        </div>
      )}

      {!loading && !error && progress.rewards.length > 0 && progress.baseTarget <= 0 && (
        <div className="empty-state">
          <p>Rewards unlock once a monthly Business Checking target is set.</p>
        </div>
      )}

      {featured && progress.baseTarget > 0 && (
        <>
          <div className={isUnlocked ? 'reward-spotlight reward-spotlight-earned' : 'reward-spotlight'}>
            {featured.imageUrl ? (
              <img
                src={featured.imageUrl}
                alt={featured.item.title}
                className="reward-thumb"
                loading="lazy"
                onError={(e) => {
                  const img = e.currentTarget;
                  const fallback = featured.item.originalImageUrl;
                  if (fallback && img.src !== fallback) {
                    img.src = fallback;
                  } else {
                    img.style.display = 'none';
                  }
                }}
              />
            ) : (
              <div className="reward-thumb reward-thumb-placeholder" aria-hidden="true">
                <Gift size={26} />
              </div>
            )}

            <div className="reward-spotlight-body">
              <div className="reward-badge-row">
                {isUnlocked ? (
                  <span className="badge badge-reward-earned">
                    <Sparkles size={11} aria-hidden="true" />
                    Reward unlocked!
                  </span>
                ) : (
                  <span className="badge badge-reward-locked">
                    <Lock size={11} aria-hidden="true" />
                    Unlocks at {formatCurrency(featured.requiredBalance)}
                  </span>
                )}
                {featured.item.price !== null && (
                  <span className="reward-price-pill">
                    {formatCurrency(featured.item.price)} value
                  </span>
                )}
              </div>

              <a
                href={featured.item.url}
                target="_blank"
                rel="noreferrer"
                className="reward-title-link"
              >
                {featured.item.title}
                <ExternalLink size={13} aria-hidden="true" />
              </a>

              <div className="reward-progress-wrap">
                {progress.nextReward ? (
                  <>
                    <div className="reward-progress-top">
                      <span>
                        {isUnlocked ? (
                          <>
                            Next reward: <strong>{progress.nextReward.item.title}</strong>
                          </>
                        ) : currentBalance !== null ? (
                          <>
                            Business Checking: <strong>{formatCurrency(currentBalance)}</strong> /{' '}
                            {formatCurrency(progress.nextReward.requiredBalance)}
                          </>
                        ) : (
                          <>
                            Target balance:{' '}
                            <strong>{formatCurrency(progress.nextReward.requiredBalance)}</strong>
                          </>
                        )}
                      </span>
                      {currentBalance !== null && (
                        <span className="reward-togo">
                          {formatCurrency(progress.nextReward.amountToGo)} to go
                        </span>
                      )}
                    </div>
                    {rewardBar}
                  </>
                ) : (
                  <>
                    <div className="reward-maxed">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>All rewards unlocked for {monthName}!</span>
                    </div>
                    {rewardBar}
                  </>
                )}
              </div>
            </div>
          </div>

          {progress.rewards.length > 1 && (
            <div className="reward-list-wrap">
              <button
                type="button"
                className="reserve-toggle-btn"
                onClick={() => setShowAllRewards((v) => !v)}
                aria-expanded={showAllRewards}
              >
                <span>
                  {showAllRewards ? 'Hide' : 'View'} all {progress.rewards.length} rewards
                </span>
                {showAllRewards ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAllRewards && (
                <div className="reward-list">
                  {progress.rewards.map((reward) => {
                    const isCurrentEarned = progress.earnedReward?.item.id === reward.item.id;
                    return (
                      <div
                        key={reward.item.id}
                        className={
                          isCurrentEarned
                            ? 'reward-row reward-row-active'
                            : reward.unlocked
                              ? 'reward-row reward-row-unlocked'
                              : 'reward-row'
                        }
                      >
                        <div className="reward-row-left">
                          <span className="reward-row-icon" aria-hidden="true">
                            {reward.unlocked ? (
                              <CheckCircle2 size={16} />
                            ) : (
                              <Lock size={15} />
                            )}
                          </span>
                          <div className="reward-row-info">
                            <a
                              href={reward.item.url}
                              target="_blank"
                              rel="noreferrer"
                              className="reward-row-name"
                            >
                              {reward.item.title}
                            </a>
                            <span className="reward-row-meta">
                              {reward.item.price !== null
                                ? `${formatCurrency(reward.item.price)} value`
                                : 'Price TBD'}
                            </span>
                          </div>
                        </div>

                        <div className="reward-row-right">
                          <span className="reward-row-balance">
                            {formatCurrency(reward.requiredBalance)}
                          </span>
                          <span className="reward-row-status">
                            {reward.unlocked
                              ? 'Unlocked'
                              : currentBalance !== null
                                ? `${formatCurrency(reward.amountToGo)} to go`
                                : 'Target'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
