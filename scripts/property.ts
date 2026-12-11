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

const KING_COUNTY_PARCELS_URL =
  'https://gismaps.kingcounty.gov/arcgis/rest/services/Property/KingCo_PropertyInfo/MapServer/2/query';

const STREET_ABBREVS = new Map<string, string>([
  ['STREET', 'ST'],
  ['AVENUE', 'AVE'],
  ['ROAD', 'RD'],
  ['DRIVE', 'DR'],
  ['LANE', 'LN'],
  ['COURT', 'CT'],
  ['PLACE', 'PL'],
  ['BOULEVARD', 'BLVD'],
  ['PARKWAY', 'PKWY'],
  ['CIRCLE', 'CIR'],
  ['TERRACE', 'TER'],
  ['NORTH', 'N'],
  ['SOUTH', 'S'],
  ['EAST', 'E'],
  ['WEST', 'W'],
  ['NORTHEAST', 'NE'],
  ['NORTHWEST', 'NW'],
  ['SOUTHEAST', 'SE'],
  ['SOUTHWEST', 'SW'],
]);

/**
 * Builds a safe ArcGIS SQL WHERE clause for King County Assessor parcel lookup
 * by either 10-digit PIN or street address (with optional ZIP).
 */
export function buildKingCountyWhereClause(rawQuery: unknown): string {
  const input = String(rawQuery || '').trim();
  if (!input) {
    throw new Error('Please enter a King County street address or 10-digit Parcel ID (PIN).');
  }

  const digitsOnly = input.replace(/[-\s]/g, '');
  if (/^\d{10}$/.test(digitsOnly)) {
    return `PIN = '${digitsOnly}'`;
  }

  const zipMatch = input.match(/\b(98\d{3})\b/);
  const zip = zipMatch ? zipMatch[1] : null;

  let street = input.split(',')[0].trim();
  if (zip) {
    street = street.replace(new RegExp(`\\b${zip}\\b`, 'g'), '').trim();
  }
  street = street.replace(/\b(WA|WASHINGTON)\s*$/i, '').trim();

  const tokens = street
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => STREET_ABBREVS.get(tok) || tok);

  if (tokens.length === 0) {
    throw new Error('Please enter a valid street address or 10-digit PIN.');
  }

  const normalizedStreet = tokens.join(' ');
  const clauses = [`UPPER(ADDR_FULL) LIKE '%${normalizedStreet}%'`];
  if (zip) {
    clauses.push(`ZIP5 = '${zip}'`);
  }
  return clauses.join(' AND ');
}

/**
 * Looks up parcels in the King County Assessor ArcGIS service.
 *
 * Used both by the Net Worth UI (on add / manual refresh) and by the daily
 * GitHub Actions refresh so property valuations stay current.
 */
export async function lookupKingCountyProperty(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<KingCountyPropertyResult[]> {
  const where = buildKingCountyWhereClause(query);

  const target = new URL(KING_COUNTY_PARCELS_URL);
  target.searchParams.set('where', where);
  target.searchParams.set(
    'outFields',
    'PIN,ADDR_FULL,POSTALCTYNAME,CTYNAME,ZIP5,APPRLNDVAL,APPR_IMPR,PREUSE_DESC,LOTSQFT'
  );
  target.searchParams.set('returnGeometry', 'false');
  target.searchParams.set('resultRecordCount', '10');
  target.searchParams.set('f', 'json');

  const res = await fetchImpl(target.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`King County Assessor API returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    error?: { message?: string };
    features?: Array<{ attributes?: Record<string, unknown> }>;
  };

  if (data.error) {
    throw new Error(data.error.message || 'King County Assessor query failed');
  }

  const features = Array.isArray(data.features) ? data.features : [];
  return features
    .map((f) => {
      const a = f.attributes || {};
      const landValue = Number(a.APPRLNDVAL || 0);
      const improvementValue = Number(a.APPR_IMPR || 0);
      const totalValue = landValue + improvementValue;
      return {
        pin: String(a.PIN || '').trim(),
        address: String(a.ADDR_FULL || '').trim(),
        city: String(a.POSTALCTYNAME || a.CTYNAME || '').trim(),
        zip: String(a.ZIP5 || '').trim(),
        landValue,
        improvementValue,
        totalValue,
        propertyUse: String(a.PREUSE_DESC || '').trim(),
        lotSqFt: Number(a.LOTSQFT || 0),
        fetchedAt: Date.now(),
      };
    })
    .filter((r) => r.pin && r.totalValue > 0);
}

export interface PropertyMetaLike {
  address?: string;
  city?: string;
  zip?: string;
  pin?: string;
  landValue?: number;
  improvementValue?: number;
  propertyUse?: string;
  lotSqFt?: number;
  source?: 'king_county' | 'manual';
  lastAssessedAt?: number;
}

export interface PropertyAccountLike {
  balance: number;
  balanceDate: number;
  propertyMeta?: PropertyMetaLike;
}

/**
 * Overlays a King County valuation onto a property account.
 *
 * The daily refresh value wins over the value captured when the property was
 * added. Manually managed properties are never overridden, and a newer manual
 * refresh (higher `lastAssessedAt`) is preserved.
 */
export function applyPropertyValuation<T extends PropertyAccountLike>(
  account: T,
  valuation: KingCountyPropertyResult
): T {
  const meta = account.propertyMeta || {};
  if (meta.source === 'manual') return account;

  const lastAssessedAt = typeof meta.lastAssessedAt === 'number' ? meta.lastAssessedAt : 0;
  if (lastAssessedAt > valuation.fetchedAt) return account;

  return {
    ...account,
    balance: valuation.totalValue,
    balanceDate: Math.floor(valuation.fetchedAt / 1000),
    propertyMeta: {
      ...meta,
      address: valuation.address || meta.address || '',
      city: valuation.city || meta.city,
      zip: valuation.zip || meta.zip,
      pin: valuation.pin || meta.pin,
      landValue: valuation.landValue,
      improvementValue: valuation.improvementValue,
      propertyUse: valuation.propertyUse || meta.propertyUse,
      lotSqFt: valuation.lotSqFt || meta.lotSqFt,
      source: 'king_county',
      lastAssessedAt: valuation.fetchedAt,
    },
  } as T;
}
