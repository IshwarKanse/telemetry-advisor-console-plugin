import { loadAll } from 'js-yaml';
import { ANNOTATION_RECOMMENDATION, PolicySpec, TelemetryPolicy } from './model';
import {
  manifestForAll,
  namespacesForAll,
  namespacesWithDifferentPolicies,
  namespacesWithOneCollector,
  offersPolicyForAll,
} from './manifests';
import { logPolicy, recommendation } from './test-fixtures';

const MATCHER_FIELDS = [
  'logField',
  'logAttribute',
  'resourceAttribute',
  'scopeAttribute',
  'traceField',
  'spanAttribute',
];
const MATCHER_CONDITIONS = ['exact', 'regex', 'startsWith', 'endsWith', 'contains', 'exists'];
const DNS1123_SUBDOMAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;

/**
 * The structural rules of the TelemetryPolicy CRD (apis/v1alpha1/telemetrypolicy_types.go of
 * the operator) that a manifest must meet before the API server accepts it.
 */
function structuralErrors(doc: TelemetryPolicy): string[] {
  const errors: string[] = [];
  if (doc.apiVersion !== 'opentelemetry.io/v1alpha1') errors.push('apiVersion');
  if (doc.kind !== 'TelemetryPolicy') errors.push('kind');
  const name = doc.metadata?.name ?? '';
  if (!DNS1123_SUBDOMAIN.test(name) || name.length > 253) errors.push('metadata.name');
  if (!doc.metadata?.namespace) errors.push('metadata.namespace');
  const { targetRefs, selector, policy } = doc.spec ?? ({} as TelemetryPolicy['spec']);
  if ((targetRefs !== undefined && targetRefs.length > 0) === (selector !== undefined)) {
    errors.push('exactly one of targetRefs or selector must be set');
  }
  for (const ref of targetRefs ?? []) {
    if (!ref.name) errors.push('targetRefs[].name');
  }
  if (!policy?.id) errors.push('policy.id');
  if (!policy?.name) errors.push('policy.name');
  if ((policy?.log !== undefined) === (policy?.trace !== undefined)) {
    errors.push('exactly one of log or trace must be set');
  }
  const match = policy?.log?.match ?? policy?.trace?.match ?? [];
  if (match.length < 1 || match.length > 32) errors.push('match: 1 to 32 items');
  for (const matcher of match) {
    const keys = Object.keys(matcher);
    if (keys.filter((k) => MATCHER_FIELDS.includes(k)).length !== 1) errors.push('matcher field');
    if (keys.filter((k) => MATCHER_CONDITIONS.includes(k)).length !== 1) {
      errors.push('matcher condition');
    }
  }
  const keep = policy?.log?.keep;
  if (keep !== undefined && !/^(all|none|(100|[1-9]?[0-9])%|[0-9]+\/(s|m))$/.test(keep)) {
    errors.push('log.keep');
  }
  const percentage = policy?.trace?.keep?.percentage;
  if (percentage !== undefined && (percentage < 0 || percentage > 100)) {
    errors.push('trace.keep.percentage');
  }
  return errors;
}

function documents(yaml: string): TelemetryPolicy[] {
  return loadAll(yaml) as TelemetryPolicy[];
}

const tracePolicy: PolicySpec = {
  id: 'advisor-gw-fff',
  name: 'Health check traces',
  trace: {
    match: [
      { spanAttribute: 'url.path', exact: '/healthz' },
      { resourceAttribute: 'k8s.namespace.name', exact: 'payments', negate: true },
    ],
    keep: { percentage: 0 },
  },
};

describe('manifestForAll', () => {
  it('gives one policy that targets every collector of the namespace', () => {
    const agent = recommendation({ collector: 'agent', fingerprint: 'aaa' });
    const gw = recommendation({ collector: 'gw', fingerprint: 'aaa' });
    const other = recommendation({ collector: 'gw', fingerprint: 'bbb' });

    const yaml = manifestForAll([gw, other, agent], 'aaa');
    const docs = documents(yaml);

    expect(docs).toHaveLength(1);
    expect(docs[0].metadata?.name).toBe('advisor-aaa');
    expect(docs[0].metadata?.namespace).toBe('observability');
    expect(docs[0].spec.targetRefs).toEqual([{ name: 'agent' }, { name: 'gw' }]);
    expect(docs[0].spec.selector).toBeUndefined();
    // The collectors' own policies have their own ids (R65); the policy for all has its own.
    expect(agent.spec.policy.id).toBe('advisor-agent-aaa');
    expect(gw.spec.policy.id).toBe('advisor-gw-aaa');
    // Built from the first recommendation by collector, agent's, with the id advisor-<fingerprint>.
    expect(docs[0].spec.policy).toEqual({ ...agent.spec.policy, id: 'advisor-aaa' });
  });

  it('combines policies that differ only in id, name and description', () => {
    const agent = recommendation({
      collector: 'agent',
      fingerprint: 'aaa',
      policy: { ...logPolicy('aaa', 'Probe logs', 'agent'), description: 'Probes of agent' },
    });
    const gw = recommendation({
      collector: 'gw',
      fingerprint: 'aaa',
      policy: { ...logPolicy('aaa', 'Readiness probe logs', 'gw'), enabled: true },
    });

    const docs = documents(manifestForAll([gw, agent], 'aaa'));

    expect(offersPolicyForAll([gw, agent], 'aaa')).toBe(true);
    expect(namespacesWithDifferentPolicies([gw, agent], 'aaa')).toEqual([]);
    expect(docs).toHaveLength(1);
    expect(docs[0].metadata?.name).toBe('advisor-aaa');
    expect(docs[0].spec.targetRefs).toEqual([{ name: 'agent' }, { name: 'gw' }]);
    // id advisor-<fingerprint>; name and description from the first recommendation, agent's.
    expect(docs[0].spec.policy).toEqual({
      ...agent.spec.policy,
      id: 'advisor-aaa',
      name: 'Probe logs',
      description: 'Probes of agent',
    });
  });

  it('leaves out the annotation that links a policy to one recommendation and says why', () => {
    const yaml = manifestForAll(
      [
        recommendation({ collector: 'agent', fingerprint: 'aaa' }),
        recommendation({ collector: 'gw', fingerprint: 'aaa' }),
      ],
      'aaa',
    );

    expect(documents(yaml)[0].metadata?.annotations?.[ANNOTATION_RECOMMENDATION]).toBeUndefined();
    expect(yaml).not.toContain(`${ANNOTATION_RECOMMENDATION}:`);
    expect(yaml).toMatch(/^# .*advisor\.opentelemetry\.io\/recommendation.*$/m);
    expect(yaml).toMatch(
      /^# It can be used instead of the per-collector policies advisor-<collector>-aaa in observability: if you committed one of them, remove it when you commit this policy\.$/m,
    );
    expect(yaml).not.toMatch(/replaces/);
  });

  it('keeps the other labels and annotations of the first manifest', () => {
    const docs = documents(
      manifestForAll(
        [
          recommendation({
            collector: 'agent',
            fingerprint: 'aaa',
            manifestLabels: { team: 'platform' },
            manifestAnnotations: { 'example.com/owner': 'observability' },
          }),
          recommendation({ collector: 'gw', fingerprint: 'aaa' }),
        ],
        'aaa',
      ),
    );

    expect(docs[0].metadata?.labels).toEqual({ team: 'platform' });
    expect(docs[0].metadata?.annotations).toEqual({ 'example.com/owner': 'observability' });
  });

  it('gives one policy per namespace for a finding shared across two namespaces', () => {
    const yaml = manifestForAll(
      [
        recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
        recommendation({ namespace: 'payments', collector: 'edge', fingerprint: 'aaa' }),
        recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
        recommendation({ namespace: 'observability', collector: 'agent', fingerprint: 'aaa' }),
      ],
      'aaa',
    );
    const docs = documents(yaml);

    expect(docs).toHaveLength(2);
    expect(yaml).toMatch(/^---$/m);
    expect(docs.map((d) => d.metadata?.namespace)).toEqual(['observability', 'payments']);
    expect(docs.map((d) => d.metadata?.name)).toEqual(['advisor-aaa', 'advisor-aaa']);
    expect(docs[0].spec.targetRefs).toEqual([{ name: 'agent' }, { name: 'gw' }]);
    expect(docs[1].spec.targetRefs).toEqual([{ name: 'edge' }, { name: 'gw' }]);
    expect(yaml).toMatch(/^# .*namespaced.*$/m);
  });

  it('gives no policy for a namespace where only one collector has the finding', () => {
    // payments/gw's own manifest is better: it is linked to its recommendation.
    const recs = [
      recommendation({ namespace: 'observability', collector: 'agent', fingerprint: 'aaa' }),
      recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
      recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
      recommendation({
        name: 'gw-aaa-again',
        namespace: 'payments',
        collector: 'gw',
        fingerprint: 'aaa',
      }),
    ];
    const yaml = manifestForAll(recs, 'aaa');
    const docs = documents(yaml);

    expect(docs).toHaveLength(1);
    expect(docs[0].metadata?.namespace).toBe('observability');
    expect(yaml).not.toContain('payments');
    expect(yaml).not.toMatch(/namespaced/);
    expect(namespacesForAll(recs, 'aaa')).toEqual(['observability']);
    expect(namespacesWithOneCollector(recs, 'aaa')).toEqual(['payments']);
    expect(manifestForAll(recs.slice(2), 'aaa')).toBe('');
  });

  it('gives no policy when the collectors were proposed different keeps', () => {
    const log = logPolicy('aaa', 'Probe logs');
    const sampled: PolicySpec = { ...log, log: { ...log.log!, keep: '10%' } };
    const sampledTraces: PolicySpec = {
      ...tracePolicy,
      trace: { ...tracePolicy.trace!, keep: { percentage: 10 } },
    };
    const logs = [
      recommendation({ collector: 'agent', fingerprint: 'aaa', policy: log }),
      recommendation({ collector: 'gw', fingerprint: 'aaa', policy: sampled }),
    ];
    const traces = [
      recommendation({ collector: 'agent', fingerprint: 'fff', policy: tracePolicy }),
      recommendation({ collector: 'gw', fingerprint: 'fff', policy: sampledTraces }),
    ];

    expect(manifestForAll(logs, 'aaa')).toBe('');
    expect(namespacesWithDifferentPolicies(logs, 'aaa')).toEqual(['observability']);
    expect(offersPolicyForAll(logs, 'aaa')).toBe(false);
    expect(manifestForAll(traces, 'fff')).toBe('');
    expect(namespacesWithDifferentPolicies(traces, 'fff')).toEqual(['observability']);
    expect(offersPolicyForAll(traces, 'fff')).toBe(false);
  });

  it('produces policies that meet the structural rules of the CRD', () => {
    const logYaml = manifestForAll(
      [
        recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
        recommendation({ namespace: 'payments', collector: 'agent', fingerprint: 'aaa' }),
        recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
        recommendation({ namespace: 'observability', collector: 'agent', fingerprint: 'aaa' }),
      ],
      'aaa',
    );
    const traceYaml = manifestForAll(
      [
        recommendation({
          collector: 'gw',
          fingerprint: 'fff',
          signal: 'traces',
          policy: tracePolicy,
        }),
        recommendation({
          collector: 'agent',
          fingerprint: 'fff',
          signal: 'traces',
          policy: { ...tracePolicy, id: 'advisor-agent-fff' },
        }),
      ],
      'fff',
    );

    const docs = [...documents(logYaml), ...documents(traceYaml)];
    expect(docs).toHaveLength(3);
    for (const doc of docs) {
      expect(structuralErrors(doc)).toEqual([]);
    }
  });

  it('keeps the policy exactly, including regular expressions and YAML-like values', () => {
    const policy: PolicySpec = {
      ...logPolicy('aaa', 'Probe logs: "kube-probe" #1'),
      log: {
        match: [
          { logField: 'body', regex: '^GET /(healthz|readyz): .* kube-probe/[0-9.]+ \\$x$' },
          { logAttribute: 'flag', exact: 'yes' },
          { logAttribute: 'code', exact: '0755' },
          { logAttribute: 'dash', startsWith: '- [x]: {y}' },
          { logAttribute: 'multi', contains: 'line one\nline two' },
        ],
        keep: 'none',
      },
    };
    const docs = documents(
      manifestForAll(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy }),
        ],
        'aaa',
      ),
    );

    expect(docs[0].spec.policy).toEqual({ ...policy, id: 'advisor-aaa' });
  });

  it('quotes every string, so that YAML 1.1 parsers do not read a number-like value as a number', () => {
    // Go YAML parsers that follow YAML 1.1, as kubectl does, read 1_000 as the integer 1000.
    const policy: PolicySpec = {
      ...logPolicy('aaa', 'Probe logs'),
      log: {
        match: [
          { logAttribute: 'count', exact: '1_000' },
          { logAttribute: 'mode', exact: '0b1_0' },
          { logAttribute: 'size', startsWith: '+1_000.5' },
        ],
        keep: 'none',
      },
    };
    const yaml = manifestForAll(
      [
        recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
        recommendation({ collector: 'gw', fingerprint: 'aaa', policy }),
      ],
      'aaa',
    );

    expect(yaml).toMatch(/^ +exact: '1_000'$/m);
    expect(yaml).toMatch(/^ +exact: '0b1_0'$/m);
    expect(yaml).toMatch(/^ +startsWith: '\+1_000\.5'$/m);
    expect(yaml).toMatch(/^ +name: 'advisor-aaa'$/m);
    expect(yaml).toMatch(/^kind: 'TelemetryPolicy'$/m);
    expect(documents(yaml)[0].spec.policy).toEqual({ ...policy, id: 'advisor-aaa' });
  });

  it('gives no policy for a namespace whose collectors were proposed different policies', () => {
    const agentPolicy = logPolicy('aaa', 'Probe logs');
    const gwPolicy: PolicySpec = {
      ...agentPolicy,
      log: {
        ...agentPolicy.log!,
        match: [
          ...agentPolicy.log!.match,
          { resourceAttribute: 'k8s.namespace.name', exact: 'payments', negate: true },
        ],
      },
    };

    const differing = manifestForAll(
      [
        recommendation({ collector: 'agent', fingerprint: 'aaa', policy: agentPolicy }),
        recommendation({ collector: 'gw', fingerprint: 'aaa', policy: gwPolicy }),
      ],
      'aaa',
    );

    expect(differing).toBe('');
  });

  it('gives policies only for the namespaces whose collectors agree', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const other: PolicySpec = { ...policy, log: { match: [{ logField: 'body', exists: true }] } };

    const docs = documents(
      manifestForAll(
        [
          recommendation({
            namespace: 'observability',
            collector: 'agent',
            fingerprint: 'aaa',
            policy,
          }),
          recommendation({
            namespace: 'observability',
            collector: 'gw',
            fingerprint: 'aaa',
            policy: other,
          }),
          recommendation({ namespace: 'payments', collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa', policy }),
        ],
        'aaa',
      ),
    );

    expect(docs).toHaveLength(1);
    expect(docs[0].metadata?.namespace).toBe('payments');
    expect(docs[0].spec.targetRefs).toEqual([{ name: 'agent' }, { name: 'gw' }]);
  });

  it('is empty when no recommendation has the fingerprint', () => {
    expect(manifestForAll([recommendation({ fingerprint: 'bbb' })], 'aaa')).toBe('');
  });

  it('keeps values from the cluster on one comment line', () => {
    const yaml = manifestForAll(
      [
        recommendation({ collector: 'agent', fingerprint: 'aaa' }),
        recommendation({ collector: 'gw\r\nkind: Secret\u2028x\u0085y', fingerprint: 'aaa' }),
      ],
      'aaa',
    );

    for (const line of yaml.split('\n')) {
      expect(line).not.toMatch(/^kind: Secret/);
    }
    expect(yaml).not.toMatch(/[\r\u0085\u2028\u2029]/);
    const docs = documents(yaml);
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBe('TelemetryPolicy');
  });
});

describe('offersPolicyForAll', () => {
  it('is true when two collectors of a namespace were proposed the same policy', () => {
    expect(
      offersPolicyForAll(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa' }),
          recommendation({ collector: 'gw', fingerprint: 'aaa' }),
        ],
        'aaa',
      ),
    ).toBe(true);
  });

  it('is false when each namespace has only one collector with the finding', () => {
    // A policy for one collector is worse than that collector's own manifest, which is linked
    // to its recommendation.
    expect(
      offersPolicyForAll(
        [
          recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
          recommendation({
            name: 'again',
            namespace: 'payments',
            collector: 'gw',
            fingerprint: 'aaa',
          }),
        ],
        'aaa',
      ),
    ).toBe(false);
  });

  it('is false when the collectors of the namespace were proposed different policies', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const other: PolicySpec = { ...policy, log: { match: [{ logField: 'body', exists: true }] } };

    expect(
      offersPolicyForAll(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: other }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa', policy }),
        ],
        'aaa',
      ),
    ).toBe(false);
  });

  it('is true when one namespace qualifies, whatever the others', () => {
    expect(
      offersPolicyForAll(
        [
          recommendation({ namespace: 'observability', collector: 'agent', fingerprint: 'aaa' }),
          recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
        ],
        'aaa',
      ),
    ).toBe(true);
  });

  it('is false when no recommendation has the fingerprint', () => {
    expect(offersPolicyForAll([recommendation({ fingerprint: 'bbb' })], 'aaa')).toBe(false);
  });
});

describe('namespacesWithDifferentPolicies', () => {
  it('is empty when every collector of each namespace was proposed the same policy', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const other: PolicySpec = { ...policy, log: { match: [{ logField: 'body', exists: true }] } };

    expect(
      namespacesWithDifferentPolicies(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: { ...policy } }),
          // Another namespace may have another policy: it gets its own TelemetryPolicy.
          recommendation({ namespace: 'payments', fingerprint: 'aaa', policy: other }),
        ],
        'aaa',
      ),
    ).toEqual([]);
  });

  it('ignores the order of the keys of the policy', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const reordered = JSON.parse(
      JSON.stringify({ log: policy.log, name: policy.name, id: policy.id }),
    ) as PolicySpec;

    expect(
      namespacesWithDifferentPolicies(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: reordered }),
        ],
        'aaa',
      ),
    ).toEqual([]);
  });

  it('ignores the id, name and description of the policies', () => {
    expect(
      namespacesWithDifferentPolicies(
        [
          recommendation({
            collector: 'agent',
            fingerprint: 'aaa',
            policy: logPolicy('aaa', 'Probe logs', 'agent'),
          }),
          recommendation({
            collector: 'gw',
            fingerprint: 'aaa',
            policy: { ...logPolicy('aaa', 'Readiness probes', 'gw'), description: 'gw probes' },
          }),
        ],
        'aaa',
      ),
    ).toEqual([]);
  });

  it('counts an unset enabled as enabled', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const differing = (enabled: boolean) =>
      namespacesWithDifferentPolicies(
        [
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: { ...policy, enabled } }),
        ],
        'aaa',
      );

    expect(differing(true)).toEqual([]);
    expect(differing(false)).toEqual(['observability']);
  });

  it('lists the namespaces whose collectors were proposed policies that do different things', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const stricter: PolicySpec = {
      ...policy,
      log: { match: [...policy.log!.match, { logAttribute: 'x', exists: true }] },
    };
    const transformed: PolicySpec = {
      ...policy,
      log: { ...policy.log!, transform: { remove: [{ logAttribute: 'user.id' }] } },
    };

    expect(
      namespacesWithDifferentPolicies(
        [
          recommendation({ namespace: 'payments', collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({
            namespace: 'payments',
            collector: 'gw',
            fingerprint: 'aaa',
            policy: stricter,
          }),
          recommendation({
            namespace: 'observability',
            collector: 'agent',
            fingerprint: 'aaa',
            policy,
          }),
          recommendation({
            namespace: 'observability',
            collector: 'gw',
            fingerprint: 'aaa',
            policy: transformed,
          }),
          recommendation({
            namespace: 'shop',
            collector: 'gw',
            fingerprint: 'bbb',
            policy: stricter,
          }),
          recommendation({ namespace: 'shop', collector: 'agent', fingerprint: 'bbb', policy }),
        ],
        'aaa',
      ),
    ).toEqual(['observability', 'payments']);
  });
});
