import { Fragment, useMemo, useState } from 'react';
import { Button, Content, Stack, StackItem, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { FindingChain, upstreamFirsts } from '../chains';
import {
  manifestForAll,
  namespacesForAll,
  namespacesWithDifferentPolicies,
  namespacesWithOneCollector,
} from '../manifests';
import { RecommendationState, TelemetryRecommendation } from '../model';
import {
  evidenceBases,
  formatBytes,
  recommendationCollectorKey,
  sharedFindingsCountedOnce,
  stateOf,
} from '../savings';
import type { Topology } from '../topology';
import { EvidenceBasis } from './EvidenceBasis';
import { ManifestModal } from './ManifestModal';
import './telemetry-advisor.css';

type SharedFindingsProps = {
  /** The recommendations to look for shared findings in. */
  recommendations: TelemetryRecommendation[];
} & (
  | { chains?: undefined; topology?: undefined }
  | {
      /**
       * The chains of the findings on connected collectors, from findingChains over the same
       * recommendations. None when the connections are not known.
       */
      chains: FindingChain[];
      /** The topology the chains were built from. */
      topology: Topology;
    }
);

const NO_CHAINS: FindingChain[] = [];
const NO_TOPOLOGY: Topology = { nodes: [], edges: [], hasCycle: false };

/**
 * Where to drop a chained finding. Each drop names first collectors and the copies that have
 * exactly those first collectors upstream, so dropping it at them removes it from those copies
 * too. unconnected holds the first collectors upstream of no copy: dropping it there removes it
 * from no other collector.
 */
type ChainAdvice = {
  drops: { first: TelemetryRecommendation[]; copies: TelemetryRecommendation[] }[];
  unconnected: TelemetryRecommendation[];
};

/**
 * The advice of a chain: its copies grouped by the first collectors upstream of each, in the
 * order of the copies, and the first collectors upstream of no copy.
 */
function chainAdvice(chain: FindingChain, topology: Topology): ChainAdvice {
  const drops = new Map<string, ChainAdvice['drops'][number]>();
  for (const copy of chain.copies) {
    const first = upstreamFirsts(copy, [chain], topology);
    if (first.length === 0) {
      continue;
    }
    // upstreamFirsts keeps the order of chain.first, so the same firsts give the same key.
    const key = first.map((rec) => chain.first.indexOf(rec)).join(',');
    const drop = drops.get(key) ?? { first, copies: [] };
    drop.copies.push(copy);
    drops.set(key, drop);
  }
  const connected = new Set([...drops.values()].flatMap((drop) => drop.first));
  return {
    drops: [...drops.values()],
    unconnected: chain.first.filter((rec) => !connected.has(rec)),
  };
}

/** Whether a recommendation's policy is applied, so that its collector drops the finding. */
function isApplied(rec: TelemetryRecommendation): boolean {
  return stateOf(rec) === RecommendationState.Applied;
}

/**
 * What a row offers. "all": the manifest for all of recs, the recommendations of the finding (or
 * of the first collectors of its chain that have not applied it), in the namespaces where they
 * qualify. "first": the own manifest of the only first collector of the finding's chain that has
 * not applied it.
 */
type RowAction =
  | {
      kind: 'all';
      recs: TelemetryRecommendation[];
      covered: string[];
      differing: string[];
      single: string[];
    }
  | { kind: 'first'; rec: TelemetryRecommendation };

/**
 * The action of the finding whose manifest is open, while it still offers the kind of manifest
 * that was opened: its own manifest, or a manifest for all that some namespace qualifies for.
 */
function openedAction(
  opened: { fingerprint: string; kind: RowAction['kind'] } | undefined,
  actions: Map<string, RowAction>,
): RowAction | undefined {
  const action = opened && actions.get(opened.fingerprint);
  if (!action || action.kind !== opened?.kind) {
    return undefined;
  }
  return action.kind === 'first' || action.covered.length > 0 ? action : undefined;
}

/** The names of the recommendations' collectors, each once, in their order. */
function collectorNames(recs: TelemetryRecommendation[]): string {
  return [...new Set(recs.map((rec) => rec.spec.collectorRef))].join(', ');
}

/**
 * The findings that are on two or more collectors. "Get manifest for all" gives one
 * TelemetryPolicy per namespace that targets all of that namespace's collectors, for the
 * namespaces where two or more collectors have the finding and were proposed policies that do
 * the same thing (whatever their id, name and description). It is offered when some namespace
 * qualifies. In a namespace where the collectors were proposed different policies, or where only
 * one collector has the finding, each collector's manifest is on its page.
 *
 * A finding on connected collectors (a chain) is advised to be dropped at its first collectors,
 * which removes it from the collectors after them; its volume counts only on the first
 * collectors. The advice names, for each copy, only the first collectors that send to it, and
 * names a first collector that sends to no copy as not connected. A first collector that applied
 * its policy drops the finding already: the row says so, and offers only the manifests of the
 * first collectors that have not applied it. With one of them, the row offers that collector's
 * own manifest; with several, the manifest for all of them only; with none, no manifest.
 */
export function SharedFindings({
  recommendations,
  chains = NO_CHAINS,
  topology = NO_TOPOLOGY,
}: SharedFindingsProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const findings = useMemo(
    () => sharedFindingsCountedOnce(recommendations, chains),
    [recommendations, chains],
  );
  const chainOf = useMemo(
    () => new Map(chains.map((chain) => [chain.fingerprint, chain])),
    [chains],
  );
  const adviceOf = useMemo(
    () => new Map(chains.map((chain) => [chain.fingerprint, chainAdvice(chain, topology)])),
    [chains, topology],
  );
  const [opened, setOpened] = useState<{ fingerprint: string; kind: RowAction['kind'] }>();

  // For each finding, what its row offers: for a finding on parallel collectors or on several
  // first collectors, the namespaces where the collectors were proposed different policies, and
  // whether to offer a manifest for all. A chained finding offers nothing once all of its first
  // collectors applied it.
  const actions = useMemo(
    () =>
      new Map(
        findings.flatMap((finding): [string, RowAction][] => {
          const { fingerprint } = finding;
          const first = chainOf.get(fingerprint)?.first.filter((rec) => !isApplied(rec));
          if (first?.length === 0) {
            return [];
          }
          if (first?.length === 1) {
            return [[fingerprint, { kind: 'first', rec: first[0] }]];
          }
          const recs =
            first ?? recommendations.filter((rec) => rec.spec.fingerprint === fingerprint);
          return [
            [
              fingerprint,
              {
                kind: 'all',
                recs,
                covered: namespacesForAll(recs, fingerprint),
                differing: namespacesWithDifferentPolicies(recs, fingerprint),
                single: namespacesWithOneCollector(recs, fingerprint),
              },
            ],
          ];
        }),
      ),
    [findings, chainOf, recommendations],
  );

  // The open manifest follows the recommendations as they are watched: when its finding no longer
  // offers the same kind of manifest, or no longer qualifies for a policy for all, the dialog
  // closes rather than show another or an empty one.
  const shown = openedAction(opened, actions);
  if (opened !== undefined && !shown) {
    setOpened(undefined);
  }
  const openFingerprint = shown ? opened?.fingerprint : undefined;

  const manifest = useMemo(() => {
    if (!shown || openFingerprint === undefined) {
      return '';
    }
    return shown.kind === 'first'
      ? shown.rec.spec.manifest
      : manifestForAll(shown.recs, openFingerprint);
  }, [shown, openFingerprint]);

  let note: string | undefined;
  let name = '';
  let noteDetail: string | undefined;
  if (shown?.kind === 'first') {
    const { rec } = shown;
    name = rec.metadata?.name ?? rec.spec.policy.id;
    note = t('One policy that targets {{collectors}}.', {
      collectors: recommendationCollectorKey(rec),
    });
  } else if (shown?.kind === 'all') {
    // The collectors of the namespaces that the manifest has a policy for.
    const { recs, covered: namespaces } = shown;
    const covered = [
      ...new Set(
        recs
          .filter((rec) => namespaces.includes(rec.metadata?.namespace ?? ''))
          .map(recommendationCollectorKey),
      ),
    ].sort();
    name = `${openFingerprint}-all`;
    note =
      namespaces.length > 1
        ? t(
            'A TelemetryPolicy is namespaced and applies only to collectors in its own project, so this manifest has one policy per project.',
          )
        : t('One policy that targets {{collectors}}.', { collectors: covered.join(', ') });
    noteDetail = t(
      'It is not linked to a single recommendation, so it is not tracked as Applied on any one recommendation.',
    );
  }

  return (
    <Stack hasGutter>
      <StackItem>
        <Title headingLevel="h2">{t('Same finding on several collectors')}</Title>
      </StackItem>
      {findings.length === 0 ? (
        <StackItem>
          <Content component="p">{t('No finding is on more than one collector.')}</Content>
        </StackItem>
      ) : (
        <>
          <StackItem>
            <Table aria-label={t('Same finding on several collectors')} variant="compact">
              <Thead>
                <Tr>
                  <Th>{t('Finding')}</Th>
                  <Th>{t('Collectors')}</Th>
                  <Th>{t('Volume, 30 days')}</Th>
                  <Th screenReaderText={t('Actions')} />
                </Tr>
              </Thead>
              <Tbody>
                {findings.map((finding) => {
                  const chain = chainOf.get(finding.fingerprint);
                  const advice = adviceOf.get(finding.fingerprint);
                  // The volume counts only the first collectors of a chain, so its basis does too.
                  const bases = evidenceBases(
                    chain?.first ??
                      recommendations.filter((rec) => rec.spec.fingerprint === finding.fingerprint),
                  );
                  const action = actions.get(finding.fingerprint);
                  const {
                    covered = [],
                    differing: excluded = [],
                    single = [],
                  } = action?.kind === 'all' ? action : {};
                  const offered = covered.length > 0;
                  return (
                    <Tr key={finding.fingerprint}>
                      <Td dataLabel={t('Finding')}>
                        {finding.title}
                        {advice?.drops.map((drop) => {
                          const pending = drop.first.filter((rec) => !isApplied(rec));
                          const applied = drop.first.filter(isApplied);
                          return (
                            <Fragment key={drop.copies.map(recommendationCollectorKey).join(',')}>
                              <div className="telemetry-advisor__basis">
                                {pending.length === 0
                                  ? t('Dropped at {{first}}: also removed from {{copies}}', {
                                      first: collectorNames(drop.first),
                                      copies: collectorNames(drop.copies),
                                    })
                                  : t('Drop at {{first}}: also removes it from {{copies}}', {
                                      first: collectorNames(pending),
                                      copies: collectorNames(drop.copies),
                                    })}
                              </div>
                              {pending.length > 0 && applied.length > 0 && (
                                <div className="telemetry-advisor__basis">
                                  {t('Already dropped at {{collectors}}', {
                                    collectors: collectorNames(applied),
                                  })}
                                </div>
                              )}
                            </Fragment>
                          );
                        })}
                        {advice && advice.unconnected.length > 0 && (
                          <div className="telemetry-advisor__basis">
                            {t('Also on {{collectors}} (not connected)', {
                              collectors: collectorNames(advice.unconnected),
                            })}
                          </div>
                        )}
                      </Td>
                      <Td dataLabel={t('Collectors')}>
                        {t('{{n}} collectors', { n: finding.collectors.length })}
                        <div className="telemetry-advisor__basis">
                          {finding.collectors.join(', ')}
                        </div>
                      </Td>
                      <Td dataLabel={t('Volume, 30 days')}>
                        {t('about {{bytes}}', { bytes: formatBytes(finding.bytes) })}
                        <EvidenceBasis bases={bases} />
                      </Td>
                      <Td isActionCell>
                        {action?.kind === 'first' && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setOpened({ fingerprint: finding.fingerprint, kind: 'first' })
                            }
                          >
                            {t('Get manifest')}
                          </Button>
                        )}
                        {offered && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setOpened({ fingerprint: finding.fingerprint, kind: 'all' })
                            }
                          >
                            {t('Get manifest for all')}
                          </Button>
                        )}
                        {offered && excluded.length > 0 && (
                          <div className="telemetry-advisor__basis">
                            {t(
                              "In {{projects}}, collectors were proposed different policies; get each collector's manifest from its page.",
                              { projects: excluded.join(', ') },
                            )}
                          </div>
                        )}
                        {offered && single.length > 0 && (
                          <div className="telemetry-advisor__basis">
                            {t(
                              'In {{projects}}, only one collector has this finding; get its manifest from its page.',
                              { projects: single.join(', ') },
                            )}
                          </div>
                        )}
                        {action?.kind === 'all' && !offered && (
                          <div className="telemetry-advisor__basis">
                            {excluded.length > 0
                              ? t(
                                  "Collectors were proposed different policies; get each collector's manifest from its page.",
                                )
                              : t(
                                  "Each project has only one collector with this finding; get each collector's manifest from its page.",
                                )}
                          </div>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </StackItem>
          <StackItem>
            <Content component="small">
              {chains.length > 0
                ? t(
                    'The volume adds up the estimates of each collector, but counts a finding on connected collectors once, at the first collectors: the collectors after them receive the same records.',
                  )
                : t(
                    'The volume adds up the estimates of each collector. When one collector forwards to another, the same records count on both.',
                  )}
            </Content>
          </StackItem>
        </>
      )}
      {shown && (
        <ManifestModal
          name={name}
          manifest={manifest}
          note={note}
          noteDetail={noteDetail}
          isOpen
          onClose={() => setOpened(undefined)}
        />
      )}
    </Stack>
  );
}
