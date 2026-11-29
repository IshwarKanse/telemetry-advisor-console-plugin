import { useMemo, useState } from 'react';
import { Button, Content, Stack, StackItem, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { manifestForAll, namespacesWithDifferentPolicies } from '../manifests';
import { TelemetryRecommendation } from '../model';
import { evidenceBases, formatBytes, SharedFinding, sharedFindings } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import { ManifestModal } from './ManifestModal';
import './telemetry-advisor.css';

type SharedFindingsProps = {
  /** The recommendations to look for shared findings in. */
  recommendations: TelemetryRecommendation[];
};

/** The namespace of a <namespace>/<collector> key. */
function namespaceOf(key: string): string {
  return key.slice(0, key.indexOf('/'));
}

/**
 * The findings that are on two or more collectors. "Get manifest for all" gives one
 * TelemetryPolicy per namespace that targets all of that namespace's collectors, for the
 * namespaces where every collector was proposed the identical policy. Where they were proposed
 * different policies, there is no policy for all: each collector's manifest is on its page.
 */
export function SharedFindings({ recommendations }: SharedFindingsProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const findings = useMemo(() => sharedFindings(recommendations), [recommendations]);
  const [open, setOpen] = useState<SharedFinding>();

  // The namespaces of each finding where the collectors were proposed different policies.
  const differing = useMemo(
    () =>
      new Map(
        findings.map((finding) => [
          finding.fingerprint,
          namespacesWithDifferentPolicies(recommendations, finding.fingerprint),
        ]),
      ),
    [findings, recommendations],
  );

  const manifest = useMemo(
    () => (open ? manifestForAll(recommendations, open.fingerprint) : ''),
    [open, recommendations],
  );

  let note: string | undefined;
  if (open) {
    const excluded = differing.get(open.fingerprint) ?? [];
    const covered = open.collectors.filter((key) => !excluded.includes(namespaceOf(key)));
    note =
      new Set(covered.map(namespaceOf)).size > 1
        ? t(
            'A TelemetryPolicy is namespaced and applies only to collectors in its own project, so this manifest has one policy per project.',
          )
        : t('One policy that targets {{collectors}}.', { collectors: covered.join(', ') });
  }

  return (
    <Stack hasGutter>
      <StackItem>
        <Title headingLevel="h2">{t('Same finding on several collectors')}</Title>
      </StackItem>
      {findings.length === 0 ? (
        <StackItem>
          <Content component="p">{t('No finding is on more than one collector.')}</Content>
        </StackItem>
      ) : (
        <>
          <StackItem>
            <Table aria-label={t('Same finding on several collectors')} variant="compact">
              <Thead>
                <Tr>
                  <Th>{t('Finding')}</Th>
                  <Th>{t('Collectors')}</Th>
                  <Th>{t('Volume, 30 days')}</Th>
                  <Th screenReaderText={t('Actions')} />
                </Tr>
              </Thead>
              <Tbody>
                {findings.map((finding) => {
                  const bases = evidenceBases(
                    recommendations.filter((rec) => rec.spec.fingerprint === finding.fingerprint),
                  );
                  const excluded = differing.get(finding.fingerprint) ?? [];
                  const offered = finding.collectors.some(
                    (key) => !excluded.includes(namespaceOf(key)),
                  );
                  return (
                    <Tr key={finding.fingerprint}>
                      <Td dataLabel={t('Finding')}>{finding.title}</Td>
                      <Td dataLabel={t('Collectors')}>
                        {t('{{n}} collectors', { n: finding.collectors.length })}
                        <div className="telemetry-advisor__basis">
                          {finding.collectors.join(', ')}
                        </div>
                      </Td>
                      <Td dataLabel={t('Volume, 30 days')}>
                        {t('about {{bytes}}', { bytes: formatBytes(finding.bytes) })}
                        <EvidenceBasis bases={bases} />
                      </Td>
                      <Td isActionCell>
                        {offered && (
                          <Button variant="secondary" onClick={() => setOpen(finding)}>
                            {t('Get manifest for all')}
                          </Button>
                        )}
                        {excluded.length > 0 && (
                          <div className="telemetry-advisor__basis">
                            {offered
                              ? t(
                                  "In {{projects}}, collectors were proposed different policies; get each collector's manifest from its page.",
                                  { projects: excluded.join(', ') },
                                )
                              : t(
                                  "Collectors were proposed different policies; get each collector's manifest from its page.",
                                )}
                          </div>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </StackItem>
          <StackItem>
            <Content component="small">
              {t(
                'The volume adds up the estimates of each collector. When one collector forwards to another, the same records count on both.',
              )}
            </Content>
          </StackItem>
        </>
      )}
      {open && (
        <ManifestModal
          name={`${open.fingerprint}-all`}
          manifest={manifest}
          note={note}
          noteDetail={t(
            'It is not linked to a single recommendation, so it is not tracked as Applied on any one recommendation.',
          )}
          isOpen
          onClose={() => setOpen(undefined)}
        />
      )}
    </Stack>
  );
}
