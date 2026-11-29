import { TelemetryRecommendation } from './model';
import {
  appliedPolicyCount,
  byCollector,
  formatBytes,
  percent,
  rankRecommendations,
  sharedFindings,
  summarize,
  summaryBases,
  volumeBytes,
  volumeSegments,
} from './savings';
import { recommendation } from './test-fixtures';

const GB = 1e9;

function rec(
  name: string,
  state: string | undefined,
  bytes: number,
  share: number,
  signal: 'logs' | 'traces' = 'logs',
): TelemetryRecommendation {
  return {
    apiVersion: 'opentelemetry.io/v1alpha1',
    kind: 'TelemetryRecommendation',
    metadata: { name, namespace: 'observability' },
    spec: {
      collectorRef: 'gw',
      signal,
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

  it('derives the total of a signal from the pooled bytes-to-share ratio', () => {
    const summary = summarize([
      rec('probes', 'Proposed', 49 * GB, 12),
      rec('health', 'Proposed', 37 * GB, 9),
      rec('scrapes', 'Applied', 29 * GB, 7),
    ]);

    // (49 + 37 + 29) GB / (12 + 9 + 7) % × 100
    expect(summary.totalBytes).toBeCloseTo(((115 * GB) / 28) * 100);
  });

  it('adds the totals of logs and traces on one collector', () => {
    const summary = summarize([
      rec('probes', 'Proposed', 40 * GB, 10, 'logs'),
      rec('health', 'Proposed', 30 * GB, 20, 'traces'),
    ]);

    // logs: 40 GB is 10% of 400 GB; traces: 30 GB is 20% of 150 GB
    expect(summary.totalBytes).toBeCloseTo(550 * GB);
  });

  it('does not let a finding rounded down to 1% inflate the total', () => {
    // The true total is 400 GB. 5.6 GB is 1.4%, which the advisor reports as 1%; taking the
    // largest ratio would give 560 GB.
    const summary = summarize([
      rec('probes', 'Proposed', 100 * GB, 25),
      rec('small', 'Proposed', 5.6 * GB, 1),
    ]);

    expect(summary.totalBytes).toBeLessThan(410 * GB);
    expect(summary.totalBytes).toBeGreaterThan(400 * GB);
    expect(formatBytes(summary.totalBytes)).toBe('406 GB');
  });

  it('never shows a percentage above 100', () => {
    // Shares that add up to more than 100% make the findings larger than the pooled total.
    const summary = summarize([
      rec('a', 'Proposed', 60 * GB, 60),
      rec('b', 'Applied', 60 * GB, 60),
    ]);
    const total = volumeBytes(summary);

    expect(total).toBe(120 * GB);
    expect(percent(summary.proposedBytes, total)).toBeLessThanOrEqual(100);
    expect(percent(summary.appliedBytes, total)).toBeLessThanOrEqual(100);
    const segments = volumeSegments(summary);
    expect(segments.dropped + segments.proposed + segments.kept).toBe(100);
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
    expect(summary.totalBytes).toBe(0);
  });

  it('leaves stale findings out of the total volume', () => {
    const summary = summarize([
      rec('probes', 'Proposed', 40 * GB, 10),
      rec('scrapes', 'Applied', 20 * GB, 5),
      rec('old', 'Stale', 19 * GB, 1),
    ]);

    // 60 GB is 15% of 400 GB; the stale finding, no longer seen, does not count.
    expect(summary.totalBytes).toBeCloseTo(400 * GB);
    expect(volumeSegments(summary)).toEqual({ dropped: 5, proposed: 10, kept: 85 });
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

  it('is clamped to 0..100', () => {
    expect(percent(150, 100)).toBe(100);
    expect(percent(-5, 100)).toBe(0);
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

describe('summaryBases', () => {
  it('gives each number the windows and samples of the rows it sums', () => {
    const bases = summaryBases([
      recommendation({ fingerprint: 'p', window: '6h', samplePercent: 1 }),
      recommendation({ fingerprint: 'a', state: 'Applied', window: '12h', samplePercent: 1 }),
      recommendation({ fingerprint: 's', state: 'Stale', window: '22m', samplePercent: 20 }),
    ]);

    expect(bases).toEqual({
      volume: [
        { window: '12h', samplePercent: 1 },
        { window: '6h', samplePercent: 1 },
      ],
      proposed: [{ window: '6h', samplePercent: 1 }],
      applied: [{ window: '12h', samplePercent: 1 }],
    });
  });

  it('has no bases when every finding is stale', () => {
    expect(summaryBases([recommendation({ state: 'Stale' })])).toEqual({
      volume: [],
      proposed: [],
      applied: [],
    });
  });
});

describe('byCollector', () => {
  it('groups three recommendations on two collectors into two summaries', () => {
    const gwProbes = recommendation({
      collector: 'gw',
      fingerprint: 'aaa',
      bytes: 49 * GB,
      share: 12,
    });
    const gwScrapes = recommendation({
      collector: 'gw',
      fingerprint: 'bbb',
      bytes: 29 * GB,
      share: 7,
      state: 'Applied',
    });
    const agentProbes = recommendation({
      collector: 'agent',
      fingerprint: 'aaa',
      bytes: 20 * GB,
      share: 10,
    });

    const summaries = byCollector([gwProbes, agentProbes, gwScrapes]);

    expect(Object.keys(summaries).sort()).toEqual(['observability/agent', 'observability/gw']);
    expect(summaries['observability/gw']).toEqual(summarize([gwProbes, gwScrapes]));
    expect(summaries['observability/gw']).toMatchObject({
      proposedBytes: 49 * GB,
      appliedBytes: 29 * GB,
      open: 1,
    });
    expect(summaries['observability/agent']).toEqual(summarize([agentProbes]));
    expect(summaries['observability/agent']).toMatchObject({ proposedBytes: 20 * GB, open: 1 });
  });

  it('keeps collectors of the same name in different namespaces apart', () => {
    const summaries = byCollector([
      recommendation({ namespace: 'observability', collector: 'gw', bytes: 49 * GB }),
      recommendation({ namespace: 'payments', collector: 'gw', bytes: 20 * GB }),
    ]);

    expect(Object.keys(summaries).sort()).toEqual(['observability/gw', 'payments/gw']);
    expect(summaries['observability/gw'].proposedBytes).toBe(49 * GB);
    expect(summaries['payments/gw'].proposedBytes).toBe(20 * GB);
  });

  it('returns no summaries for no recommendations', () => {
    expect(byCollector([])).toEqual({});
  });
});

describe('sharedFindings', () => {
  it('returns one entry for a fingerprint on two collectors and none for one on a single collector', () => {
    const shared = sharedFindings([
      recommendation({
        collector: 'gw',
        fingerprint: 'aaa',
        title: 'Readiness probe access logs',
        bytes: 49 * GB,
      }),
      recommendation({
        collector: 'agent',
        fingerprint: 'aaa',
        title: 'Probe access logs',
        bytes: 20 * GB,
      }),
      recommendation({
        collector: 'gw',
        fingerprint: 'bbb',
        title: 'Scrape traces',
        bytes: 9 * GB,
      }),
    ]);

    expect(shared).toEqual([
      {
        fingerprint: 'aaa',
        // The first recommendation by namespace, then collector: observability/agent.
        title: 'Probe access logs',
        collectors: ['observability/agent', 'observability/gw'],
        bytes: 69 * GB,
      },
    ]);
  });

  it('groups a fingerprint across namespaces', () => {
    const shared = sharedFindings([
      recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa', title: 'B' }),
      recommendation({
        namespace: 'observability',
        collector: 'gw',
        fingerprint: 'aaa',
        title: 'A',
      }),
    ]);

    expect(shared).toHaveLength(1);
    expect(shared[0].collectors).toEqual(['observability/gw', 'payments/gw']);
    expect(shared[0].title).toBe('A');
  });

  it('counts collectors, not recommendations', () => {
    const shared = sharedFindings([
      recommendation({ name: 'one', collector: 'gw', fingerprint: 'aaa' }),
      recommendation({ name: 'two', collector: 'gw', fingerprint: 'aaa' }),
    ]);

    expect(shared).toEqual([]);
  });

  it('lists the findings with the most volume first', () => {
    const shared = sharedFindings([
      recommendation({ collector: 'gw', fingerprint: 'small', bytes: 1 * GB }),
      recommendation({ collector: 'agent', fingerprint: 'small', bytes: 1 * GB }),
      recommendation({ collector: 'gw', fingerprint: 'large', bytes: 40 * GB }),
      recommendation({ collector: 'agent', fingerprint: 'large', bytes: 30 * GB }),
    ]);

    expect(shared.map((f) => f.fingerprint)).toEqual(['large', 'small']);
  });
});

describe('appliedPolicyCount', () => {
  it('counts the distinct policies that applied the recommendations', () => {
    expect(
      appliedPolicyCount([
        recommendation({ fingerprint: 'a', state: 'Applied', appliedBy: 'advisor-a' }),
        recommendation({ fingerprint: 'b', state: 'Applied', appliedBy: 'advisor-a' }),
        recommendation({ fingerprint: 'c', state: 'Applied', appliedBy: 'drop-probes' }),
        recommendation({ fingerprint: 'd', state: 'Proposed' }),
      ]),
    ).toBe(2);
  });

  it('is 0 when nothing is applied', () => {
    expect(appliedPolicyCount([recommendation()])).toBe(0);
  });
});
