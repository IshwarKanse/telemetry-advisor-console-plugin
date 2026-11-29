/**
 * @jest-environment jsdom
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { useRecommendations } from '../hooks/useAdvisorData';
import { TelemetryRecommendation } from '../model';
import { recommendation } from '../test-fixtures';
import FleetPage from './FleetPage';

jest.mock('@openshift-console/dynamic-plugin-sdk', () => ({
  DocumentTitle: () => null,
}));
jest.mock('../hooks/useAdvisorData', () => ({
  useRecommendations: jest.fn(),
  usePolicies: jest.fn(),
  useAdvisors: jest.fn(),
}));

const mockRecommendations = useRecommendations as jest.MockedFunction<typeof useRecommendations>;

function renderPage(result: [TelemetryRecommendation[], boolean, unknown]) {
  mockRecommendations.mockReturnValue(result);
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
});
