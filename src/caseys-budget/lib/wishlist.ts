export const WISHLIST_RAW_URL =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/data/wishlist.json';
export const WISHLIST_ASSET_BASE =
  'https://raw.githubusercontent.com/howardchung/wishlist-vault/main/';
export const WISHLIST_REPO_URL =
  'https://github.com/howardchung/wishlist-vault/blob/main/data/wishlist.json';

const WISHLIST_CACHE_KEY = 'caseys-budget-wishlist-cache-v1';

// Choose-any-up-to reward model: keeping a surplus above the base target
// raises the maximum reward price Casey may choose. Higher price bands cost
// progressively more surplus per $1 of reward price (no per-item ratchet):
// the first $50 of price is free at the base target, then each extra $1
// requires $4, $6, then $8 of surplus as the price crosses $125 / $225.
export interface RewardBand {
  bandIndex: number; // 0-based
  maxPrice: number | null; // null = unbounded top band ($225+)
}

export const REWARD_BANDS: RewardBand[] = [
  { bandIndex: 0, maxPrice: 50 },
  { bandIndex: 1, maxPrice: 125 },
  { bandIndex: 2, maxPrice: 225 },
  { bandIndex: 3, maxPrice: null },
];

const STARTER_BAND_MAX_PRICE = 50;
const BAND2_MAX_PRICE = 125;
const BAND3_MAX_PRICE = 225;
const BAND2_SURPLUS_PER_DOLLAR = 4;
const BAND3_SURPLUS_PER_DOLLAR = 6;
const TOP_BAND_SURPLUS_PER_DOLLAR = 8;
// Unpriced items are treated as costing this much for threshold purposes.
const UNPRICED_REFERENCE_PRICE = 400;

export function bandIndexForPrice(price: number | null): number {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return REWARD_BANDS.length - 1;
  }
  if (price <= STARTER_BAND_MAX_PRICE) return 0;
  if (price <= BAND2_MAX_PRICE) return 1;
  if (price <= BAND3_MAX_PRICE) return 2;
  return 3;
}

// Surplus above the base target required to unlock a reward priced `price`.
// Continuous and monotonic in price, with a steeper slope in each higher band.
export function surplusForPrice(price: number): number {
  if (price <= STARTER_BAND_MAX_PRICE) return 0;
  if (price <= BAND2_MAX_PRICE) return BAND2_SURPLUS_PER_DOLLAR * (price - STARTER_BAND_MAX_PRICE);
  const atBand2Ceiling = BAND2_SURPLUS_PER_DOLLAR * (BAND2_MAX_PRICE - STARTER_BAND_MAX_PRICE);
  if (price <= BAND3_MAX_PRICE) {
    return atBand2Ceiling + BAND3_SURPLUS_PER_DOLLAR * (price - BAND2_MAX_PRICE);
  }
  const atBand3Ceiling = atBand2Ceiling + BAND3_SURPLUS_PER_DOLLAR * (BAND3_MAX_PRICE - BAND2_MAX_PRICE);
  return atBand3Ceiling + TOP_BAND_SURPLUS_PER_DOLLAR * (price - BAND3_MAX_PRICE);
}

// Inverse of surplusForPrice: the most expensive reward a given surplus unlocks.
export function affordableMaxPriceForSurplus(surplus: number): number {
  if (surplus <= 0) return STARTER_BAND_MAX_PRICE;
  const atBand2Ceiling = BAND2_SURPLUS_PER_DOLLAR * (BAND2_MAX_PRICE - STARTER_BAND_MAX_PRICE);
  const atBand3Ceiling = atBand2Ceiling + BAND3_SURPLUS_PER_DOLLAR * (BAND3_MAX_PRICE - BAND2_MAX_PRICE);
  if (surplus <= atBand2Ceiling) return STARTER_BAND_MAX_PRICE + surplus / BAND2_SURPLUS_PER_DOLLAR;
  if (surplus <= atBand3Ceiling) return BAND2_MAX_PRICE + (surplus - atBand2Ceiling) / BAND3_SURPLUS_PER_DOLLAR;
  return BAND3_MAX_PRICE + (surplus - atBand3Ceiling) / TOP_BAND_SURPLUS_PER_DOLLAR;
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

export interface RewardTier {
  item: WishlistItem;
  bandIndex: number; // 0-based price band (see REWARD_BANDS)
  imageUrl: string | null;
  requiredSurplus: number; // balance above baseTarget needed to unlock this item
  requiredBalance: number;
  unlocked: boolean;
  amountToGo: number;
}

export interface RewardProgress {
  baseTarget: number;
  currentBalance: number | null;
  // currentBalance - baseTarget (negative when below target); null when unknown/invalid
  surplus: number | null;
  // Most expensive reward the current surplus unlocks; 0 when below base.
  affordableMaxPrice: number | null;
  tiers: RewardTier[];
  // Featured pick among unlocked items: highest band, then most recently added.
  earnedTier: RewardTier | null;
  // Earliest locked item to unlock next.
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

function hasValidPrice(item: WishlistItem): item is WishlistItem & { price: number } {
  return typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0;
}

// Newest first (createdAt descending); missing dates sort last. Ties break
// alphabetically by title, then id, so ordering never depends on input order.
function compareNewestFirst(a: WishlistItem, b: WishlistItem): number {
  const aDate = a.createdAt ?? '';
  const bDate = b.createdAt ?? '';
  if (aDate !== bDate) return bDate.localeCompare(aDate);
  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;
  return a.id.localeCompare(b.id);
}

export function buildRewardTiers(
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
  const affordableMaxPrice =
    surplus === null ? null : surplus < 0 ? 0 : affordableMaxPriceForSurplus(surplus);

  const tiers: RewardTier[] = sorted.map((item) => {
    const priceForThreshold = hasValidPrice(item) ? item.price : UNPRICED_REFERENCE_PRICE;
    const requiredSurplus = Math.round(surplusForPrice(priceForThreshold));
    const requiredBalance = roundedBase + requiredSurplus;
    const unlocked = canUnlock && (currentBalance as number) >= requiredBalance;
    const amountToGo = canUnlock
      ? Math.max(0, requiredBalance - (currentBalance as number))
      : requiredBalance;

    return {
      item,
      bandIndex: bandIndexForPrice(hasValidPrice(item) ? item.price : null),
      imageUrl: resolveWishlistImageUrl(item),
      requiredSurplus,
      requiredBalance,
      unlocked,
      amountToGo,
    };
  });

  // Featured unlocked pick: highest band Casey can afford, then the most
  // recently added item in that band (choose-any-up-to within the band).
  const earnedTier =
    [...tiers]
      .filter((t) => t.unlocked)
      .sort((a, b) => {
        if (a.bandIndex !== b.bandIndex) return b.bandIndex - a.bandIndex;
        return compareNewestFirst(a.item, b.item);
      })[0] ?? null;

  // Next to unlock: lowest required balance, then lowest band, then newest.
  const nextTier =
    [...tiers]
      .filter((t) => !t.unlocked)
      .sort((a, b) => {
        if (a.requiredBalance !== b.requiredBalance) return a.requiredBalance - b.requiredBalance;
        if (a.bandIndex !== b.bandIndex) return a.bandIndex - b.bandIndex;
        return compareNewestFirst(a.item, b.item);
      })[0] ?? null;

  return {
    baseTarget: roundedBase,
    currentBalance,
    surplus,
    affordableMaxPrice,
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
