/**
 * @jest-environment jsdom
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ClusterLogForwarder, OpenTelemetryCollector } from '../model';
import { GB, collectorResource } from '../test-fixtures';
import { buildTopology, Topology } from '../topology';
import { hasCollectorEdge, isForbidden, PipelineStrip } from './PipelineStrip';

const NS = 'observability';
const SHOP = 'observability/otel-agent-shop';
const GATEWAY = 'observability/otel-gateway';

/** OpenShift Logging, sending its logs to the gateway. */
const logging: ClusterLogForwarder = {
  apiVersion: 'observability.openshift.io/v1',
  kind: 'ClusterLogForwarder',
  metadata: { name: 'instance', namespace: 'openshift-logging' },
  spec: {
    outputs: [
      {
        name: 'gateway',
        type: 'otlp',
        otlp: { url: 'http://otel-gateway-collector.observability.svc:4318/v1/logs' },
      },
    ],
  },
};

/** Two agents and OpenShift Logging feed the gateway, which sends to a debug exporter. */
function pipeline(...more: OpenTelemetryCollector[]): Topology {
  return buildTopology(
    [
      collectorResource(NS, 'otel-agent-shop', 'otel-gateway'),
      collectorResource(NS, 'otel-agent-payments', 'otel-gateway'),
      collectorResource(NS, 'otel-gateway'),
      ...more,
    ],
    [logging],
  );
}

const summaries = {
  [SHOP]: { totalBytes: 20 * GB, proposedBytes: 2 * GB, appliedBytes: 0, open: 3 },
  [GATEWAY]: { totalBytes: 49 * GB, proposedBytes: 12 * GB, appliedBytes: 1 * GB, open: 4 },
};
const policies = { [SHOP]: 0, [GATEWAY]: 2 };

function renderStrip(topology: Topology, focus?: string) {
  return render(
    <MemoryRouter>
      <PipelineStrip topology={topology} summaries={summaries} policies={policies} focus={focus} />
    </MemoryRouter>,
  );
}

/** The labels of the boxes of each column, left to right. */
function columns(): string[][] {
  return within(screen.getByRole('figure', { name: 'Pipeline' }))
    .getAllByRole('list')
    .map((column) =>
      within(column)
        .getAllByRole('listitem')
        .map((box) => box.getAttribute('aria-label') ?? ''),
    );
}

describe('PipelineStrip', () => {
  it('draws the source and the agents, then the gateway, then its backend', () => {
    renderStrip(pipeline());

    expect(columns()).toEqual([
      ['OpenShift Logging (instance)', 'otel-agent-payments', 'otel-agent-shop'],
      ['otel-gateway'],
      ['debug'],
    ]);
  });

  it("links each collector's box to its page", () => {
    renderStrip(pipeline());

    const links = within(screen.getByRole('figure', { name: 'Pipeline' })).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/observe/telemetry-advisor/observability/otel-agent-payments',
      '/observe/telemetry-advisor/observability/otel-agent-shop',
      '/observe/telemetry-advisor/observability/otel-gateway',
    ]);
  });

  it("shows each collector's volume, saving, findings and policies", () => {
    renderStrip(pipeline());

    const gateway = screen.getByRole('listitem', { name: 'otel-gateway' });
    expect(within(gateway).getByText('observability')).toBeTruthy();
    expect(within(gateway).getByText('Volume ≈ 49 GB')).toBeTruthy();
    expect(within(gateway).getByText('Could save 12 GB')).toBeTruthy();
    expect(within(gateway).getByText('4 findings')).toBeTruthy();
    expect(within(gateway).getByText('2 policies')).toBeTruthy();

    const shop = screen.getByRole('listitem', { name: 'otel-agent-shop' });
    expect(within(shop).getByText('Volume ≈ 20 GB')).toBeTruthy();
    expect(within(shop).getByText('Could save 2 GB')).toBeTruthy();
    expect(within(shop).getByText('3 findings')).toBeTruthy();
    expect(within(shop).getByText('0 policies')).toBeTruthy();
  });

  it('counts one finding and one policy in the singular', () => {
    render(
      <MemoryRouter>
        <PipelineStrip
          topology={pipeline()}
          summaries={{
            ...summaries,
            [SHOP]: { totalBytes: 20 * GB, proposedBytes: 2 * GB, appliedBytes: 1 * GB, open: 1 },
          }}
          policies={{ ...policies, [SHOP]: 1 }}
        />
      </MemoryRouter>,
    );

    const shop = screen.getByRole('listitem', { name: 'otel-agent-shop' });
    expect(within(shop).getByText('1 finding')).toBeTruthy();
    expect(within(shop).getByText('1 policy')).toBeTruthy();
    const gateway = screen.getByRole('listitem', { name: 'otel-gateway' });
    expect(within(gateway).getByText('4 findings')).toBeTruthy();
    expect(within(gateway).getByText('2 policies')).toBeTruthy();
  });

  it('says that a collector without recommendations has no findings', () => {
    renderStrip(pipeline());

    const payments = screen.getByRole('listitem', { name: 'otel-agent-payments' });
    expect(within(payments).getByText('No findings')).toBeTruthy();
    expect(within(payments).queryByText(/Volume/)).toBeNull();
  });

  it('labels each connection with its signals', () => {
    renderStrip(pipeline());

    // The two agents to the gateway and the gateway to its backend; OpenShift Logging sends logs.
    expect(screen.getAllByText('logs, traces')).toHaveLength(3);
    expect(screen.getAllByText('logs')).toHaveLength(1);
  });

  it('draws a table of the connections instead when there are more than 10 collectors', () => {
    const agents = Array.from({ length: 10 }, (_, i) =>
      collectorResource(NS, `agent-${i}`, 'otel-gateway'),
    );
    renderStrip(buildTopology([...agents, collectorResource(NS, 'otel-gateway')], []));

    const table = screen.getByRole('grid', { name: 'Pipeline' });
    expect(within(table).getByRole('columnheader', { name: 'From' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'To' })).toBeTruthy();
    // Ten agents to the gateway and the gateway to its backend.
    expect(within(table).getAllByRole('row')).toHaveLength(12);
    expect(screen.queryByRole('figure')).toBeNull();
  });

  it('still draws 10 collectors, not a table', () => {
    const agents = Array.from({ length: 9 }, (_, i) =>
      collectorResource(NS, `agent-${i}`, 'otel-gateway'),
    );
    renderStrip(buildTopology([...agents, collectorResource(NS, 'otel-gateway')], []));

    const figure = screen.getByRole('figure', { name: 'Pipeline' });
    expect(within(figure).getAllByRole('link')).toHaveLength(10);
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('draws only what feeds the focused collector and where it sends, and highlights it', () => {
    renderStrip(pipeline(collectorResource(NS, 'otel-unrelated')), GATEWAY);

    expect(columns()).toEqual([
      ['OpenShift Logging (instance)', 'otel-agent-payments', 'otel-agent-shop'],
      ['otel-gateway'],
      ['debug'],
    ]);
    expect(screen.queryByText('otel-unrelated')).toBeNull();
    const gateway = screen.getByRole('listitem', { name: 'otel-gateway' });
    const shop = screen.getByRole('listitem', { name: 'otel-agent-shop' });
    expect(gateway.getAttribute('class')).toContain('telemetry-advisor__pipeline-node--focus');
    expect(shop.getAttribute('class')).not.toContain('telemetry-advisor__pipeline-node--focus');
    // Assistive technology is told which box is the collector of the page.
    expect(gateway.getAttribute('aria-current')).toBe('true');
    expect(shop.getAttribute('aria-current')).toBeNull();
  });

  it('marks no box as current without a focus', () => {
    const { container } = renderStrip(pipeline());

    expect(container.querySelectorAll('[aria-current]')).toHaveLength(0);
  });

  it('leaves out the other agent and OpenShift Logging when an agent is focused', () => {
    renderStrip(pipeline(), SHOP);

    expect(columns()).toEqual([['otel-agent-shop'], ['otel-gateway'], ['debug']]);
  });

  it('passes a connection that skips a column through a gap, not behind a box', () => {
    // a → b → c and a → c: the connection a → c skips the column of b.
    const a: OpenTelemetryCollector = {
      ...collectorResource(NS, 'a'),
      spec: {
        config: {
          exporters: {
            'otlp/b': { endpoint: 'b-collector:4317' },
            'otlp/c': { endpoint: 'c-collector:4317' },
          },
          service: { pipelines: { traces: { exporters: ['otlp/b', 'otlp/c'] } } },
        },
      },
    };
    const { container } = renderStrip(
      buildTopology([a, collectorResource(NS, 'b', 'c'), collectorResource(NS, 'c')], []),
    );

    expect(columns()).toEqual([['a'], ['b'], ['c'], ['debug']]);
    const path = (title: string) =>
      [...container.querySelectorAll('title')]
        .find((node) => node.textContent === title)
        ?.parentElement?.querySelector('path')
        ?.getAttribute('d');
    // A straight line across the column of b, and none on the connections to the next column.
    expect(path('a → c: traces')).toContain(' L ');
    expect(path('a → b: traces')).not.toContain(' L ');
  });

  it('draws nothing for an empty topology or a focus that is not in it', () => {
    const empty = renderStrip({ nodes: [], edges: [], hasCycle: false });
    expect(empty.container.innerHTML).toBe('');
    empty.unmount();

    const unknown = renderStrip(pipeline(), 'observability/otel-missing');
    expect(unknown.container.innerHTML).toBe('');
  });

  it('draws the connection that closes a cycle dashed and says so', () => {
    const { container } = renderStrip(
      buildTopology([collectorResource(NS, 'a', 'b'), collectorResource(NS, 'b', 'a')], []),
    );

    expect(columns()).toEqual([['a'], ['b']]);
    expect(container.querySelectorAll('.telemetry-advisor__pipeline-edge')).toHaveLength(2);
    expect(container.querySelectorAll('.telemetry-advisor__pipeline-edge--back')).toHaveLength(1);
    expect(
      screen.getByText('A dashed arrow closes a cycle: these collectors send to each other.'),
    ).toBeTruthy();
  });
});

describe('hasCollectorEdge', () => {
  it('is true when a collector sends to another collector', () => {
    expect(hasCollectorEdge(pipeline())).toBe(true);
  });

  it('is false for one collector, unconnected collectors or no collectors', () => {
    expect(
      hasCollectorEdge(buildTopology([collectorResource(NS, 'otel-gateway')], [logging])),
    ).toBe(false);
    expect(
      hasCollectorEdge(buildTopology([collectorResource(NS, 'a'), collectorResource(NS, 'b')], [])),
    ).toBe(false);
    expect(hasCollectorEdge(buildTopology([], [logging]))).toBe(false);
  });
});

describe('isForbidden', () => {
  it.each([
    ['an HttpError with code 403', { code: 403, message: 'Forbidden' }],
    ['a response with status 403', { response: { status: 403 } }],
    ['a Status with reason Forbidden', { json: { kind: 'Status', reason: 'Forbidden' } }],
    [
      'a message that says forbidden',
      new Error(
        'opentelemetrycollectors.opentelemetry.io is forbidden: User "dev" cannot list resource',
      ),
    ],
  ])('is true for %s', (_name, error) => {
    expect(isForbidden(error)).toBe(true);
  });

  it.each([
    ['no error', undefined],
    ['a 404', { code: 404, message: 'Not Found' }],
    ['a server error', new Error('Internal Server Error')],
  ])('is false for %s', (_name, error) => {
    expect(isForbidden(error)).toBe(false);
  });
});
