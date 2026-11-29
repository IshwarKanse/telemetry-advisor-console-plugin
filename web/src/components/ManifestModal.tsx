import { useId, useState } from 'react';
import {
  Alert,
  Button,
  CodeBlock,
  CodeBlockCode,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
} from '@patternfly/react-core';
import { CopyIcon, DownloadIcon } from '@patternfly/react-icons';
import { useTranslation } from 'react-i18next';
import './telemetry-advisor.css';

type ManifestModalProps = {
  /** Name of the download, without the .yaml extension. */
  name: string;
  /** The TelemetryPolicy manifest, as YAML. */
  manifest: string;
  /** A note shown above the manifest. */
  note?: string;
  /** A warning shown above the manifest. */
  warning?: string;
  isOpen: boolean;
  onClose: () => void;
};

/**
 * Shows a TelemetryPolicy manifest, ready to copy or download, so that it can be committed to
 * Git. It changes nothing on the cluster.
 */
export function ManifestModal({
  name,
  manifest,
  note,
  warning,
  isOpen,
  onClose,
}: ManifestModalProps) {
  const { t } = useTranslation('plugin__telemetry-advisor-console-plugin');
  const titleId = useId();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string>();

  const close = () => {
    setCopied(false);
    setCopyError(undefined);
    onClose();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(manifest);
      setCopied(true);
      setCopyError(undefined);
    } catch (e) {
      setCopied(false);
      setCopyError(e instanceof Error ? e.message : String(e));
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([manifest], { type: 'application/yaml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}.yaml`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Revoke after the click has been handled, so the browser has started the download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <Modal variant={ModalVariant.medium} isOpen={isOpen} onClose={close} aria-labelledby={titleId}>
      <ModalHeader
        title={t('TelemetryPolicy manifest')}
        labelId={titleId}
        description={t(
          'Commit this manifest to the Git repository that your cluster syncs policies from.',
        )}
      />
      <ModalBody>
        {warning && (
          <Alert isInline variant="warning" title={warning} className="telemetry-advisor__note" />
        )}
        {note && (
          <Alert isInline isPlain variant="info" title={note} className="telemetry-advisor__note" />
        )}
        {copyError && (
          <Alert isInline isPlain variant="warning" title={t('Could not copy the manifest')}>
            {copyError}
          </Alert>
        )}
        <CodeBlock className="telemetry-advisor__code">
          <CodeBlockCode>{manifest}</CodeBlockCode>
        </CodeBlock>
      </ModalBody>
      <ModalFooter>
        <Button variant="primary" icon={<CopyIcon />} onClick={copy}>
          {copied ? t('Copied') : t('Copy')}
        </Button>
        <Button variant="secondary" icon={<DownloadIcon />} onClick={download}>
          {t('Download')}
        </Button>
        <Button variant="link" onClick={close}>
          {t('Close')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
