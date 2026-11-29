import { useTranslation } from 'react-i18next';
import { EvidenceBasis as Basis, Summary, volumeSegments } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import './telemetry-advisor.css';

type VolumeBarProps = {
  summary: Summary;
  bases: Basis[];
};

/** A bar that splits the estimated volume into dropped by policies, proposed and kept. */
export function VolumeBar({ summary, bases }: VolumeBarProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const segments = volumeSegments(summary);

  const parts = [
    { key: 'dropped', label: t('Dropped by policies'), value: segments.dropped },
    { key: 'proposed', label: t('Proposed'), value: segments.proposed },
    { key: 'kept', label: t('Kept'), value: segments.kept },
  ];

  return (
    <div>
      <div
        className="telemetry-advisor__volume-bar"
        role="img"
        aria-label={t('Dropped by policies {{dropped}}%, proposed {{proposed}}%, kept {{kept}}%', {
          ...segments,
        })}
      >
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <div
              key={part.key}
              className={`telemetry-advisor__segment--${part.key}`}
              style={{ width: `${part.value}%` }}
            />
          ))}
      </div>
      <div className="telemetry-advisor__legend">
        {parts.map((part) => (
          <span key={part.key} className="telemetry-advisor__legend-item">
            <span className={`telemetry-advisor__swatch telemetry-advisor__swatch--${part.key}`} />
            {t('{{label}} · {{percent}}%', { label: part.label, percent: part.value })}
          </span>
        ))}
      </div>
      <EvidenceBasis bases={bases} />
    </div>
  );
}
