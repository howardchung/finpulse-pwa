import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  Gift,
  Lock,
  Sparkles,
} from 'lucide-react';
import { formatCurrency } from '../lib/sheet';
import {
  buildRewards,
  WISHLIST_REPO_URL,
  type HabitScorecard,
  type WishlistItem,
} from '../lib/wishlist';

interface MonthlyRewardCardProps {
  items: WishlistItem[];
  scorecard: HabitScorecard;
  loading?: boolean;
  error?: string | null;
}

function pluralGoals(count: number): string {
  return count === 1 ? '1 goal' : `${count} goals`;
}

export function MonthlyRewardCard({
  items,
  scorecard,
  loading,
  error,
}: MonthlyRewardCardProps) {
  const [showAllRewards, setShowAllRewards] = useState(false);

  const progress = useMemo(
    () => buildRewards(items, scorecard),
    [items, scorecard]
  );

  const monthName = new Date().toLocaleDateString('en-US', { month: 'long' });
  const featured = progress.earnedReward ?? progress.nextReward;
  const isUnlocked = progress.earnedReward !== null;

  const totalGoals = Math.max(1, progress.totalGoals);
  const markerPct = (requiredGoals: number): number =>
    Math.min(100, Math.max(0, (requiredGoals / totalGoals) * 100));
  const barPct = Math.min(
    100,
    Math.max(0, Math.round((progress.completedGoals / totalGoals) * 100))
  );

  const rewardBar = (
    <>
      <div className="progress-track reward-progress-track">
        <div className="progress-fill" style={{ width: `${barPct}%` }} />
        {progress.groups.map((group) => {
          const isNext =
            progress.nextReward !== null &&
            group.rewards.some((r) => r.item.id === progress.nextReward?.item.id);
          return (
            <span
              key={`tier-${group.tier.tier}`}
              className={
                isNext
                  ? 'reward-marker reward-marker-next'
                  : group.unlocked
                    ? 'reward-marker reward-marker-unlocked'
                    : 'reward-marker'
              }
              style={{ left: `${markerPct(group.requiredGoals)}%` }}
              title={`Tier ${group.tier.tier} (${group.tier.label}) · Unlocks at ${group.requiredGoals}/${progress.totalGoals} goals · ${group.rewards
                .map((r) => r.item.title)
                .join(', ')}`}
              aria-hidden="true"
            />
          );
        })}
      </div>
      <div className="reward-bar-scale" aria-hidden="true">
        <span>0 goals</span>
        <span>{progress.totalGoals} goals</span>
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
            Hit monthly habit goals to unlock higher reward tiers — at month end, choose any
            unlocked reward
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

      {featured && (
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
                    Unlocks at {featured.requiredGoals}/{progress.totalGoals} goals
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
                            Next tier:{' '}
                            <strong>
                              {progress.nextReward.tier.label} (
                              {progress.nextReward.requiredGoals}/{progress.totalGoals} goals)
                            </strong>
                          </>
                        ) : (
                          <>
                            Scorecard:{' '}
                            <strong>
                              {progress.completedGoals} / {progress.totalGoals} goals
                            </strong>
                          </>
                        )}
                      </span>
                      <span className="reward-togo">
                        {scorecard.hasBankData
                          ? `${pluralGoals(progress.nextReward.goalsToGo)} to go`
                          : 'Connect bank data'}
                      </span>
                    </div>
                    {rewardBar}
                  </>
                ) : (
                  <>
                    <div className="reward-maxed">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>
                        All rewards unlocked for {monthName} ({progress.completedGoals}/
                        {progress.totalGoals} goals)!
                      </span>
                    </div>
                    {rewardBar}
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      <div className="reward-scorecard" aria-label="Monthly habit scorecard">
        <div className="reward-scorecard-header">
          <span>Monthly Habit Scorecard</span>
          <span className="reward-scorecard-count">
            {progress.completedGoals} / {progress.totalGoals} met
          </span>
        </div>
        <div className="reward-scorecard-list">
          {scorecard.goals.map((goal) => (
            <div
              key={goal.id}
              className={
                goal.met
                  ? 'reward-goal-row reward-goal-met'
                  : 'reward-goal-row'
              }
            >
              <span className="reward-goal-left">
                <span className="reward-goal-icon" aria-hidden="true">
                  {goal.met ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                </span>
                <span className="reward-goal-label">{goal.label}</span>
              </span>
              <span className="reward-goal-detail">{goal.detail}</span>
            </div>
          ))}
        </div>
      </div>

      {featured && progress.rewards.length > 1 && (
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
                            ? `${formatCurrency(reward.item.price)} value · ${reward.tier.label}`
                            : `Price TBD · ${reward.tier.label}`}
                        </span>
                      </div>
                    </div>

                    <div className="reward-row-right">
                      <span
                        className="reward-row-balance"
                        title={`Requires ${reward.requiredGoals} of ${progress.totalGoals} monthly habit goals`}
                      >
                        {reward.requiredGoals}/{progress.totalGoals} goals
                      </span>
                      <span className="reward-row-status">
                        {reward.unlocked
                          ? 'Unlocked'
                          : scorecard.hasBankData
                            ? `${pluralGoals(reward.goalsToGo)} to go`
                            : `Tier ${reward.tier.tier}`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
