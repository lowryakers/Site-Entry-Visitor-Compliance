// One visit in full: who, when, what they were asked, and every agreement they
// signed, in the language they signed it, with the fingerprint of the exact words.
import type { VisitDetail } from '@app/shared';
import { localize, SIGNATURE_VIEWBOX } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, ApiError } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import { formatDateTime, formatDay, visitStatus } from './format.ts';

export function VisitPage({ visitId }: { visitId: string }) {
  const { t, language } = useStaffI18n();
  const [visit, setVisit] = useState<VisitDetail | null>(null);
  // 'missing': no such visit on this site (a wrong or old link). 'failed': no answer.
  const [failed, setFailed] = useState<'missing' | 'failed' | null>(null);

  useEffect(() => {
    api.visit(visitId).then(setVisit, (err: unknown) => {
      setFailed(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    });
  }, [visitId]);

  if (failed === 'missing')
    return (
      <>
        <Notice tone="warning">{t('visit.notFound')}</Notice>
        <Link
          href="/visits"
          className="self-start font-semibold text-accent underline underline-offset-4"
        >
          {t('visit.back')}
        </Link>
      </>
    );
  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!visit) return <p>{t('common.loading')}</p>;

  return (
    <>
      <Link
        href="/visits"
        className="text-sm font-medium text-accent underline underline-offset-4 print:hidden"
      >
        ← {t('visit.back')}
      </Link>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="text-[1.75rem] leading-tight [overflow-wrap:anywhere] sm:text-[2rem]">
          {visit.visitorName}
        </h1>
        <p className="text-ink-muted">
          {[localize(visit.visitorTypeName, language), visit.company, visit.locationName]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <dl className="grid gap-3 tabular-nums sm:grid-cols-2">
        <div>
          <dt className="text-sm text-ink-muted">{t('visit.signedIn')}</dt>
          <dd>{formatDateTime(language, visit.signedInAt)}</dd>
        </div>
        <div>
          <dt className="text-sm text-ink-muted">{t('visit.status')}</dt>
          <dd>
            {visit.signedOutAt && visit.signedOutMethod !== 'auto'
              ? `${formatDateTime(language, visit.signedOutAt)} · `
              : ''}
            {visitStatus(t, visit)}
          </dd>
        </div>
        {visit.hostName && (
          <div>
            <dt className="text-sm text-ink-muted">{t('visit.host')}</dt>
            <dd>{visit.hostName}</dd>
          </div>
        )}
        {(visit.email ?? visit.phone) && (
          <div>
            <dt className="text-sm text-ink-muted">{t('visit.contact')}</dt>
            <dd>{[visit.email, visit.phone].filter(Boolean).join(' · ')}</dd>
          </div>
        )}
      </dl>

      {visit.documents.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t('documents.title')}</h2>
          {visit.documents.map((d) => (
            <div
              key={d.kind}
              className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-line px-4 py-3"
            >
              <div>
                <p className="font-medium">{t(`documents.kind.${d.kind}`)}</p>
                <p
                  className={
                    d.status === 'current'
                      ? 'text-sm text-ink-muted'
                      : 'text-sm font-semibold text-danger'
                  }
                >
                  {d.status === 'missing' || !d.expiresOn
                    ? t('documents.missing')
                    : t(d.status === 'current' ? 'documents.current' : 'documents.expiredOn', {
                        date: formatDay(language, d.expiresOn),
                      })}
                </p>
              </div>
              {d.documentId && (
                <a
                  href={`/api/staff/documents/${d.documentId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-line px-4 font-semibold hover:bg-surface active:bg-line"
                >
                  {t('documents.open')}
                </a>
              )}
            </div>
          ))}
        </section>
      )}

      {visit.answers.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t('visit.answers')}</h2>
          <dl className="flex flex-col gap-2">
            {visit.answers.map((a) => (
              <div key={a.key}>
                <dt className="text-sm text-ink-muted">{localize(a.label, language)}</dt>
                <dd>
                  {a.screening
                    ? t('visit.screeningPassed')
                    : a.answerLabel
                      ? localize(a.answerLabel, language)
                      : a.answer === 'yes'
                        ? t('questions.yes')
                        : a.answer === 'no'
                          ? t('questions.no')
                          : (a.answer ?? t('visit.noAnswer'))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {visit.signatures.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('visit.signatures')}</h2>
          {visit.signatures.map((s) => (
            <article
              key={`${s.agreementTitle.en}-${s.signedAt}`}
              className="flex flex-col gap-2 rounded-(--radius-control) border border-line p-4"
            >
              <h3 className="font-semibold">
                {localize(s.agreementTitle, s.language)}{' '}
                <span className="font-normal text-ink-muted">
                  · {t('visit.revision', { n: s.revision })} · {t(`visit.language.${s.language}`)}
                </span>
              </h3>
              {s.drawing ? (
                <svg
                  role="img"
                  aria-label={s.signedName}
                  viewBox={`0 0 ${SIGNATURE_VIEWBOX.width} ${SIGNATURE_VIEWBOX.height}`}
                  className="aspect-[3/1] w-full max-w-sm rounded-(--radius-control) bg-surface"
                >
                  <path
                    d={s.drawing}
                    fill="none"
                    className="stroke-ink"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <p className="text-sm text-ink-muted">{t('visit.typedOnly')}</p>
              )}
              <p className="text-lg [overflow-wrap:anywhere]">{s.signedName}</p>
              <p className="text-sm text-ink-muted tabular-nums">
                {formatDateTime(language, s.signedAt)}
              </p>
              <p className="text-xs break-all text-ink-muted">
                {t('visit.wordingHash')}: <code>{s.contentSha256}</code>
              </p>
            </article>
          ))}
        </section>
      )}
      {visit.covered.length > 0 && (
        // Agreements this visit relied on an earlier signature for (decision
        // 0035): the original, as it was made, and the visit it was made in.
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('visit.covered')}</h2>
          {visit.covered.map((c) => (
            <article
              key={`${c.agreementTitle.en}-${c.signedAt}`}
              className="flex flex-col gap-2 rounded-(--radius-control) border border-line p-4"
            >
              <h3 className="font-semibold">
                {localize(c.agreementTitle, c.language)}{' '}
                <span className="font-normal text-ink-muted">
                  · {t('visit.revision', { n: c.revision })} · {t(`visit.language.${c.language}`)}
                </span>
              </h3>
              <p className="text-lg [overflow-wrap:anywhere]">{c.signedName}</p>
              <p className="text-sm">
                <Link
                  href={`/visits/${c.signedInVisitId}`}
                  className="font-medium text-accent underline underline-offset-4"
                >
                  {t('visit.coveredBy', { date: formatDateTime(language, c.signedAt) })}
                </Link>
              </p>
              <p className="text-xs break-all text-ink-muted">
                {t('visit.wordingHash')}: <code>{c.contentSha256}</code>
              </p>
            </article>
          ))}
        </section>
      )}
    </>
  );
}
