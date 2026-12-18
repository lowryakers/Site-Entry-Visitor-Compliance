// A site's own names for two fields on the visitor's details screen (decision
// 0078): "Company" (a carrier, a farm) and "Who are you here to see?" (a dock
// office, a department). Folded away by default: most sites keep ours.
import type { FieldLabels, LocalizedText, SiteContent } from '@app/shared';
import { useState } from 'react';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice } from '../../ui/ui.tsx';
import { cleanText, LocalizedFields } from './fields.tsx';
import { failureReason } from './SetupPage.tsx';
import { SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';

const FIELDS = [
  { key: 'company', usual: 'details.company' },
  { key: 'host', usual: 'details.host' },
] as const;

const EMPTY: LocalizedText = { en: '' };
/** A field with no English name is "keep ours", whatever its Spanish says. */
const toSave = (draft: Record<'company' | 'host', LocalizedText>): FieldLabels =>
  Object.fromEntries(
    FIELDS.filter((f) => draft[f.key].en.trim()).map((f) => [f.key, cleanText(draft[f.key])]),
  );

export function FieldLabelsSection({
  content,
  onSaved,
}: {
  content: SiteContent;
  onSaved: (content: SiteContent) => void;
}) {
  const { t } = useStaffI18n();
  const saved = {
    company: content.fieldLabels.company ?? EMPTY,
    host: content.fieldLabels.host ?? EMPTY,
  };
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useSave();
  const changed = JSON.stringify(toSave(draft)) !== JSON.stringify(toSave(saved));

  const save = async () => {
    setBusy(true);
    setFailure(null);
    try {
      onSaved(await saving.run(() => staffApi.updateFieldLabels(toSave(draft))));
    } catch (err) {
      setFailure(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details
      className="border-t border-line pt-2"
      open={Boolean(content.fieldLabels.company ?? content.fieldLabels.host)}
    >
      {/* A plain block, not flex: a summary's own layout is the browser's. */}
      <summary className="min-h-(--spacing-touch) cursor-pointer py-3 font-semibold break-words text-accent">
        {t('fieldLabels.title')}
      </summary>
      <div className="flex flex-col gap-4 pt-2">
        <p className="text-ink-muted">{t('fieldLabels.hint')}</p>
        {FIELDS.map((f) => (
          <LocalizedFields
            key={f.key}
            legend={t(`fieldLabels.${f.key}`, { default: t(f.usual) })}
            value={draft[f.key]}
            maxLength={80}
            onChange={(v) => {
              setDraft({ ...draft, [f.key]: v });
              saving.reset();
            }}
          />
        ))}
        <SaveStatus save={saving.state} saved="fieldLabels" />
        {failure && (
          <div role="status">
            <Notice tone="warning">{failure}</Notice>
          </div>
        )}
        <div>
          <Button onClick={() => void save()} disabled={busy || !changed}>
            {t('setup.save')}
          </Button>
        </div>
      </div>
    </details>
  );
}
