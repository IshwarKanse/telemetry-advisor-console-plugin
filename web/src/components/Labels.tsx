import { Label } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { RecommendationRisk, RecommendationState, Signal } from '../model';

export function RiskLabel({ risk }: { risk: string }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  switch (risk) {
    case RecommendationRisk.Low:
      return <Label color="green">{t('Low')}</Label>;
    case RecommendationRisk.Medium:
      return <Label color="orange">{t('Medium')}</Label>;
    default:
      return <Label color="grey">{risk}</Label>;
  }
}

export function StateLabel({ state }: { state: string }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  switch (state) {
    case RecommendationState.Proposed:
      return <Label color="blue">{t('Proposed')}</Label>;
    case RecommendationState.Applied:
      return <Label color="green">{t('Applied')}</Label>;
    case RecommendationState.Stale:
      return <Label color="grey">{t('Stale')}</Label>;
    default:
      return <Label color="grey">{state}</Label>;
  }
}

export function SignalText({ signal }: { signal: Signal | string }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  switch (signal) {
    case 'logs':
      return <>{t('Logs')}</>;
    case 'traces':
      return <>{t('Traces')}</>;
    default:
      return <>{signal}</>;
  }
}
