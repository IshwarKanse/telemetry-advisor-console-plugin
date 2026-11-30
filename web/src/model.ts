// Types and constants for the telemetry advisor resources of the OpenTelemetry operator,
// group opentelemetry.io, version v1alpha1. The JSON names follow the Go API types in
// apis/v1alpha1/telemetry{recommendation,policy,advisor}_types.go of the operator. The end of
// the file types the collector and log forwarder resources that the plugin reads.
import type { K8sResourceCommon } from '@openshift-console/dynamic-plugin-sdk';

export const ADVISOR_API_GROUP = 'opentelemetry.io';
export const ADVISOR_API_VERSION = 'v1alpha1';

export const TelemetryRecommendationGVK = {
  group: ADVISOR_API_GROUP,
  version: ADVISOR_API_VERSION,
  kind: 'TelemetryRecommendation',
};

export const TelemetryPolicyGVK = {
  group: ADVISOR_API_GROUP,
  version: ADVISOR_API_VERSION,
  kind: 'TelemetryPolicy',
};

export const TelemetryAdvisorGVK = {
  group: ADVISOR_API_GROUP,
  version: ADVISOR_API_VERSION,
  kind: 'TelemetryAdvisor',
};

/** Label on a TelemetryRecommendation that names the TelemetryAdvisor that published it. */
export const LABEL_ADVISOR = 'advisor.opentelemetry.io/advisor';
/** Label on a TelemetryRecommendation that names the OpenTelemetryCollector it is for. */
export const LABEL_COLLECTOR = 'advisor.opentelemetry.io/collector';
/** Label on a TelemetryRecommendation that holds the fingerprint of its finding. */
export const LABEL_FINGERPRINT = 'advisor.opentelemetry.io/fingerprint';
/** Annotation on a TelemetryPolicy that names the recommendation it was created from. */
export const ANNOTATION_RECOMMENDATION = 'advisor.opentelemetry.io/recommendation';
/** Annotation on a TelemetryRecommendation that holds the fingerprint the model has described. */
export const ANNOTATION_DESCRIBED_FINGERPRINT = 'advisor.opentelemetry.io/described-fingerprint';

export const RecommendationState = {
  Proposed: 'Proposed',
  Applied: 'Applied',
  Stale: 'Stale',
} as const;
export type RecommendationStateValue =
  (typeof RecommendationState)[keyof typeof RecommendationState];

export const RecommendationRisk = {
  Low: 'Low',
  Medium: 'Medium',
} as const;
export type RecommendationRiskValue = (typeof RecommendationRisk)[keyof typeof RecommendationRisk];

export type Signal = 'logs' | 'traces';

export type LabelSelectorRequirement = {
  key: string;
  operator: string;
  values?: string[];
};

export type LabelSelector = {
  matchLabels?: Record<string, string>;
  matchExpressions?: LabelSelectorRequirement[];
};

export type Condition = {
  type: string;
  status: string;
  observedGeneration?: number;
  lastTransitionTime: string;
  reason: string;
  message: string;
};

// TelemetryPolicy

export type TelemetryTargetRef = {
  name: string;
};

export type Matcher = {
  logField?: 'body' | 'severity_text';
  logAttribute?: string;
  resourceAttribute?: string;
  scopeAttribute?: string;
  traceField?: 'name';
  spanAttribute?: string;
  exact?: string;
  regex?: string;
  startsWith?: string;
  endsWith?: string;
  contains?: string;
  exists?: boolean;
  negate?: boolean;
  caseInsensitive?: boolean;
};

export type FieldRef = {
  logAttribute?: string;
  resourceAttribute?: string;
};

export type LogTransform = {
  remove?: FieldRef[];
};

export type LogTarget = {
  match: Matcher[];
  keep?: string;
  transform?: LogTransform;
};

export type TraceKeep = {
  percentage: number;
};

export type TraceTarget = {
  match: Matcher[];
  keep?: TraceKeep;
};

export type PolicySpec = {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  log?: LogTarget;
  trace?: TraceTarget;
};

export type TelemetryPolicySpec = {
  targetRefs?: TelemetryTargetRef[];
  selector?: LabelSelector;
  policy: PolicySpec;
};

export type TelemetryPolicyStatus = {
  conditions?: Condition[];
  appliedTo?: string[];
};

export type TelemetryPolicy = K8sResourceCommon & {
  spec: TelemetryPolicySpec;
  status?: TelemetryPolicyStatus;
};

// TelemetryRecommendation

export type RecEvidence = {
  sharePercent: number;
  estimatedBytesPerMonth: number;
  recordsSampled: number;
  window: string;
  samplePercent: number;
  samples?: string[];
};

export type RecReplay = {
  recordsIn: number;
  recordsDropped: number;
  recordsKept: number;
  protectedDropped: number;
  orphanedSpans: number;
  engineVersion: string;
};

export type TelemetryRecommendationSpec = {
  collectorRef: string;
  signal: Signal;
  title: string;
  explanation?: string;
  risk: RecommendationRiskValue;
  fingerprint: string;
  evidence: RecEvidence;
  usedBy?: string[];
  policy: PolicySpec;
  manifest: string;
  renderedConfig: string;
  replay: RecReplay;
};

export type TelemetryRecommendationStatus = {
  state?: RecommendationStateValue | string;
  appliedBy?: string;
  measuredDropped?: number;
};

export type TelemetryRecommendation = K8sResourceCommon & {
  spec: TelemetryRecommendationSpec;
  status?: TelemetryRecommendationStatus;
};

// TelemetryAdvisor

export type AdvisorSampling = {
  percent?: number;
  window?: string;
};

export type AdvisorProtect = {
  minSeverity?: 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
  logTypes?: string[];
  bodyPatterns?: string[];
  namespaces?: string[];
  tracesWithErrors?: boolean;
};

export type AdvisorEvidence = {
  includeSamples?: boolean;
};

export type AdvisorModel = {
  protocol?: 'openai' | 'anthropic';
  endpoint: string;
  name?: string;
  credentialsSecret: string;
};

export type TelemetryAdvisorSpec = {
  selector?: LabelSelector;
  signals?: Signal[];
  sampling?: AdvisorSampling;
  protect?: AdvisorProtect;
  ignore?: string[];
  evidence?: AdvisorEvidence;
  model?: AdvisorModel;
  image?: string;
};

export type AdvisorCollectorStatus = {
  name: string;
  conflict?: string;
  findings?: number;
  lastAnalysis?: string;
  recordsSampled?: number;
};

export type TelemetryAdvisorStatus = {
  conditions?: Condition[];
  collectors?: AdvisorCollectorStatus[];
};

export type TelemetryAdvisor = K8sResourceCommon & {
  spec: TelemetryAdvisorSpec;
  status?: TelemetryAdvisorStatus;
};

// Resources that the plugin reads to find how collectors connect: the configs of the
// OpenTelemetryCollectors and the outputs of the ClusterLogForwarders. Only the fields it reads
// are typed.

export const OpenTelemetryCollectorGVK = {
  group: 'opentelemetry.io',
  version: 'v1beta1',
  kind: 'OpenTelemetryCollector',
};

export const ClusterLogForwarderGVK = {
  group: 'observability.openshift.io',
  version: 'v1',
  kind: 'ClusterLogForwarder',
};

/**
 * An OpenTelemetryCollector. An exporter without settings (`debug:` in YAML) is null in its
 * config.
 */
export type OpenTelemetryCollector = K8sResourceCommon & {
  spec?: {
    config?: {
      exporters?: Record<string, { endpoint?: string } | null>;
      service?: { pipelines?: Record<string, { exporters?: string[] }> };
    };
  };
};

/** A ClusterLogForwarder of OpenShift Logging. */
export type ClusterLogForwarder = K8sResourceCommon & {
  spec?: { outputs?: { name: string; type: string; otlp?: { url?: string } }[] };
};
