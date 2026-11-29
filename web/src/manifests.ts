// Builds the TelemetryPolicy manifest that applies a finding on several collectors to all of
// them at once.
import { dump, load } from 'js-yaml';
import {
  ADVISOR_API_GROUP,
  ADVISOR_API_VERSION,
  ANNOTATION_RECOMMENDATION,
  PolicySpec,
  TelemetryRecommendation,
} from './model';

/** The TelemetryPolicy manifest of one namespace, in the order its YAML shows the fields. */
type PolicyManifest = {
  apiVersion: string;
  kind: 'TelemetryPolicy';
  metadata: {
    name: string;
    namespace: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
  };
  spec: {
    targetRefs: { name: string }[];
    policy: PolicySpec;
  };
};

/** The string values of a YAML mapping, or undefined when there are none. */
function stringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const entries = Object.entries(value).filter(([, v]) => typeof v === 'string');
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * The labels and annotations of a recommendation's manifest, without the annotation that links
 * a policy to that one recommendation. Both are empty when the manifest does not parse.
 */
function manifestMetadata(
  manifest: string,
): Pick<PolicyManifest['metadata'], 'labels' | 'annotations'> {
  let doc: unknown;
  try {
    doc = load(manifest);
  } catch {
    return {};
  }
  const metadata = (doc as { metadata?: { labels?: unknown; annotations?: unknown } } | undefined)
    ?.metadata;
  const annotations = { ...stringMap(metadata?.annotations) };
  delete annotations[ANNOTATION_RECOMMENDATION];
  const labels = stringMap(metadata?.labels);
  return {
    ...(labels ? { labels } : {}),
    ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
  };
}

/**
 * JSON with the keys of every object sorted, to compare policies whatever the order of their
 * keys. Lists keep their order, so matchers in another order count as another policy.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * What a policy does, to compare: its log or trace target (match, keep, transform) and whether it
 * is enabled, which it is when enabled is unset. Its id, name and description are left out: since
 * the advisor names each collector's policy advisor-<collector>-<fingerprint>, the ids always
 * differ between collectors.
 */
function behaviour(policy: PolicySpec): string {
  return canonical({ enabled: policy.enabled !== false, log: policy.log, trace: policy.trace });
}

/** Whether the recommendations propose policies that do different things. */
function differ(recs: TelemetryRecommendation[]): boolean {
  const first = behaviour(recs[0].spec.policy);
  return recs.some((rec) => behaviour(rec.spec.policy) !== first);
}

/**
 * A value from the cluster on one comment line: YAML line breaks (including the NEL, LS and PS
 * characters that YAML 1.1 parsers treat as breaks) become spaces, so a value cannot end the
 * comment.
 */
function commentLine(text: string): string {
  return `# ${text.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ')}\n`;
}

/** Orders recommendations by collector, then name. */
function byCollectorName(a: TelemetryRecommendation, b: TelemetryRecommendation): number {
  return (
    a.spec.collectorRef.localeCompare(b.spec.collectorRef) ||
    (a.metadata?.name ?? '').localeCompare(b.metadata?.name ?? '')
  );
}

/** The YAML of the policy of one namespace, with comments that say how it was built. */
function namespaceDocument(fingerprint: string, recs: TelemetryRecommendation[]): string {
  const [first] = [...recs].sort(byCollectorName);
  const namespace = first.metadata?.namespace ?? '';
  const name = `advisor-${fingerprint}`;
  const collectors = [...new Set(recs.map((rec) => rec.spec.collectorRef))].sort();
  const manifest: PolicyManifest = {
    apiVersion: `${ADVISOR_API_GROUP}/${ADVISOR_API_VERSION}`,
    kind: 'TelemetryPolicy',
    metadata: { name, namespace, ...manifestMetadata(first.spec.manifest) },
    spec: {
      targetRefs: collectors.map((collector) => ({ name: collector })),
      // The id is the policy's own name; name and description are the first recommendation's.
      policy: { ...first.spec.policy, id: name },
    },
  };

  const comments = [
    `TelemetryPolicy for the finding ${fingerprint} on ${collectors.length === 1 ? 'the collector' : 'the collectors'} ${collectors.join(', ')} in ${namespace}.`,
    `It has no ${ANNOTATION_RECOMMENDATION} annotation: that annotation links a policy to a single recommendation, so the policy is not tracked as Applied on any one recommendation.`,
    `It can be used instead of the per-collector policies advisor-<collector>-${fingerprint} in ${namespace}: if you committed one of them, remove it when you commit this policy.`,
  ];
  // forceQuotes quotes every string value, so that YAML 1.1 parsers, which Go tools such as
  // kubectl use, do not read a number-like string such as 1_000 as a number.
  const yaml = dump(manifest, { lineWidth: -1, noRefs: true, forceQuotes: true });
  return `${comments.map(commentLine).join('')}${yaml}`;
}

/** The recommendations with the fingerprint, by namespace, in namespace order. */
function byNamespace(
  recs: TelemetryRecommendation[],
  fingerprint: string,
): TelemetryRecommendation[][] {
  const groups = new Map<string, TelemetryRecommendation[]>();
  for (const rec of recs) {
    if (rec.spec.fingerprint !== fingerprint) {
      continue;
    }
    const namespace = rec.metadata?.namespace ?? '';
    groups.set(namespace, [...(groups.get(namespace) ?? []), rec]);
  }
  return [...groups.keys()].sort().map((namespace) => groups.get(namespace) ?? []);
}

/**
 * The namespaces, sorted, where the collectors with the finding were proposed policies that do
 * different things (for example, because different advisors protect different namespaces). Each
 * recommendation's policy was replayed only on its own collector's sample, so these namespaces
 * get no policy for all; each collector's manifest is on its collector's page.
 */
export function namespacesWithDifferentPolicies(
  recs: TelemetryRecommendation[],
  fingerprint: string,
): string[] {
  return byNamespace(recs, fingerprint)
    .filter(differ)
    .map((group) => group[0].metadata?.namespace ?? '');
}

/** The number of distinct collectors that the recommendations are for. */
function collectorCount(recs: TelemetryRecommendation[]): number {
  return new Set(recs.map((rec) => rec.spec.collectorRef)).size;
}

/**
 * Whether the recommendations of one namespace get a policy for all: two or more collectors have
 * the finding and were proposed policies that do the same thing. A policy for all that targets a
 * single collector is worse than that collector's own manifest, which links the policy to the
 * recommendation so that the advisor tracks it as Applied.
 */
function qualifies(recs: TelemetryRecommendation[]): boolean {
  return collectorCount(recs) >= 2 && !differ(recs);
}

/** The namespaces, sorted, that the manifest for all of the finding has a policy for. */
export function namespacesForAll(recs: TelemetryRecommendation[], fingerprint: string): string[] {
  return byNamespace(recs, fingerprint)
    .filter(qualifies)
    .map((group) => group[0].metadata?.namespace ?? '');
}

/**
 * The namespaces, sorted, where only one collector has the finding: they get no policy for all,
 * since that collector's own manifest is better.
 */
export function namespacesWithOneCollector(
  recs: TelemetryRecommendation[],
  fingerprint: string,
): string[] {
  return byNamespace(recs, fingerprint)
    .filter((group) => collectorCount(group) === 1)
    .map((group) => group[0].metadata?.namespace ?? '');
}

/** Whether to offer the manifest for all for the finding: when some namespace qualifies. */
export function offersPolicyForAll(recs: TelemetryRecommendation[], fingerprint: string): boolean {
  return namespacesForAll(recs, fingerprint).length > 0;
}

/**
 * The manifest that applies the finding with the given fingerprint to every collector that has
 * a recommendation for it, in the namespaces where two or more collectors have it and all their
 * recommendations propose policies that do the same thing (see behaviour and qualifies). A
 * TelemetryPolicy is namespaced, so there is one policy
 * per namespace, in one multi-document YAML. Each policy is named and identified
 * advisor-<fingerprint>, targets its namespace's collectors by name, and copies the spec.policy
 * (with that id) and the manifest labels and annotations of the namespace's first recommendation
 * by collector, without the annotation that links a policy to one recommendation. It is empty
 * when no namespace qualifies.
 */
export function manifestForAll(recs: TelemetryRecommendation[], fingerprint: string): string {
  const documents = byNamespace(recs, fingerprint)
    .filter(qualifies)
    .map((group) => namespaceDocument(fingerprint, group));
  if (documents.length > 1) {
    documents[0] =
      commentLine(
        'A TelemetryPolicy is namespaced: it applies only to collectors in its own namespace, so there is one policy per namespace.',
      ) + documents[0];
  }
  return documents.join('---\n');
}
