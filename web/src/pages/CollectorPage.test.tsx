/**
 * @jest-environment jsdom
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { useAdvisors, useRecommendations } from '../hooks/useAdvisorData';
import { TelemetryAdvisor, TelemetryRecommendation } from '../model';
import { GB, recommendation } from '../test-fixtures';
import CollectorPage from './CollectorPage';

jest.mock('@openshift-console/dynamic-plugin-sdk', () => ({
  DocumentTitle: () => null,
  Timestamp: ({ timestamp }: { timestamp: string }) => <span>{timestamp}</span>,
}));
jest.mock('../hooks/useAdvisorData', () => ({
  useRecommendations: jest.fn(),
  useAdvisors: jest.fn(),
}));

const mockRecommendations = useRecommendations as jest.MockedFunction<typeof useRecommendations>;
const mockAdvisors = useAdvisors as jest.MockedFunction<typeof useAdvisors>;

function renderPage(recommendations: TelemetryRecommendation[]) {
  mockRecommendations.mockReturnValue([recommendations, true, undefined]);
  mockAdvisors.mockReturnValue([[] as TelemetryAdvisor[], true, undefined]);
  return render(
    <MemoryRouter initialEntries={['/observe/telemetry-advisor/observability/gw']}>
      <Routes>
        <Route
          path="/observe/telemetry-advisor/:namespace/:collector"
          element={<CollectorPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

/** The card with the given title. */
function card(title: string): HTMLElement {
  return screen
    .getByText(title, { selector: '.pf-v6-c-card__title-text' })
    .closest('.pf-v6-c-card') as HTMLElement;
}

describe('CollectorPage', () => {
  const recs = [
    recommendation({ fingerprint: 'aaa', bytes: 49 * GB, share: 12, window: '6h' }),
    recommendation({
      fingerprint: 'bbb',
      bytes: 29 * GB,
      share: 7,
      window: '12h',
      state: 'Applied',
      appliedBy: 'advisor-gw-bbb',
    }),
    recommendation({
      fingerprint: 'ccc',
      bytes: 5 * GB,
      share: 1,
      window: '22m',
      samplePercent: 20,
      state: 'Stale',
    }),
  ];

  it('leaves stale findings out of the totals and their windows', () => {
    renderPage(recs);

    // 78 GB over 19% of the logs is about 411 GB; with the stale finding it would be 415 GB.
    expect(within(card('Volume, 30 days')).getByText('about 411 GB')).toBeTruthy();
    expect(within(card('Could be saved')).getByText('about 49 GB · 12%')).toBeTruthy();
    expect(within(card('Dropped by policies')).getByText('about 29 GB · 7%')).toBeTruthy();
    expect(within(card('Open findings')).getByText('1')).toBeTruthy();
    expect(screen.getByText('Dropped by policies · 7%')).toBeTruthy();
  });

  it('shows under each number only the windows of the findings it sums', () => {
    const { container } = renderPage(recs);

    const both = '12h window · 1% sample; 6h window · 1% sample';
    const basis = (element: HTMLElement) =>
      (element.querySelector('.telemetry-advisor__basis') as HTMLElement).textContent;
    expect(basis(card('Volume, 30 days'))).toBe(both);
    expect(basis(card('Could be saved'))).toBe('6h window · 1% sample');
    expect(basis(card('Dropped by policies'))).toBe('12h window · 1% sample');
    expect(basis(card('Open findings'))).toBe('6h window · 1% sample');
    // The header and the bar have the windows of every finding that is still seen.
    expect(screen.getAllByText(both)).toHaveLength(3);

    // The stale finding's window shows only on its own row of the findings table.
    const stale = screen.getAllByText('22m window · 20% sample');
    expect(stale).toHaveLength(1);
    expect(stale[0].closest('table')?.getAttribute('aria-label')).toBe('Findings');
    expect(container.textContent).not.toMatch(/22m window · 20% sample;|; 22m window/);
  });
});
