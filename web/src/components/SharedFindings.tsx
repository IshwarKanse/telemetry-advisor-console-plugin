import { useMemo, useState } from 'react';
import { Button, Content, Stack, StackItem, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { manifestForAll, proposesDifferentPolicies } from '../manifests';
import { TelemetryRecommendation } from '../model';
import { evidenceBases, formatBytes, SharedFinding, sharedFindings } from '../savings';
import { EvidenceBasis } from './EvidenceBasis';
import { ManifestModal } from './ManifestModal';
import './telemetry-advisor.css';

type SharedFindingsProps = {
  /** The recommendations to look for shared findings in. */
  recommendations: TelemetryRecommendation[];
};

/** The namespace part of each <namespace>/<collector> key, without duplicates. */
function namespacesOf(finding: SharedFinding): string[] {
  return [...new Set(finding.collectors.map((key) => key.slice(0, key.indexOf('/'))))];
}

/**
 * The findings that are on two or more collectors, each with "Get manifest for all": one
 * TelemetryPolicy per namespace that targets all of that namespace's collectors.
 */
export function SharedFindings({ recommendations }: SharedFindingsProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const findings = useMemo(() => sharedFindings(recommendations), [recommendations]);
  const [open, setOpen] = useState<SharedFinding>();

  const manifest = useMemo(
    () => (open ? manifestForAll(recommendations, open.fingerprint) : ''),
    [open, recommendations],
  );

  let note: string | undefined;
  let warning: string | undefined;
  if (open) {
    if (proposesDifferentPolicies(recommendations, open.fingerprint)) {
      warning = t(
        "The advisor proposed different policies for some of these collectors. This manifest uses the first collector's policy in each project, which was not replayed on the others. Compare the recommendations before you commit it.",
      );
    }
    note =
      namespacesOf(open).length > 1
        ? t(
            'A TelemetryPolicy is namespaced and applies only to collectors in its own project, so this manifest has one policy per project.',
          )
        : t('One policy that targets all {{n}} collectors.', { n: open.collectors.length });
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
                        <Button variant="secondary" onClick={() => setOpen(finding)}>
                          {t('Get manifest for all')}
                        </Button>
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
          warning={warning}
          isOpen
          onClose={() => setOpen(undefined)}
        />
      )}
    </Stack>
  );
}
