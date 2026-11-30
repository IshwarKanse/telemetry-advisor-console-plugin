import { findingChains, upstreamFirsts } from './chains';
import { RecommendationState, TelemetryRecommendation } from './model';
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
): TelemetryRecommendation {
  return recommendation({ collector, fingerprint, bytes, state });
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

describe('with fp1 on an agent and on the gateway it exports to', () => {
  const agentRec = rec(AGENT_SHOP, 'fp1', 2 * GB);
  const gatewayRec = rec(GATEWAY, 'fp1', 3 * GB);
  const recs = [gatewayRec, agentRec];
  const chains = findingChains(recs, pipeline);

  it('makes one chain with the agent first and the gateway as its copy', () => {
    expect(chains).toEqual([{ fingerprint: 'fp1', first: [agentRec], copies: [gatewayRec] }]);
  });

  it("gives the gateway's copy the agent's recommendation, and the agent's none", () => {
    expect(upstreamFirsts(gatewayRec, chains)).toEqual([agentRec]);
    expect(upstreamFirsts(agentRec, chains)).toEqual([]);
  });

  it('finds the copy by namespace and name, not by object', () => {
    expect(upstreamFirsts({ ...gatewayRec }, chains)).toEqual([agentRec]);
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
    expect(upstreamFirsts(gatewayRec, chains)).toEqual([]);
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
    expect(upstreamFirsts(c, chains)).toEqual([a]);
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
    expect(upstreamFirsts(gatewayRec, chains)).toEqual([paymentsRec, shopRec]);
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
