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

/** JSON with the keys of every object sorted, to compare policies whatever their key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** What a policy drops: its log or trace target, without its id, name and description. */
function behaviour(policy: PolicySpec): string {
  return canonical({ log: policy.log, trace: policy.trace });
}

/** Whether the recommendations propose policies that drop different records. */
function differ(recs: TelemetryRecommendation[]): boolean {
  return recs.some((rec) => behaviour(rec.spec.policy) !== behaviour(recs[0].spec.policy));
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
      policy: first.spec.policy,
    },
  };

  const comments = [
    `TelemetryPolicy for the finding ${fingerprint} on ${collectors.length === 1 ? 'the collector' : 'the collectors'} ${collectors.join(', ')} in ${namespace}.`,
    `It has no ${ANNOTATION_RECOMMENDATION} annotation: that annotation links a policy to a single recommendation, so the advisor does not show these recommendations as applied.`,
    `It replaces a policy ${name} in ${namespace} that you committed from a single recommendation, if there is one.`,
  ];
  // Each recommendation's policy was replayed on its own collector's sample; a policy that
  // differs (for example, other protected namespaces) was not replayed on the other collectors.
  if (differ(recs)) {
    comments.push(
      `The advisor proposed different policies for these collectors, and this one is from the recommendation ${first.metadata?.name}, replayed only on that collector's sample. Compare them before you commit it.`,
    );
  }
  return `${comments.map(commentLine).join('')}${dump(manifest, { lineWidth: -1, noRefs: true })}`;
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
 * Whether, in some namespace, the collectors with the finding were proposed policies that drop
 * different records (for example, because different advisors protect different namespaces). The
 * policy for all then uses the first collector's policy, which was not replayed on the others.
 */
export function proposesDifferentPolicies(
  recs: TelemetryRecommendation[],
  fingerprint: string,
): boolean {
  return byNamespace(recs, fingerprint).some(differ);
}

/**
 * The manifest that applies the finding with the given fingerprint to every collector that has
 * a recommendation for it. A TelemetryPolicy is namespaced, so there is one policy per
 * namespace, in one multi-document YAML. Each policy is named advisor-<fingerprint>, targets its
 * namespace's collectors by name, and copies the spec.policy and the manifest labels and
 * annotations of the namespace's first recommendation by collector, without the annotation that
 * links a policy to one recommendation. It is empty when no recommendation has the fingerprint.
 */
export function manifestForAll(recs: TelemetryRecommendation[], fingerprint: string): string {
  const documents = byNamespace(recs, fingerprint).map((group) =>
    namespaceDocument(fingerprint, group),
  );
  if (documents.length > 1) {
    documents[0] =
      commentLine(
        'A TelemetryPolicy is namespaced: it applies only to collectors in its own namespace, so there is one policy per namespace.',
      ) + documents[0];
  }
  return documents.join('---\n');
}
