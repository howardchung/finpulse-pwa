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

export async function lookupKingCountyProperty(
  query: string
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

  const res = await fetch(target.toString(), {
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
