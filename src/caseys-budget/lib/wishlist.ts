export const WISHLIST_RAW_URL =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/data/wishlist.json';
export const WISHLIST_ASSET_BASE =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/';
export const WISHLIST_REPO_URL =
  'https://github.com/howardchung/wishlist-vault/blob/main/data/wishlist.json';

const WISHLIST_CACHE_KEY = 'caseys-budget-wishlist-cache-v1';

// Flat reward model grouped by price value: every eligible wishlist item is
// an individual reward, listed in ascending price order. Rewards sharing
// the same price form one group with a single unlock target — the base
// target plus a cushion that grows exponentially with that price (see
// surplusForPrice) — independent of every other group's cushion (unlocks
// are not cumulative). Reaching a group's target unlocks that whole group
// (and, since targets grow with price, every cheaper group too); at month
// end any single reward from the unlocked groups may be chosen.
const REWARD_EXPONENTIAL_BASE = 3;
const REWARD_SURPLUS_FACTOR = 175;
const REWARD_PRICE_EXPONENT_INTERVAL = 100;
// Unpriced items are treated as costing this much for threshold purposes.
const UNPRICED_REFERENCE_PRICE = 400;

// Surplus above the base target required to unlock a reward (group) priced
// `price`: exponential in price, 175 * (3 ** (price / 100) - 1) — e.g. a
// $100 reward needs $350 of cushion, $200 needs $1,400, $300 needs $4,550.
// Invalid or non-positive prices need no cushion.
export function surplusForPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  return REWARD_SURPLUS_FACTOR * (REWARD_EXPONENTIAL_BASE ** (price / REWARD_PRICE_EXPONENT_INTERVAL) - 1);
}

// Inverse of surplusForPrice: the reward price a given cushion above the
// base target affords. Used to position the current balance on the reward
// bar's value scale.
export function priceForSurplus(surplus: number): number {
  if (Number.isNaN(surplus) || surplus <= 0) return 0;
  return (
    REWARD_PRICE_EXPONENT_INTERVAL *
    (Math.log(surplus / REWARD_SURPLUS_FACTOR + 1) / Math.log(REWARD_EXPONENTIAL_BASE))
  );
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
  // Balance above baseTarget needed to unlock this item's price group.
  // Depends only on this item's price — unlocks are not cumulative.
  requiredSurplus: number;
  requiredBalance: number;
  unlocked: boolean;
  amountToGo: number;
}

// All rewards sharing one price value, with the single target balance that
// unlocks the whole group. Unpriced rewards group together (price null)
// and use UNPRICED_REFERENCE_PRICE for their target.
export interface RewardGroup {
  price: number | null;
  // Price used for this group's target and bar position (the reference
  // price for unpriced groups).
  thresholdPrice: number;
  rewards: Reward[];
  requiredSurplus: number;
  requiredBalance: number;
  unlocked: boolean;
  amountToGo: number;
}

export interface RewardProgress {
  baseTarget: number;
  currentBalance: number | null;
  // currentBalance - baseTarget (negative when below target); null when unknown/invalid
  surplus: number | null;
  // All eligible rewards, sorted ascending by price (unpriced items last).
  rewards: Reward[];
  // Rewards grouped by identical price value, ascending (unpriced last).
  // Used for the progress bar's per-group indicators; the reward table
  // lists individual rewards.
  groups: RewardGroup[];
  // Featured representative among unlocked rewards: the most expensive
  // unlocked reward (last in price order). Any unlocked reward may
  // actually be chosen at month end.
  earnedReward: Reward | null;
  // Next reward group to unlock: the cheapest locked group in price order.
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
  baseTarget: number,
  currentBalance: number | null
): RewardProgress {
  // Only wanted rewards count; already-purchased/archived items (any other
  // status) are excluded. Items with no status field (older caches) are kept.
  const eligible = items.filter(
    (item) => item.rewardEligible === true && (item.status === undefined || item.status === 'wanted')
  );

  // Sort priced items ascending by price, followed by unpriced items.
  // Price ties break alphabetically by title, then id, for a stable order
  // that does not depend on the wishlist file's ordering.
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

  const roundedBase = Number.isFinite(baseTarget) ? Math.max(0, Math.round(baseTarget)) : 0;
  // A missing/zero base target (e.g. budget sheet failed to load) must never
  // unlock rewards: there is no cushion to measure surplus against.
  const canUnlock =
    roundedBase > 0 && currentBalance !== null && Number.isFinite(currentBalance);
  const surplus = canUnlock ? (currentBalance as number) - roundedBase : null;

  // Non-cumulative unlocks: a reward's target depends only on its own
  // price, so rewards at the same price share one target and reaching a
  // pricier group's target does not require anything beyond that group's
  // own cushion.
  const rewards: Reward[] = sorted.map((item) => {
    const priceForThreshold = hasValidPrice(item) ? item.price : UNPRICED_REFERENCE_PRICE;
    const requiredSurplus = Math.round(surplusForPrice(priceForThreshold));
    const requiredBalance = roundedBase + requiredSurplus;
    const unlocked = canUnlock && (currentBalance as number) >= requiredBalance;
    const amountToGo = canUnlock
      ? Math.max(0, requiredBalance - (currentBalance as number))
      : requiredBalance;

    return {
      item,
      imageUrl: resolveWishlistImageUrl(item),
      requiredSurplus,
      requiredBalance,
      unlocked,
      amountToGo,
    };
  });

  // Group contiguous same-price rewards (the list is price-sorted, so equal
  // prices are adjacent; unpriced items group together at the end). Every
  // reward in a group shares its price, target, and unlock state.
  const groups: RewardGroup[] = [];
  for (const reward of rewards) {
    const price = hasValidPrice(reward.item) ? reward.item.price : null;
    const last = groups[groups.length - 1];
    if (last && last.price === price) {
      last.rewards.push(reward);
    } else {
      groups.push({
        price,
        thresholdPrice: price ?? UNPRICED_REFERENCE_PRICE,
        rewards: [reward],
        requiredSurplus: reward.requiredSurplus,
        requiredBalance: reward.requiredBalance,
        unlocked: reward.unlocked,
        amountToGo: reward.amountToGo,
      });
    }
  }

  // Featured unlocked pick: the most expensive unlocked reward (last in
  // price order among unlocked rewards).
  const earnedReward = [...rewards].reverse().find((r) => r.unlocked) ?? null;

  // Next to unlock: targets grow with price, so the first locked reward in
  // the price-sorted list belongs to the cheapest locked group.
  const nextReward = rewards.find((r) => !r.unlocked) ?? null;

  return {
    baseTarget: roundedBase,
    currentBalance,
    surplus,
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
