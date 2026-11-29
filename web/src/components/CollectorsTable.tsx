import { useMemo } from 'react';
import { Content, Stack, StackItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TelemetryRecommendation } from '../model';
import {
  appliedPolicyCount,
  collectorKey,
  formatBytes,
  formatCount,
  groupByCollector,
  percent,
  summaryBases,
  volumeBytes,
} from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import './telemetry-advisor.css';

const FLEET_PATH = '/observe/telemetry-advisor';

/** The path of a collector's page. */
export function collectorPath(namespace: string, collector: string): string {
  return `${FLEET_PATH}/${encodeURIComponent(namespace)}/${encodeURIComponent(collector)}`;
}

type CollectorsTableProps = {
  recommendations: TelemetryRecommendation[];
};

/**
 * One row per collector with findings, the most to save first: its volume, what could be saved,
 * its open findings and the policies applied to it. A row links to the collector's page.
 */
export function CollectorsTable({ recommendations }: CollectorsTableProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const groups = useMemo(() => groupByCollector(recommendations), [recommendations]);

  return (
    <Stack hasGutter>
      <StackItem>
        <Table aria-label={t('Collectors')} variant="compact">
          <Thead>
            <Tr>
              <Th>{t('Collector')}</Th>
              <Th>{t('Project')}</Th>
              <Th>{t('Volume, 30 days')}</Th>
              <Th>{t('Could save')}</Th>
              <Th>{t('Open findings')}</Th>
              <Th>{t('Policies applied')}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {groups.map((group) => {
              const bases = summaryBases(group.recommendations);
              const total = volumeBytes(group.summary);
              return (
                <Tr key={collectorKey(group.namespace, group.collector)}>
                  <Td dataLabel={t('Collector')}>
                    <Link to={collectorPath(group.namespace, group.collector)}>
                      {group.collector}
                    </Link>
                  </Td>
                  <Td dataLabel={t('Project')}>{group.namespace}</Td>
                  <Td dataLabel={t('Volume, 30 days')}>
                    {t('about {{bytes}}', { bytes: formatBytes(total) })}
                    <EvidenceBasis bases={bases.volume} />
                  </Td>
                  <Td dataLabel={t('Could save')}>
                    {t('about {{bytes}} · {{percent}}%', {
                      bytes: formatBytes(group.summary.proposedBytes),
                      percent: percent(group.summary.proposedBytes, total),
                    })}
                    <EvidenceBasis bases={bases.proposed} />
                  </Td>
                  <Td dataLabel={t('Open findings')}>
                    {formatCount(group.summary.open, i18n.language)}
                  </Td>
                  <Td dataLabel={t('Policies applied')}>
                    {formatCount(appliedPolicyCount(group.recommendations), i18n.language)}
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      </StackItem>
      <StackItem>
        <Content component="small">
          {t(
            "Estimates from a sample, in OTLP bytes before compression. Not a backend's billed size.",
          )}
        </Content>
      </StackItem>
    </Stack>
  );
}
