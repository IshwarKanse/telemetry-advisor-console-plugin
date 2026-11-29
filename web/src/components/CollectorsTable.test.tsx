/**
 * @jest-environment jsdom
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { GB, recommendation } from '../test-fixtures';
import { TelemetryRecommendation } from '../model';
import { CollectorsTable } from './CollectorsTable';

function renderTable(recommendations: TelemetryRecommendation[]) {
  return render(
    <MemoryRouter>
      <CollectorsTable recommendations={recommendations} />
    </MemoryRouter>,
  );
}

describe('CollectorsTable', () => {
  const recs = [
    recommendation({ collector: 'gw', fingerprint: 'aaa', bytes: 49 * GB, share: 12 }),
    recommendation({
      collector: 'gw',
      fingerprint: 'bbb',
      bytes: 29 * GB,
      share: 7,
      state: 'Applied',
      appliedBy: 'advisor-bbb',
    }),
    recommendation({ collector: 'agent', fingerprint: 'aaa', bytes: 20 * GB, share: 10 }),
  ];

  it('has the collector, project, volume, could save, findings and policies columns', () => {
    renderTable(recs);

    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual([
      'Collector',
      'Project',
      'Volume, 30 days',
      'Could save',
      'Open findings',
      'Policies applied',
    ]);
  });

  it('shows one row per collector that links to its collector page', () => {
    renderTable(recs);

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'gw' }).getAttribute('href')).toBe(
      '/observe/telemetry-advisor/observability/gw',
    );
    expect(screen.getByRole('link', { name: 'agent' }).getAttribute('href')).toBe(
      '/observe/telemetry-advisor/observability/agent',
    );
  });

  it('shows the estimates with their window and sample, and the unit statement', () => {
    renderTable(recs);

    const gwRow = screen.getByRole('link', { name: 'gw' }).closest('tr') as HTMLElement;
    // gw: 78 GB over 19% of its logs is about 411 GB a month; 49 GB of it could be saved.
    expect(within(gwRow).getByText(/^about 411 GB/)).toBeTruthy();
    expect(within(gwRow).getByText(/^about 49 GB · 12%/)).toBeTruthy();
    expect(within(gwRow).getAllByText('6h window · 1% sample')).toHaveLength(2);
    expect(
      screen.getByText(
        "Estimates from a sample, in OTLP bytes before compression. Not a backend's billed size.",
      ),
    ).toBeTruthy();
  });

  it('counts the distinct policies applied to each collector', () => {
    renderTable(recs);

    const gwRow = screen.getByRole('link', { name: 'gw' }).closest('tr') as HTMLElement;
    const agentRow = screen.getByRole('link', { name: 'agent' }).closest('tr') as HTMLElement;
    const policies = (row: HTMLElement) =>
      (row.querySelector('[data-label="Policies applied"]') as HTMLElement).textContent;
    expect(policies(gwRow)).toBe('1');
    expect(policies(agentRow)).toBe('0');
  });

  it('leaves stale findings out of the volume and shows the windows of the findings it sums', () => {
    renderTable([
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
        bytes: 19 * GB,
        share: 1,
        window: '22m',
        samplePercent: 20,
        state: 'Stale',
      }),
    ]);

    const row = screen.getByRole('link', { name: 'gw' }).closest('tr') as HTMLElement;
    const basis = (label: string) =>
      (row.querySelector(`[data-label="${label}"] .telemetry-advisor__basis`) as HTMLElement)
        .textContent;
    // 78 GB over 19% of the logs; with the stale finding it would be 97 GB over 20%, 485 GB.
    expect(within(row).getByText(/^about 411 GB/)).toBeTruthy();
    expect(within(row).getByText(/^about 49 GB · 12%/)).toBeTruthy();
    expect(basis('Volume, 30 days')).toBe('12h window · 1% sample; 6h window · 1% sample');
    expect(basis('Could save')).toBe('6h window · 1% sample');
    expect(row.textContent).not.toContain('22m');
  });

  it('keeps collectors of the same name in different projects apart', () => {
    renderTable([
      recommendation({ namespace: 'observability', collector: 'gw' }),
      recommendation({ namespace: 'payments', collector: 'gw' }),
    ]);

    const hrefs = screen
      .getAllByRole('link', { name: 'gw' })
      .map((link) => link.getAttribute('href'))
      .sort();
    expect(hrefs).toEqual([
      '/observe/telemetry-advisor/observability/gw',
      '/observe/telemetry-advisor/payments/gw',
    ]);
  });
});
