import { useTranslation } from 'react-i18next';
import { EvidenceBasis as Basis } from '../savings';

/** The window and sample percentage that a number comes from, such as "6h window · 1% sample". */
export function EvidenceBasis({ bases }: { bases: Basis[] }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  if (bases.length === 0) {
    return null;
  }
  return (
    <div className="telemetry-advisor__basis">
      {bases
        .map((basis) =>
          t('{{window}} window · {{samplePercent}}% sample', {
            window: basis.window,
            samplePercent: basis.samplePercent,
          }),
        )
        .join('; ')}
    </div>
  );
}
