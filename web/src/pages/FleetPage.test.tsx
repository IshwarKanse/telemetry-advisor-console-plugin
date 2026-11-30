/**
 * @jest-environment jsdom
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { useCollectors, useLogForwarders, useRecommendations } from '../hooks/useAdvisorData';
import { ClusterLogForwarder, OpenTelemetryCollector, TelemetryRecommendation } from '../model';
import { collectorResource, GB, recommendation } from '../test-fixtures';
import FleetPage from './FleetPage';

jest.mock('@openshift-console/dynamic-plugin-sdk', () => ({
  DocumentTitle: () => null,
}));
jest.mock('../hooks/useAdvisorData', () => ({
  useRecommendations: jest.fn(),
  useAdvisors: jest.fn(),
  useCollectors: jest.fn(),
  useLogForwarders: jest.fn(),
}));

const mockRecommendations = useRecommendations as jest.MockedFunction<typeof useRecommendations>;
const mockCollectors = useCollectors as jest.MockedFunction<typeof useCollectors>;
const mockForwarders = useLogForwarders as jest.MockedFunction<typeof useLogForwarders>;

const NOTE = 'Collector connections are not shown: you cannot list OpenTelemetryCollectors';

/**
 * Renders the page with the recommendations, and with the collectors and log forwarders the
 * watches return: none, loaded, unless given.
 */
function renderPage(
  result: [TelemetryRecommendation[], boolean, unknown],
  collectors: [OpenTelemetryCollector[], boolean, unknown] = [[], true, undefined],
  forwarders: [ClusterLogForwarder[], boolean, unknown] = [[], true, undefined],
) {
  mockRecommendations.mockReturnValue(result);
  mockCollectors.mockReturnValue(collectors);
  mockForwarders.mockReturnValue(forwarders);
  return render(
    <MemoryRouter>
      <FleetPage />
    </MemoryRouter>,
  );
}

describe('FleetPage', () => {
  it('shows a row for each collector that one advisor selects, and the shared finding', () => {
    renderPage([
      [
        recommendation({ collector: 'gw', fingerprint: 'aaa', title: 'Probe logs' }),
        recommendation({ collector: 'agent', fingerprint: 'aaa', title: 'Probe logs' }),
      ],
      true,
      undefined,
    ]);

    const table = screen.getByRole('grid', { name: 'Collectors' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(
      screen.getByRole('heading', { name: 'Same finding on several collectors' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Get manifest for all' })).toBeTruthy();
    expect(screen.getByText('Collectors with findings in all projects.')).toBeTruthy();
  });

  it('leaves stale findings out of the shared findings', () => {
    renderPage([
      [
        recommendation({ collector: 'gw', fingerprint: 'aaa', title: 'Probe logs' }),
        recommendation({
          collector: 'agent',
          fingerprint: 'aaa',
          title: 'Probe logs',
          state: 'Stale',
        }),
      ],
      true,
      undefined,
    ]);

    expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
  });

  it('shows a spinner while the recommendations load', () => {
    renderPage([[], false, undefined]);

    expect(screen.getByRole('progressbar')).toBeTruthy();
  });

  it('shows the error when the recommendations cannot be read', () => {
    renderPage([[], false, new Error('telemetryrecommendations is forbidden')]);

    expect(screen.getByText('Could not read the telemetry advisor findings')).toBeTruthy();
    expect(screen.getByText('telemetryrecommendations is forbidden')).toBeTruthy();
  });

  it('says that the advisor has not published findings for any collector yet', () => {
    renderPage([[], true, undefined]);

    expect(screen.getByText('No findings yet')).toBeTruthy();
    expect(
      screen.getByText(
        'The advisor publishes findings after its first analysis interval. Check that a TelemetryAdvisor selects your collectors.',
      ),
    ).toBeTruthy();
  });

  describe('with the collectors and their connections', () => {
    const recs = [
      recommendation({
        collector: 'agent',
        fingerprint: 'aaa',
        title: 'Probe logs',
        bytes: 2 * GB,
      }),
      recommendation({ collector: 'gw', fingerprint: 'aaa', title: 'Probe logs', bytes: 3 * GB }),
    ];
    /** The agent sends to the gateway. */
    const connected = [
      collectorResource('observability', 'agent', 'gw'),
      collectorResource('observability', 'gw'),
    ];
    /** OpenShift Logging sends to the gateway. */
    const logging: ClusterLogForwarder = {
      apiVersion: 'observability.openshift.io/v1',
      kind: 'ClusterLogForwarder',
      metadata: { name: 'instance', namespace: 'openshift-logging' },
      spec: {
        outputs: [
          { name: 'gw', type: 'otlp', otlp: { url: 'http://gw-collector.observability:4318' } },
        ],
      },
    };

    it('draws the pipeline above the collectors table when a collector sends to another', () => {
      renderPage(
        [recs, true, undefined],
        [
          [
            collectorResource('observability', 'agent', 'gw'),
            collectorResource('observability', 'gw'),
          ],
          true,
          undefined,
        ],
      );

      const heading = screen.getByRole('heading', { name: 'Pipeline' });
      const strip = screen.getByRole('figure', { name: 'Pipeline' });
      const table = screen.getByRole('grid', { name: 'Collectors' });
      expect(
        heading.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(strip).getByRole('listitem', { name: 'agent' })).toBeTruthy();
      expect(within(strip).getByRole('listitem', { name: 'gw' })).toBeTruthy();
      // The agent to the gateway and the gateway to its debug exporter.
      expect(within(strip).getAllByText('logs, traces')).toHaveLength(2);
      expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('counts a finding on connected collectors once and advises dropping it at the first', () => {
      renderPage(
        [recs, true, undefined],
        [
          [
            collectorResource('observability', 'agent', 'gw'),
            collectorResource('observability', 'gw'),
          ],
          true,
          undefined,
        ],
      );

      const shared = screen.getByRole('grid', { name: 'Same finding on several collectors' });
      expect(within(shared).getByText('Drop at agent: also removes it from gw')).toBeTruthy();
      expect(within(shared).getByText('about 2 GB')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Get manifest' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
    });

    it('draws OpenShift Logging when the log forwarders can be read', () => {
      renderPage(
        [recs, true, undefined],
        [
          [
            collectorResource('observability', 'agent', 'gw'),
            collectorResource('observability', 'gw'),
          ],
          true,
          undefined,
        ],
        [[logging], true, undefined],
      );

      expect(
        within(screen.getByRole('figure', { name: 'Pipeline' })).getByRole('listitem', {
          name: 'OpenShift Logging (instance)',
        }),
      ).toBeTruthy();
    });

    it('draws the pipeline without sources when the log forwarders cannot be read', () => {
      renderPage(
        [recs, true, undefined],
        [
          [
            collectorResource('observability', 'agent', 'gw'),
            collectorResource('observability', 'gw'),
          ],
          true,
          undefined,
        ],
        // Data the watch had before the error must not be drawn.
        [[logging], true, { code: 403, message: 'clusterlogforwarders is forbidden' }],
      );

      expect(screen.getByRole('figure', { name: 'Pipeline' })).toBeTruthy();
      expect(screen.queryByText(/OpenShift Logging/)).toBeNull();
      expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('renders as before with one collector', () => {
      renderPage(
        [[recommendation({ collector: 'gw' })], true, undefined],
        [[collectorResource('observability', 'gw')], true, undefined],
      );

      expect(screen.getByRole('grid', { name: 'Collectors' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByRole('figure')).toBeNull();
      expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('renders as before when no collector sends to another', () => {
      renderPage(
        [recs, true, undefined],
        [
          [collectorResource('observability', 'agent'), collectorResource('observability', 'gw')],
          true,
          undefined,
        ],
      );

      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByRole('figure')).toBeNull();
      expect(
        within(screen.getByRole('grid', { name: 'Same finding on several collectors' })).getByText(
          'about 5 GB',
        ),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Get manifest for all' })).toBeTruthy();
      expect(
        screen.getByText(
          'The volume adds up the estimates of each collector. When one collector forwards to another, the same records count on both.',
        ),
      ).toBeTruthy();
    });

    it('renders as before, with a note, when the user cannot list collectors', () => {
      renderPage(
        [recs, true, undefined],
        [
          // Data the watch had before the error must not be drawn.
          connected,
          true,
          {
            code: 403,
            message:
              'opentelemetrycollectors.opentelemetry.io is forbidden: User "dev" cannot list resource "opentelemetrycollectors" in API group "opentelemetry.io" at the cluster scope',
          },
        ],
      );

      expect(screen.getByText(NOTE)).toBeTruthy();
      expect(
        screen.getByRole('grid', { name: 'Collectors' }).querySelectorAll('tbody tr'),
      ).toHaveLength(2);
      expect(
        screen.getByRole('heading', { name: 'Same finding on several collectors' }),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Get manifest for all' })).toBeTruthy();
      expect(
        within(screen.getByRole('grid', { name: 'Same finding on several collectors' })).getByText(
          'about 5 GB',
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByText(/Drop at/)).toBeNull();
    });

    it('renders as before, without the note, when the collectors cannot be read for another reason', () => {
      renderPage(
        [recs, true, undefined],
        [
          connected,
          true,
          { code: 404, message: 'the server could not find the requested resource' },
        ],
      );

      expect(screen.getByRole('grid', { name: 'Collectors' })).toBeTruthy();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByText(/Drop at/)).toBeNull();
    });

    it('renders as before while the collectors load', () => {
      // Collectors a watch returns before it has loaded are not drawn.
      renderPage([recs, true, undefined], [connected, false, undefined]);

      expect(screen.getByRole('grid', { name: 'Collectors' })).toBeTruthy();
      expect(screen.queryByRole('progressbar')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByText(/Drop at/)).toBeNull();
      expect(screen.queryByText(NOTE)).toBeNull();
    });
  });
});
