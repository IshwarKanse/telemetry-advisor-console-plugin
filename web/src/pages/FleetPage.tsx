import { useMemo } from 'react';
import { DocumentTitle } from '@openshift-console/dynamic-plugin-sdk';
import { Alert, Content, PageSection, Stack, StackItem, Title } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { findingChains } from '../chains';
import { CollectorsTable } from '../components/CollectorsTable';
import { LoadingState } from '../components/LoadingState';
import { LoadErrorState, NoFindingsState } from '../components/PageStates';
import { hasCollectorEdge, isForbidden, PipelineStrip } from '../components/PipelineStrip';
import { SharedFindings } from '../components/SharedFindings';
import { useCollectors, useLogForwarders, useRecommendations } from '../hooks/useAdvisorData';
import { RecommendationState } from '../model';
import {
  appliedPolicyCount,
  byCollector,
  collectorKey,
  groupByCollector,
  stateOf,
} from '../savings';
import { buildTopology } from '../topology';
import '../components/telemetry-advisor.css';

/**
 * The collectors with findings in all projects, and the findings that are on several
 * collectors. When a collector sends to another, the pipeline of the collectors is drawn above
 * them, and a finding on connected collectors is advised to be dropped at the first one. The
 * collectors and log forwarders that show the connections never hold up the page: until they are
 * read, or when they cannot be, the page shows no connections.
 */
export default function FleetPage() {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const [recommendations, loaded, loadError] = useRecommendations();
  const [collectors, collectorsLoaded, collectorsError] = useCollectors();
  const [forwarders, forwardersLoaded, forwardersError] = useLogForwarders();

  const all = useMemo(() => recommendations ?? [], [recommendations]);
  // A stale finding is no longer seen on its collector, so a policy for all should not target it.
  const current = useMemo(
    () => all.filter((rec) => stateOf(rec) !== RecommendationState.Stale),
    [all],
  );

  // A watch that has not loaded or has failed counts as no resources. Without the log forwarders
  // there are no sources; without the collectors there are no connections at all.
  const topology = useMemo(
    () =>
      buildTopology(
        collectorsLoaded && !collectorsError ? (collectors ?? []) : [],
        forwardersLoaded && !forwardersError ? (forwarders ?? []) : [],
      ),
    [collectors, collectorsLoaded, collectorsError, forwarders, forwardersLoaded, forwardersError],
  );
  // The chains come from the same non-Stale recommendations that SharedFindings counts.
  const chains = useMemo(() => findingChains(current, topology), [current, topology]);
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

  let body;
  if (loadError) {
    body = <LoadErrorState error={loadError} />;
  } else if (!loaded) {
    body = <LoadingState />;
  } else if (all.length === 0) {
    body = <NoFindingsState fleet />;
  } else {
    body = (
      <Stack hasGutter>
        {hasCollectorEdge(topology) && (
          <StackItem>
            <Stack hasGutter>
              <StackItem>
                <Title headingLevel="h2">{t('Pipeline')}</Title>
              </StackItem>
              <StackItem>
                <PipelineStrip topology={topology} summaries={summaries} policies={policies} />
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
          <CollectorsTable recommendations={all} />
        </StackItem>
        <StackItem>
          <SharedFindings recommendations={current} chains={chains} topology={topology} />
        </StackItem>
      </Stack>
    );
  }

  return (
    <>
      <DocumentTitle>{t('Telemetry advisor')}</DocumentTitle>
      <PageSection>
        <Title headingLevel="h1">{t('Telemetry advisor')}</Title>
        <Content component="p">{t('Collectors with findings in all projects.')}</Content>
      </PageSection>
      <PageSection>{body}</PageSection>
    </>
  );
}
