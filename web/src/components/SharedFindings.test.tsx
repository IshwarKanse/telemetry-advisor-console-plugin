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
    expect(dialog.textContent).toContain('name: advisor-aaa');
    expect(dialog.textContent).toContain('- name: agent');
    expect(dialog.textContent).toContain('- name: gw');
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

  it('warns when the collectors were proposed different policies', () => {
    const policy = logPolicy('aaa', 'Probe logs');
    const stricter = {
      ...policy,
      log: { match: [...policy.log!.match, { logAttribute: 'x', exists: true }] },
    };
    const { unmount } = render(
      <SharedFindings
        recommendations={[
          recommendation({ collector: 'agent', fingerprint: 'aaa', policy }),
          recommendation({ collector: 'gw', fingerprint: 'aaa', policy: stricter }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    expect(within(screen.getByRole('dialog')).getByText(/not replayed on the others/)).toBeTruthy();
    unmount();

    render(<SharedFindings recommendations={recs} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get manifest for all' }));
    expect(within(screen.getByRole('dialog')).queryByText(/not replayed on the others/)).toBeNull();
  });
});
