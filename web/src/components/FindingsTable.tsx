import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { RecommendationState, TelemetryRecommendation } from '../model';
import { formatBytes, formatCount, stateOf } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import { RiskLabel, SignalText, StateLabel } from './Labels';
import './telemetry-advisor.css';

type FindingsTableProps = {
  /** The recommendations, already ranked. */
  recommendations: TelemetryRecommendation[];
  selected?: string;
  onSelect: (name: string) => void;
};

/** The findings of a collector, one row each; selecting a row shows its detail panel. */
export function FindingsTable({ recommendations, selected, onSelect }: FindingsTableProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');

  return (
    <Table aria-label={t('Findings')} variant="compact">
      <Thead>
        <Tr>
          <Th>{t('Signal')}</Th>
          <Th>{t('Finding')}</Th>
          <Th>{t('Share')}</Th>
          <Th>{t('Risk')}</Th>
          <Th>{t('State')}</Th>
        </Tr>
      </Thead>
      <Tbody>
        {recommendations.map((rec) => {
          const name = rec.metadata?.name ?? '';
          const state = stateOf(rec);
          const { evidence } = rec.spec;
          return (
            <Tr
              key={name}
              isClickable
              isRowSelected={name === selected}
              onRowClick={() => onSelect(name)}
            >
              <Td dataLabel={t('Signal')}>
                <SignalText signal={rec.spec.signal} />
              </Td>
              <Td dataLabel={t('Finding')}>{rec.spec.title}</Td>
              <Td dataLabel={t('Share')}>
                {t('{{share}}% · about {{bytes}}', {
                  share: evidence.sharePercent,
                  bytes: formatBytes(evidence.estimatedBytesPerMonth),
                })}
                <EvidenceBasis
                  bases={[{ window: evidence.window, samplePercent: evidence.samplePercent }]}
                />
              </Td>
              <Td dataLabel={t('Risk')}>
                <RiskLabel risk={rec.spec.risk} />
              </Td>
              <Td dataLabel={t('State')}>
                <StateLabel state={state} />
                {state === RecommendationState.Applied && (
                  <div className="telemetry-advisor__basis">
                    {rec.status?.appliedBy
                      ? t('by {{policy}} · {{dropped}} records dropped, measured since applied', {
                          policy: rec.status.appliedBy,
                          dropped: formatCount(rec.status.measuredDropped ?? 0, i18n.language),
                        })
                      : t('{{dropped}} records dropped, measured since applied', {
                          dropped: formatCount(rec.status?.measuredDropped ?? 0, i18n.language),
                        })}
                  </div>
                )}
              </Td>
            </Tr>
          );
        })}
      </Tbody>
    </Table>
  );
}
