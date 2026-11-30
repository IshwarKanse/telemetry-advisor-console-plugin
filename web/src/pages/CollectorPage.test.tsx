/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import {
  useAdvisors,
  useCollectors,
  useLogForwarders,
  useRecommendations,
} from '../hooks/useAdvisorData';
import {
  ClusterLogForwarder,
  OpenTelemetryCollector,
  TelemetryAdvisor,
  TelemetryRecommendation,
} from '../model';
import { collectorResource, GB, recommendation } from '../test-fixtures';
import CollectorPage from './CollectorPage';

jest.mock('@openshift-console/dynamic-plugin-sdk', () => ({
  DocumentTitle: () => null,
  Timestamp: ({ timestamp }: { timestamp: string }) => <span>{timestamp}</span>,
}));
jest.mock('../hooks/useAdvisorData', () => ({
  useRecommendations: jest.fn(),
  useAdvisors: jest.fn(),
  useCollectors: jest.fn(),
  useLogForwarders: jest.fn(),
}));

const mockRecommendations = useRecommendations as jest.MockedFunction<typeof useRecommendations>;
const mockAdvisors = useAdvisors as jest.MockedFunction<typeof useAdvisors>;
const mockCollectors = useCollectors as jest.MockedFunction<typeof useCollectors>;
const mockForwarders = useLogForwarders as jest.MockedFunction<typeof useLogForwarders>;

const NOTE = 'Collector connections are not shown: you cannot list OpenTelemetryCollectors';

/** What a watch returns: the resources, whether they are loaded, and the error. */
type Watch<T> = [T[], boolean, unknown];

type PageOptions = {
  /** The collector of the page, in observability. */
  collector?: string;
  /** What the watch of the recommendations in all projects returns: the page's, unless given. */
  everywhere?: Watch<TelemetryRecommendation>;
  /** What the watches of the collectors and log forwarders return: none, loaded, unless given. */
  collectors?: Watch<OpenTelemetryCollector>;
  forwarders?: Watch<ClusterLogForwarder>;
};

/**
 * Renders the page of a collector whose own watch returns the recommendations. The watch of the
 * recommendations in all projects is the one called without a namespace and collector.
 */
function renderPage(recommendations: TelemetryRecommendation[], options: PageOptions = {}) {
  const {
    collector = 'gw',
    everywhere = [recommendations, true, undefined],
    collectors = [[], true, undefined],
    forwarders = [[], true, undefined],
  } = options;
  mockRecommendations.mockImplementation((namespace?: string, name?: string) =>
    namespace || name ? [recommendations, true, undefined] : everywhere,
  );
  mockAdvisors.mockReturnValue([[] as TelemetryAdvisor[], true, undefined]);
  mockCollectors.mockReturnValue(collectors);
  mockForwarders.mockReturnValue(forwarders);
  return render(
    <MemoryRouter initialEntries={[`/observe/telemetry-advisor/observability/${collector}`]}>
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

  describe('of a gateway that an agent sends to', () => {
    const NS = 'observability';
    const ADVICE =
      'This data also passes through otel-agent-shop. Dropping it there removes it here too, and from every collector after it.';
    const UPSTREAM = 'Includes 3 GB that otel-agent-shop can drop upstream';

    const agentRec = recommendation({
      collector: 'otel-agent-shop',
      fingerprint: 'fp1',
      title: 'Probe logs',
      bytes: 2 * GB,
      share: 5,
    });
    const gatewayRec = recommendation({
      collector: 'otel-gateway',
      fingerprint: 'fp1',
      title: 'Probe logs',
      bytes: 3 * GB,
      share: 6,
    });
    const gatewayOnly = recommendation({
      collector: 'otel-gateway',
      fingerprint: 'fp9',
      title: 'Chatty info',
      bytes: 7 * GB,
      share: 14,
    });
    /** The gateway's own recommendations, and those of all projects. */
    const own = [gatewayRec, gatewayOnly];
    const everywhere = [agentRec, ...own];
    /** The agent sends to the gateway; otel-unrelated sends to neither. */
    const connected = [
      collectorResource(NS, 'otel-agent-shop', 'otel-gateway'),
      collectorResource(NS, 'otel-gateway'),
      collectorResource(NS, 'otel-unrelated'),
    ];

    function renderGateway(options: PageOptions = {}, recommendations = own) {
      return renderPage(recommendations, {
        collector: 'otel-gateway',
        everywhere: [everywhere, true, undefined],
        collectors: [connected, true, undefined],
        ...options,
      });
    }

    /** The row of the findings table with the given title. */
    function row(title: string): HTMLElement {
      return within(screen.getByRole('grid', { name: 'Findings' }))
        .getByText(title)
        .closest('tr') as HTMLElement;
    }

    /** The text of the four summary cards' numbers. */
    function cardValues(): (string | null)[] {
      return [...document.querySelectorAll('.telemetry-advisor__card-value')].map(
        (value) => value.textContent,
      );
    }

    /** Asserts that the page shows no connections: no strip, no advice and no upstream line. */
    function expectNoConnections() {
      expect(screen.queryByRole('heading', { name: 'Pipeline' })).toBeNull();
      expect(screen.queryByRole('figure')).toBeNull();
      expect(screen.queryByText(/^Also on/)).toBeNull();
      expect(screen.queryByText(/can drop upstream/)).toBeNull();
      expect(screen.queryByText(/also passes through/)).toBeNull();
    }

    it('draws what feeds the gateway and where it sends, with the gateway current', () => {
      const { container } = renderGateway();

      expect(screen.getByRole('heading', { name: 'Pipeline' })).toBeTruthy();
      const strip = screen.getByRole('figure', { name: 'Pipeline' });
      expect(
        within(strip)
          .getAllByRole('listitem')
          .map((box) => box.getAttribute('aria-label')),
      ).toEqual(['otel-agent-shop', 'otel-gateway', 'debug']);
      expect([...container.querySelectorAll('title')].map((title) => title.textContent)).toContain(
        'otel-agent-shop → otel-gateway: logs, traces',
      );
      expect(
        within(strip).getByRole('listitem', { name: 'otel-gateway' }).getAttribute('aria-current'),
      ).toBe('true');
      // The agent's box has its own numbers, from the recommendations of all projects.
      expect(
        within(within(strip).getByRole('listitem', { name: 'otel-agent-shop' })).getByText(
          '1 finding',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(NOTE)).toBeNull();
    });

    it('marks the finding that is also on the agent', () => {
      renderGateway();

      expect(within(row('Probe logs')).getByText('Also on otel-agent-shop')).toBeTruthy();
      expect(within(row('Chatty info')).queryByText(/Also on/)).toBeNull();
    });

    it("keeps the gateway's own numbers", () => {
      const unconnected = renderGateway({ collectors: [[], true, undefined] });
      const before = cardValues();
      unconnected.unmount();

      renderGateway();

      expect(cardValues()).toEqual(before);
      // 3 GB and 7 GB on the gateway: the agent's 2 GB is not added.
      expect(within(card('Could be saved')).getByText(/^about 10 GB/)).toBeTruthy();
      expect(within(card('Open findings')).getByText('2')).toBeTruthy();
    });

    it('says how much of what could be saved the agent can drop upstream', () => {
      renderGateway();

      expect(within(card('Could be saved')).getByText(UPSTREAM)).toBeTruthy();
    });

    it("says the copy is already dropped upstream once the agent's policy is applied", () => {
      const applied = recommendation({
        collector: 'otel-agent-shop',
        fingerprint: 'fp1',
        title: 'Probe logs',
        bytes: 2 * GB,
        share: 5,
        state: 'Applied',
        appliedBy: 'advisor-otel-agent-shop-fp1',
      });
      renderGateway({ everywhere: [[applied, ...own], true, undefined] });

      // The copy still counts in the gateway's own numbers, and the card says why.
      expect(within(card('Could be saved')).getByText(/^about 10 GB/)).toBeTruthy();
      expect(
        within(card('Could be saved')).getByText(
          'Includes 3 GB already dropped upstream at otel-agent-shop; it leaves this number once the finding goes Stale.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/can drop upstream/)).toBeNull();
      expect(
        within(row('Probe logs')).getByText('Dropped upstream at otel-agent-shop'),
      ).toBeTruthy();
      expect(screen.queryByText(/^Also on/)).toBeNull();

      fireEvent.click(row('Probe logs'));
      expect(
        screen.getByText(
          'Already dropped upstream at otel-agent-shop by advisor-otel-agent-shop-fp1. This finding goes Stale once its data stops arriving here.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/also passes through/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Get manifest/ })).toBeNull();
    });

    it("says nothing about dropping upstream when the gateway's copy is applied", () => {
      const applied = recommendation({
        collector: 'otel-gateway',
        fingerprint: 'fp1',
        title: 'Probe logs',
        bytes: 3 * GB,
        share: 6,
        state: 'Applied',
        appliedBy: 'advisor-otel-gateway-fp1',
      });
      const mine = [applied, gatewayOnly];
      renderGateway({ everywhere: [[agentRec, ...mine], true, undefined] }, mine);

      expect(screen.queryByText(/can drop upstream/)).toBeNull();
    });

    it("advises in the copy's detail to drop it at the agent, with the agent's manifest", () => {
      renderGateway();

      fireEvent.click(row('Probe logs'));
      expect(screen.getByText(ADVICE)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Get manifest' }));
      const dialog = screen.getByRole('dialog', { name: 'Manifest for otel-agent-shop' });
      expect(dialog.textContent).toContain(agentRec.spec.manifest);
    });

    it('draws no pipeline for a collector that sends to and receives from no collector', () => {
      const unrelated = recommendation({ collector: 'otel-unrelated', fingerprint: 'fp1' });
      renderPage([unrelated], {
        collector: 'otel-unrelated',
        everywhere: [[...everywhere, unrelated], true, undefined],
        collectors: [connected, true, undefined],
      });

      expectNoConnections();
      expect(screen.getByRole('grid', { name: 'Findings' })).toBeTruthy();
    });

    it('shows nothing new when the agent does not send to the gateway', () => {
      renderGateway({
        collectors: [
          [collectorResource(NS, 'otel-agent-shop'), collectorResource(NS, 'otel-gateway')],
          true,
          undefined,
        ],
      });

      expectNoConnections();
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(within(card('Could be saved')).getByText(/^about 10 GB/)).toBeTruthy();
    });

    it('shows the note and no connections when the collectors may not be listed', () => {
      renderGateway({ collectors: [connected, true, { code: 403, message: 'Forbidden' }] });

      expectNoConnections();
      expect(screen.getByText(NOTE)).toBeTruthy();
      expect(within(card('Could be saved')).getByText(/^about 10 GB/)).toBeTruthy();
      expect(screen.getByRole('grid', { name: 'Findings' })).toBeTruthy();
    });

    it('shows no connections and no note when the collectors cannot be read otherwise', () => {
      renderGateway({ collectors: [connected, true, { code: 404, message: 'Not Found' }] });

      expectNoConnections();
      expect(screen.queryByText(NOTE)).toBeNull();
    });

    it.each([
      ['cannot be read', [everywhere, true, { code: 403, message: 'Forbidden' }]],
      ['are loading', [everywhere, false, undefined]],
    ] as [string, Watch<TelemetryRecommendation>][])(
      'shows no connections while the recommendations of all projects %s',
      (_name, watch) => {
        renderGateway({ everywhere: watch });

        expectNoConnections();
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(within(card('Could be saved')).getByText(/^about 10 GB/)).toBeTruthy();
      },
    );
  });
});
