// Test data shared by the unit tests: TelemetryRecommendations shaped like the ones the advisor
// publishes, with a manifest in the shape of the advisor's candidate.Manifest, and
// OpenTelemetryCollectors that export to each other.
import { dump } from 'js-yaml';
import {
  ANNOTATION_RECOMMENDATION,
  OpenTelemetryCollector,
  PolicySpec,
  TelemetryRecommendation,
} from './model';

export const GB = 1e9;

export type RecommendationOptions = {
  name?: string;
  namespace?: string;
  collector?: string;
  fingerprint?: string;
  title?: string;
  signal?: 'logs' | 'traces';
  bytes?: number;
  share?: number;
  state?: string;
  appliedBy?: string;
  window?: string;
  samplePercent?: number;
  policy?: PolicySpec;
  /** Labels and annotations of the manifest's metadata, besides the link annotation. */
  manifestLabels?: Record<string, string>;
  manifestAnnotations?: Record<string, string>;
};

/**
 * The log policy the advisor proposes for a probe finding on a collector. Since R65 its id, like
 * the name of its manifest, is advisor-<collector>-<fingerprint>, so it differs per collector.
 */
export function logPolicy(fingerprint: string, title: string, collector = 'gw'): PolicySpec {
  return {
    id: `advisor-${collector}-${fingerprint}`,
    name: title,
    log: {
      match: [
        { resourceAttribute: 'k8s.namespace.name', exact: 'ingress' },
        { logField: 'body', regex: '^GET /(healthz|readyz): .* kube-probe/[0-9.]+$' },
        { logField: 'severity_text', exact: 'ERROR', negate: true },
      ],
      keep: 'none',
    },
  };
}

/** A recommendation of a collector, with the manifest the advisor would write for it. */
export function recommendation(options: RecommendationOptions = {}): TelemetryRecommendation {
  const namespace = options.namespace ?? 'observability';
  const collector = options.collector ?? 'gw';
  const fingerprint = options.fingerprint ?? 'a1b2c3d4e5f6';
  const name = options.name ?? `${collector}-${fingerprint}`;
  const title = options.title ?? 'Readiness probe access logs';
  const policy = options.policy ?? logPolicy(fingerprint, title, collector);
  const manifest = dump({
    apiVersion: 'opentelemetry.io/v1alpha1',
    kind: 'TelemetryPolicy',
    metadata: {
      name: policy.id,
      namespace,
      ...(options.manifestLabels ? { labels: options.manifestLabels } : {}),
      annotations: { ...options.manifestAnnotations, [ANNOTATION_RECOMMENDATION]: name },
    },
    spec: { targetRefs: [{ name: collector }], policy },
  });
  const status: TelemetryRecommendation['status'] = {};
  if (options.state) {
    status.state = options.state;
  }
  if (options.appliedBy) {
    status.appliedBy = options.appliedBy;
  }
  return {
    apiVersion: 'opentelemetry.io/v1alpha1',
    kind: 'TelemetryRecommendation',
    metadata: { name, namespace, uid: `${namespace}/${name}` },
    spec: {
      collectorRef: collector,
      signal: options.signal ?? 'logs',
      title,
      risk: 'Low',
      fingerprint,
      evidence: {
        sharePercent: options.share ?? 10,
        estimatedBytesPerMonth: options.bytes ?? 10 * GB,
        recordsSampled: 50000,
        window: options.window ?? '6h',
        samplePercent: options.samplePercent ?? 1,
      },
      policy,
      manifest,
      renderedConfig: '',
      replay: {
        recordsIn: 50000,
        recordsDropped: 6040,
        recordsKept: 43960,
        protectedDropped: 0,
        orphanedSpans: 0,
        engineVersion: 'test',
      },
    },
    status: options.state || options.appliedBy ? status : undefined,
  };
}

/**
 * An OpenTelemetryCollector whose logs and traces pipelines send to the collector named exportsTo,
 * in the same namespace, through an otlp exporter at its Service, or to a debug exporter when
 * exportsTo is not given.
 */
export function collectorResource(
  namespace: string,
  name: string,
  exportsTo?: string,
): OpenTelemetryCollector {
  const exporter = exportsTo ? 'otlp' : 'debug';
  return {
    apiVersion: 'opentelemetry.io/v1beta1',
    kind: 'OpenTelemetryCollector',
    metadata: { name, namespace },
    spec: {
      config: {
        exporters: exportsTo
          ? { otlp: { endpoint: `${exportsTo}-collector:4317` } }
          : { debug: null },
        service: {
          pipelines: {
            logs: { exporters: [exporter] },
            traces: { exporters: [exporter] },
          },
        },
      },
    },
  };
}
