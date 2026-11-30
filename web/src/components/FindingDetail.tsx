import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  CodeBlock,
  CodeBlockCode,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  List,
  ListItem,
  Tab,
  Tabs,
  TabTitleText,
  Title,
} from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { RecommendationState, TelemetryRecommendation } from '../model';
import { formatBytes, formatCount, recommendationCollectorKey, stateOf } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import { RiskLabel, StateLabel } from './Labels';
import { ManifestModal } from './ManifestModal';
import './telemetry-advisor.css';

type FindingDetailProps = {
  recommendation: TelemetryRecommendation;
  /**
   * When the finding is a downstream copy, the recommendations of the same finding on the first
   * collectors upstream of it, from upstreamFirsts. Dropping it there removes it here too.
   */
  firsts?: TelemetryRecommendation[];
};

const NO_FIRSTS: TelemetryRecommendation[] = [];

/** The key of a recommendation, <namespace>/<name>. */
function recommendationKey(rec: TelemetryRecommendation): string {
  return `${rec.metadata?.namespace ?? ''}/${rec.metadata?.name ?? ''}`;
}

/** The names of the recommendations' collectors, each once, sorted and joined. */
function collectorNames(recs: TelemetryRecommendation[]): string {
  return [...new Set(recs.map((rec) => rec.spec.collectorRef))].sort().join(', ');
}

/**
 * The detail panel of a finding. Its only action is "Get manifest", which shows the
 * TelemetryPolicy manifest to copy or download.
 *
 * On a downstream copy of a finding, it says that the data also passes through the first
 * collectors that have not applied their policy yet, and "Get manifest" shows their manifests
 * instead of its own, one button per first collector when there are several; the first
 * collectors that applied it are named on a line of their own. Once every first collector has
 * applied it, the panel says the finding is already dropped upstream and offers no manifest.
 */
export function FindingDetail({ recommendation, firsts = NO_FIRSTS }: FindingDetailProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  // The key of the recommendation whose manifest is open.
  const [opened, setOpened] = useState<string>();
  const [configTab, setConfigTab] = useState<string | number>('policy');

  const { spec, status } = recommendation;
  const { evidence, replay } = spec;
  const state = stateOf(recommendation);
  const count = (n: number) => formatCount(n ?? 0, i18n.language);
  const bases = [{ window: evidence.window, samplePercent: evidence.samplePercent }];

  const upstream = firsts.length > 0;
  // The first collectors whose policy is applied drop the finding already; the others still can.
  const dropped = firsts.filter((rec) => stateOf(rec) === RecommendationState.Applied);
  const pending = firsts.filter((rec) => stateOf(rec) !== RecommendationState.Applied);
  // The recommendations whose manifests are offered. An open one that is no longer offered, as
  // the recommendations are watched, closes.
  const offered = upstream ? pending : [recommendation];
  const shown = offered.find((rec) => recommendationKey(rec) === opened);
  const target = shown ?? recommendation;

  const share =
    spec.signal === 'traces'
      ? t('{{share}}% of sampled trace bytes', { share: evidence.sharePercent })
      : t('{{share}}% of sampled log bytes', { share: evidence.sharePercent });
  const bytes = formatBytes(evidence.estimatedBytesPerMonth);
  const volume =
    state === RecommendationState.Applied
      ? t('drops about {{bytes}} a month', { bytes })
      : t('saves about {{bytes}} a month', { bytes });

  return (
    <Card>
      <CardHeader
        actions={{
          actions: offered.map((rec) => (
            <Button
              key={recommendationKey(rec)}
              variant={offered.length > 1 ? 'secondary' : 'primary'}
              onClick={() => setOpened(recommendationKey(rec))}
              isDisabled={!rec.spec.manifest}
            >
              {offered.length > 1
                ? t('Get manifest for {{collector}}', { collector: rec.spec.collectorRef })
                : t('Get manifest')}
            </Button>
          )),
        }}
      >
        <Title headingLevel="h2" size="xl">
          {spec.title}
        </Title>
      </CardHeader>
      <CardBody>
        <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsMd' }}>
          {pending.length > 0 && upstream && (
            <Alert
              isInline
              isPlain
              variant="info"
              title={t(
                'This data also passes through {{collectors}}. Dropping it there removes it here too, and from every collector after it.',
                { collectors: collectorNames(pending) },
              )}
            >
              {dropped.length > 0 &&
                t('Already dropped at {{collectors}}', { collectors: collectorNames(dropped) })}
            </Alert>
          )}
          {pending.length === 0 && upstream && (
            <Alert
              isInline
              isPlain
              variant="info"
              title={t(
                'Already dropped upstream at {{collector}} by {{policy}}. This finding goes Stale once its data stops arriving here.',
                {
                  collector: collectorNames(dropped),
                  policy:
                    [...new Set(dropped.map((rec) => rec.status?.appliedBy).filter(Boolean))].join(
                      ', ',
                    ) || t('a policy'),
                },
              )}
            />
          )}
          <div>
            <Content component="p">{[spec.collectorRef, share, volume].join(' · ')}</Content>
            <EvidenceBasis bases={bases} />
          </div>
          <Flex spaceItems={{ default: 'spaceItemsSm' }}>
            <RiskLabel risk={spec.risk} />
            <StateLabel state={state} />
          </Flex>
          {state === RecommendationState.Applied && (
            <Content component="p">
              {status?.appliedBy
                ? t(
                    'Applied by policy {{policy}} · {{dropped}} records dropped, measured since applied',
                    {
                      policy: status.appliedBy,
                      dropped: count(status.measuredDropped ?? 0),
                    },
                  )
                : t('{{dropped}} records dropped, measured since applied', {
                    dropped: count(status?.measuredDropped ?? 0),
                  })}
            </Content>
          )}
          {state === RecommendationState.Stale && (
            <Content component="p">
              {t('This finding is out of date. The advisor keeps it until its next analysis.')}
            </Content>
          )}
          <DescriptionList isHorizontal>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Why this is low value')}</DescriptionListTerm>
              <DescriptionListDescription>
                {spec.explanation || t('No explanation (no model configured)')}
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Is anything using it')}</DescriptionListTerm>
              <DescriptionListDescription>
                {spec.usedBy && spec.usedBy.length > 0 ? (
                  <List isPlain>
                    {spec.usedBy.map((user) => (
                      <ListItem key={user}>{user}</ListItem>
                    ))}
                  </List>
                ) : (
                  t('Nothing found')
                )}
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Sample records')}</DescriptionListTerm>
              <DescriptionListDescription>
                {evidence.samples && evidence.samples.length > 0 ? (
                  <List isPlain>
                    {evidence.samples.map((sample, i) => (
                      <ListItem key={i}>
                        <span className="telemetry-advisor__sample">{sample}</span>
                      </ListItem>
                    ))}
                  </List>
                ) : (
                  t('No sample records')
                )}
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Policy')}</DescriptionListTerm>
              <DescriptionListDescription>
                <Tabs
                  activeKey={configTab}
                  onSelect={(_event, key) => setConfigTab(key)}
                  aria-label={t('Policy and rendered collector config')}
                >
                  <Tab eventKey="policy" title={<TabTitleText>{t('Policy')}</TabTitleText>}>
                    <CodeBlock className="telemetry-advisor__code">
                      <CodeBlockCode>{spec.manifest}</CodeBlockCode>
                    </CodeBlock>
                  </Tab>
                  <Tab
                    eventKey="rendered"
                    title={<TabTitleText>{t('Rendered collector config')}</TabTitleText>}
                  >
                    <CodeBlock className="telemetry-advisor__code">
                      <CodeBlockCode>{spec.renderedConfig}</CodeBlockCode>
                    </CodeBlock>
                  </Tab>
                </Tabs>
              </DescriptionListDescription>
            </DescriptionListGroup>
            <DescriptionListGroup>
              <DescriptionListTerm>{t('Proof from replay')}</DescriptionListTerm>
              <DescriptionListDescription>
                <Content component="p">
                  {t(
                    'Replayed {{recordsIn}} records: {{dropped}} dropped, {{kept}} kept, {{protectedDropped}} protected records dropped.',
                    {
                      recordsIn: count(replay.recordsIn),
                      dropped: count(replay.recordsDropped),
                      kept: count(replay.recordsKept),
                      protectedDropped: count(replay.protectedDropped),
                    },
                  )}
                </Content>
                {spec.signal === 'traces' && (
                  <Content component="p">
                    {t('{{orphaned}} kept spans lost their parent span.', {
                      orphaned: count(replay.orphanedSpans),
                    })}
                  </Content>
                )}
                <div className="telemetry-advisor__basis">
                  {t('Engine version {{version}}', { version: replay.engineVersion })}
                </div>
                <EvidenceBasis bases={bases} />
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </Flex>
      </CardBody>
      <ManifestModal
        name={target.metadata?.name ?? target.spec.policy.id}
        manifest={target.spec.manifest}
        title={
          upstream
            ? t('Manifest for {{collector}}', { collector: target.spec.collectorRef })
            : undefined
        }
        note={
          upstream
            ? t('One policy that targets {{collectors}}.', {
                collectors: recommendationCollectorKey(target),
              })
            : undefined
        }
        isOpen={shown !== undefined}
        onClose={() => setOpened(undefined)}
      />
    </Card>
  );
}
