/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { TelemetryRecommendation } from '../model';
import { FindingDetail } from './FindingDetail';

const manifest = `apiVersion: opentelemetry.io/v1alpha1
kind: TelemetryPolicy
metadata:
  name: drop-readiness-probe-logs
`;

function recommendation(
  overrides: Partial<TelemetryRecommendation['spec']> = {},
): TelemetryRecommendation {
  return {
    apiVersion: 'opentelemetry.io/v1alpha1',
    kind: 'TelemetryRecommendation',
    metadata: { name: 'gw-readiness-probe-logs', namespace: 'observability' },
    spec: {
      collectorRef: 'gw',
      signal: 'logs',
      title: 'Readiness probe access logs',
      explanation: 'Every kubelet readiness probe writes an access log line that nobody reads.',
      risk: 'Low',
      fingerprint: 'abc123',
      evidence: {
        sharePercent: 12,
        estimatedBytesPerMonth: 49e9,
        recordsSampled: 50000,
        window: '6h',
        samplePercent: 1,
        samples: ['GET /healthz 200 kube-probe/1.31'],
      },
      usedBy: [],
      policy: {
        id: 'drop-readiness-probe-logs',
        name: 'Drop readiness probe logs',
        log: { match: [{ logField: 'body', contains: 'kube-probe' }], keep: 'none' },
      },
      manifest,
      renderedConfig: 'processors:\n  filter/telemetry-policy: {}\n',
      replay: {
        recordsIn: 50000,
        recordsDropped: 6040,
        recordsKept: 43960,
        protectedDropped: 0,
        orphanedSpans: 0,
        engineVersion: 'v0.140.0',
      },
      ...overrides,
    },
    status: { state: 'Proposed' },
  };
}

describe('FindingDetail', () => {
  it('renders the title, the replay sentence and a Get manifest button', () => {
    render(<FindingDetail recommendation={recommendation()} />);

    expect(screen.getByRole('heading', { name: 'Readiness probe access logs' })).toBeTruthy();
    expect(
      screen.getByText(
        'Replayed 50,000 records: 6,040 dropped, 43,960 kept, 0 protected records dropped.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Get manifest' })).toBeTruthy();
  });

  it('renders no approve, apply or roll back button', () => {
    render(<FindingDetail recommendation={recommendation()} />);

    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /apply/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /roll back/i })).toBeNull();
  });

  it('says when there is no explanation and nothing uses the telemetry', () => {
    render(<FindingDetail recommendation={recommendation({ explanation: undefined })} />);

    expect(screen.getByText('No explanation (no model configured)')).toBeTruthy();
    expect(screen.getByText('Nothing found')).toBeTruthy();
  });

  it('states the share as a share of the sampled bytes of the signal', () => {
    const { unmount } = render(<FindingDetail recommendation={recommendation()} />);
    expect(screen.getByText(/12% of sampled log bytes/)).toBeTruthy();
    unmount();

    render(<FindingDetail recommendation={recommendation({ signal: 'traces' })} />);
    expect(screen.getByText(/12% of sampled trace bytes/)).toBeTruthy();
  });

  it('shows the window and sample percentage of the evidence', () => {
    render(<FindingDetail recommendation={recommendation()} />);

    expect(screen.getAllByText('6h window · 1% sample').length).toBeGreaterThan(0);
  });

  it('opens the manifest with copy and download buttons', () => {
    render(<FindingDetail recommendation={recommendation()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('kind: TelemetryPolicy');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
  });
});
