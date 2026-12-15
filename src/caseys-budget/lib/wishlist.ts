import { formatCurrency } from './sheet';
import type { SpendingSummary } from './ownerApi';

export const WISHLIST_RAW_URL =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/data/wishlist.json';
export const WISHLIST_ASSET_BASE =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/';
export const WISHLIST_REPO_URL =
  'https://github.com/howardchung/wishlist-vault/blob/main/data/wishlist.json';

const WISHLIST_CACHE_KEY = 'caseys-budget-wishlist-cache-v1';

// Monthly Habit Scorecard (Checklist-to-Tier) model:
// Casey earns reward tiers by hitting pass/fail monthly financial habits
// rather than holding an exponential cash surplus above target:
//   2/5 goals -> Tier 1 (up to $75)
//   3/5 goals -> Tier 2 (up to $150)
//   4/5 goals -> Tier 3 (up to $250)
//   5/5 goals -> Tier 4 (all rewards, including >$250 and unpriced items)
export interface RewardTierDefinition {
  tier: number;
  requiredGoals: number;
  maxPrice: number | null; // null = no upper cap
  label: string;
}

export const REWARD_TIERS: readonly RewardTierDefinition[] = [
  { tier: 1, requiredGoals: 2, maxPrice: 75, label: 'Up to $75' },
  { tier: 2, requiredGoals: 3, maxPrice: 150, label: 'Up to $150' },
  { tier: 3, requiredGoals: 4, maxPrice: 250, label: 'Up to $250' },
  { tier: 4, requiredGoals: 5, maxPrice: null, label: 'Any reward' },
] as const;

export const TOTAL_SCORECARD_GOALS = 5;

const FALLBACK_DISCRETIONARY_IDS = new Set([
  'dining',
  'shopping',
  'entertainment',
  'travel',
]);

export function tierForPrice(price: number | null): RewardTierDefinition {
  if (price === null || !Number.isFinite(price) || price <= 0) {
    return REWARD_TIERS[REWARD_TIERS.length - 1];
  }
  for (const tier of REWARD_TIERS) {
    if (tier.maxPrice === null || price <= tier.maxPrice) {
      return tier;
    }
  }
  return REWARD_TIERS[REWARD_TIERS.length - 1];
}

export function requiredGoalsForPrice(price: number | null): number {
  return tierForPrice(price).requiredGoals;
}

export type HabitGoalId =
  | 'business-target'
  | 'personal-reserve'
  | 'total-spending'
  | 'credit-card-zero'
  | 'discretionary-budget';

export interface HabitGoal {
  id: HabitGoalId;
  label: string;
  met: boolean;
  available: boolean;
  detail: string;
}

export interface ScorecardInput {
  hasBankData: boolean;
  businessChecking: number | null;
  businessTarget: number;
  personalChecking: number | null;
  personalReserveTarget: number | null;
  creditCardDebt: number | null;
  monthlySpending: SpendingSummary | null;
}

export interface HabitScorecard {
  goals: HabitGoal[];
  completedCount: number;
  totalCount: number;
  hasBankData: boolean;
}

export function evaluateHabitScorecard(input: ScorecardInput): HabitScorecard {
  const {
    hasBankData,
    businessChecking,
    businessTarget,
    personalChecking,
    personalReserveTarget,
    creditCardDebt,
    monthlySpending,
  } = input;

  // 1. Business Checking end-of-month target
  const bizHasData =
    hasBankData &&
    businessChecking !== null &&
    Number.isFinite(businessChecking) &&
    Number.isFinite(businessTarget) &&
    businessTarget > 0;
  const bizMet = bizHasData && (businessChecking as number) >= businessTarget;
  const bizDetail = bizHasData
    ? `${formatCurrency(businessChecking as number)} / ${formatCurrency(businessTarget)}`
    : businessTarget > 0
      ? `Target ${formatCurrency(businessTarget)}`
      : 'No target set';

  // 2. Personal Checking accrued reserve target
  const persHasData =
    hasBankData &&
    personalChecking !== null &&
    Number.isFinite(personalChecking) &&
    personalReserveTarget !== null &&
    Number.isFinite(personalReserveTarget) &&
    personalReserveTarget >= 0;
  const persMet = persHasData && (personalChecking as number) >= (personalReserveTarget as number);
  const persDetail = persHasData
    ? `${formatCurrency(personalChecking as number)} / ${formatCurrency(personalReserveTarget as number)}`
    : personalReserveTarget !== null
      ? `Target ${formatCurrency(personalReserveTarget)}`
      : 'No reserve target';

  // 3. Total monthly spending on budget
  const spendHasData =
    hasBankData &&
    monthlySpending !== null &&
    Number.isFinite(monthlySpending.totalTarget) &&
    monthlySpending.totalTarget > 0;
  const spendMet =
    spendHasData &&
    (monthlySpending as SpendingSummary).totalActual <=
      (monthlySpending as SpendingSummary).totalTarget;
  const spendDetail = spendHasData
    ? `${formatCurrency((monthlySpending as SpendingSummary).totalActual)} / ${formatCurrency(
        (monthlySpending as SpendingSummary).totalTarget
      )}`
    : 'Connect bank data';

  // 4. Credit cards paid off ($0 debt)
  const ccHasData =
    hasBankData && creditCardDebt !== null && Number.isFinite(creditCardDebt);
  const ccMet = ccHasData && (creditCardDebt as number) < 0.01;
  const ccDetail = ccHasData
    ? ccMet
      ? '$0 balance'
      : `${formatCurrency(creditCardDebt as number)} owed`
    : hasBankData
      ? 'No credit cards linked'
      : 'Connect bank data';

  // 5. All discretionary categories on budget
  let discHasData = false;
  let discMet = false;
  let discDetail = 'Connect bank data';
  if (hasBankData && monthlySpending !== null) {
    const budgeted = monthlySpending.categories.filter(
      (c) => c.periodTarget !== null && c.periodTarget > 0
    );
    const taggedDiscretionary = budgeted.filter((c) =>
      c.budgetItems.some((item) => item.discretionary)
    );
    const discretionaryCats =
      taggedDiscretionary.length > 0
        ? taggedDiscretionary
        : budgeted.filter((c) => FALLBACK_DISCRETIONARY_IDS.has(c.categoryId));

    if (discretionaryCats.length > 0) {
      discHasData = true;
      const over = discretionaryCats.filter(
        (c) => c.actual > (c.periodTarget as number)
      );
      const onBudgetCount = discretionaryCats.length - over.length;
      discMet = over.length === 0;
      discDetail = discMet
        ? `${onBudgetCount} of ${discretionaryCats.length} on budget`
        : over.length === 1
          ? `Over in ${over[0].categoryName}`
          : `${over.length} of ${discretionaryCats.length} over`;
    } else {
      discDetail = 'No discretionary budgets';
    }
  }

  const goals: HabitGoal[] = [
    {
      id: 'business-target',
      label: 'Hit Business Checking target',
      met: bizMet,
      available: bizHasData,
      detail: bizDetail,
    },
    {
      id: 'personal-reserve',
      label: 'Meet Personal Checking reserve',
      met: persMet,
      available: persHasData,
      detail: persDetail,
    },
    {
      id: 'total-spending',
      label: 'Stay within total monthly budget',
      met: spendMet,
      available: spendHasData,
      detail: spendDetail,
    },
    {
      id: 'credit-card-zero',
      label: 'Credit cards paid off',
      met: ccMet,
      available: ccHasData,
      detail: ccDetail,
    },
    {
      id: 'discretionary-budget',
      label: 'All discretionary categories on budget',
      met: discMet,
      available: discHasData,
      detail: discDetail,
    },
  ];

  const completedCount = goals.filter((g) => g.met).length;

  return {
    goals,
    completedCount,
    totalCount: goals.length,
    hasBankData,
  };
}

export interface WishlistItem {
  id: string;
  url: string;
  title: string;
  description?: string;
  price: number | null;
  currency?: string;
  category?: string;
  imagePath?: string | null;
  originalImageUrl?: string | null;
  sourceDomain?: string;
  status?: string;
  rewardEligible?: boolean;
  notes?: string;
  createdAt?: string;
}

export interface WishlistData {
  version: number;
  updatedAt: string;
  items: WishlistItem[];
}

export interface Reward {
  item: WishlistItem;
  imageUrl: string | null;
  tier: RewardTierDefinition;
  requiredGoals: number;
  unlocked: boolean;
  goalsToGo: number;
}

export interface RewardTierGroup {
  tier: RewardTierDefinition;
  requiredGoals: number;
  rewards: Reward[];
  unlocked: boolean;
  goalsToGo: number;
}

export interface RewardProgress {
  scorecard: HabitScorecard;
  completedGoals: number;
  totalGoals: number;
  // All eligible rewards, sorted ascending by price (unpriced items last).
  rewards: Reward[];
  // Non-empty reward tiers in ascending requiredGoals order.
  groups: RewardTierGroup[];
  // Most expensive unlocked reward (last in price order). Any unlocked
  // reward may be chosen at month end.
  earnedReward: Reward | null;
  // First locked reward in price order (belongs to the next tier to unlock).
  nextReward: Reward | null;
}

export function resolveWishlistImageUrl(item: WishlistItem): string | null {
  if (item.imagePath) {
    const cleanPath = item.imagePath.replace(/^\/+/, '');
    return `${WISHLIST_ASSET_BASE}${cleanPath}`;
  }
  if (item.originalImageUrl) {
    return item.originalImageUrl;
  }
  return null;
}

function hasValidPrice(item: WishlistItem): item is WishlistItem & { price: number } {
  return typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0;
}

export function buildRewards(
  items: WishlistItem[],
  scorecard: HabitScorecard
): RewardProgress {
  // Only wanted rewards count; already-purchased/archived items (any other
  // status) are excluded. Items with no status field (older caches) are kept.
  const eligible = items.filter(
    (item) => item.rewardEligible === true && (item.status === undefined || item.status === 'wanted')
  );

  // Sort priced items ascending by price, followed by unpriced items.
  // Price ties break alphabetically by title, then id, for a stable order.
  const sorted = [...eligible].sort((a, b) => {
    const aHas = hasValidPrice(a);
    const bHas = hasValidPrice(b);
    if (aHas && bHas) {
      const byPrice = (a.price as number) - (b.price as number);
      if (byPrice !== 0) return byPrice;
    } else if (aHas) {
      return -1;
    } else if (bHas) {
      return 1;
    }
    const byTitle = a.title.localeCompare(b.title);
    if (byTitle !== 0) return byTitle;
    return a.id.localeCompare(b.id);
  });

  const completedGoals = scorecard.hasBankData ? scorecard.completedCount : 0;

  const rewards: Reward[] = sorted.map((item) => {
    const tier = tierForPrice(hasValidPrice(item) ? item.price : null);
    const requiredGoals = tier.requiredGoals;
    const unlocked = scorecard.hasBankData && completedGoals >= requiredGoals;
    const goalsToGo = Math.max(0, requiredGoals - completedGoals);

    return {
      item,
      imageUrl: resolveWishlistImageUrl(item),
      tier,
      requiredGoals,
      unlocked,
      goalsToGo,
    };
  });

  // Group rewards by tier (ascending requiredGoals order)
  const groups: RewardTierGroup[] = [];
  for (const reward of rewards) {
    const last = groups[groups.length - 1];
    if (last && last.tier.tier === reward.tier.tier) {
      last.rewards.push(reward);
    } else {
      groups.push({
        tier: reward.tier,
        requiredGoals: reward.requiredGoals,
        rewards: [reward],
        unlocked: reward.unlocked,
        goalsToGo: reward.goalsToGo,
      });
    }
  }

  const earnedReward = [...rewards].reverse().find((r) => r.unlocked) ?? null;
  const nextReward = rewards.find((r) => !r.unlocked) ?? null;

  return {
    scorecard,
    completedGoals,
    totalGoals: scorecard.totalCount,
    rewards,
    groups,
    earnedReward,
    nextReward,
  };
}

export function loadCachedWishlistData(): WishlistData | null {
  try {
    const raw = localStorage.getItem(WISHLIST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WishlistData;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function fetchWishlistData(): Promise<WishlistData> {
  const resp = await fetch(WISHLIST_RAW_URL, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch wishlist (HTTP ${resp.status})`);
  }
  const json = (await resp.json()) as WishlistData;
  if (!json || !Array.isArray(json.items)) {
    throw new Error('Unexpected wishlist format');
  }
  try {
    localStorage.setItem(WISHLIST_CACHE_KEY, JSON.stringify(json));
  } catch {
    // Ignore storage quota errors
  }
  return json;
}
