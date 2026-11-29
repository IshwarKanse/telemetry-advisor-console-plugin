import { useState } from 'react';
import {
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
import { formatBytes, formatCount, stateOf } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import { RiskLabel, StateLabel } from './Labels';
import { ManifestModal } from './ManifestModal';
import './telemetry-advisor.css';

type FindingDetailProps = {
  recommendation: TelemetryRecommendation;
};

/**
 * The detail panel of a finding. Its only action is "Get manifest", which shows the
 * TelemetryPolicy manifest to copy or download.
 */
export function FindingDetail({ recommendation }: FindingDetailProps) {
  const { t, i18n } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const [manifestOpen, setManifestOpen] = useState(false);
  const [configTab, setConfigTab] = useState<string | number>('policy');

  const { spec, status } = recommendation;
  const { evidence, replay } = spec;
  const state = stateOf(recommendation);
  const count = (n: number) => formatCount(n ?? 0, i18n.language);
  const bases = [{ window: evidence.window, samplePercent: evidence.samplePercent }];
  const name = recommendation.metadata?.name ?? spec.policy.id;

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
          actions: (
            <Button
              variant="primary"
              onClick={() => setManifestOpen(true)}
              isDisabled={!spec.manifest}
            >
              {t('Get manifest')}
            </Button>
          ),
        }}
      >
        <Title headingLevel="h2" size="xl">
          {spec.title}
        </Title>
      </CardHeader>
      <CardBody>
        <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsMd' }}>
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
        name={name}
        manifest={spec.manifest}
        isOpen={manifestOpen}
        onClose={() => setManifestOpen(false)}
      />
    </Card>
  );
}
