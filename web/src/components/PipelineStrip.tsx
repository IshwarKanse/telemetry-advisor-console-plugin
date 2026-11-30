import { useId, useMemo } from 'react';
import { Content, Stack, StackItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatBytes, formatCount, Summary, volumeBytes } from '../savings';
import { layerOf, Topology, TopologyEdge, TopologyNode } from '../topology';
import { collectorPath } from './CollectorsTable';
import './telemetry-advisor.css';

/** Above this many collectors the strip is a table of the connections. */
const MAX_DRAWN_COLLECTORS = 10;

// The layout, in pixels. The sizes are fixed, so the layout needs no text measurement.
const BOX_WIDTH = 224;
const COLLECTOR_HEIGHT = 120;
const PLAIN_HEIGHT = 40;
const PADDING = 12;
const LINE_HEIGHT = 17;
const COLUMN_GAP = 112;
const ROW_GAP = 20;
/** Room around the boxes, also for a connection that passes above the tallest column. */
const MARGIN = 20;
/** How far below the boxes a connection that closes a cycle curves. */
const BACK_EDGE_DROP = 40;
/** The characters that fit on a line of a box: bold names are wider than the other text. */
const NAME_CHARS = 23;
const TEXT_CHARS = 28;

/** Sources first in a column, then collectors, then backends. */
const KIND_ORDER: Record<TopologyNode['kind'], number> = { source: 0, collector: 1, backend: 2 };

type Box = { node: TopologyNode; layer: number; x: number; y: number; height: number };

/** A connection as drawn: its path and where its label goes. */
type DrawnEdge = {
  edge: TopologyEdge;
  forward: boolean;
  d: string;
  labelX: number;
  labelY: number;
};

type PipelineStripProps = {
  topology: Topology;
  /** The summary of each collector's recommendations, by <namespace>/<collector>. */
  summaries: Record<string, Summary>;
  /** The number of policies applied to each collector, by <namespace>/<collector>. */
  policies: Record<string, number>;
  /** The key of a collector to highlight, drawn with only what feeds it and where it sends. */
  focus?: string;
};

/**
 * Whether the error of a watch says that the user may not list the resources: an HTTP 403 from
 * the console's fetch (code or response status), a Kubernetes Status with reason Forbidden, or a
 * message that says forbidden.
 */
export function isForbidden(error: unknown): boolean {
  if (typeof error === 'string') {
    return /\bforbidden\b/i.test(error);
  }
  if (!error || typeof error !== 'object') {
    return false;
  }
  const { code, response, json, message } = error as {
    code?: unknown;
    response?: { status?: unknown };
    json?: { code?: unknown; reason?: unknown };
    message?: unknown;
  };
  return (
    code === 403 ||
    response?.status === 403 ||
    json?.code === 403 ||
    json?.reason === 'Forbidden' ||
    (typeof message === 'string' && /\bforbidden\b/i.test(message))
  );
}

/** Whether a collector sends to another collector, the only case where the strip is drawn. */
export function hasCollectorEdge(topology: Topology): boolean {
  const collectors = new Set(
    topology.nodes.filter((node) => node.kind === 'collector').map((node) => node.key),
  );
  return topology.edges.some(
    (edge) => edge.from !== edge.to && collectors.has(edge.from) && collectors.has(edge.to),
  );
}

/** The keys reachable from start along the edges, in the given direction, start excluded. */
function reachable(edges: TopologyEdge[], start: string, forward: boolean): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const [from, to] = forward ? [edge.from, edge.to] : [edge.to, edge.from];
    next.set(from, [...(next.get(from) ?? []), to]);
  }
  const seen = new Set<string>();
  const queue = [...(next.get(start) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    if (key !== start && !seen.has(key)) {
      seen.add(key);
      queue.push(...(next.get(key) ?? []));
    }
  }
  return seen;
}

/**
 * The part of the topology around a collector: the collector, everything upstream of it (what
 * feeds it) and everything downstream of it (where it sends), with the connections among them.
 * It is empty when the topology has no such node.
 */
export function pipelineAround(topology: Topology, focus: string): Topology {
  if (!topology.nodes.some((node) => node.key === focus)) {
    return { nodes: [], edges: [], hasCycle: false };
  }
  const keep = new Set([
    focus,
    ...reachable(topology.edges, focus, false),
    ...reachable(topology.edges, focus, true),
  ]);
  const edges = topology.edges.filter((edge) => keep.has(edge.from) && keep.has(edge.to));
  return {
    nodes: topology.nodes.filter((node) => keep.has(node.key)),
    edges,
    hasCycle: edges.some((edge) => edge.back),
  };
}

/** The text, cut to max characters with an ellipsis. */
function fit(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Places the boxes and the connections. There is one column per layer, each centred on the
 * tallest. A column lists its boxes by the average height of the boxes that send to them, so
 * that the connections cross little, then sources before collectors before backends, then by
 * label.
 *
 * A connection to a later column runs from the right side of its sender to the left side of its
 * receiver. Each box spreads its connections along its side, in the order of the boxes at their
 * other ends, so that they do not meet in one point. A connection that skips columns passes each
 * of them through the gap between two boxes nearest to its straight line, not behind a box. A
 * connection that closes a cycle runs under the boxes, from the bottom of its sender to the
 * bottom of its receiver.
 */
function layout(topology: Topology): {
  columns: Box[][];
  edges: DrawnEdge[];
  width: number;
  height: number;
} {
  if (topology.nodes.length === 0) {
    return { columns: [], edges: [], width: 0, height: 0 };
  }
  const layers = layerOf(topology);
  const count = Math.max(0, ...layers.values()) + 1;
  const columns: TopologyNode[][] = Array.from({ length: count }, () => []);
  for (const node of topology.nodes) {
    columns[layers.get(node.key) ?? 0].push(node);
  }
  const heightOf = (node: TopologyNode) =>
    node.kind === 'collector' ? COLLECTOR_HEIGHT : PLAIN_HEIGHT;
  const columnHeight = (nodes: TopologyNode[]) =>
    nodes.reduce((sum, node) => sum + heightOf(node), 0) + ROW_GAP * (nodes.length - 1);
  const height = Math.max(...columns.map(columnHeight));

  const senders = new Map<string, string[]>();
  for (const edge of topology.edges) {
    if (!edge.back) {
      senders.set(edge.to, [...(senders.get(edge.to) ?? []), edge.from]);
    }
  }
  const middle = new Map<string, number>();
  const placed = columns.map((nodes, layer) => {
    const order = (node: TopologyNode) => {
      const ys = (senders.get(node.key) ?? [])
        .map((key) => middle.get(key))
        .filter((y): y is number => y !== undefined);
      return ys.length > 0 ? ys.reduce((a, b) => a + b, 0) / ys.length : -1;
    };
    const sorted = [...nodes].sort(
      (a, b) =>
        order(a) - order(b) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.label.localeCompare(b.label) ||
        a.key.localeCompare(b.key),
    );
    const x = MARGIN + layer * (BOX_WIDTH + COLUMN_GAP);
    let y = MARGIN + (height - columnHeight(sorted)) / 2;
    return sorted.map((node) => {
      const box = { node, layer, x, y, height: heightOf(node) };
      middle.set(node.key, y + box.height / 2);
      y += box.height + ROW_GAP;
      return box;
    });
  });

  const boxes = new Map(placed.flat().map((box) => [box.node.key, box]));
  const isForward = (edge: TopologyEdge) => {
    const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)];
    return !edge.back && !!from && !!to && to.layer > from.layer;
  };
  const ports = new Map<TopologyEdge, { out: number; in: number }>();
  const spread = (side: 'out' | 'in') => {
    const [own, other] = side === 'out' ? (['from', 'to'] as const) : (['to', 'from'] as const);
    const sides = new Map<string, TopologyEdge[]>();
    for (const edge of topology.edges.filter(isForward)) {
      sides.set(edge[own], [...(sides.get(edge[own]) ?? []), edge]);
    }
    for (const [key, list] of sides) {
      const box = boxes.get(key) as Box;
      const ends = list.sort(
        (a, b) =>
          (middle.get(a[other]) ?? 0) - (middle.get(b[other]) ?? 0) ||
          a[other].localeCompare(b[other]),
      );
      ends.forEach((edge, i) => {
        const port = ports.get(edge) ?? { out: 0, in: 0 };
        port[side] = box.y + (box.height * (i + 1)) / (ends.length + 1);
        ports.set(edge, port);
      });
    }
  };
  spread('out');
  spread('in');

  // The heights where a connection can pass a column: above, between and below its boxes.
  const gaps = placed.map((column) =>
    column.length > 0
      ? [column[0].y - ROW_GAP / 2, ...column.map((box) => box.y + box.height + ROW_GAP / 2)]
      : [],
  );
  const bottom = MARGIN + height;
  const edges = topology.edges.flatMap((edge): DrawnEdge[] => {
    const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)];
    if (!from || !to) {
      return [];
    }
    const port = ports.get(edge);
    if (port) {
      const [x0, y0, x1, y1] = [from.x + BOX_WIDTH, port.out, to.x - 2, port.in];
      // The points the connection passes: its ends, and both sides of each column it skips.
      const points: [number, number][] = [[x0, y0]];
      for (let layer = from.layer + 1; layer < to.layer; layer++) {
        const left = MARGIN + layer * (BOX_WIDTH + COLUMN_GAP);
        const line = y0 + ((y1 - y0) * (left + BOX_WIDTH / 2 - x0)) / (x1 - x0);
        const gap = gaps[layer].reduce<number | undefined>(
          (best, y) =>
            best === undefined || Math.abs(y - line) < Math.abs(best - line) ? y : best,
          undefined,
        );
        if (gap !== undefined) {
          points.push([left - 8, gap], [left + BOX_WIDTH + 8, gap]);
        }
      }
      points.push([x1, y1]);
      // A curve across each gap between columns, a straight line across each skipped column.
      const segments = points.slice(1).map(([xb, yb], i) => {
        const [xa, ya] = points[i];
        const xm = (xa + xb) / 2;
        return i % 2 === 0 ? `C ${xm} ${ya}, ${xm} ${yb}, ${xb} ${yb}` : `L ${xb} ${yb}`;
      });
      const [[, ya], [xb, yb]] = points;
      return [
        {
          edge,
          forward: true,
          d: `M ${x0} ${y0} ${segments.join(' ')}`,
          // The middle of the first curve, just above it.
          labelX: (x0 + xb) / 2,
          labelY: (ya + yb) / 2 - 6,
        },
      ];
    }
    const [x0, y0] = [from.x + (BOX_WIDTH * 2) / 3, from.y + from.height];
    const [x1, y1] = [to.x + BOX_WIDTH / 3, to.y + to.height + 2];
    const yc = bottom + BACK_EDGE_DROP;
    return [
      {
        edge,
        forward: false,
        d: `M ${x0} ${y0} C ${x0} ${yc}, ${x1} ${yc}, ${x1} ${y1}`,
        labelX: (x0 + x1) / 2,
        // The middle of the curve, just above it.
        labelY: (y0 + 6 * yc + y1) / 8 - 6,
      },
    ];
  });

  return {
    columns: placed,
    edges,
    width: 2 * MARGIN + count * BOX_WIDTH + (count - 1) * COLUMN_GAP,
    height: 2 * MARGIN + height + (edges.some((edge) => !edge.forward) ? BACK_EDGE_DROP : 0),
  };
}

/**
 * The pipeline of the collectors: sources, collectors and backends in columns, from the entry
 * points on the left, with arrows labelled with their signals. A collector's box shows its
 * volume, what could be saved, its open findings and its applied policies, and links to its page.
 * A connection that closes a cycle is dashed. Above 10 collectors it is a table of the
 * connections instead.
 */
export function PipelineStrip({ topology, summaries, policies, focus }: PipelineStripProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const arrowId = `telemetry-advisor-arrow-${useId().replace(/[^\w-]/g, '')}`;
  const drawn = useMemo(
    () => (focus === undefined ? topology : pipelineAround(topology, focus)),
    [topology, focus],
  );
  const collectors = drawn.nodes.filter((node) => node.kind === 'collector').length;
  const placed = useMemo(() => layout(drawn), [drawn]);

  if (drawn.nodes.length === 0) {
    return null;
  }

  const nodes = new Map(drawn.nodes.map((node) => [node.key, node]));
  const name = (key: string) => nodes.get(key)?.label ?? key;

  if (collectors > MAX_DRAWN_COLLECTORS) {
    const cell = (key: string) => {
      const node = nodes.get(key);
      return node?.kind === 'collector' ? (
        <Link to={collectorPath(node.namespace ?? '', node.name ?? '')}>
          {`${node.namespace}/${node.name}`}
        </Link>
      ) : (
        name(key)
      );
    };
    return (
      <Table aria-label={t('Pipeline')} variant="compact">
        <Thead>
          <Tr>
            <Th>{t('From')}</Th>
            <Th>{t('To')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {drawn.edges.map((edge) => (
            <Tr key={JSON.stringify([edge.from, edge.to])}>
              <Td dataLabel={t('From')}>{cell(edge.from)}</Td>
              <Td dataLabel={t('To')}>
                {cell(edge.to)}
                <div className="telemetry-advisor__basis">{edge.signals.join(', ')}</div>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    );
  }

  const { columns, edges, width, height } = placed;
  const hasBack = drawn.edges.some((edge) => edge.back);
  const formatted = (n: number) => formatCount(n, i18n.language);

  const line = (index: number) => PADDING + 14 + index * LINE_HEIGHT;
  const collectorText = (node: TopologyNode) => {
    const summary = summaries[node.key];
    const applied = policies[node.key] ?? 0;
    // count picks the plural form (key_one, key_other); n is the number as shown.
    const details = summary
      ? [
          t('Volume ≈ {{bytes}}', { bytes: formatBytes(volumeBytes(summary)) }),
          t('Could save {{bytes}}', { bytes: formatBytes(summary.proposedBytes) }),
          t('{{n}} findings', { count: summary.open, n: formatted(summary.open) }),
          t('{{n}} policies', { count: applied, n: formatted(applied) }),
        ]
      : [t('No findings')];
    return (
      <Link
        to={collectorPath(node.namespace ?? '', node.name ?? '')}
        className="telemetry-advisor__pipeline-link"
      >
        <rect
          className="telemetry-advisor__pipeline-box"
          width={BOX_WIDTH}
          height={COLLECTOR_HEIGHT}
          rx={6}
        />
        <text x={PADDING} y={line(0)} className="telemetry-advisor__pipeline-name">
          {fit(node.name ?? '', NAME_CHARS)}
        </text>
        <text x={PADDING} y={line(1)} className="telemetry-advisor__pipeline-subtle">
          {fit(node.namespace ?? '', TEXT_CHARS)}
        </text>
        {details.map((text, i) => (
          <text key={i} x={PADDING} y={line(i + 2)} className="telemetry-advisor__pipeline-text">
            {text}
          </text>
        ))}
      </Link>
    );
  };

  return (
    <Stack hasGutter>
      <StackItem className="telemetry-advisor__pipeline">
        <svg
          role="figure"
          aria-label={t('Pipeline')}
          className="telemetry-advisor__pipeline-svg"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
        >
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 10 10"
              refX={10}
              refY={5}
              markerUnits="userSpaceOnUse"
              markerWidth={9}
              markerHeight={9}
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" className="telemetry-advisor__pipeline-arrow" />
            </marker>
          </defs>
          {edges.map(({ edge, d, labelX, labelY }) => {
            const signals = edge.signals.join(', ');
            return (
              <g key={JSON.stringify([edge.from, edge.to])}>
                <title>
                  {t('{{from}} → {{to}}: {{signals}}', {
                    from: name(edge.from),
                    to: name(edge.to),
                    signals,
                  })}
                </title>
                <path
                  d={d}
                  markerEnd={`url(#${arrowId})`}
                  className={
                    edge.back
                      ? 'telemetry-advisor__pipeline-edge telemetry-advisor__pipeline-edge--back'
                      : 'telemetry-advisor__pipeline-edge'
                  }
                />
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor="middle"
                  className="telemetry-advisor__pipeline-signals"
                >
                  {signals}
                </text>
              </g>
            );
          })}
          {columns.map((column, layer) => (
            <g role="list" key={layer}>
              {column.map(({ node, x, y, height: boxHeight }) => {
                const cut =
                  node.kind === 'collector'
                    ? (node.name ?? '').length > NAME_CHARS ||
                      (node.namespace ?? '').length > TEXT_CHARS
                    : node.label.length > TEXT_CHARS;
                return (
                  <g
                    role="listitem"
                    aria-label={node.label}
                    aria-current={node.key === focus ? 'true' : undefined}
                    key={node.key}
                    transform={`translate(${x} ${y})`}
                    className={
                      node.key === focus
                        ? 'telemetry-advisor__pipeline-node telemetry-advisor__pipeline-node--focus'
                        : 'telemetry-advisor__pipeline-node'
                    }
                  >
                    {cut && (
                      <title>
                        {node.kind === 'collector' ? `${node.namespace}/${node.name}` : node.label}
                      </title>
                    )}
                    {node.kind === 'collector' ? (
                      collectorText(node)
                    ) : (
                      <>
                        <rect
                          className="telemetry-advisor__pipeline-box telemetry-advisor__pipeline-box--plain"
                          width={BOX_WIDTH}
                          height={boxHeight}
                          rx={6}
                        />
                        <text
                          x={PADDING}
                          y={boxHeight / 2 + 4}
                          className="telemetry-advisor__pipeline-text"
                        >
                          {fit(node.label, TEXT_CHARS)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </StackItem>
      {hasBack && (
        <StackItem>
          <Content component="small">
            {t('A dashed arrow closes a cycle: these collectors send to each other.')}
          </Content>
        </StackItem>
      )}
    </Stack>
  );
}
