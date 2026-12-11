/**
 * King County Assessor property lookup.
 *
 * The implementation lives in `scripts/property.ts` so the same code can be
 * used by the PWA and by the daily GitHub Actions refresh job.
 */
export {
  applyPropertyValuation,
  buildKingCountyWhereClause,
  lookupKingCountyProperty,
  type KingCountyPropertyResult,
  type PropertyAccountLike,
  type PropertyMetaLike,
} from '../../scripts/property';
