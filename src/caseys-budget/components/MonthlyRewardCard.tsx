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
  priceForSurplus,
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

  // The progress bar is scaled by reward value, from $0 to the most
  // expensive group's price, with one marker per price group at its value.
  // (On a balance scale the exponential cushions would bunch nearly every
  // group into the first few percent.) The fill reaches the reward value
  // the current cushion above the base target affords — the inverse of the
  // unlock formula — so it passes a group's marker exactly when that group
  // unlocks. A separate indicator marks the amount currently saved above
  // the base target.
  const barMaxPrice = Math.max(0, ...progress.groups.map((g) => g.thresholdPrice));
  const markerPct = (thresholdPrice: number): number =>
    barMaxPrice > 0 ? Math.min(100, Math.max(0, (thresholdPrice / barMaxPrice) * 100)) : 0;
  const savedAmount =
    currentBalance !== null ? Math.max(0, currentBalance - progress.baseTarget) : null;
  const barPct =
    currentBalance === null || barMaxPrice <= 0
      ? 0
      : Math.min(
          100,
          Math.max(0, Math.round((priceForSurplus(currentBalance - progress.baseTarget) / barMaxPrice) * 100))
        );
  // Keep the saved-amount label on the bar at the edges instead of spilling
  // outside the card; the indicator line itself stays at the exact position.
  const currentLabelPct = Math.min(94, Math.max(6, barPct));

  const groupLabel = (price: number | null): string =>
    price !== null ? `${formatCurrency(price)} value` : 'Price TBD';
  const currentTitle =
    currentBalance !== null
      ? `Saved ${formatCurrency(savedAmount ?? 0)} above base target · Business Checking ${formatCurrency(currentBalance)}`
      : '';

  const rewardBar = (
    <>
      <div className="progress-track reward-progress-track">
      <div className="progress-fill" style={{ width: `${barPct}%` }} />
      {currentBalance !== null && savedAmount !== null && (
        <>
          <span
            className="reward-current-label"
            style={{ left: `${currentLabelPct}%` }}
            title={currentTitle}
            aria-hidden="true"
          >
            {formatCurrency(savedAmount)} saved
          </span>
          <span
            className="reward-current-marker"
            style={{ left: `${barPct}%` }}
            title={currentTitle}
            aria-hidden="true"
          />
        </>
      )}
      {progress.groups.map((group) => {
        const isNext =
          progress.nextReward !== null &&
          group.rewards.some((r) => r.item.id === progress.nextReward?.item.id);
        return (
          <span
            key={group.price !== null ? `g-${group.price}` : 'g-unpriced'}
            className={
              isNext
                ? 'reward-marker reward-marker-next'
                : group.unlocked
                  ? 'reward-marker reward-marker-unlocked'
                  : 'reward-marker'
            }
            style={{ left: `${markerPct(group.thresholdPrice)}%` }}
            title={`${groupLabel(group.price)} · Unlocks at ${formatCurrency(
              group.requiredBalance
            )} · ${group.rewards.map((r) => r.item.title).join(', ')}`}
            aria-hidden="true"
          />
        );
      })}
      </div>
      <div className="reward-bar-scale" aria-hidden="true">
        <span>$0 value</span>
        <span>{formatCurrency(barMaxPrice)} value</span>
      </div>
    </>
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
            Hit a price group&rsquo;s target to unlock it — each target is the base plus a cushion
            that grows exponentially with its price. At month end, choose any unlocked reward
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
                    Unlocked · Choose any unlocked reward!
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
                            Next group: <strong>{groupLabel(progress.nextReward.item.price)}</strong>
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
                          <span className="reward-row-thumb-wrap" aria-hidden="true">
                            <span className="reward-row-thumb-placeholder">
                              <Gift size={18} />
                            </span>
                            {reward.imageUrl && (
                              <img
                                src={reward.imageUrl}
                                alt=""
                                className="reward-row-thumb"
                                loading="lazy"
                                onError={(e) => {
                                  const img = e.currentTarget;
                                  const fallback = reward.item.originalImageUrl;
                                  if (fallback && img.src !== fallback) {
                                    img.src = fallback;
                                  } else {
                                    img.style.display = 'none';
                                  }
                                }}
                              />
                            )}
                          </span>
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
                          <span
                            className="reward-row-balance"
                            title="Target balance to unlock this reward"
                          >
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
