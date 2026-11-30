/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TelemetryRecommendation } from '../model';
import { recommendation as collectorRecommendation } from '../test-fixtures';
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

  describe('on a downstream copy of a finding', () => {
    const ADVICE =
      'This data also passes through otel-agent-shop. Dropping it there removes it here too, and from every collector after it.';
    const agentRec = collectorRecommendation({
      collector: 'otel-agent-shop',
      fingerprint: 'abc123',
    });
    const paymentsRec = collectorRecommendation({
      collector: 'otel-agent-payments',
      fingerprint: 'abc123',
    });

    it('says that the data also passes through the first collector', () => {
      render(<FindingDetail recommendation={recommendation()} firsts={[agentRec]} />);

      expect(screen.getByText(ADVICE)).toBeTruthy();
    });

    it("opens the first collector's manifest, titled with that collector", () => {
      Object.assign(URL, { createObjectURL: jest.fn(() => 'blob:x'), revokeObjectURL: jest.fn() });
      const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      render(<FindingDetail recommendation={recommendation()} firsts={[agentRec]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));

      const dialog = screen.getByRole('dialog', { name: 'Manifest for otel-agent-shop' });
      expect(dialog.textContent).toContain(agentRec.spec.manifest);
      expect(dialog.textContent).not.toContain('drop-readiness-probe-logs');
      expect(
        within(dialog).getByText('One policy that targets observability/otel-agent-shop.'),
      ).toBeTruthy();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
      expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe(
        'otel-agent-shop-abc123.yaml',
      );
      click.mockRestore();
    });

    it('offers one manifest per first collector when there are several', () => {
      render(<FindingDetail recommendation={recommendation()} firsts={[paymentsRec, agentRec]} />);

      expect(
        screen.getByText(
          'This data also passes through otel-agent-payments, otel-agent-shop. Dropping it there removes it here too, and from every collector after it.',
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Get manifest' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Get manifest for otel-agent-shop' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest for otel-agent-payments' }));

      const dialog = screen.getByRole('dialog', { name: 'Manifest for otel-agent-payments' });
      expect(dialog.textContent).toContain(paymentsRec.spec.manifest);
      expect(dialog.textContent).not.toContain(agentRec.spec.manifest);
    });

    it('behaves as before without first collectors', () => {
      render(<FindingDetail recommendation={recommendation()} firsts={[]} />);

      expect(screen.queryByText(/also passes through/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));
      const dialog = screen.getByRole('dialog', { name: 'TelemetryPolicy manifest' });
      expect(dialog.textContent).toContain('name: drop-readiness-probe-logs');
    });

    it('says the finding is already dropped upstream once the first collector applied it', () => {
      const applied = collectorRecommendation({
        collector: 'otel-agent-shop',
        fingerprint: 'abc123',
        state: 'Applied',
        appliedBy: 'advisor-otel-agent-shop-abc123',
      });
      const { unmount } = render(
        <FindingDetail recommendation={recommendation()} firsts={[applied]} />,
      );

      expect(
        screen.getByText(
          'Already dropped upstream at otel-agent-shop by advisor-otel-agent-shop-abc123. This finding goes Stale once its data stops arriving here.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/also passes through/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Get manifest/ })).toBeNull();
      unmount();

      // Without the name of the policy that applied it.
      render(
        <FindingDetail
          recommendation={recommendation()}
          firsts={[
            collectorRecommendation({
              collector: 'otel-agent-shop',
              fingerprint: 'abc123',
              state: 'Applied',
            }),
          ]}
        />,
      );
      expect(
        screen.getByText(
          'Already dropped upstream at otel-agent-shop by a policy. This finding goes Stale once its data stops arriving here.',
        ),
      ).toBeTruthy();
    });

    it('advises and offers only the first collectors that have not applied it yet', () => {
      const applied = collectorRecommendation({
        collector: 'otel-agent-payments',
        fingerprint: 'abc123',
        state: 'Applied',
        appliedBy: 'advisor-otel-agent-payments-abc123',
      });
      render(<FindingDetail recommendation={recommendation()} firsts={[applied, agentRec]} />);

      expect(screen.getByText(ADVICE)).toBeTruthy();
      expect(screen.getByText('Already dropped at otel-agent-payments')).toBeTruthy();
      expect(screen.queryByText(/Already dropped upstream/)).toBeNull();
      expect(screen.queryByRole('button', { name: /otel-agent-payments/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));
      const dialog = screen.getByRole('dialog', { name: 'Manifest for otel-agent-shop' });
      expect(dialog.textContent).toContain(agentRec.spec.manifest);
    });
  });
});
