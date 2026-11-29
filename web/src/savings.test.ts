import { TelemetryRecommendation } from './model';
import { formatBytes, percent, rankRecommendations, summarize, volumeSegments } from './savings';

const GB = 1e9;

function rec(
  name: string,
  state: string | undefined,
  bytes: number,
  share: number,
): TelemetryRecommendation {
  return {
    apiVersion: 'opentelemetry.io/v1alpha1',
    kind: 'TelemetryRecommendation',
    metadata: { name, namespace: 'observability' },
    spec: {
      collectorRef: 'gw',
      signal: 'logs',
      title: name,
      risk: 'Low',
      fingerprint: name,
      evidence: {
        sharePercent: share,
        estimatedBytesPerMonth: bytes,
        recordsSampled: 50000,
        window: '6h',
        samplePercent: 1,
      },
      policy: { id: name, name, log: { match: [{ logField: 'body', contains: 'probe' }] } },
      manifest: '',
      renderedConfig: '',
      replay: {
        recordsIn: 0,
        recordsDropped: 0,
        recordsKept: 0,
        protectedDropped: 0,
        orphanedSpans: 0,
        engineVersion: 'test',
      },
    },
    status: state ? { state } : undefined,
  };
}

describe('summarize', () => {
  it('sums proposed and applied volume and counts open findings', () => {
    const summary = summarize([
      rec('probes', 'Proposed', 49 * GB, 12),
      rec('health', 'Proposed', 37 * GB, 9),
      rec('scrapes', 'Applied', 29 * GB, 7),
    ]);

    expect(summary.proposedBytes).toBe(86 * GB);
    expect(summary.appliedBytes).toBe(29 * GB);
    expect(summary.open).toBe(2);
    expect(formatBytes(summary.proposedBytes)).toBe('86 GB');
    expect(formatBytes(summary.appliedBytes)).toBe('29 GB');
  });

  it('derives the total from the largest bytes-to-share ratio', () => {
    const summary = summarize([
      rec('probes', 'Proposed', 49 * GB, 12),
      rec('health', 'Proposed', 37 * GB, 9),
      rec('scrapes', 'Applied', 29 * GB, 7),
    ]);

    expect(summary.totalBytes).toBeCloseTo(((29 * GB) / 7) * 100);
  });

  it('ignores findings with a zero share when deriving the total', () => {
    const summary = summarize([rec('none', 'Proposed', 5 * GB, 0)]);

    expect(summary.totalBytes).toBe(0);
    expect(summary.proposedBytes).toBe(5 * GB);
  });

  it('leaves stale findings out of the savings and open count', () => {
    const summary = summarize([rec('old', 'Stale', 10 * GB, 2)]);

    expect(summary.proposedBytes).toBe(0);
    expect(summary.appliedBytes).toBe(0);
    expect(summary.open).toBe(0);
  });

  it('treats a finding without a state yet as proposed', () => {
    const summary = summarize([rec('new', undefined, 10 * GB, 2)]);

    expect(summary.proposedBytes).toBe(10 * GB);
    expect(summary.open).toBe(1);
  });

  it('returns zeros for no findings', () => {
    expect(summarize([])).toEqual({ totalBytes: 0, proposedBytes: 0, appliedBytes: 0, open: 0 });
  });
});

describe('percent', () => {
  it('is 0 when the total is 0', () => {
    expect(percent(0, 0)).toBe(0);
    expect(percent(5, 0)).toBe(0);
  });

  it('rounds to an integer', () => {
    expect(percent(86, 414)).toBe(21);
    expect(percent(1, 3)).toBe(33);
  });
});

describe('formatBytes', () => {
  it('uses decimal units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(49 * GB)).toBe('49 GB');
    expect(formatBytes(412 * GB)).toBe('412 GB');
    expect(formatBytes(1.5 * GB)).toBe('1.5 GB');
    expect(formatBytes(2.34e12)).toBe('2.3 TB');
    expect(formatBytes(12.6e6)).toBe('13 MB');
  });
});

describe('rankRecommendations', () => {
  it('orders findings by estimated volume, largest first', () => {
    const ranked = rankRecommendations([
      rec('small', 'Proposed', 1 * GB, 1),
      rec('large', 'Applied', 49 * GB, 12),
      rec('middle', 'Proposed', 9 * GB, 3),
    ]);

    expect(ranked.map((r) => r.metadata?.name)).toEqual(['large', 'middle', 'small']);
  });
});

describe('volumeSegments', () => {
  it('splits the total into dropped, proposed and kept percentages', () => {
    expect(
      volumeSegments({ totalBytes: 400, proposedBytes: 100, appliedBytes: 40, open: 2 }),
    ).toEqual({ dropped: 10, proposed: 25, kept: 65 });
  });

  it('is all kept when there is no volume', () => {
    expect(volumeSegments({ totalBytes: 0, proposedBytes: 0, appliedBytes: 0, open: 0 })).toEqual({
      dropped: 0,
      proposed: 0,
      kept: 100,
    });
  });
});
