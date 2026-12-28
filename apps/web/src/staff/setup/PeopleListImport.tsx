// "Add a list" (decision 0074), for hosts and the team: paste rows from a
// spreadsheet or choose a CSV file, see each row checked (the bad ones named,
// with why), then add every good row in one tap. The API checks and adds; the
// browser only reads the file as text and shows what it says.
import type { PeopleList, PeopleListRequest } from '@app/shared';
import { PEOPLE_LIST_MAX } from '@app/shared/rules';
import { useEffect, useId, useRef, useState } from 'react';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TypedTextarea } from '../../ui/ui.tsx';
import { failureReason } from './SetupPage.tsx';

const QUIET_BUTTON =
  'min-h-(--spacing-touch) self-start rounded-(--radius-control) px-3 font-semibold text-accent underline underline-offset-4 hover:text-accent-strong';

export function PeopleListImport({
  send,
  note,
}: {
  /** Checks (add false) or adds (add true) the list; the section updates itself from the result. */
  send: (request: PeopleListRequest) => Promise<PeopleList>;
  /** A line under the hint, e.g. that each team member is emailed. */
  note?: string;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [checked, setPreview] = useState<PeopleList | null>(null);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const asked = useRef(0);

  // Checked as soon as the text settles: no separate "check" tap.
  useEffect(() => {
    if (!text.trim()) return;
    const n = ++asked.current;
    const timer = setTimeout(() => {
      setChecking(true);
      send({ csv: text, language, add: false })
        .then((list) => {
          if (n === asked.current) setPreview(list);
        })
        .catch((err: unknown) => {
          if (n === asked.current)
            setStatus({
              tone: 'warning',
              text: t('setup.saveFailed', { reason: failureReason(err) }),
            });
        })
        .finally(() => {
          if (n === asked.current) setChecking(false);
        });
    }, 400);
    return () => {
      clearTimeout(timer);
    };
  }, [text, language, send, t]);

  // An emptied box shows no list, whatever the last check said.
  const preview = text.trim() ? checked : null;
  const good = preview ? preview.rows.filter((r) => !r.problem).length : 0;
  const bad = preview ? preview.rows.length - good : 0;

  const add = async () => {
    setAdding(true);
    setStatus(null);
    try {
      const done = await send({ csv: text, language, add: true });
      asked.current++;
      setStatus({ tone: 'info', text: t('list.added', { n: done.added }) });
      setText('');
      setPreview(null);
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setAdding(false);
    }
  };

  if (!open)
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
          className={QUIET_BUTTON}
        >
          {t('list.open')}
        </button>
        {status && <Notice tone={status.tone}>{status.text}</Notice>}
      </>
    );

  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-(--radius-control) border border-line p-3 sm:p-4"
    >
      <h3 id={`${id}-title`} className="font-semibold">
        {t('list.open')}
      </h3>
      <p className="text-sm text-ink-muted">{t('list.hint', { max: PEOPLE_LIST_MAX })}</p>
      {note && <p className="text-sm text-ink-muted">{note}</p>}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-text`} className="text-sm font-medium">
          {t('list.paste')}
        </label>
        <TypedTextarea
          id={`${id}-text`}
          value={text}
          rows={5}
          spellCheck={false}
          onValue={(v) => {
            setStatus(null);
            setText(v);
          }}
          placeholder={'Ana Ruiz, ana@example.com, es'}
          className="w-full min-w-0 rounded-(--radius-control) border border-field bg-paper p-3 font-mono text-sm"
        />
      </div>
      <label
        htmlFor={`${id}-file`}
        className="flex min-h-(--spacing-touch) cursor-pointer items-center self-start rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
      >
        {t('list.file')}
        <input
          id={`${id}-file`}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setStatus(null);
            // Read as text only: nothing in it is run.
            void file.text().then(setText);
          }}
        />
      </label>

      <p role="status" className="text-sm text-ink-muted">
        {checking ? t('list.checking') : preview ? t('list.summary', { good, bad }) : ''}
      </p>

      {preview?.tooMany && (
        <Notice tone="warning">
          {t('list.tooMany', { n: preview.rows.length, max: PEOPLE_LIST_MAX })}
        </Notice>
      )}

      {preview && preview.rows.length > 0 && (
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">{t('list.caption')}</caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="w-12 py-2 pr-2 font-medium">
                {t('list.row')}
              </th>
              <th scope="col" className="py-2 pr-2 font-medium">
                {t('list.person')}
              </th>
              <th scope="col" className="w-[38%] py-2 font-medium">
                {t('list.status')}
              </th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((r) => (
              <tr key={r.line} className="border-b border-line align-top last:border-0">
                <td className="py-2 pr-2 tabular-nums">{r.line}</td>
                <td className="min-w-0 py-2 pr-2">
                  <span className="block font-semibold break-words">{r.name || '—'}</span>
                  <span className="block break-all text-ink-muted">
                    {r.email || '—'}
                    {r.language && ` · ${t(`visit.language.${r.language}`)}`}
                  </span>
                </td>
                <td className={`py-2 ${r.problem ? 'font-medium text-danger' : 'text-ink-muted'}`}>
                  {r.problem ? t(`list.problem.${r.problem}`) : t('list.ok')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {preview && (
          <Button
            type="button"
            variant="secondary"
            disabled={adding || checking || preview.tooMany || good === 0}
            onClick={() => void add()}
          >
            {t('list.add', { n: good })}
          </Button>
        )}
        <button
          type="button"
          onClick={() => {
            asked.current++;
            setOpen(false);
            setText('');
            setPreview(null);
            setChecking(false);
          }}
          className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line"
        >
          {t('list.close')}
        </button>
      </div>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </div>
  );
}
