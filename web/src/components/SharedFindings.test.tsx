/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { GB, logPolicy, recommendation } from '../test-fixtures';
import { SharedFindings } from './SharedFindings';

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
});
