/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { findingChains } from '../chains';
import { collectorResource, GB, logPolicy, recommendation } from '../test-fixtures';
import { buildTopology } from '../topology';
import { SharedFindings } from './SharedFindings';

const NS = 'observability';

/** Both agents export to the gateway. */
const pipeline = buildTopology(
  [
    collectorResource(NS, 'otel-agent-shop', 'otel-gateway'),
    collectorResource(NS, 'otel-agent-payments', 'otel-gateway'),
    collectorResource(NS, 'otel-gateway'),
  ],
  [],
);

const SUMMED =
  'The volume adds up the estimates of each collector. When one collector forwards to another, the same records count on both.';
const COUNTED_ONCE =
  'The volume adds up the estimates of each collector, but counts a finding on connected collectors once, at the first collectors: the collectors after them receive the same records.';

describe('SharedFindings', () => {
  const recs = [
    recommendation({
      collector: 'gw',
      fingerprint: 'aaa',
      title: 'Health check and scrape traces',
      bytes: 41 * GB,
    }),
    recommendation({
      collector: 'agent',
      fingerprint: 'aaa',
      title: 'Health check and scrape traces',
      bytes: 20 * GB,
    }),
    recommendation({ collector: 'gw', fingerprint: 'bbb', title: 'Only on gw', bytes: 9 * GB }),
  ];

  it('lists the findings on several collectors with their volume', () => {
    render(<SharedFindings recommendations={recs} />);

    expect(screen.getByText('Health check and scrape traces')).toBeTruthy();
    expect(screen.getByText('2 collectors')).toBeTruthy();
    expect(screen.getByText(/^about 61 GB/)).toBeTruthy();
    expect(screen.getAllByText('6h window · 1% sample').length).toBeGreaterThan(0);
    expect(screen.queryByText('Only on gw')).toBeNull();
  });

  it('opens one manifest for all the collectors, to copy or download', () => {
    const createObjectURL = jest.fn(() => 'blob:manifest');
    Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<SharedFindings recommendations={recs} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain("name: 'advisor-aaa'");
    expect(dialog.textContent).toContain("id: 'advisor-aaa'");
    expect(dialog.textContent).not.toContain('advisor-gw-aaa');
    expect(dialog.textContent).toContain("- name: 'agent'");
    expect(dialog.textContent).toContain("- name: 'gw'");
    expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe('aaa-all.yaml');
    click.mockRestore();
  });

  it('renders no approve, apply or roll back button', () => {
    render(<SharedFindings recommendations={recs} />);

    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /apply/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /roll back/i })).toBeNull();
  });

  it('says so when no finding is on more than one collector', () => {
    render(<SharedFindings recommendations={[recs[2]]} />);

    expect(screen.getByText('No finding is on more than one collector.')).toBeTruthy();
  });

  it('says in the manifest that the policy is not tracked as applied on one recommendation', () => {
    render(<SharedFindings recommendations={recs} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));

    expect(
      within(screen.getByRole('dialog')).getByText(
        'It is not linked to a single recommendation, so it is not tracked as Applied on any one recommendation.',
      ),
    ).toBeTruthy();
  });

  it('offers no manifest for all when the collectors were proposed different policies', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const stricter = {
      ...policy,
      log: { match: [...policy.log!.match, { logAttribute: 'x', exists: true }] },
    };
    render(
      <SharedFindings
        recommendations={[
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: stricter }),
        ]}
      />,
    );

    expect(screen.getByText('Readiness probe access logs')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
    expect(
      screen.getByText(
        "Collectors were proposed different policies; get each collector's manifest from its page.",
      ),
    ).toBeTruthy();
  });

  it('offers the manifest for the projects whose collectors agree and names the others', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const stricter = {
      ...policy,
      log: { match: [...policy.log!.match, { logAttribute: 'x', exists: true }] },
    };
    render(
      <SharedFindings
        recommendations={[
          recommendation({
            namespace: 'observability',
            collector: 'agent',
            fingerprint: 'aaa',
            policy,
          }),
          recommendation({
            namespace: 'observability',
            collector: 'gw',
            fingerprint: 'aaa',
            policy,
          }),
          recommendation({ namespace: 'payments', collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({
            namespace: 'payments',
            collector: 'gw',
            fingerprint: 'aaa',
            policy: stricter,
          }),
        ]}
      />,
    );

    expect(
      screen.getByText(
        "In payments, collectors were proposed different policies; get each collector's manifest from its page.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain("namespace: 'observability'");
    expect(dialog.textContent).not.toContain("namespace: 'payments'");
    expect(
      within(dialog).getByText('One policy that targets observability/agent, observability/gw.'),
    ).toBeTruthy();
  });

  it('offers no manifest for all when each project has only one collector with the finding', () => {
    render(
      <SharedFindings
        recommendations={[
          recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
        ]}
      />,
    );

    expect(screen.getByText('2 collectors')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
    expect(
      screen.getByText(
        "Each project has only one collector with this finding; get each collector's manifest from its page.",
      ),
    ).toBeTruthy();
  });

  it('closes the manifest for all when the collectors are no longer proposed the same policy', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const stricter = {
      ...policy,
      log: { match: [...policy.log!.match, { logAttribute: 'x', exists: true }] },
    };
    const agent = recommendation({ collector: 'agent', fingerprint: 'aaa', policy });
    const { rerender } = render(
      <SharedFindings
        recommendations={[agent, recommendation({ collector: 'gw', fingerprint: 'aaa', policy })]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    rerender(
      <SharedFindings
        recommendations={[
          agent,
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: stricter }),
        ]}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
  });

  it('closes the manifest for all when the finding is left on one collector', () => {
    const { rerender } = render(<SharedFindings recommendations={recs} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    rerender(<SharedFindings recommendations={[recs[0], recs[2]]} />);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves a project with one collector out of the manifest for all and says so', () => {
    render(
      <SharedFindings
        recommendations={[
          recommendation({ namespace: 'observability', collector: 'agent', fingerprint: 'aaa' }),
          recommendation({ namespace: 'observability', collector: 'gw', fingerprint: 'aaa' }),
          recommendation({ namespace: 'payments', collector: 'gw', fingerprint: 'aaa' }),
        ]}
      />,
    );

    expect(screen.getByText('3 collectors')).toBeTruthy();
    expect(
      screen.getByText(
        'In payments, only one collector has this finding; get its manifest from its page.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain("namespace: 'observability'");
    expect(dialog.textContent).not.toContain('payments');
    expect(
      within(dialog).getByText('One policy that targets observability/agent, observability/gw.'),
    ).toBeTruthy();
  });

  it('says that the same records count on each collector when there are no chains', () => {
    render(<SharedFindings recommendations={recs} />);

    expect(screen.getByText(SUMMED)).toBeTruthy();
  });

  describe('with a finding on an agent and on the gateway it exports to', () => {
    const agentRec = recommendation({
      collector: 'otel-agent-shop',
      fingerprint: 'fp1',
      title: 'Probe logs',
      bytes: 2 * GB,
    });
    const gatewayRec = recommendation({
      collector: 'otel-gateway',
      fingerprint: 'fp1',
      title: 'Probe logs',
      bytes: 3 * GB,
    });
    const chained = [gatewayRec, agentRec];
    const chains = findingChains(chained, pipeline);

    it('advises dropping it at the agent and counts its volume once', () => {
      render(<SharedFindings recommendations={chained} chains={chains} topology={pipeline} />);

      expect(
        screen.getByText('Drop at otel-agent-shop: also removes it from otel-gateway'),
      ).toBeTruthy();
      expect(screen.getByText('2 collectors')).toBeTruthy();
      expect(screen.getByText(/^about 2 GB/)).toBeTruthy();
      expect(screen.queryByText(/^about 5 GB/)).toBeNull();
      expect(screen.getByText(COUNTED_ONCE)).toBeTruthy();
      expect(screen.queryByText(SUMMED)).toBeNull();
    });

    it("offers the agent's own manifest, not a manifest for all", () => {
      render(<SharedFindings recommendations={chained} chains={chains} topology={pipeline} />);

      expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
      expect(screen.queryByText(/get each collector's manifest from its page/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));

      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain(agentRec.spec.manifest);
      expect(dialog.textContent).not.toContain('advisor-otel-gateway-fp1');
      expect(
        within(dialog).getByText('One policy that targets observability/otel-agent-shop.'),
      ).toBeTruthy();
      expect(
        within(dialog).queryByText(
          'It is not linked to a single recommendation, so it is not tracked as Applied on any one recommendation.',
        ),
      ).toBeNull();
    });

    it("downloads the agent's manifest under its recommendation's name", () => {
      Object.assign(URL, { createObjectURL: jest.fn(() => 'blob:x'), revokeObjectURL: jest.fn() });
      const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      render(<SharedFindings recommendations={chained} chains={chains} topology={pipeline} />);
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Download' }));

      expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe(
        'otel-agent-shop-fp1.yaml',
      );
      click.mockRestore();
    });

    it('keeps a finding on parallel agents as before', () => {
      const parallel = [
        recommendation({ collector: 'otel-agent-shop', fingerprint: 'fp2', title: 'Chatty info' }),
        recommendation({
          collector: 'otel-agent-payments',
          fingerprint: 'fp2',
          title: 'Chatty info',
        }),
      ];
      const recommendations = [...chained, ...parallel];
      render(
        <SharedFindings
          recommendations={recommendations}
          chains={findingChains(recommendations, pipeline)}
          topology={pipeline}
        />,
      );

      const row = screen.getByText('Chatty info').closest('tr') as HTMLElement;
      expect(within(row).getByText(/^about 20 GB/)).toBeTruthy();
      expect(within(row).queryByText(/Drop at/)).toBeNull();
      fireEvent.click(within(row).getByRole('button', { name: 'Get manifest for all' }));
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain("name: 'advisor-fp2'");
      expect(
        within(dialog).getByText(
          'One policy that targets observability/otel-agent-payments, observability/otel-agent-shop.',
        ),
      ).toBeTruthy();
    });

    it("says the finding is dropped at the agent once the agent's policy is applied", () => {
      const applied = recommendation({
        collector: 'otel-agent-shop',
        fingerprint: 'fp1',
        title: 'Probe logs',
        bytes: 2 * GB,
        state: 'Applied',
        appliedBy: 'advisor-otel-agent-shop-fp1',
      });
      const recommendations = [gatewayRec, applied];
      render(
        <SharedFindings
          recommendations={recommendations}
          chains={findingChains(recommendations, pipeline)}
          topology={pipeline}
        />,
      );

      expect(
        screen.getByText('Dropped at otel-agent-shop: also removed from otel-gateway'),
      ).toBeTruthy();
      expect(screen.queryByText(/^Drop at/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Get manifest/ })).toBeNull();
      // The volume still counts once, at the agent.
      expect(screen.getByText(/^about 2 GB/)).toBeTruthy();
    });
  });

  it('advises and offers only the first collector that has not applied it yet', () => {
    const recommendations = [
      recommendation({ collector: 'otel-agent-shop', fingerprint: 'fp1', bytes: 2 * GB }),
      recommendation({
        collector: 'otel-agent-payments',
        fingerprint: 'fp1',
        bytes: 4 * GB,
        state: 'Applied',
        appliedBy: 'advisor-otel-agent-payments-fp1',
      }),
      recommendation({ collector: 'otel-gateway', fingerprint: 'fp1', bytes: 9 * GB }),
    ];
    render(
      <SharedFindings
        recommendations={recommendations}
        chains={findingChains(recommendations, pipeline)}
        topology={pipeline}
      />,
    );

    expect(
      screen.getByText('Drop at otel-agent-shop: also removes it from otel-gateway'),
    ).toBeTruthy();
    expect(screen.getByText('Already dropped at otel-agent-payments')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get manifest for all' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('advisor-otel-agent-shop-fp1');
    expect(dialog.textContent).not.toContain('advisor-otel-agent-payments-fp1');
  });

  it('offers a manifest for all of the first collectors only when two agents feed the gateway', () => {
    const recommendations = [
      recommendation({ collector: 'otel-agent-shop', fingerprint: 'fp1', bytes: 2 * GB }),
      recommendation({ collector: 'otel-agent-payments', fingerprint: 'fp1', bytes: 4 * GB }),
      recommendation({ collector: 'otel-gateway', fingerprint: 'fp1', bytes: 9 * GB }),
    ];
    render(
      <SharedFindings
        recommendations={recommendations}
        chains={findingChains(recommendations, pipeline)}
        topology={pipeline}
      />,
    );

    expect(
      screen.getByText(
        'Drop at otel-agent-payments, otel-agent-shop: also removes it from otel-gateway',
      ),
    ).toBeTruthy();
    expect(screen.getByText('3 collectors')).toBeTruthy();
    expect(screen.getByText(/^about 6 GB/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain("- name: 'otel-agent-payments'");
    expect(dialog.textContent).toContain("- name: 'otel-agent-shop'");
    expect(dialog.textContent).not.toContain("- name: 'otel-gateway'");
    expect(
      within(dialog).getByText(
        'One policy that targets observability/otel-agent-payments, observability/otel-agent-shop.',
      ),
    ).toBeTruthy();
  });

  it('names only the first collectors that send to a copy, and the others as not connected', () => {
    // agent → gw; other has the same finding but sends nowhere near gw.
    const topology = buildTopology(
      [
        collectorResource(NS, 'agent', 'gw'),
        collectorResource(NS, 'gw'),
        collectorResource(NS, 'other'),
      ],
      [],
    );
    const recommendations = [
      recommendation({ collector: 'agent', fingerprint: 'fp1', bytes: 2 * GB }),
      recommendation({ collector: 'gw', fingerprint: 'fp1', bytes: 3 * GB }),
      recommendation({ collector: 'other', fingerprint: 'fp1', bytes: 4 * GB }),
    ];
    render(
      <SharedFindings
        recommendations={recommendations}
        chains={findingChains(recommendations, topology)}
        topology={topology}
      />,
    );

    expect(screen.getByText('Drop at agent: also removes it from gw')).toBeTruthy();
    expect(screen.getByText('Also on other (not connected)')).toBeTruthy();
    expect(screen.queryByText(/Drop at agent, other/)).toBeNull();
    // The volume still counts the first collectors once each: agent and other.
    expect(screen.getByText(/^about 6 GB/)).toBeTruthy();
  });

  it('names for each copy the first collectors that send to it', () => {
    // a1 → g1 and a2 → g2, with the same finding on all four.
    const topology = buildTopology(
      [
        collectorResource(NS, 'a1', 'g1'),
        collectorResource(NS, 'a2', 'g2'),
        collectorResource(NS, 'g1'),
        collectorResource(NS, 'g2'),
      ],
      [],
    );
    const recommendations = ['a1', 'a2', 'g1', 'g2'].map((collector) =>
      recommendation({ collector, fingerprint: 'fp1' }),
    );
    render(
      <SharedFindings
        recommendations={recommendations}
        chains={findingChains(recommendations, topology)}
        topology={topology}
      />,
    );

    expect(screen.getByText('Drop at a1: also removes it from g1')).toBeTruthy();
    expect(screen.getByText('Drop at a2: also removes it from g2')).toBeTruthy();
    expect(screen.queryByText(/not connected/)).toBeNull();
  });
});
