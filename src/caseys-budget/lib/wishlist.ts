export const WISHLIST_RAW_URL =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/data/wishlist.json';
export const WISHLIST_ASSET_BASE =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/';
export const WISHLIST_REPO_URL =
  'https://github.com/howardchung/wishlist-vault/blob/main/data/wishlist.json';

const WISHLIST_CACHE_KEY = 'caseys-budget-wishlist-cache-v1';

// Flat sequential reward model: every eligible wishlist item is an
// individual reward, listed in ascending price order. Rewards unlock one
// after another in that order. Each reward contributes its own cushion —
// growing exponentially with its price (see surplusForPrice) — on top of
// the cushions of all cheaper rewards before it, so the cushion needed to
// unlock one reward does not count toward the next: two $100 rewards, for
// example, unlock at +$400 and +$800 above the base target.
const REWARD_EXPONENTIAL_BASE = 3;
const REWARD_SURPLUS_FACTOR = 200;
const REWARD_PRICE_EXPONENT_INTERVAL = 100;
// Unpriced items are treated as costing this much for threshold purposes.
const UNPRICED_REFERENCE_PRICE = 400;

// Cushion a single reward priced `price` adds on top of the previous
// reward's cushion: exponential in price, 200 * (3 ** (price / 100) - 1) —
// e.g. a $100 reward adds $400 of cushion, $200 adds $1,600, $300 adds
// $5,200. Invalid or non-positive prices add no cushion.
export function surplusForPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  return REWARD_SURPLUS_FACTOR * (REWARD_EXPONENTIAL_BASE ** (price / REWARD_PRICE_EXPONENT_INTERVAL) - 1);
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
  // Balance above baseTarget needed to unlock this item, including the
  // cushions of every cheaper reward before it (rewards are sequential).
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
  // Featured pick among unlocked rewards: the last one unlocked in the
  // price-ordered sequence (i.e. the most expensive unlocked reward).
  earnedReward: Reward | null;
  // Next reward to unlock: the cheapest locked reward in price order.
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

  // Sequential unlocks: each reward's cushion stacks on top of the cushions
  // of all cheaper rewards before it, so reaching one reward's threshold
  // does not also satisfy the next reward's.
  let cumulativeSurplus = 0;
  const rewards: Reward[] = sorted.map((item) => {
    const priceForThreshold = hasValidPrice(item) ? item.price : UNPRICED_REFERENCE_PRICE;
    cumulativeSurplus += Math.round(surplusForPrice(priceForThreshold));
    const requiredSurplus = cumulativeSurplus;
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

  // Featured unlocked pick: the last reward unlocked in sequence (the most
  // expensive unlocked reward, since the list is price-sorted).
  const earnedReward = [...rewards].reverse().find((r) => r.unlocked) ?? null;

  // Next to unlock: rewards unlock sequentially in price order, so the
  // first locked reward in the list is the next one in line.
  const nextReward = rewards.find((r) => !r.unlocked) ?? null;

  return {
    baseTarget: roundedBase,
    currentBalance,
    surplus,
    rewards,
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
