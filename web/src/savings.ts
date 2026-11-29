// Pure functions that turn TelemetryRecommendations into the numbers the pages show.
import {
  RecommendationState,
  TelemetryPolicy,
  TelemetryRecommendation,
  RecEvidence,
} from './model';

export type Summary = {
  totalBytes: number;
  proposedBytes: number;
  appliedBytes: number;
  open: number;
};

/** The window and sample percentage that an estimate comes from. */
export type EvidenceBasis = Pick<RecEvidence, 'window' | 'samplePercent'>;

/** Percentages of the total volume, which add up to 100. */
export type VolumeSegments = { dropped: number; proposed: number; kept: number };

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

/**
 * Summarizes the recommendations of a collector: the estimated monthly volume of the proposed and
 * of the applied findings, the number of open (proposed) findings, and the total monthly volume.
 * The total is derived from the largest estimatedBytesPerMonth / sharePercent × 100 among the
 * findings with a non-zero share.
 */
export function summarize(recs: TelemetryRecommendation[]): Summary {
  const summary: Summary = { totalBytes: 0, proposedBytes: 0, appliedBytes: 0, open: 0 };
  for (const rec of recs) {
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
      summary.totalBytes = Math.max(summary.totalBytes, (bytes / sharePercent) * 100);
    }
  }
  return summary;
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

/** part as a percentage of total, rounded to an integer; 0 when total is 0. */
export function percent(part: number, total: number): number {
  if (!total || total <= 0) {
    return 0;
  }
  return Math.round((part / total) * 100);
}

/** Formats a count for the given locale, for example 50,000. */
export function formatCount(n: number, locale?: string): string {
  return new Intl.NumberFormat(locale).format(n);
}

/** Splits the total volume into the parts dropped by policies, proposed, and kept. */
export function volumeSegments(summary: Summary): VolumeSegments {
  const total = Math.max(summary.totalBytes, summary.appliedBytes + summary.proposedBytes);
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

/** Groups recommendations by namespace and collector, the most to save first. */
export function groupByCollector(recs: TelemetryRecommendation[]): CollectorGroup[] {
  const groups = new Map<string, TelemetryRecommendation[]>();
  for (const rec of recs) {
    const key = `${rec.metadata?.namespace ?? ''}/${rec.spec.collectorRef}`;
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

/** The policies in the namespace that are applied to the collector. */
export function policiesFor(
  policies: TelemetryPolicy[],
  namespace: string,
  collector: string,
): TelemetryPolicy[] {
  return policies.filter(
    (p) => p.metadata?.namespace === namespace && (p.status?.appliedTo ?? []).includes(collector),
  );
}
