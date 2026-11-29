import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { SearchIcon } from '@patternfly/react-icons';
import { useTranslation } from 'react-i18next';
import { ErrorAlert } from './ErrorAlert';

/**
 * Shown when there are no recommendations yet, for one collector or, on the fleet page, for any
 * collector.
 */
export function NoFindingsState({ fleet = false }: { fleet?: boolean }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  return (
    <EmptyState titleText={t('No findings yet')} headingLevel="h2" icon={SearchIcon}>
      <EmptyStateBody>
        {fleet
          ? t(
              'The advisor publishes findings after its first analysis interval. Check that a TelemetryAdvisor selects your collectors.',
            )
          : t(
              'The advisor publishes findings after its first analysis interval. Check that a TelemetryAdvisor selects the collector.',
            )}
      </EmptyStateBody>
    </EmptyState>
  );
}

/** Shown when the recommendations cannot be read. */
export function LoadErrorState({ error }: { error: unknown }) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const message =
    typeof error === 'string'
      ? error
      : ((error as { message?: string } | undefined)?.message ?? String(error));
  const err = new Error(message);
  err.name = t('Could not read the telemetry advisor findings');
  return <ErrorAlert error={err} />;
}
