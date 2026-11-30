import { useMemo, useState } from 'react';
import { DocumentTitle, Timestamp } from '@openshift-console/dynamic-plugin-sdk';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Content,
  Flex,
  FlexItem,
  PageSection,
  Stack,
  StackItem,
  Title,
} from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { findingChains, upstreamFirsts, upstreamSavings } from '../chains';
import { EvidenceBasis } from '../components/EvidenceBasis';
import { FindingDetail } from '../components/FindingDetail';
import { FindingsTable } from '../components/FindingsTable';
import { LoadingState } from '../components/LoadingState';
import { LoadErrorState, NoFindingsState } from '../components/PageStates';
import {
  hasCollectorEdge,
  isForbidden,
  pipelineAround,
  PipelineStrip,
} from '../components/PipelineStrip';
import { SummaryCards } from '../components/SummaryCards';
import { VolumeBar } from '../components/VolumeBar';
import {
  useAdvisors,
  useCollectors,
  useLogForwarders,
  useRecommendations,
} from '../hooks/useAdvisorData';
import { RecommendationState, TelemetryRecommendation } from '../model';
import {
  appliedPolicyCount,
  byCollector,
  collectorKey,
  formatBytes,
  groupByCollector,
  rankRecommendations,
  stateOf,
  summarize,
  summaryBases,
} from '../savings';
import { buildTopology } from '../topology';

const FLEET_PATH = '/observe/telemetry-advisor';

/** The names of the recommendations' collectors, each once, sorted. */
function collectorNames(recs: TelemetryRecommendation[]): string[] {
  return [...new Set(recs.map((rec) => rec.spec.collectorRef))].sort();
}

/**
 * The findings of one collector: summary cards, volume bar, ranked findings and detail panel.
 *
 * When a collector sends to this one or this one sends to another, the pipeline around it is
 * drawn above them. A finding that is also on a first collector upstream is labelled with that
 * collector, and its detail advises dropping it there; once every such collector applied its
 * policy, the finding is labelled as dropped upstream. The cards and the table keep this
 * collector's own numbers; the lines under "Could be saved" say how much of it the first
 * collectors upstream can drop, and how much of it they drop already. The collectors, the log forwarders and the recommendations of all
 * projects that show the connections never hold up the page: until they are read, or when they
 * cannot be, the page shows no connections.
 */
export default function CollectorPage() {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const { namespace = '', collector = '' } = useParams<{ namespace: string; collector: string }>();

  const [recommendations, loaded, loadError] = useRecommendations(namespace, collector);
  // The recommendations of all projects, only for the connections: the chains and the strip.
  const [everywhere, everywhereLoaded, everywhereError] = useRecommendations();
  const [advisors] = useAdvisors(namespace);
  const [collectors, collectorsLoaded, collectorsError] = useCollectors();
  const [forwarders, forwardersLoaded, forwardersError] = useLogForwarders();
  const [selected, setSelected] = useState<string>();

  const ranked = useMemo(
    () =>
      rankRecommendations(
        (recommendations ?? []).filter((rec) => rec.spec?.collectorRef === collector),
      ),
    [recommendations, collector],
  );
  const summary = useMemo(() => summarize(ranked), [ranked]);
  // The windows of the findings that the numbers sum: stale findings count in none of them.
  const bases = useMemo(() => summaryBases(ranked), [ranked]);
  const current = ranked.find((rec) => rec.metadata?.name === selected) ?? ranked[0];

  // A watch that has not loaded or has failed counts as no resources, as on the fleet page.
  const topology = useMemo(
    () =>
      buildTopology(
        collectorsLoaded && !collectorsError ? (collectors ?? []) : [],
        forwardersLoaded && !forwardersError ? (forwarders ?? []) : [],
      ),
    [collectors, collectorsLoaded, collectorsError, forwarders, forwardersLoaded, forwardersError],
  );
  const everywhereRead = everywhereLoaded && !everywhereError;
  const all = useMemo(
    () => (everywhereRead ? (everywhere ?? []) : []),
    [everywhereRead, everywhere],
  );
  // The chains come from the recommendations that are not Stale, as findingChains requires.
  const chains = useMemo(
    () =>
      findingChains(
        all.filter((rec) => stateOf(rec) !== RecommendationState.Stale),
        topology,
      ),
    [all, topology],
  );
  // For each of this collector's findings, by name, the recommendations of the first collectors
  // upstream of it: none unless it is a downstream copy.
  const firstsOf = useMemo(
    () =>
      new Map(
        ranked.map((rec) => [rec.metadata?.name ?? '', upstreamFirsts(rec, chains, topology)]),
      ),
    [ranked, chains, topology],
  );
  // The labels of the table: where a copy is also, or, once every first collector upstream of it
  // applied its policy, where it is dropped already.
  const { upstream, dropped } = useMemo(() => {
    const copies = [...firstsOf].filter(([, firsts]) => firsts.length > 0);
    const isDropped = (firsts: TelemetryRecommendation[]) =>
      firsts.every((first) => stateOf(first) === RecommendationState.Applied);
    const labels = (applied: boolean) =>
      Object.fromEntries(
        copies
          .filter(([, firsts]) => isDropped(firsts) === applied)
          .map(([name, firsts]) => [name, collectorNames(firsts)]),
      );
    return { upstream: labels(false), dropped: labels(true) };
  }, [firstsOf]);
  // The lines under "Could be saved": how much of it the first collectors upstream can still drop,
  // and how much of it they drop already, which counts here until the copies go Stale. The
  // numbers themselves stay this collector's own.
  const proposedNotes = useMemo(() => {
    const { droppable, dropped } = upstreamSavings(ranked, chains, topology);
    const notes: string[] = [];
    if (droppable.firsts.length > 0) {
      notes.push(
        t('Includes {{bytes}} that {{collectors}} can drop upstream', {
          bytes: formatBytes(droppable.bytes),
          collectors: collectorNames(droppable.firsts).join(', '),
        }),
      );
    }
    if (dropped.firsts.length > 0) {
      notes.push(
        t(
          'Includes {{bytes}} already dropped upstream at {{collectors}}; it leaves this number once the finding goes Stale.',
          {
            bytes: formatBytes(dropped.bytes),
            collectors: collectorNames(dropped.firsts).join(', '),
          },
        ),
      );
    }
    return notes;
  }, [ranked, chains, topology, t]);

  // The strip is drawn only when this collector sends to or receives from another collector.
  const key = collectorKey(namespace, collector);
  const showPipeline = useMemo(
    () => everywhereRead && hasCollectorEdge(pipelineAround(topology, key)),
    [everywhereRead, topology, key],
  );
  const summaries = useMemo(() => byCollector(all), [all]);
  const policies = useMemo(
    () =>
      Object.fromEntries(
        groupByCollector(all).map((group) => [
          collectorKey(group.namespace, group.collector),
          appliedPolicyCount(group.recommendations),
        ]),
      ),
    [all],
  );

  const lastAnalysis = useMemo(() => {
    const times = (advisors ?? [])
      .flatMap((advisor) => advisor.status?.collectors ?? [])
      .filter((status) => status.name === collector && status.lastAnalysis)
      .map((status) => status.lastAnalysis as string)
      .sort();
    return times[times.length - 1];
  }, [advisors, collector]);

  let body;
  if (loadError) {
    body = <LoadErrorState error={loadError} />;
  } else if (!loaded) {
    body = <LoadingState />;
  } else if (ranked.length === 0) {
    body = <NoFindingsState />;
  } else {
    body = (
      <Stack hasGutter>
        {showPipeline && (
          <StackItem>
            <Stack hasGutter>
              <StackItem>
                <Title headingLevel="h2">{t('Pipeline')}</Title>
              </StackItem>
              <StackItem>
                <PipelineStrip
                  topology={topology}
                  summaries={summaries}
                  policies={policies}
                  focus={key}
                />
              </StackItem>
            </Stack>
          </StackItem>
        )}
        {isForbidden(collectorsError) && (
          <StackItem>
            <Alert
              isInline
              isPlain
              variant="info"
              title={t(
                'Collector connections are not shown: you cannot list OpenTelemetryCollectors',
              )}
            />
          </StackItem>
        )}
        <StackItem>
          <SummaryCards summary={summary} bases={bases} proposedNotes={proposedNotes} />
        </StackItem>
        <StackItem>
          <VolumeBar summary={summary} bases={bases.volume} />
        </StackItem>
        <StackItem>
          <FindingsTable
            recommendations={ranked}
            selected={current?.metadata?.name}
            onSelect={setSelected}
            upstream={upstream}
            dropped={dropped}
          />
        </StackItem>
        {current && (
          <StackItem>
            <FindingDetail
              key={current.metadata?.uid ?? current.metadata?.name}
              recommendation={current}
              firsts={firstsOf.get(current.metadata?.name ?? '')}
            />
          </StackItem>
        )}
      </Stack>
    );
  }

  return (
    <>
      <DocumentTitle>{t('Telemetry advisor')}</DocumentTitle>
      <PageSection>
        <Breadcrumb>
          <BreadcrumbItem render={() => <Link to={FLEET_PATH}>{t('Telemetry advisor')}</Link>} />
          <BreadcrumbItem isActive>{collector}</BreadcrumbItem>
        </Breadcrumb>
        <Flex
          justifyContent={{ default: 'justifyContentSpaceBetween' }}
          alignItems={{ default: 'alignItemsBaseline' }}
        >
          <FlexItem>
            <Title headingLevel="h1">{t('Telemetry advisor')}</Title>
          </FlexItem>
          <FlexItem>
            <Content component="p">
              {t('Collector: {{collector}} ({{namespace}})', { collector, namespace })}
            </Content>
          </FlexItem>
        </Flex>
        <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
          {lastAnalysis && (
            <>
              <FlexItem>{t('Analysed')}</FlexItem>
              <FlexItem>
                <Timestamp timestamp={lastAnalysis} />
              </FlexItem>
            </>
          )}
          <FlexItem>
            <EvidenceBasis bases={bases.volume} />
          </FlexItem>
        </Flex>
      </PageSection>
      <PageSection>{body}</PageSection>
    </>
  );
}
