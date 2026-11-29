import { useMemo } from 'react';
import { DocumentTitle } from '@openshift-console/dynamic-plugin-sdk';
import { Content, PageSection, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EvidenceBasis } from '../components/EvidenceBasis';
import { LoadingState } from '../components/LoadingState';
import { LoadErrorState, NoFindingsState } from '../components/PageStates';
import { usePolicies, useRecommendations } from '../hooks/useAdvisorData';
import { evidenceBases, formatBytes, formatCount, groupByCollector, policiesFor } from '../savings';
import '../components/telemetry-advisor.css';

const FLEET_PATH = '/observe/telemetry-advisor';

/** The collectors with findings across the projects the user can see. */
export default function FleetPage() {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const [recommendations, loaded, loadError] = useRecommendations();
  const [policies] = usePolicies();

  const groups = useMemo(() => groupByCollector(recommendations ?? []), [recommendations]);

  let body;
  if (loadError) {
    body = <LoadErrorState error={loadError} />;
  } else if (!loaded) {
    body = <LoadingState />;
  } else if (groups.length === 0) {
    body = <NoFindingsState />;
  } else {
    body = (
      <Table aria-label={t('Collectors')} variant="compact">
        <Thead>
          <Tr>
            <Th>{t('Collector')}</Th>
            <Th>{t('Project')}</Th>
            <Th>{t('Could save')}</Th>
            <Th>{t('Dropped by policies')}</Th>
            <Th>{t('Open findings')}</Th>
            <Th>{t('Policies')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {groups.map((group) => {
            const bases = evidenceBases(group.recommendations);
            return (
              <Tr key={`${group.namespace}/${group.collector}`}>
                <Td dataLabel={t('Collector')}>
                  <Link
                    to={`${FLEET_PATH}/${encodeURIComponent(group.namespace)}/${encodeURIComponent(group.collector)}`}
                  >
                    {group.collector}
                  </Link>
                </Td>
                <Td dataLabel={t('Project')}>{group.namespace}</Td>
                <Td dataLabel={t('Could save')}>
                  {t('about {{bytes}}', { bytes: formatBytes(group.summary.proposedBytes) })}
                  <EvidenceBasis bases={bases} />
                </Td>
                <Td dataLabel={t('Dropped by policies')}>
                  {t('about {{bytes}}', { bytes: formatBytes(group.summary.appliedBytes) })}
                  <EvidenceBasis bases={bases} />
                </Td>
                <Td dataLabel={t('Open findings')}>
                  {formatCount(group.summary.open, i18n.language)}
                </Td>
                <Td dataLabel={t('Policies')}>
                  {formatCount(
                    policiesFor(policies ?? [], group.namespace, group.collector).length,
                    i18n.language,
                  )}
                </Td>
              </Tr>
            );
          })}
        </Tbody>
      </Table>
    );
  }

  return (
    <>
      <DocumentTitle>{t('Telemetry advisor')}</DocumentTitle>
      <PageSection>
        <Title headingLevel="h1">{t('Telemetry advisor')}</Title>
        <Content component="p">
          {t('Collectors with findings across the projects you can see.')}
        </Content>
      </PageSection>
      <PageSection>{body}</PageSection>
    </>
  );
}
