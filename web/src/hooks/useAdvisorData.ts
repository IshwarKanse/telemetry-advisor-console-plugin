// Watches of the telemetry advisor resources. Each watch is namespaced when a namespace is
// given and covers all namespaces the user can see otherwise.
import { useMemo } from 'react';
import {
  useK8sWatchResource,
  WatchK8sResource,
  WatchK8sResult,
} from '@openshift-console/dynamic-plugin-sdk';
import {
  LABEL_COLLECTOR,
  TelemetryAdvisor,
  TelemetryAdvisorGVK,
  TelemetryPolicy,
  TelemetryPolicyGVK,
  TelemetryRecommendation,
  TelemetryRecommendationGVK,
} from '../model';

/**
 * Watches TelemetryRecommendations, of one collector when collector is given (through the
 * advisor.opentelemetry.io/collector label).
 */
export function useRecommendations(
  namespace?: string,
  collector?: string,
): WatchK8sResult<TelemetryRecommendation[]> {
  const resource = useMemo<WatchK8sResource>(
    () => ({
      groupVersionKind: TelemetryRecommendationGVK,
      isList: true,
      namespaced: true,
      ...(namespace ? { namespace } : {}),
      ...(collector ? { selector: { matchLabels: { [LABEL_COLLECTOR]: collector } } } : {}),
    }),
    [namespace, collector],
  );
  return useK8sWatchResource<TelemetryRecommendation[]>(resource);
}

/** Watches TelemetryPolicies. */
export function usePolicies(namespace?: string): WatchK8sResult<TelemetryPolicy[]> {
  const resource = useMemo<WatchK8sResource>(
    () => ({
      groupVersionKind: TelemetryPolicyGVK,
      isList: true,
      namespaced: true,
      ...(namespace ? { namespace } : {}),
    }),
    [namespace],
  );
  return useK8sWatchResource<TelemetryPolicy[]>(resource);
}

/** Watches TelemetryAdvisors, which hold when each collector was last analysed. */
export function useAdvisors(namespace?: string): WatchK8sResult<TelemetryAdvisor[]> {
  const resource = useMemo<WatchK8sResource>(
    () => ({
      groupVersionKind: TelemetryAdvisorGVK,
      isList: true,
      namespaced: true,
      ...(namespace ? { namespace } : {}),
    }),
    [namespace],
  );
  return useK8sWatchResource<TelemetryAdvisor[]>(resource);
}
