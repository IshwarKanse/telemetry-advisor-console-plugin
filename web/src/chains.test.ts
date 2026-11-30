import { findingChains, upstreamFirsts, upstreamSavings } from './chains';
import {
  OpenTelemetryCollector,
  RecommendationState,
  Signal,
  TelemetryRecommendation,
} from './model';
import { sharedFindings, sharedFindingsCountedOnce } from './savings';
import { collectorResource, GB, recommendation } from './test-fixtures';
import { buildTopology, Topology } from './topology';

const NS = 'observability';
const AGENT_SHOP = 'otel-agent-shop';
const AGENT_PAYMENTS = 'otel-agent-payments';
const GATEWAY = 'otel-gateway';

/** The recommendation of a fingerprint on a collector in observability. */
function rec(
  collector: string,
  fingerprint: string,
  bytes: number,
  state?: string,
  signal: Signal = 'logs',
): TelemetryRecommendation {
  return recommendation({ collector, fingerprint, bytes, state, signal });
}

/** Both agents export to the gateway. */
const pipeline = buildTopology(
  [
    collectorResource(NS, AGENT_SHOP, GATEWAY),
    collectorResource(NS, AGENT_PAYMENTS, GATEWAY),
    collectorResource(NS, GATEWAY),
  ],
  [],
);

/** The topology when the user cannot list collectors. */
const EMPTY: Topology = { nodes: [], edges: [], hasCycle: false };

/** A collector that sends only its traces to the gateway, and its logs to a debug exporter. */
function tracesOnlyAgent(name: string): OpenTelemetryCollector {
  return {
    apiVersion: 'opentelemetry.io/v1beta1',
    kind: 'OpenTelemetryCollector',
    metadata: { name, namespace: NS },
    spec: {
      config: {
        exporters: { otlp: { endpoint: `${GATEWAY}-collector:4317` }, debug: null },
        service: {
          pipelines: {
            logs: { exporters: ['debug'] },
            traces: { exporters: ['otlp'] },
          },
        },
      },
    },
  };
}

describe('with fp1 on an agent and on the gateway it exports to', () => {
  const agentRec = rec(AGENT_SHOP, 'fp1', 2 * GB);
  const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB);
  const recs = [gatewayRec, agentRec];
  const chains = findingChains(recs, pipeline);

  it('makes one chain with the agent first and the gateway as its copy', () => {
    expect(chains).toEqual([{ fingerprint: 'fp1', first: [agentRec], copies: [gatewayRec] }]);
  });

  it("gives the gateway's copy the agent's recommendation, and the agent's none", () => {
    expect(upstreamFirsts(gatewayRec, chains, pipeline)).toEqual([agentRec]);
    expect(upstreamFirsts(agentRec, chains, pipeline)).toEqual([]);
  });

  it('finds the copy by namespace and name, not by object', () => {
    expect(upstreamFirsts({ ...gatewayRec }, chains, pipeline)).toEqual([agentRec]);
  });

  it('counts the shared finding once, at the agent', () => {
    expect(sharedFindings(recs)[0].bytes).toBe(5 * GB);
    expect(sharedFindingsCountedOnce(recs, chains)).toEqual([
      {
        fingerprint: 'fp1',
        title: 'Readiness probe access logs',
        collectors: ['observability/otel-agent-shop', 'observability/otel-gateway'],
        bytes: 2 * GB,
      },
    ]);
  });
});

describe('findingChains', () => {
  it('makes no chain for a fingerprint on two agents that feed the gateway but not on the gateway', () => {
    const recs = [rec(AGENT_SHOP, 'fp1', 2 * GB), rec(AGENT_PAYMENTS, 'fp1', 2 * GB)];

    const chains = findingChains(recs, pipeline);

    expect(chains).toEqual([]);
    expect(sharedFindingsCountedOnce(recs, chains)).toEqual(sharedFindings(recs));
  });

  it("makes no chain when the gateway's copy is Stale", () => {
    const agentRec = rec(AGENT_SHOP, 'fp1', 2 * GB);
    const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB, RecommendationState.Stale);

    const chains = findingChains([agentRec, gatewayRec], pipeline);

    expect(chains).toEqual([]);
    expect(upstreamFirsts(gatewayRec, chains, pipeline)).toEqual([]);
  });

  it('keeps an Applied recommendation on the first collector in the chain', () => {
    const agentRec = rec(AGENT_SHOP, 'fp1', 2 * GB, RecommendationState.Applied);
    const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB);

    expect(findingChains([agentRec, gatewayRec], pipeline)).toEqual([
      { fingerprint: 'fp1', first: [agentRec], copies: [gatewayRec] },
    ]);
  });

  it('puts the first of three collectors a → b → c first and the others in copies', () => {
    const topology = buildTopology(
      [
        collectorResource(NS, 'a', 'b'),
        collectorResource(NS, 'b', 'c'),
        collectorResource(NS, 'c'),
      ],
      [],
    );
    const [a, b, c] = ['a', 'b', 'c'].map((collector) => rec(collector, 'fp1', GB));

    const chains = findingChains([c, b, a], topology);

    expect(chains).toEqual([{ fingerprint: 'fp1', first: [a], copies: [b, c] }]);
    expect(upstreamFirsts(c, chains, topology)).toEqual([a]);
  });

  it('puts both agents first when both feed the gateway, ordered by collector', () => {
    const shopRec = rec(AGENT_SHOP, 'fp1', 2 * GB);
    const paymentsRec = rec(AGENT_PAYMENTS, 'fp1', 1 * GB);
    const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB);
    const recs = [shopRec, gatewayRec, paymentsRec];

    const chains = findingChains(recs, pipeline);

    expect(chains).toEqual([
      { fingerprint: 'fp1', first: [paymentsRec, shopRec], copies: [gatewayRec] },
    ]);
    expect(upstreamFirsts(gatewayRec, chains, pipeline)).toEqual([paymentsRec, shopRec]);
    expect(sharedFindingsCountedOnce(recs, chains)[0].bytes).toBe(3 * GB);
  });

  it('orders the chains by fingerprint', () => {
    const recs = [
      rec(GATEWAY, 'fp2', GB),
      rec(AGENT_SHOP, 'fp2', GB),
      rec(GATEWAY, 'fp1', GB),
      rec(AGENT_SHOP, 'fp1', GB),
    ];

    expect(findingChains(recs, pipeline).map((chain) => chain.fingerprint)).toEqual(['fp1', 'fp2']);
  });

  it('ignores the back edge of a cycle a → b → a, so a stays first', () => {
    const topology = buildTopology(
      [collectorResource(NS, 'a', 'b'), collectorResource(NS, 'b', 'a')],
      [],
    );
    const [a, b] = ['a', 'b'].map((collector) => rec(collector, 'fp1', GB));

    expect(findingChains([b, a], topology)).toEqual([
      { fingerprint: 'fp1', first: [a], copies: [b] },
    ]);
  });

  it('returns no chain for an empty topology, so nothing changes in the shared findings', () => {
    const recs = [rec(AGENT_SHOP, 'fp1', 2 * GB), rec(GATEWAY, 'fp1', 3 * GB)];

    const chains = findingChains(recs, EMPTY);

    expect(chains).toEqual([]);
    expect(sharedFindings(recs)).toHaveLength(1);
    expect(sharedFindingsCountedOnce(recs, chains)).toEqual(sharedFindings(recs));
  });
});

describe('upstreamFirsts', () => {
  it('gives each copy only the first collector upstream of it with a1 → g1 and a2 → g2', () => {
    const topology = buildTopology(
      [
        collectorResource(NS, 'a1', 'g1'),
        collectorResource(NS, 'a2', 'g2'),
        collectorResource(NS, 'g1'),
        collectorResource(NS, 'g2'),
      ],
      [],
    );
    const a1Rec = rec('a1', 'fp1', 1 * GB);
    const a2Rec = rec('a2', 'fp1', 2 * GB);
    const g1Rec = rec('g1', 'fp1', 4 * GB);
    const g2Rec = rec('g2', 'fp1', 8 * GB);
    const recs = [a1Rec, a2Rec, g1Rec, g2Rec];

    const chains = findingChains(recs, topology);

    expect(chains).toEqual([{ fingerprint: 'fp1', first: [a1Rec, a2Rec], copies: [g1Rec, g2Rec] }]);
    expect(upstreamFirsts(g1Rec, chains, topology)).toEqual([a1Rec]);
    expect(upstreamFirsts(g2Rec, chains, topology)).toEqual([a2Rec]);
    expect(sharedFindingsCountedOnce(recs, chains)[0].bytes).toBe(3 * GB);
  });

  it("gives a copy only the first collectors that forward the finding's signal to it", () => {
    // Both agents feed the gateway, but otel-agent-payments sends it only traces.
    const topology = buildTopology(
      [
        collectorResource(NS, AGENT_SHOP, GATEWAY),
        tracesOnlyAgent(AGENT_PAYMENTS),
        collectorResource(NS, GATEWAY),
      ],
      [],
    );
    const shopRec = rec(AGENT_SHOP, 'fp1', 2 * GB);
    const paymentsRec = rec(AGENT_PAYMENTS, 'fp1', 1 * GB);
    const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB);

    const chains = findingChains([shopRec, paymentsRec, gatewayRec], topology);

    expect(chains).toEqual([
      { fingerprint: 'fp1', first: [paymentsRec, shopRec], copies: [gatewayRec] },
    ]);
    expect(upstreamFirsts(gatewayRec, chains, topology)).toEqual([shopRec]);
  });
});

describe('with an agent that sends only traces to the gateway', () => {
  const topology = buildTopology([tracesOnlyAgent(AGENT_SHOP), collectorResource(NS, GATEWAY)], []);

  it('makes no chain of a logs fingerprint on both, so both are counted', () => {
    const recs = [rec(AGENT_SHOP, 'fp1', 2 * GB), rec(GATEWAY, 'fp1', 3 * GB)];

    const chains = findingChains(recs, topology);

    expect(chains).toEqual([]);
    expect(upstreamFirsts(recs[1], chains, topology)).toEqual([]);
    expect(sharedFindingsCountedOnce(recs, chains)).toEqual(sharedFindings(recs));
    expect(sharedFindingsCountedOnce(recs, chains)[0].bytes).toBe(5 * GB);
  });

  it('chains a traces fingerprint on both', () => {
    const agentRec = rec(AGENT_SHOP, 'fp1', 2 * GB, undefined, 'traces');
    const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB, undefined, 'traces');

    const chains = findingChains([agentRec, gatewayRec], topology);

    expect(chains).toEqual([{ fingerprint: 'fp1', first: [agentRec], copies: [gatewayRec] }]);
    expect(upstreamFirsts(gatewayRec, chains, topology)).toEqual([agentRec]);
  });
});

describe('sharedFindingsCountedOnce', () => {
  it('orders the shared findings by the bytes counted once', () => {
    // fp1 is 5 GB on the agent and the gateway but 2 GB once; fp2 is on two parallel agents.
    const recs = [
      rec(AGENT_SHOP, 'fp1', 2 * GB),
      rec(GATEWAY, 'fp1', 3 * GB),
      rec(AGENT_SHOP, 'fp2', 1.5 * GB),
      rec(AGENT_PAYMENTS, 'fp2', 1.5 * GB),
    ];
    const chains = findingChains(recs, pipeline);

    expect(sharedFindings(recs).map((finding) => finding.fingerprint)).toEqual(['fp1', 'fp2']);
    expect(
      sharedFindingsCountedOnce(recs, chains).map(({ fingerprint, bytes }) => ({
        fingerprint,
        bytes,
      })),
    ).toEqual([
      { fingerprint: 'fp2', bytes: 3 * GB },
      { fingerprint: 'fp1', bytes: 2 * GB },
    ]);
  });
});

describe('upstreamSavings', () => {
  const APPLIED = RecommendationState.Applied;

  /** The gateway's part of what could be saved that the first collectors drop or can drop. */
  function savings(...recs: TelemetryRecommendation[]) {
    const gateway = recs.filter((r) => r.spec.collectorRef === GATEWAY);
    const result = upstreamSavings(gateway, findingChains(recs, pipeline), pipeline);
    const names = (firsts: TelemetryRecommendation[]) => firsts.map((r) => r.spec.collectorRef);
    return {
      droppable: { bytes: result.droppable.bytes, firsts: names(result.droppable.firsts) },
      dropped: { bytes: result.dropped.bytes, firsts: names(result.dropped.firsts) },
    };
  }

  it('counts a proposed copy whose first collector is proposed as droppable upstream', () => {
    expect(
      savings(
        rec(AGENT_SHOP, 'fp1', 2 * GB),
        rec(GATEWAY, 'fp1', 3 * GB),
        rec(GATEWAY, 'fp9', 7 * GB),
      ),
    ).toEqual({
      droppable: { bytes: 3 * GB, firsts: [AGENT_SHOP] },
      dropped: { bytes: 0, firsts: [] },
    });
  });

  it('counts a proposed copy whose first collectors all applied it as dropped upstream', () => {
    expect(savings(rec(AGENT_SHOP, 'fp1', 2 * GB, APPLIED), rec(GATEWAY, 'fp1', 3 * GB))).toEqual({
      droppable: { bytes: 0, firsts: [] },
      dropped: { bytes: 3 * GB, firsts: [AGENT_SHOP] },
    });
  });

  it('counts a copy whose first collectors partly applied it once, as droppable by the others', () => {
    expect(
      savings(
        rec(AGENT_SHOP, 'fp1', 2 * GB),
        rec(AGENT_PAYMENTS, 'fp1', 4 * GB, APPLIED),
        rec(GATEWAY, 'fp1', 3 * GB),
      ),
    ).toEqual({
      droppable: { bytes: 3 * GB, firsts: [AGENT_SHOP] },
      dropped: { bytes: 0, firsts: [] },
    });
  });

  it('adds up the copies and names each first collector once', () => {
    expect(
      savings(
        rec(AGENT_SHOP, 'fp1', 2 * GB),
        rec(GATEWAY, 'fp1', 3 * GB),
        rec(AGENT_SHOP, 'fp3', 1 * GB),
        rec(GATEWAY, 'fp3', 5 * GB),
        rec(AGENT_PAYMENTS, 'fp2', 2 * GB, APPLIED),
        rec(GATEWAY, 'fp2', 4 * GB),
      ),
    ).toEqual({
      droppable: { bytes: 8 * GB, firsts: [AGENT_SHOP] },
      dropped: { bytes: 4 * GB, firsts: [AGENT_PAYMENTS] },
    });
  });

  it('leaves out a copy that is applied on its own collector', () => {
    expect(savings(rec(AGENT_SHOP, 'fp1', 2 * GB), rec(GATEWAY, 'fp1', 3 * GB, APPLIED))).toEqual({
      droppable: { bytes: 0, firsts: [] },
      dropped: { bytes: 0, firsts: [] },
    });
  });
});
