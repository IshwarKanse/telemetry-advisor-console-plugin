// Pure functions that find the findings seen on connected collectors. Recommendations with the
// same fingerprint describe the same records, so when one collector forwards them to another,
// dropping them at the first collector removes them from every collector after it. A collector
// counts as upstream of another only along edges that carry the finding's signal.
import { RecommendationState, TelemetryRecommendation } from './model';
import { byNamespaceAndCollector, recommendationCollectorKey, stateOf } from './savings';
import { isUpstream, Topology } from './topology';

/**
 * The recommendations of a fingerprint on connected collectors. first holds the recommendations
 * on collectors with no other collector of the group upstream of them for the finding's signal;
 * copies holds the rest, the downstream copies of the same records. Both are ordered by
 * namespace, collector and name.
 */
export type FindingChain = {
  fingerprint: string;
  first: TelemetryRecommendation[];
  copies: TelemetryRecommendation[];
};

/** The key of a recommendation, <namespace>/<name>. */
function recommendationKey(rec: TelemetryRecommendation): string {
  return `${rec.metadata?.namespace ?? ''}/${rec.metadata?.name ?? ''}`;
}

/**
 * The chains of the recommendations that are not Stale, grouped by fingerprint, ordered by
 * fingerprint. A fingerprint whose collectors are not connected, or that the topology does not
 * connect (for example an empty one), or connects only through edges without the finding's
 * signal, has no copies and gives no chain. Back edges of a cycle are ignored, as in isUpstream.
 */
export function findingChains(recs: TelemetryRecommendation[], topology: Topology): FindingChain[] {
  const groups = new Map<string, TelemetryRecommendation[]>();
  for (const rec of [...recs].sort(byNamespaceAndCollector)) {
    if (stateOf(rec) === RecommendationState.Stale) {
      continue;
    }
    const { fingerprint } = rec.spec;
    groups.set(fingerprint, [...(groups.get(fingerprint) ?? []), rec]);
  }
  const chains: FindingChain[] = [];
  for (const [fingerprint, group] of groups) {
    const keys = group.map(recommendationCollectorKey);
    const first: TelemetryRecommendation[] = [];
    const copies: TelemetryRecommendation[] = [];
    group.forEach((rec, i) => {
      const downstream = keys.some((key) => isUpstream(topology, key, keys[i], rec.spec.signal));
      (downstream ? copies : first).push(rec);
    });
    if (copies.length > 0) {
      chains.push({ fingerprint, first, copies });
    }
  }
  return chains.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
}

/**
 * The recommendations on the first collectors of a downstream copy's chain that are upstream of
 * the copy's collector for its signal, where dropping its records removes them from the copy's
 * collector too; [] for a recommendation that is not a downstream copy. The copy is found by
 * namespace and name.
 */
export function upstreamFirsts(
  rec: TelemetryRecommendation,
  chains: FindingChain[],
  topology: Topology,
): TelemetryRecommendation[] {
  const key = recommendationKey(rec);
  const chain = chains.find(
    (candidate) =>
      candidate.fingerprint === rec.spec.fingerprint &&
      candidate.copies.some((copy) => recommendationKey(copy) === key),
  );
  const collector = recommendationCollectorKey(rec);
  return (chain?.first ?? []).filter((first) =>
    isUpstream(topology, recommendationCollectorKey(first), collector, rec.spec.signal),
  );
}
