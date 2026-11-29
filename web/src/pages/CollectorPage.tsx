import { useMemo, useState } from 'react';
import { DocumentTitle, Timestamp } from '@openshift-console/dynamic-plugin-sdk';
import {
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
import { EvidenceBasis } from '../components/EvidenceBasis';
import { FindingDetail } from '../components/FindingDetail';
import { FindingsTable } from '../components/FindingsTable';
import { LoadingState } from '../components/LoadingState';
import { LoadErrorState, NoFindingsState } from '../components/PageStates';
import { SummaryCards } from '../components/SummaryCards';
import { VolumeBar } from '../components/VolumeBar';
import { useAdvisors, useRecommendations } from '../hooks/useAdvisorData';
import { rankRecommendations, summarize, summaryBases } from '../savings';

const FLEET_PATH = '/observe/telemetry-advisor';

/** The findings of one collector: summary cards, volume bar, ranked findings and detail panel. */
export default function CollectorPage() {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const { namespace = '', collector = '' } = useParams<{ namespace: string; collector: string }>();

  const [recommendations, loaded, loadError] = useRecommendations(namespace, collector);
  const [advisors] = useAdvisors(namespace);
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
        <StackItem>
          <SummaryCards summary={summary} bases={bases} />
        </StackItem>
        <StackItem>
          <VolumeBar summary={summary} bases={bases.volume} />
        </StackItem>
        <StackItem>
          <FindingsTable
            recommendations={ranked}
            selected={current?.metadata?.name}
            onSelect={setSelected}
          />
        </StackItem>
        {current && (
          <StackItem>
            <FindingDetail
              key={current.metadata?.uid ?? current.metadata?.name}
              recommendation={current}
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
