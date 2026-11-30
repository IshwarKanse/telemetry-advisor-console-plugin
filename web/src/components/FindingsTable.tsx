import { Label } from '@patternfly/react-core';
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
  /**
   * For a finding that is a downstream copy, by recommendation name, the names of the first
   * collectors upstream of it, where dropping it removes it here too.
   */
  upstream?: Record<string, string[]>;
  /**
   * For a downstream copy whose first collectors upstream all applied their policy, by
   * recommendation name, the names of those collectors, where it is dropped already.
   */
  dropped?: Record<string, string[]>;
};

const NO_UPSTREAM: Record<string, string[]> = {};

/**
 * The findings of a collector, one row each; selecting a row shows its detail panel. A finding
 * that is also on a collector that sends to this one is labelled with that collector, or with
 * where it is dropped upstream once that collector applied its policy.
 */
export function FindingsTable({
  recommendations,
  selected,
  onSelect,
  upstream = NO_UPSTREAM,
  dropped = NO_UPSTREAM,
}: FindingsTableProps) {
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
          const firsts = upstream[name] ?? [];
          const droppedAt = dropped[name] ?? [];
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
              <Td dataLabel={t('Finding')}>
                {rec.spec.title}
                {droppedAt.length > 0 ? (
                  <div>
                    <Label isCompact variant="outline">
                      {t('Dropped upstream at {{collectors}}', {
                        collectors: droppedAt.join(', '),
                      })}
                    </Label>
                  </div>
                ) : (
                  firsts.length > 0 && (
                    <div>
                      <Label isCompact variant="outline">
                        {t('Also on {{collectors}}', { collectors: firsts.join(', ') })}
                      </Label>
                    </div>
                  )
                )}
              </Td>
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
