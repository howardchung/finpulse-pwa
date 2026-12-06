export interface KingCountyPropertyResult {
  pin: string;
  address: string;
  city: string;
  zip: string;
  landValue: number;
  improvementValue: number;
  totalValue: number;
  propertyUse: string;
  lotSqFt: number;
  fetchedAt: number;
}

export async function lookupKingCountyProperty(
  query: string
): Promise<KingCountyPropertyResult[]> {
  const res = await fetch('/api/property/king-county', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `King County lookup failed (HTTP ${res.status})`);
  }
  return Array.isArray(data.results) ? data.results : [];
}
