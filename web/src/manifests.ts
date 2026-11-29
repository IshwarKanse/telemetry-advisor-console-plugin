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
  const differing = recs.some((rec) => behaviour(rec.spec.policy) !== behaviour(first.spec.policy));
  if (differing) {
    comments.push(
      `The advisor proposed different policies for these collectors, and this one is from the recommendation ${first.metadata?.name}. Compare them before you commit it.`,
    );
  }
  return `${comments.map((c) => `# ${c}\n`).join('')}${dump(manifest, { lineWidth: -1, noRefs: true })}`;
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
  const byNamespace = new Map<string, TelemetryRecommendation[]>();
  for (const rec of recs) {
    if (rec.spec.fingerprint !== fingerprint) {
      continue;
    }
    const namespace = rec.metadata?.namespace ?? '';
    byNamespace.set(namespace, [...(byNamespace.get(namespace) ?? []), rec]);
  }
  const documents = [...byNamespace.keys()]
    .sort()
    .map((namespace) => namespaceDocument(fingerprint, byNamespace.get(namespace) ?? []));
  if (documents.length > 1) {
    documents[0] =
      '# A TelemetryPolicy is namespaced: it applies only to collectors in its own namespace, so there is one policy per namespace.\n' +
      documents[0];
  }
  return documents.join('---\n');
}
