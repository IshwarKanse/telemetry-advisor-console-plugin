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

/**
 * A part of what a collector could save, and the first collectors upstream that it is about, by
 * one recommendation each.
 */
export type UpstreamPart = { bytes: number; firsts: TelemetryRecommendation[] };

/**
 * The parts of a collector's "could be saved" that are downstream copies. droppable: the copies
 * that some first collector upstream can still drop, with those first collectors (the proposed
 * ones). dropped: the copies whose first collectors upstream all applied their policy, with those
 * first collectors; they count until the copy goes Stale.
 */
export type UpstreamSavings = { droppable: UpstreamPart; dropped: UpstreamPart };

/**
 * Splits the proposed recommendations of a collector that are downstream copies by what their
 * first collectors upstream did, from the chains and the topology they were built from. A copy
 * with at least one proposed first collector is droppable; a copy whose first collectors all
 * applied their policy is dropped; each copy counts in one part at most. A copy that is applied
 * on its own collector is in neither, as it is not in "could be saved". Each first collector is
 * listed once, by its first recommendation in the order of recs.
 */
export function upstreamSavings(
  recs: TelemetryRecommendation[],
  chains: FindingChain[],
  topology: Topology,
): UpstreamSavings {
  // The first collectors of each part, by collector key.
  const droppable = { bytes: 0, firsts: new Map<string, TelemetryRecommendation>() };
  const dropped = { bytes: 0, firsts: new Map<string, TelemetryRecommendation>() };
  const add = (firsts: Map<string, TelemetryRecommendation>, first: TelemetryRecommendation) => {
    const key = recommendationCollectorKey(first);
    if (!firsts.has(key)) {
      firsts.set(key, first);
    }
  };
  for (const rec of recs) {
    const firsts = upstreamFirsts(rec, chains, topology);
    if (stateOf(rec) !== RecommendationState.Proposed || firsts.length === 0) {
      continue;
    }
    const bytes = rec.spec.evidence.estimatedBytesPerMonth || 0;
    const proposed = firsts.filter((first) => stateOf(first) === RecommendationState.Proposed);
    if (proposed.length > 0) {
      droppable.bytes += bytes;
      proposed.forEach((first) => add(droppable.firsts, first));
    } else if (firsts.every((first) => stateOf(first) === RecommendationState.Applied)) {
      dropped.bytes += bytes;
      firsts.forEach((first) => add(dropped.firsts, first));
    }
  }
  return {
    droppable: { bytes: droppable.bytes, firsts: [...droppable.firsts.values()] },
    dropped: { bytes: dropped.bytes, firsts: [...dropped.firsts.values()] },
  };
}
