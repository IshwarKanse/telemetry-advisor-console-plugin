// Watches of the telemetry advisor resources, and of the collectors and log forwarders that show
// how collectors connect. Each watch is namespaced when a namespace is given and covers all
// namespaces the user can see otherwise.
import { useMemo } from 'react';
import {
  useK8sWatchResource,
  WatchK8sResource,
  WatchK8sResult,
} from '@openshift-console/dynamic-plugin-sdk';
import {
  ClusterLogForwarder,
  ClusterLogForwarderGVK,
  LABEL_COLLECTOR,
  OpenTelemetryCollector,
  OpenTelemetryCollectorGVK,
  TelemetryAdvisor,
  TelemetryAdvisorGVK,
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

const COLLECTORS: WatchK8sResource = {
  groupVersionKind: OpenTelemetryCollectorGVK,
  isList: true,
  namespaced: true,
};

const LOG_FORWARDERS: WatchK8sResource = {
  groupVersionKind: ClusterLogForwarderGVK,
  isList: true,
  namespaced: true,
};

/** Watches OpenTelemetryCollectors in all namespaces, for their configs. */
export function useCollectors(): WatchK8sResult<OpenTelemetryCollector[]> {
  return useK8sWatchResource<OpenTelemetryCollector[]>(COLLECTORS);
}

/** Watches ClusterLogForwarders in all namespaces, for their outputs. */
export function useLogForwarders(): WatchK8sResult<ClusterLogForwarder[]> {
  return useK8sWatchResource<ClusterLogForwarder[]>(LOG_FORWARDERS);
}
