// Pure functions that turn TelemetryRecommendations into the numbers the pages show.
import type { FindingChain } from './chains';
import { RecommendationState, TelemetryRecommendation, RecEvidence } from './model';

export type Summary = {
  totalBytes: number;
  proposedBytes: number;
  appliedBytes: number;
  open: number;
};

/** The window and sample percentage that an estimate comes from. */
export type EvidenceBasis = Pick<RecEvidence, 'window' | 'samplePercent'>;

/**
 * The windows and sample percentages of the findings that each summary number sums: the volume
 * (and the bar) the findings that are still seen, "could be saved" and the open count the proposed
 * ones, "dropped by policies" the applied ones.
 */
export type SummaryBases = {
  volume: EvidenceBasis[];
  proposed: EvidenceBasis[];
  applied: EvidenceBasis[];
};

/** Percentages of the total volume, which add up to 100. */
export type VolumeSegments = { dropped: number; proposed: number; kept: number };

/** A finding that the advisor reported on two or more collectors. */
export type SharedFinding = {
  fingerprint: string;
  /** The title of the first recommendation, by namespace and then collector. */
  title: string;
  /** The collectors as <namespace>/<name>, sorted. */
  collectors: string[];
  /** The sum of the recommendations' estimated monthly volume. */
  bytes: number;
};

/** The recommendations of one collector. */
export type CollectorGroup = {
  namespace: string;
  collector: string;
  recommendations: TelemetryRecommendation[];
  summary: Summary;
};

/**
 * The state of a recommendation. The advisor creates a recommendation before it writes the
 * status, so a recommendation without a state yet is treated as proposed.
 */
export function stateOf(rec: TelemetryRecommendation): string {
  return rec.status?.state || RecommendationState.Proposed;
}

/** Whether a recommendation is stale: its finding is no longer seen on the collector. */
function isStale(rec: TelemetryRecommendation): boolean {
  return stateOf(rec) === RecommendationState.Stale;
}

/**
 * Summarizes the recommendations of a collector: the estimated monthly volume of the proposed and
 * of the applied findings, the number of open (proposed) findings, and the total monthly volume.
 * Stale recommendations describe findings that are no longer seen, so they count in none of these.
 *
 * sharePercent is a finding's share of the sampled bytes of its own signal, so the total is
 * estimated per signal with a pooled ratio, Σ estimatedBytesPerMonth / Σ sharePercent × 100 over
 * that signal's findings with a non-zero share, and the per-signal totals are added. Pooling keeps
 * a small finding whose share was rounded down to 1% from inflating the total.
 */
export function summarize(recs: TelemetryRecommendation[]): Summary {
  const summary: Summary = { totalBytes: 0, proposedBytes: 0, appliedBytes: 0, open: 0 };
  const signals = new Map<string, { bytes: number; share: number }>();
  for (const rec of recs) {
    if (isStale(rec)) {
      continue;
    }
    const { estimatedBytesPerMonth, sharePercent } = rec.spec.evidence;
    const bytes = estimatedBytesPerMonth || 0;
    switch (stateOf(rec)) {
      case RecommendationState.Proposed:
        summary.proposedBytes += bytes;
        summary.open += 1;
        break;
      case RecommendationState.Applied:
        summary.appliedBytes += bytes;
        break;
    }
    if (sharePercent > 0) {
      const pooled = signals.get(rec.spec.signal) ?? { bytes: 0, share: 0 };
      pooled.bytes += bytes;
      pooled.share += sharePercent;
      signals.set(rec.spec.signal, pooled);
    }
  }
  for (const pooled of signals.values()) {
    summary.totalBytes += (pooled.bytes / pooled.share) * 100;
  }
  return summary;
}

/**
 * The volume that the cards and the bar use as 100%: the estimated total, or the proposed and
 * applied volume together when that is larger.
 */
export function volumeBytes(summary: Summary): number {
  return Math.max(summary.totalBytes, summary.appliedBytes + summary.proposedBytes);
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];

/**
 * Formats a number of bytes with decimal (SI) units: one decimal below 10, whole numbers
 * otherwise, for example "49 GB" or "1.5 GB".
 */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) {
    return '0 B';
  }
  let value = n;
  let unit = 0;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  let rounded = unit > 0 && value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  if (rounded >= 1000 && unit < BYTE_UNITS.length - 1) {
    unit += 1;
    rounded = Math.round(rounded / 100) / 10;
  }
  return `${rounded} ${BYTE_UNITS[unit]}`;
}

/** part as a percentage of total, rounded to an integer and clamped to 0..100; 0 when total is 0. */
export function percent(part: number, total: number): number {
  if (!total || total <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((part / total) * 100)));
}

/** Formats a count for the given locale, for example 50,000. */
export function formatCount(n: number, locale?: string): string {
  return new Intl.NumberFormat(locale).format(n);
}

/** Splits the total volume into the parts dropped by policies, proposed, and kept. */
export function volumeSegments(summary: Summary): VolumeSegments {
  const total = volumeBytes(summary);
  if (total <= 0) {
    return { dropped: 0, proposed: 0, kept: 100 };
  }
  const dropped = percent(summary.appliedBytes, total);
  const proposed = Math.min(percent(summary.proposedBytes, total), 100 - dropped);
  return { dropped, proposed, kept: 100 - dropped - proposed };
}

/** The recommendations ordered by estimated monthly volume, largest first. */
export function rankRecommendations(recs: TelemetryRecommendation[]): TelemetryRecommendation[] {
  return [...recs].sort(
    (a, b) =>
      (b.spec.evidence.estimatedBytesPerMonth || 0) -
        (a.spec.evidence.estimatedBytesPerMonth || 0) || a.spec.title.localeCompare(b.spec.title),
  );
}

/** The distinct windows and sample percentages that the recommendations' evidence comes from. */
export function evidenceBases(recs: TelemetryRecommendation[]): EvidenceBasis[] {
  const seen = new Map<string, EvidenceBasis>();
  for (const rec of recs) {
    const { window, samplePercent } = rec.spec.evidence;
    seen.set(`${window}/${samplePercent}`, { window, samplePercent });
  }
  return [...seen.values()].sort(
    (a, b) => a.window.localeCompare(b.window) || a.samplePercent - b.samplePercent,
  );
}

/** The windows and sample percentages of the findings that each number of summarize sums. */
export function summaryBases(recs: TelemetryRecommendation[]): SummaryBases {
  return {
    volume: evidenceBases(recs.filter((rec) => !isStale(rec))),
    proposed: evidenceBases(recs.filter((rec) => stateOf(rec) === RecommendationState.Proposed)),
    applied: evidenceBases(recs.filter((rec) => stateOf(rec) === RecommendationState.Applied)),
  };
}

/**
 * The key of a collector, <namespace>/<name>: collector names are only unique within a
 * namespace.
 */
export function collectorKey(namespace: string, collector: string): string {
  return `${namespace}/${collector}`;
}

/** The key of the collector that a recommendation is for. */
export function recommendationCollectorKey(rec: TelemetryRecommendation): string {
  return collectorKey(rec.metadata?.namespace ?? '', rec.spec.collectorRef);
}

/** Orders recommendations by namespace, then collector, then name. */
export function byNamespaceAndCollector(
  a: TelemetryRecommendation,
  b: TelemetryRecommendation,
): number {
  return (
    (a.metadata?.namespace ?? '').localeCompare(b.metadata?.namespace ?? '') ||
    a.spec.collectorRef.localeCompare(b.spec.collectorRef) ||
    (a.metadata?.name ?? '').localeCompare(b.metadata?.name ?? '')
  );
}

/** Groups recommendations by namespace and collector, the most to save first. */
export function groupByCollector(recs: TelemetryRecommendation[]): CollectorGroup[] {
  const groups = new Map<string, TelemetryRecommendation[]>();
  for (const rec of recs) {
    const key = recommendationCollectorKey(rec);
    groups.set(key, [...(groups.get(key) ?? []), rec]);
  }
  return [...groups.values()]
    .map((items) => ({
      namespace: items[0].metadata?.namespace ?? '',
      collector: items[0].spec.collectorRef,
      recommendations: items,
      summary: summarize(items),
    }))
    .sort(
      (a, b) =>
        b.summary.proposedBytes - a.summary.proposedBytes ||
        a.namespace.localeCompare(b.namespace) ||
        a.collector.localeCompare(b.collector),
    );
}

/** The summary of each collector's recommendations, keyed by <namespace>/<collector>. */
export function byCollector(recs: TelemetryRecommendation[]): Record<string, Summary> {
  return Object.fromEntries(
    groupByCollector(recs).map((group) => [
      collectorKey(group.namespace, group.collector),
      group.summary,
    ]),
  );
}

/**
 * The findings, by fingerprint, that are on two or more collectors in any namespaces, the most
 * volume first. The title comes from the first recommendation by namespace and then collector.
 */
export function sharedFindings(recs: TelemetryRecommendation[]): SharedFinding[] {
  const groups = new Map<string, { title: string; collectors: Set<string>; bytes: number }>();
  for (const rec of [...recs].sort(byNamespaceAndCollector)) {
    const { fingerprint, title, evidence } = rec.spec;
    const group = groups.get(fingerprint) ?? { title, collectors: new Set<string>(), bytes: 0 };
    group.collectors.add(recommendationCollectorKey(rec));
    group.bytes += evidence.estimatedBytesPerMonth || 0;
    groups.set(fingerprint, group);
  }
  return [...groups]
    .filter(([, group]) => group.collectors.size >= 2)
    .map(([fingerprint, group]) => ({
      fingerprint,
      title: group.title,
      collectors: [...group.collectors].sort(),
      bytes: group.bytes,
    }))
    .sort((a, b) => b.bytes - a.bytes || a.fingerprint.localeCompare(b.fingerprint));
}

/**
 * sharedFindings, with each chained fingerprint counted once: its bytes sum only the
 * recommendations on its first collectors, because its downstream copies describe the same
 * records. The findings are ordered as in sharedFindings, by these bytes.
 *
 * Build chains with findingChains from the same non-Stale recs that are passed here: findingChains
 * leaves Stale recommendations out and sharedFindings does not, so chains built from other recs
 * would give a finding the bytes of first collectors that recs do not count.
 */
export function sharedFindingsCountedOnce(
  recs: TelemetryRecommendation[],
  chains: FindingChain[],
): SharedFinding[] {
  const firstBytes = new Map(
    chains.map((chain) => [
      chain.fingerprint,
      chain.first.reduce((sum, rec) => sum + (rec.spec.evidence.estimatedBytesPerMonth || 0), 0),
    ]),
  );
  return sharedFindings(recs)
    .map((finding) => ({ ...finding, bytes: firstBytes.get(finding.fingerprint) ?? finding.bytes }))
    .sort((a, b) => b.bytes - a.bytes || a.fingerprint.localeCompare(b.fingerprint));
}

/**
 * The number of distinct TelemetryPolicies that applied the recommendations, from their
 * status.appliedBy.
 */
export function appliedPolicyCount(recs: TelemetryRecommendation[]): number {
  return new Set(recs.map((rec) => rec.status?.appliedBy).filter(Boolean)).size;
}
