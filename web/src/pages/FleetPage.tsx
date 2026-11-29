import { useMemo } from 'react';
import { DocumentTitle } from '@openshift-console/dynamic-plugin-sdk';
import { Content, PageSection, Stack, StackItem, Title } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { CollectorsTable } from '../components/CollectorsTable';
import { LoadingState } from '../components/LoadingState';
import { LoadErrorState, NoFindingsState } from '../components/PageStates';
import { SharedFindings } from '../components/SharedFindings';
import { useRecommendations } from '../hooks/useAdvisorData';
import { RecommendationState } from '../model';
import { stateOf } from '../savings';
import '../components/telemetry-advisor.css';

/**
 * The collectors with findings in all projects, and the findings that are on several
 * collectors.
 */
export default function FleetPage() {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const [recommendations, loaded, loadError] = useRecommendations();

  const all = useMemo(() => recommendations ?? [], [recommendations]);
  // A stale finding is no longer seen on its collector, so a policy for all should not target it.
  const current = useMemo(
    () => all.filter((rec) => stateOf(rec) !== RecommendationState.Stale),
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
        <StackItem>
          <CollectorsTable recommendations={all} />
        </StackItem>
        <StackItem>
          <SharedFindings recommendations={current} />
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
