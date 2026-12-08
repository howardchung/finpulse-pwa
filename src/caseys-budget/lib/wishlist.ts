export const WISHLIST_RAW_URL =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/data/wishlist.json';
export const WISHLIST_ASSET_BASE =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/';
export const WISHLIST_REPO_URL =
  'https://github.com/howardchung/wishlist-vault/blob/main/data/wishlist.json';

const WISHLIST_CACHE_KEY = 'caseys-budget-wishlist-cache-v1';

// Extra balance required above base target per $1 of reward price above the base reward
export const REWARD_SURPLUS_MULTIPLIER = 5;
const MIN_TIER_STEP = 100;
const UNPRICED_TIER_STEP = 500;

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
}

export interface WishlistData {
  version: number;
  updatedAt: string;
  items: WishlistItem[];
}

export interface RewardTier {
  item: WishlistItem;
  tierIndex: number; // 0-based
  imageUrl: string | null;
  requiredBalance: number;
  unlocked: boolean;
  amountToGo: number;
}

export interface RewardProgress {
  baseTarget: number;
  currentBalance: number | null;
  tiers: RewardTier[];
  earnedTier: RewardTier | null;
  nextTier: RewardTier | null;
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

export function buildRewardTiers(
  items: WishlistItem[],
  baseTarget: number,
  currentBalance: number | null
): RewardProgress {
  const eligible = items.filter((item) => item.rewardEligible === true);

  // Sort priced items ascending by price, followed by unpriced items
  const sorted = [...eligible].sort((a, b) => {
    const aHas = typeof a.price === 'number' && Number.isFinite(a.price) && a.price > 0;
    const bHas = typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0;
    if (aHas && bHas) return (a.price as number) - (b.price as number);
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    return a.title.localeCompare(b.title);
  });

  const roundedBase = Math.max(0, Math.round(baseTarget));
  const firstPrice =
    sorted.length > 0 && typeof sorted[0].price === 'number' && sorted[0].price > 0
      ? sorted[0].price
      : 0;

  const tiers: RewardTier[] = [];
  let prevRequired = roundedBase;

  sorted.forEach((item, idx) => {
    let requiredBalance: number;
    if (idx === 0) {
      requiredBalance = roundedBase;
    } else if (typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0) {
      const priceDelta = Math.max(0, item.price - firstPrice);
      const raw = roundedBase + Math.round((priceDelta * REWARD_SURPLUS_MULTIPLIER) / 25) * 25;
      requiredBalance = Math.max(prevRequired + MIN_TIER_STEP, raw);
    } else {
      requiredBalance = prevRequired + UNPRICED_TIER_STEP;
    }

    prevRequired = requiredBalance;
    const unlocked = currentBalance !== null && currentBalance >= requiredBalance;
    const amountToGo =
      currentBalance !== null ? Math.max(0, requiredBalance - currentBalance) : requiredBalance;

    tiers.push({
      item,
      tierIndex: idx,
      imageUrl: resolveWishlistImageUrl(item),
      requiredBalance,
      unlocked,
      amountToGo,
    });
  });

  let earnedTier: RewardTier | null = null;
  for (const tier of tiers) {
    if (tier.unlocked) earnedTier = tier;
  }

  const nextTier = tiers.find((t) => !t.unlocked) ?? null;

  return {
    baseTarget: roundedBase,
    currentBalance,
    tiers,
    earnedTier,
    nextTier,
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
