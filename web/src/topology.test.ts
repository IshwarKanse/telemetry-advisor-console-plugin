import { ClusterLogForwarder, OpenTelemetryCollector } from './model';
import {
  buildTopology,
  collectorForHost,
  endpointHost,
  isUpstream,
  layerOf,
  TopologyNode,
} from './topology';

type CollectorConfig = NonNullable<NonNullable<OpenTelemetryCollector['spec']>['config']>;
type ForwarderOutput = NonNullable<NonNullable<ClusterLogForwarder['spec']>['outputs']>[number];

const GATEWAY = 'observability/otel-gateway';
const AGENT_SHOP = 'observability/otel-agent-shop';
const AGENT_PAYMENTS = 'observability/otel-agent-payments';
const GATEWAY_ENDPOINT = 'otel-gateway-collector.observability.svc:4317';

function collector(
  namespace: string,
  name: string,
  config: CollectorConfig,
): OpenTelemetryCollector {
  return {
    apiVersion: 'opentelemetry.io/v1beta1',
    kind: 'OpenTelemetryCollector',
    metadata: { name, namespace },
    spec: { config },
  };
}

/** A collector that sends its logs and traces to the gateway through an otlp exporter. */
function agent(name: string): OpenTelemetryCollector {
  return collector('observability', name, {
    exporters: { otlp: { endpoint: GATEWAY_ENDPOINT } },
    service: {
      pipelines: {
        logs: { exporters: ['otlp'] },
        traces: { exporters: ['otlp'] },
      },
    },
  });
}

/** The gateway, which sends its logs and traces to a debug exporter (`debug:` parses to null). */
function gateway(): OpenTelemetryCollector {
  return collector('observability', 'otel-gateway', {
    exporters: { debug: null },
    service: {
      pipelines: {
        logs: { exporters: ['debug'] },
        traces: { exporters: ['debug'] },
      },
    },
  });
}

/** A collector in observability that sends its traces to collector target, or nowhere. */
function link(name: string, target?: string): OpenTelemetryCollector {
  if (!target) {
    return collector('observability', name, {});
  }
  return collector('observability', name, {
    exporters: { otlp: { endpoint: `${target}-collector:4317` } },
    service: { pipelines: { traces: { exporters: ['otlp'] } } },
  });
}

function forwarder(
  namespace: string,
  name: string,
  outputs: ForwarderOutput[],
): ClusterLogForwarder {
  return {
    apiVersion: 'observability.openshift.io/v1',
    kind: 'ClusterLogForwarder',
    metadata: { name, namespace },
    spec: { outputs },
  };
}

function loggingForwarder(): ClusterLogForwarder {
  return forwarder('openshift-logging', 'instance', [
    {
      name: 'gateway',
      type: 'otlp',
      otlp: { url: 'http://otel-gateway-collector.observability.svc:4318/v1/logs' },
    },
  ]);
}

function nodeKeys(nodes: TopologyNode[]): string[] {
  return nodes.map((node) => node.key);
}

describe('endpointHost', () => {
  it.each([
    'otel-gateway-collector.observability.svc:4317',
    'http://otel-gateway-collector.observability.svc:4318/v1/logs',
    'https://otel-gateway-collector.observability.svc',
    'dns:///otel-gateway-collector.observability.svc:4317',
  ])('takes the host of %s', (endpoint) => {
    expect(endpointHost(endpoint)).toBe('otel-gateway-collector.observability.svc');
  });

  it('returns undefined for an empty endpoint', () => {
    expect(endpointHost('')).toBeUndefined();
  });

  it('drops the user and password of the URL', () => {
    expect(endpointHost('http://user:pass@otel-gateway-collector.observability.svc:4318')).toBe(
      'otel-gateway-collector.observability.svc',
    );
  });

  it.each(['http://user:pa/ss@host:4318', 'http://user:pa?ss@host:4318', 'user:pa#ss@host:4318'])(
    'gives no host for %s, whose password has an unencoded /, ? or #',
    (endpoint) => {
      expect(endpointHost(endpoint)).toBeUndefined();
    },
  );
});

describe('collectorForHost', () => {
  const keys = new Set([GATEWAY, AGENT_SHOP]);

  it.each([
    ['otel-gateway-collector', 'observability'],
    ['otel-gateway-collector.observability', 'other'],
    ['otel-gateway-collector.observability.svc', 'other'],
    ['otel-gateway-collector.observability.svc.cluster.local', 'other'],
    ['otel-gateway-collector-headless.observability.svc', 'other'],
  ])('maps %s (default namespace %s) to the gateway', (host, defaultNamespace) => {
    expect(collectorForHost(host, defaultNamespace, keys)).toBe(GATEWAY);
  });

  it('reads a host without a namespace in the default namespace only', () => {
    expect(collectorForHost('otel-gateway-collector', 'other', keys)).toBeUndefined();
  });

  it.each(['10.0.0.5', 'tempo.example.com', 'otel-unknown-collector.observability.svc'])(
    'maps %s to no collector',
    (host) => {
      expect(collectorForHost(host, 'observability', keys)).toBeUndefined();
    },
  );
});

describe('buildTopology', () => {
  it('connects the agents to the gateway and the gateway to its debug exporter', () => {
    const topology = buildTopology(
      [agent('otel-agent-shop'), agent('otel-agent-payments'), gateway()],
      [],
    );

    expect(topology.edges).toEqual([
      { from: AGENT_PAYMENTS, to: GATEWAY, signals: ['logs', 'traces'] },
      { from: AGENT_SHOP, to: GATEWAY, signals: ['logs', 'traces'] },
      {
        from: GATEWAY,
        to: 'backend:observability/otel-gateway:debug',
        signals: ['logs', 'traces'],
      },
    ]);
    expect(topology.nodes).toEqual([
      {
        key: 'backend:observability/otel-gateway:debug',
        kind: 'backend',
        label: 'debug',
      },
      {
        key: AGENT_PAYMENTS,
        kind: 'collector',
        label: 'otel-agent-payments',
        namespace: 'observability',
        name: 'otel-agent-payments',
      },
      {
        key: AGENT_SHOP,
        kind: 'collector',
        label: 'otel-agent-shop',
        namespace: 'observability',
        name: 'otel-agent-shop',
      },
      {
        key: GATEWAY,
        kind: 'collector',
        label: 'otel-gateway',
        namespace: 'observability',
        name: 'otel-gateway',
      },
    ]);
    expect(topology.hasCycle).toBe(false);
  });

  it('makes no edge and no node for an exporter that no pipeline uses', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-agent-shop', {
          exporters: {
            otlp: { endpoint: GATEWAY_ENDPOINT },
            'otlphttp/tempo': { endpoint: 'https://tempo.example.com' },
          },
          service: { pipelines: { logs: { exporters: [] } } },
        }),
        gateway(),
      ],
      [],
    );

    expect(topology.edges.filter((edge) => edge.from === AGENT_SHOP)).toEqual([]);
    expect(nodeKeys(topology.nodes)).toEqual([
      'backend:observability/otel-gateway:debug',
      AGENT_SHOP,
      GATEWAY,
    ]);
  });

  it('makes a backend, never a collector edge, of a non-OTLP exporter or an external host', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-agent-shop', {
          exporters: {
            loki: {
              endpoint: 'http://otel-gateway-collector.observability.svc:3100/loki/api/v1/push',
            },
            otlphttp: { endpoint: 'https://tempo.example.com:4318' },
          },
          service: {
            pipelines: {
              logs: { exporters: ['loki'] },
              traces: { exporters: ['otlphttp'] },
            },
          },
        }),
        gateway(),
      ],
      [],
    );

    expect(topology.edges.filter((edge) => edge.from === AGENT_SHOP)).toEqual([
      { from: AGENT_SHOP, to: 'backend:observability/otel-agent-shop:loki', signals: ['logs'] },
      {
        from: AGENT_SHOP,
        to: 'backend:observability/otel-agent-shop:otlphttp',
        signals: ['traces'],
      },
    ]);
    expect(topology.nodes.filter((node) => node.kind === 'backend')).toEqual([
      {
        key: 'backend:observability/otel-agent-shop:loki',
        kind: 'backend',
        label: 'loki → otel-gateway-collector.observability.svc',
      },
      {
        key: 'backend:observability/otel-agent-shop:otlphttp',
        kind: 'backend',
        label: 'otlphttp → tempo.example.com',
      },
      { key: 'backend:observability/otel-gateway:debug', kind: 'backend', label: 'debug' },
    ]);
  });

  it('reads the type and the signal before the / of named exporters and pipelines', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-agent-shop', {
          exporters: {
            'otlp_grpc/gateway': { endpoint: 'otel-gateway-collector:4317' },
            'otlphttp/gateway': { endpoint: 'http://otel-gateway-collector:4318' },
          },
          service: {
            pipelines: {
              'logs/app': { exporters: ['otlphttp/gateway'] },
              'traces/app': { exporters: ['otlp_grpc/gateway'] },
              'traces/infra': { exporters: ['otlp_grpc/gateway'] },
            },
          },
        }),
        gateway(),
      ],
      [],
    );

    expect(topology.edges.filter((edge) => edge.from === AGENT_SHOP)).toEqual([
      { from: AGENT_SHOP, to: GATEWAY, signals: ['logs', 'traces'] },
    ]);
  });

  it('makes a backend with no host of an exporter whose endpoint is not a string', () => {
    // The config is free-form YAML, so `endpoint: 4317` parses to a number.
    const exporters = { otlp: { endpoint: 4317 } } as unknown as CollectorConfig['exporters'];
    const build = () =>
      buildTopology(
        [
          collector('observability', 'otel-agent-shop', {
            exporters,
            service: { pipelines: { traces: { exporters: ['otlp'] } } },
          }),
        ],
        [],
      );

    expect(build).not.toThrow();
    expect(build().nodes).toContainEqual({
      key: 'backend:observability/otel-agent-shop:otlp',
      kind: 'backend',
      label: 'otlp',
    });
    expect(build().edges).toEqual([
      {
        from: AGENT_SHOP,
        to: 'backend:observability/otel-agent-shop:otlp',
        signals: ['traces'],
      },
    ]);
  });

  it('never puts the user and password of an endpoint URL in a label', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-agent-shop', {
          exporters: { otlphttp: { endpoint: 'https://user:pass@tempo.example.com:4318' } },
          service: { pipelines: { traces: { exporters: ['otlphttp'] } } },
        }),
      ],
      [],
    );

    expect(topology.nodes).toContainEqual({
      key: 'backend:observability/otel-agent-shop:otlphttp',
      kind: 'backend',
      label: 'otlphttp → tempo.example.com',
    });
    expect(JSON.stringify(topology)).not.toContain('user:pass');
  });

  it('gives no host, so no label shows the password, when a password has an unencoded /', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-agent-shop', {
          exporters: { otlphttp: { endpoint: 'http://user:pa/ss@host:4318' } },
          service: { pipelines: { traces: { exporters: ['otlphttp'] } } },
        }),
      ],
      [],
    );

    expect(topology.nodes).toContainEqual({
      key: 'backend:observability/otel-agent-shop:otlphttp',
      kind: 'backend',
      label: 'otlphttp',
    });
    expect(topology.nodes.filter((node) => node.label.includes('user'))).toEqual([]);
  });

  it('skips a connector named in a pipeline exporters list', () => {
    const topology = buildTopology(
      [
        collector('observability', 'otel-gateway', {
          exporters: { debug: null },
          service: {
            pipelines: {
              traces: { exporters: ['spanmetrics', 'debug'] },
              metrics: { exporters: ['debug'] },
            },
          },
        }),
      ],
      [],
    );

    expect(topology.edges).toEqual([
      {
        from: GATEWAY,
        to: 'backend:observability/otel-gateway:debug',
        signals: ['metrics', 'traces'],
      },
    ]);
    expect(nodeKeys(topology.nodes)).toEqual(['backend:observability/otel-gateway:debug', GATEWAY]);
  });

  it('makes a source of a ClusterLogForwarder otlp output to a collector', () => {
    const topology = buildTopology([gateway()], [loggingForwarder()]);

    expect(topology.nodes).toContainEqual({
      key: 'source:openshift-logging/instance',
      kind: 'source',
      label: 'OpenShift Logging (instance)',
    });
    expect(topology.edges).toContainEqual({
      from: 'source:openshift-logging/instance',
      to: GATEWAY,
      signals: ['logs'],
    });
  });

  it('makes nothing of a lokiStack output or an otlp output to another host', () => {
    const topology = buildTopology(
      [gateway()],
      [
        forwarder('openshift-logging', 'instance', [
          { name: 'default-lokistack', type: 'lokiStack' },
          { name: 'external', type: 'otlp', otlp: { url: 'https://tempo.example.com/v1/logs' } },
        ]),
      ],
    );

    expect(nodeKeys(topology.nodes)).toEqual(['backend:observability/otel-gateway:debug', GATEWAY]);
    expect(topology.edges.filter((edge) => edge.to === GATEWAY)).toEqual([]);
  });

  it('makes no source of an otlp output whose url is not a string', () => {
    // The forwarder is read from the cluster as is, so a url may be of any type.
    const output = {
      name: 'gateway',
      type: 'otlp',
      otlp: { url: 4318 },
    } as unknown as ForwarderOutput;
    const build = () =>
      buildTopology([gateway()], [forwarder('openshift-logging', 'instance', [output])]);

    expect(build).not.toThrow();
    expect(nodeKeys(build().nodes)).toEqual(['backend:observability/otel-gateway:debug', GATEWAY]);
  });

  describe('with a cycle a → b → a', () => {
    const A = 'observability/a';
    const B = 'observability/b';

    const topology = buildTopology([link('a', 'b'), link('b', 'a')], []);

    it('reports the cycle and marks the edge that closes it as a back edge', () => {
      expect(topology.hasCycle).toBe(true);
      expect(topology.edges.filter((edge) => edge.back)).toEqual([
        { from: B, to: A, signals: ['traces'], back: true },
      ]);
    });

    it('gives finite layers', () => {
      expect(layerOf(topology)).toEqual(
        new Map([
          [A, 0],
          [B, 1],
        ]),
      );
    });

    it('ignores the back edge when it looks upstream', () => {
      expect(isUpstream(topology, A, B)).toBe(true);
      expect(isUpstream(topology, B, A)).toBe(false);
    });
  });
});

describe('layerOf', () => {
  it('puts the entry points in layer 0 and each node one layer after its longest path', () => {
    const topology = buildTopology(
      [agent('otel-agent-shop'), agent('otel-agent-payments'), gateway()],
      [loggingForwarder()],
    );

    expect(layerOf(topology)).toEqual(
      new Map([
        ['backend:observability/otel-gateway:debug', 2],
        [AGENT_PAYMENTS, 0],
        [AGENT_SHOP, 0],
        [GATEWAY, 1],
        ['source:openshift-logging/instance', 0],
      ]),
    );
  });

  it('places a node by its longest path: c is after b when a → c and a → b → c', () => {
    const topology = buildTopology(
      [
        collector('observability', 'a', {
          exporters: {
            'otlp/b': { endpoint: 'b-collector:4317' },
            'otlp/c': { endpoint: 'c-collector:4317' },
          },
          service: { pipelines: { traces: { exporters: ['otlp/b', 'otlp/c'] } } },
        }),
        link('b', 'c'),
        link('c'),
      ],
      [],
    );

    expect(topology.edges.map(({ from, to }) => [from, to])).toEqual([
      ['observability/a', 'observability/b'],
      ['observability/a', 'observability/c'],
      ['observability/b', 'observability/c'],
    ]);
    expect(layerOf(topology)).toEqual(
      new Map([
        ['observability/a', 0],
        ['observability/b', 1],
        ['observability/c', 2],
      ]),
    );
  });
});

describe('isUpstream', () => {
  const C = 'observability/c';

  const topology = buildTopology([link('a', 'b'), link('b', 'c'), link('c')], []);

  it('follows a path of one or more edges downstream', () => {
    expect(isUpstream(topology, 'observability/a', 'observability/b')).toBe(true);
    expect(isUpstream(topology, 'observability/a', C)).toBe(true);
  });

  it('is false against the direction of the edges and from a node to itself', () => {
    expect(isUpstream(topology, C, 'observability/a')).toBe(false);
    expect(isUpstream(topology, 'observability/a', 'observability/a')).toBe(false);
  });

  it('follows only the edges that carry the signal when one is given', () => {
    // a sends logs and traces to b; b sends only traces to c.
    const mixed = buildTopology(
      [
        collector('observability', 'a', {
          exporters: { otlp: { endpoint: 'b-collector:4317' } },
          service: {
            pipelines: { logs: { exporters: ['otlp'] }, traces: { exporters: ['otlp'] } },
          },
        }),
        link('b', 'c'),
        link('c'),
      ],
      [],
    );

    expect(isUpstream(mixed, 'observability/a', 'observability/b', 'logs')).toBe(true);
    expect(isUpstream(mixed, 'observability/a', C, 'traces')).toBe(true);
    expect(isUpstream(mixed, 'observability/a', C, 'logs')).toBe(false);
    expect(isUpstream(mixed, 'observability/b', C, 'logs')).toBe(false);
    expect(isUpstream(mixed, 'observability/a', C)).toBe(true);
  });
});
