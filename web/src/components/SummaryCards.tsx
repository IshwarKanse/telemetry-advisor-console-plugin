import { Card, CardBody, CardTitle, Content, Gallery, Stack } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { formatBytes, formatCount, percent, Summary, SummaryBases, volumeBytes } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import './telemetry-advisor.css';

type SummaryCardsProps = {
  summary: Summary;
  /** The windows and sample percentages of the findings that each number sums. */
  bases: SummaryBases;
  /** Lines under what could be saved, such as how much of it collectors upstream can drop. */
  proposedNotes?: string[];
};

/** The four summary cards of a collector: volume, could be saved, dropped by policies, open findings. */
export function SummaryCards({ summary, bases, proposedNotes = [] }: SummaryCardsProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  // The same 100% as the volume bar.
  const total = volumeBytes(summary);

  const cards = [
    {
      title: t('Volume, 30 days'),
      value: t('about {{bytes}}', { bytes: formatBytes(total) }),
      bases: bases.volume,
    },
    {
      title: t('Could be saved'),
      value: t('about {{bytes}} · {{percent}}%', {
        bytes: formatBytes(summary.proposedBytes),
        percent: percent(summary.proposedBytes, total),
      }),
      bases: bases.proposed,
      notes: proposedNotes,
    },
    {
      title: t('Dropped by policies'),
      value: t('about {{bytes}} · {{percent}}%', {
        bytes: formatBytes(summary.appliedBytes),
        percent: percent(summary.appliedBytes, total),
      }),
      bases: bases.applied,
    },
    {
      title: t('Open findings'),
      value: formatCount(summary.open, i18n.language),
      bases: bases.proposed,
    },
  ];

  return (
    <Stack hasGutter>
      <Gallery hasGutter minWidths={{ default: '14rem' }}>
        {cards.map((card) => (
          <Card key={card.title} isCompact>
            <CardTitle>{card.title}</CardTitle>
            <CardBody>
              <div className="telemetry-advisor__card-value">{card.value}</div>
              <EvidenceBasis bases={card.bases} />
              {card.notes?.map((note) => (
                <div key={note} className="telemetry-advisor__basis">
                  {note}
                </div>
              ))}
            </CardBody>
          </Card>
        ))}
      </Gallery>
      <Content component="small">
        {t(
          "Estimates from a sample, in OTLP bytes before compression. Not a backend's billed size.",
        )}
      </Content>
    </Stack>
  );
}
