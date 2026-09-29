/**
 * Incremental lint cache (DD §6.10.5, Appendix B.5, M-39): `.apispectree/cache/v1/<runKey>/segment-<id>.ndjson`.
 * The segment store itself is `src/store/segmentCache.ts` (shared with the parse cache).
 */
import { sha256 } from '../util/canon.ts';
export { SegmentCache as LintCache } from '../store/segmentCache.ts';

export function runKeyOf(parts: { apicliVersion: string; ruleVersions: string[]; manifestDigest: string; engineVersion: string }): string {
  return sha256(JSON.stringify([parts.apicliVersion, [...parts.ruleVersions].sort(), parts.manifestDigest, parts.engineVersion])).slice(0, 32);
}
