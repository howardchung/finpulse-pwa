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
  buildRewardTiers,
  REWARD_BANDS,
  WISHLIST_REPO_URL,
  type RewardTier,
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
  const [showAllTiers, setShowAllTiers] = useState(false);

  const progress = useMemo(
    () => buildRewardTiers(items, baseTarget, currentBalance),
    [items, baseTarget, currentBalance]
  );

  const monthName = new Date().toLocaleDateString('en-US', { month: 'long' });
  const featured = progress.earnedTier ?? progress.nextTier;
  const isUnlocked = progress.earnedTier !== null;

  // Progress bar tracks the segment between the previous distinct unlock
  // threshold and the next tier (100% if all tiers unlocked), so reaching a
  // tier starts the next segment at 0% instead of ~100%.
  const goalTier = progress.nextTier ?? progress.earnedTier;
  const distinctThresholds = [...new Set(progress.tiers.map((t) => t.requiredBalance))].sort(
    (a, b) => a - b
  );
  const segmentStart = goalTier
    ? [...distinctThresholds].reverse().find((v) => v < goalTier.requiredBalance) ?? 0
    : 0;
  const barPct =
    goalTier && currentBalance !== null && goalTier.requiredBalance > segmentStart
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(((currentBalance - segmentStart) / (goalTier.requiredBalance - segmentStart)) * 100)
          )
        )
      : goalTier && currentBalance !== null && currentBalance >= goalTier.requiredBalance
        ? 100
        : 0;

  const bandLabel = (bandIndex: number): string => {
    const band = REWARD_BANDS[bandIndex];
    if (!band) return `Tier ${bandIndex + 1}`;
    return band.maxPrice === null ? `Tier ${bandIndex + 1} · $225+` : `Tier ${bandIndex + 1} · Up to ${formatCurrency(band.maxPrice)}`;
  };
  const bandGroups: Array<{ bandIndex: number; tiers: RewardTier[] }> = REWARD_BANDS.map(
    (band) => ({
      bandIndex: band.bandIndex,
      tiers: progress.tiers.filter((t) => t.bandIndex === band.bandIndex),
    })
  ).filter((g) => g.tiers.length > 0);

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
            Hit your Business Checking target to choose any reward up to $50 — extra cushion raises
            your limit, and higher tiers cost progressively more per $1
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

      {loading && progress.tiers.length === 0 && (
        <div className="skeleton skeleton-hero" aria-label="Loading monthly rewards" />
      )}

      {error && progress.tiers.length === 0 && (
        <div className="empty-state">
          <p>Couldn&rsquo;t load wishlist rewards ({error}).</p>
        </div>
      )}

      {!loading && !error && progress.tiers.length === 0 && (
        <div className="empty-state">
          <p>No reward-eligible items found in wishlist-vault yet.</p>
        </div>
      )}

      {!loading && !error && progress.tiers.length > 0 && progress.baseTarget <= 0 && (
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
                    {featured.bandIndex > 0
                      ? `Upgraded · ${bandLabel(featured.bandIndex)} Unlocked!`
                      : 'Starter reward unlocked!'}
                    {progress.affordableMaxPrice !== null && progress.affordableMaxPrice > 0
                      ? ` · Choose up to ${formatCurrency(progress.affordableMaxPrice)}`
                      : ''}
                  </span>
                ) : (
                  <span className="badge badge-reward-locked">
                    <Lock size={11} aria-hidden="true" />
                    {bandLabel(featured.bandIndex)} · Unlock at {formatCurrency(featured.requiredBalance)}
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
                {progress.nextTier ? (
                  <>
                    <div className="reward-progress-top">
                      <span>
                        {isUnlocked ? (
                          <>
                            Next upgrade: <strong>{progress.nextTier.item.title}</strong>
                          </>
                        ) : currentBalance !== null ? (
                          <>
                            Business Checking: <strong>{formatCurrency(currentBalance)}</strong> /{' '}
                            {formatCurrency(progress.nextTier.requiredBalance)}
                          </>
                        ) : (
                          <>
                            Target balance:{' '}
                            <strong>{formatCurrency(progress.nextTier.requiredBalance)}</strong>
                          </>
                        )}
                      </span>
                      {currentBalance !== null && (
                        <span className="reward-togo">
                          {formatCurrency(progress.nextTier.amountToGo)} to go
                        </span>
                      )}
                    </div>
                    {currentBalance !== null && (
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${barPct}%` }} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="reward-maxed">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>Top reward tier reached for {monthName}!</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {progress.tiers.length > 1 && (
            <div className="reward-tiers-wrap">
              <button
                type="button"
                className="reserve-toggle-btn"
                onClick={() => setShowAllTiers((v) => !v)}
                aria-expanded={showAllTiers}
              >
                <span>
                  {showAllTiers ? 'Hide' : 'View'} all {progress.tiers.length} reward options
                </span>
                {showAllTiers ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAllTiers && (
                <div className="reward-tier-list">
                  {bandGroups.map((group) => {
                    const bandEntryBalance = Math.min(...group.tiers.map((t) => t.requiredBalance));
                    const bandUnlocked = group.tiers.some((t) => t.unlocked);
                    return (
                      <div key={group.bandIndex} className="reward-band-group">
                        <div className="reward-band-header">
                          <span>{bandLabel(group.bandIndex)}</span>
                          <span>
                            {bandUnlocked ? 'Unlocked' : `From ${formatCurrency(bandEntryBalance)}`}
                          </span>
                        </div>
                        {group.tiers.map((tier) => {
                          const isCurrentEarned = progress.earnedTier?.item.id === tier.item.id;
                          return (
                            <div
                              key={tier.item.id}
                              className={
                                isCurrentEarned
                                  ? 'reward-tier-row reward-tier-row-active'
                                  : tier.unlocked
                                    ? 'reward-tier-row reward-tier-row-unlocked'
                                    : 'reward-tier-row'
                              }
                            >
                              <div className="reward-tier-left">
                                <span className="reward-tier-icon" aria-hidden="true">
                                  {tier.unlocked ? (
                                    <CheckCircle2 size={16} />
                                  ) : (
                                    <Lock size={15} />
                                  )}
                                </span>
                                <div className="reward-tier-info">
                                  <a
                                    href={tier.item.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="reward-tier-name"
                                  >
                                    {tier.item.title}
                                  </a>
                                  <span className="reward-tier-meta">
                                    Tier {tier.bandIndex + 1}
                                    {tier.item.price !== null
                                      ? ` · ${formatCurrency(tier.item.price)} value`
                                      : ' · Price TBD'}
                                    {tier.bandIndex === 0 ? ' · Base target' : ' · Upgrade'}
                                  </span>
                                </div>
                              </div>

                              <div className="reward-tier-right">
                                <span className="reward-tier-balance">
                                  {formatCurrency(tier.requiredBalance)}
                                </span>
                                <span className="reward-tier-status">
                                  {tier.unlocked
                                    ? 'Unlocked'
                                    : currentBalance !== null
                                      ? `${formatCurrency(tier.amountToGo)} to go`
                                      : 'Target'}
                                </span>
                              </div>
                            </div>
                          );
                        })}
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
