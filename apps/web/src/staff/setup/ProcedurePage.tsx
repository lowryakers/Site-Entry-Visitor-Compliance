// Optional text a plant copies into its own SOPs (decision 0031). Opened from
// the getting-started panel and from Setup; nothing depends on it.
import type { ProcedureData } from '@app/shared/procedure';
import {
  mergeProcedure,
  procedureBlocks,
  procedurePlainText,
  type Block,
} from '@app/shared/procedure';
import { Fragment, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { PageTitle } from '../parts.tsx';

/** [Placeholders] stand out, so the plant sees what is left to fill in. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[[^\]]*\])/).map((part, i) =>
        part.startsWith('[') ? (
          <mark key={i} className="rounded-sm bg-notice px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  // Consecutive bullets or numbers become one list.
  const groups: Block[][] = [];
  for (const b of blocks) {
    const last = groups.at(-1);
    if (last?.[0]?.kind === b.kind && (b.kind === 'bullet' || b.kind === 'number')) last.push(b);
    else groups.push([b]);
  }
  return (
    <>
      {groups.map((g, i) => {
        const b = g[0];
        if (!b) return null;
        if (b.kind === 'bullet')
          return (
            <ul key={i} className="list-disc space-y-1 pl-6">
              {g.map((x, j) => (
                <li key={j}>
                  <Marked text={x.text} />
                </li>
              ))}
            </ul>
          );
        if (b.kind === 'number')
          return (
            <ol key={i} className="list-decimal space-y-1 pl-6">
              {g.map((x, j) => (
                <li key={j}>
                  <Marked text={x.text} />
                </li>
              ))}
            </ol>
          );
        if (b.kind === 'title') return null; // the page title is the heading
        if (b.kind === 'h2')
          return (
            <h2 key={i} className="pt-2 text-xl">
              {b.text}
            </h2>
          );
        if (b.kind === 'h3')
          return (
            <h3 key={i} className="pt-1 text-lg font-semibold">
              {b.text}
            </h3>
          );
        return (
          <p
            key={i}
            className={
              b.kind === 'note' ? 'border-l-4 border-notice-line pl-3 text-ink-muted' : undefined
            }
          >
            <Marked text={b.text} />
          </p>
        );
      })}
    </>
  );
}

export function ProcedurePage() {
  const { t } = useStaffI18n();
  const [data, setData] = useState<ProcedureData | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  useEffect(() => {
    staffApi.procedure().then(setData, () => {
      setFailed(true);
    });
  }, []);

  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!data) return <p>{t('common.loading')}</p>;

  const merged = mergeProcedure(data);
  const copy = () => {
    navigator.clipboard.writeText(procedurePlainText(merged)).then(
      () => {
        setCopied('yes');
      },
      () => {
        setCopied('no');
      },
    );
  };
  const button =
    'flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-5 font-semibold';

  return (
    <>
      <PageTitle title={t('procedure.title')} />
      <p className="text-ink-muted">{t('procedure.intro')}</p>
      <div className="flex flex-wrap gap-2 print:hidden">
        <button
          type="button"
          onClick={copy}
          className={`${button} bg-accent text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]`}
        >
          {copied === 'yes' ? t('procedure.copied') : t('procedure.copy')}
        </button>
        <a
          href="/api/staff/procedure.docx"
          download
          className={`${button} border border-line bg-paper text-ink hover:bg-surface active:bg-line`}
        >
          {t('procedure.docx')}
        </a>
        <Link href="/setup" className={`${button} text-accent underline-offset-4 hover:underline`}>
          {t('procedure.back')}
        </Link>
      </div>
      <div role="status">
        {copied === 'no' && <Notice tone="warning">{t('procedure.copyFailed')}</Notice>}
      </div>
      <article
        aria-label={t('procedure.title')}
        className="flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6"
      >
        <Blocks blocks={procedureBlocks(merged)} />
      </article>
    </>
  );
}
