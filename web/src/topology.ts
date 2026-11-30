// Pure functions that build the graph of how collectors connect: which collector exports to
// which, which ClusterLogForwarders send logs to a collector, and which exporters leave the
// collectors (backends). Only OTLP exporters that point at another collector's Service connect
// two collectors.
import { ClusterLogForwarder, OpenTelemetryCollector } from './model';
import { collectorKey } from './savings';

export type NodeKind = 'collector' | 'source' | 'backend';

/**
 * A box of the graph. A collector's key is collectorKey(namespace, name), a source's key is
 * source:<namespace>/<forwarder> and a backend's key is backend:<collectorKey>:<exporterId>. Only
 * collectors have a namespace and a name.
 */
export type TopologyNode = {
  key: string;
  kind: NodeKind;
  label: string;
  namespace?: string;
  name?: string;
};

/**
 * A connection, with the sorted signals of the pipelines that use it. back marks the edge that
 * closes a cycle; layering and upstream detection ignore it.
 */
export type TopologyEdge = { from: string; to: string; signals: string[]; back?: boolean };

/** Nodes sorted by key, edges by from and then to. */
export type Topology = { nodes: TopologyNode[]; edges: TopologyEdge[]; hasCycle: boolean };

/** The exporter types that can point at a collector. */
const OTLP_EXPORTER_TYPES = new Set(['otlp', 'otlp_grpc', 'otlphttp', 'otlp_http']);

/** The domain suffixes that a collector's Service host may carry after the namespace. */
const SERVICE_SUFFIXES = new Set(['', 'svc', 'svc.cluster.local']);

/** The part of a component or pipeline ID before the /: its type or signal. */
function typeOf(id: string): string {
  return id.split('/')[0];
}

/**
 * The host of an exporter endpoint or output URL, without scheme, user and password, path and
 * port. A gRPC target such as dns:///host:4317 gives its host too. An @ after the authority, in
 * the path, query or fragment, most likely belongs to a user or password with an unencoded /, ?
 * or #: the host cannot be told from the password, so there is none.
 */
export function endpointHost(endpoint: string): string | undefined {
  const scheme = endpoint.indexOf('://');
  const rest = (scheme >= 0 ? endpoint.slice(scheme + 3) : endpoint).replace(/^\/+/, '');
  const authority = rest.split(/[/?#]/)[0];
  if (rest.slice(authority.length).includes('@')) {
    return undefined;
  }
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  return hostPort.replace(/:\d*$/, '') || undefined;
}

/**
 * The key of the collector whose Service a host names, among collectorKeys. Collector X in
 * namespace N has the Services X-collector and X-collector-headless, reached as <service>,
 * <service>.N, <service>.N.svc or <service>.N.svc.cluster.local. A host without a namespace is in
 * defaultNamespace.
 */
export function collectorForHost(
  host: string,
  defaultNamespace: string,
  collectorKeys: Set<string>,
): string | undefined {
  const [service, namespace = defaultNamespace, ...suffix] = host.split('.');
  if (!SERVICE_SUFFIXES.has(suffix.join('.'))) {
    return undefined;
  }
  const name = /^(.+)-collector(?:-headless)?$/.exec(service)?.[1];
  if (!name) {
    return undefined;
  }
  const key = collectorKey(namespace, name);
  return collectorKeys.has(key) ? key : undefined;
}

/** Edges keyed by from and to, each with the set of its signals. */
type EdgeSignals = Map<string, { from: string; to: string; signals: Set<string> }>;

function addEdge(edges: EdgeSignals, from: string, to: string, signal: string): void {
  const id = JSON.stringify([from, to]);
  const edge = edges.get(id) ?? { from, to, signals: new Set<string>() };
  edge.signals.add(signal);
  edges.set(id, edge);
}

/**
 * Marks the edges that close a cycle as back edges, with a depth-first search in node-key order,
 * and returns whether there is a cycle. Without the back edges the graph has no cycle.
 */
function markBackEdges(nodes: TopologyNode[], edges: TopologyEdge[]): boolean {
  const outgoing = new Map<string, TopologyEdge[]>();
  for (const edge of edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  let hasCycle = false;
  const visit = (key: string): void => {
    state.set(key, 'visiting');
    for (const edge of outgoing.get(key) ?? []) {
      const next = state.get(edge.to);
      if (next === 'visiting') {
        edge.back = true;
        hasCycle = true;
      } else if (next === undefined) {
        visit(edge.to);
      }
    }
    state.set(key, 'done');
  };
  for (const node of nodes) {
    if (!state.has(node.key)) {
      visit(node.key);
    }
  }
  return hasCycle;
}

/**
 * Builds the graph of the collectors.
 * - Every collector is a node.
 * - Each exporter that a pipeline names connects the collector to another collector when it is
 *   an OTLP exporter whose endpoint host names that collector's Service, and to a backend node
 *   otherwise. Names in a pipeline's exporters that are not under exporters, such as connectors,
 *   are skipped. An edge carries the signals of the pipelines that use it.
 * - Each ClusterLogForwarder with otlp outputs to collectors is a source, connected to those
 *   collectors for logs.
 */
export function buildTopology(
  collectors: OpenTelemetryCollector[],
  forwarders: ClusterLogForwarder[],
): Topology {
  const nodes = new Map<string, TopologyNode>();
  for (const collector of collectors) {
    const namespace = collector.metadata?.namespace ?? '';
    const name = collector.metadata?.name ?? '';
    const key = collectorKey(namespace, name);
    nodes.set(key, { key, kind: 'collector', label: name, namespace, name });
  }
  const collectorKeys = new Set(nodes.keys());
  const edges: EdgeSignals = new Map();

  for (const collector of collectors) {
    const namespace = collector.metadata?.namespace ?? '';
    const from = collectorKey(namespace, collector.metadata?.name ?? '');
    const exporters = collector.spec?.config?.exporters ?? {};
    const pipelines = collector.spec?.config?.service?.pipelines ?? {};
    for (const [pipelineId, pipeline] of Object.entries(pipelines)) {
      for (const exporterId of pipeline?.exporters ?? []) {
        if (!Object.prototype.hasOwnProperty.call(exporters, exporterId)) {
          continue;
        }
        // The config is free-form, so an endpoint that is not a string counts as none.
        const endpoint: unknown = exporters[exporterId]?.endpoint;
        const host = typeof endpoint === 'string' ? endpointHost(endpoint) : undefined;
        let to =
          host && OTLP_EXPORTER_TYPES.has(typeOf(exporterId))
            ? collectorForHost(host, namespace, collectorKeys)
            : undefined;
        if (!to) {
          to = `backend:${from}:${exporterId}`;
          nodes.set(to, {
            key: to,
            kind: 'backend',
            label: host ? `${exporterId} → ${host}` : exporterId,
          });
        }
        addEdge(edges, from, to, typeOf(pipelineId));
      }
    }
  }

  for (const forwarder of forwarders) {
    const namespace = forwarder.metadata?.namespace ?? '';
    const name = forwarder.metadata?.name ?? '';
    const from = `source:${namespace}/${name}`;
    for (const output of forwarder.spec?.outputs ?? []) {
      // The forwarder is read from the cluster as is, so a url that is not a string counts as none.
      const url: unknown = output.otlp?.url;
      const host =
        output.type === 'otlp' && typeof url === 'string' ? endpointHost(url) : undefined;
      const to = host ? collectorForHost(host, namespace, collectorKeys) : undefined;
      if (to) {
        nodes.set(from, { key: from, kind: 'source', label: `OpenShift Logging (${name})` });
        addEdge(edges, from, to, 'logs');
      }
    }
  }

  const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const sortedNodes = [...nodes.values()].sort((a, b) => byKey(a.key, b.key));
  const sortedEdges: TopologyEdge[] = [...edges.values()]
    .map(({ from, to, signals }) => ({ from, to, signals: [...signals].sort() }))
    .sort((a, b) => byKey(a.from, b.from) || byKey(a.to, b.to));
  const hasCycle = markBackEdges(sortedNodes, sortedEdges);
  return { nodes: sortedNodes, edges: sortedEdges, hasCycle };
}

/**
 * The layer (column) of each node: the length of the longest path to it from a node without
 * incoming edges, ignoring back edges.
 */
export function layerOf(topology: Topology): Map<string, number> {
  const incoming = new Map<string, string[]>();
  for (const edge of topology.edges) {
    if (!edge.back) {
      incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);
    }
  }
  const layers = new Map<string, number>();
  const layer = (key: string): number => {
    const known = layers.get(key);
    if (known !== undefined) {
      return known;
    }
    // A provisional layer ends the recursion if a topology not built by buildTopology has a
    // cycle without a back edge.
    layers.set(key, 0);
    const value = Math.max(0, ...(incoming.get(key) ?? []).map((from) => layer(from) + 1));
    layers.set(key, value);
    return value;
  };
  for (const node of topology.nodes) {
    layer(node.key);
  }
  return layers;
}

/**
 * Whether a path of one or more edges, not back edges, leads from from to to. With a signal, the
 * path takes only edges whose signals include it.
 */
export function isUpstream(topology: Topology, from: string, to: string, signal?: string): boolean {
  const outgoing = new Map<string, string[]>();
  for (const edge of topology.edges) {
    if (!edge.back && (signal === undefined || edge.signals.includes(signal))) {
      outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    }
  }
  const seen = new Set<string>();
  const queue = [...(outgoing.get(from) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    if (key === to) {
      return true;
    }
    if (!seen.has(key)) {
      seen.add(key);
      queue.push(...(outgoing.get(key) ?? []));
    }
  }
  return false;
}
