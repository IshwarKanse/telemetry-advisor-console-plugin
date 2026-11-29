import { useMemo, useState } from 'react';
import { Button, Content, Stack, StackItem, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { manifestForAll, namespacesWithDifferentPolicies, offersPolicyForAll } from '../manifests';
import { TelemetryRecommendation } from '../model';
import { evidenceBases, formatBytes, sharedFindings } from '../savings';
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
 * namespaces where every collector was proposed a policy that does the same thing (whatever its
 * id, name and description). It is offered when two or
 * more collectors of one namespace qualify; otherwise, and where the collectors were proposed
 * different policies, each collector's manifest is on its page.
 */
export function SharedFindings({ recommendations }: SharedFindingsProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const findings = useMemo(() => sharedFindings(recommendations), [recommendations]);
  const [openFingerprint, setOpenFingerprint] = useState<string>();

  // For each finding, the namespaces where the collectors were proposed different policies, and
  // whether to offer a manifest for all.
  const actions = useMemo(
    () =>
      new Map(
        findings.map((finding) => [
          finding.fingerprint,
          {
            differing: namespacesWithDifferentPolicies(recommendations, finding.fingerprint),
            offered: offersPolicyForAll(recommendations, finding.fingerprint),
          },
        ]),
      ),
    [findings, recommendations],
  );

  // The open manifest follows the recommendations as they are watched: when its finding no longer
  // qualifies for a policy for all, the dialog closes rather than show another or an empty one.
  const open = findings.find(
    (finding) =>
      finding.fingerprint === openFingerprint && actions.get(finding.fingerprint)?.offered,
  );
  if (openFingerprint !== undefined && !open) {
    setOpenFingerprint(undefined);
  }

  const manifest = useMemo(
    () => (open ? manifestForAll(recommendations, open.fingerprint) : ''),
    [open, recommendations],
  );

  let note: string | undefined;
  if (open) {
    const excluded = actions.get(open.fingerprint)?.differing ?? [];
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
                  const { differing: excluded = [], offered = false } =
                    actions.get(finding.fingerprint) ?? {};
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
                          <Button
                            variant="secondary"
                            onClick={() => setOpenFingerprint(finding.fingerprint)}
                          >
                            {t('Get manifest for all')}
                          </Button>
                        )}
                        {offered && excluded.length > 0 && (
                          <div className="telemetry-advisor__basis">
                            {t(
                              "In {{projects}}, collectors were proposed different policies; get each collector's manifest from its page.",
                              { projects: excluded.join(', ') },
                            )}
                          </div>
                        )}
                        {!offered && (
                          <div className="telemetry-advisor__basis">
                            {excluded.length > 0
                              ? t(
                                  "Collectors were proposed different policies; get each collector's manifest from its page.",
                                )
                              : t(
                                  "Each project has only one collector with this finding; get each collector's manifest from its page.",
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
          onClose={() => setOpenFingerprint(undefined)}
        />
      )}
    </Stack>
  );
}
