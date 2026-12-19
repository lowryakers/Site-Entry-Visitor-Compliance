// A certificate's reading beside its file (decision 0109): every field read,
// editable, with what could not be read left blank and marked so. Used by the
// contractor at sign-in and through the reminder link, and by staff. Fetched
// on demand once a reading starts: never in the first download.
import type {
  CertificateDetailsInput,
  CertificateRead,
  Legibility,
  ReadCoverage,
} from '@app/shared';
import { useId } from 'react';
import { useReadingI18n } from '../i18n/reading.tsx';
import { TextField } from './ui.tsx';

/** What the person can change: every field but the document's own date. */
export type ReadingValues = Omit<CertificateDetailsInput, 'expiresOn'>;

/** The values as read: blank wherever nothing was read clearly. */
export function valuesFrom(read: CertificateRead): ReadingValues {
  return {
    insured: read.insured.value ?? '',
    insurer: read.insurer.value ?? '',
    coverages: read.coverages.map((c) => ({
      type: c.type.value ?? '',
      policyNumber: c.policyNumber.value ?? '',
      effectiveOn: c.effectiveOn.value ?? '',
      expiresOn: c.expiresOn.value ?? '',
    })),
  };
}

/** The file beside the fields: a photo shown, a PDF opened in its own tab. */
export interface ReadingFile {
  url: string;
  type: 'image' | 'pdf';
}

/** While the file is being read: said once, quietly, to screen readers too. */
export function ReadingStatus() {
  const t = useReadingI18n();
  return (
    <p role="status" className="text-sm text-ink-muted">
      {t('reading.reading')}
    </p>
  );
}

/**
 * Under the expiration date once the file was read: filled in from the
 * certificate, or not, because a coverage's date could not be read.
 */
export function ExpiresReadNote({ id, filled }: { id: string; filled: boolean }) {
  const t = useReadingI18n();
  return (
    <p id={id} className="-mt-2 text-sm text-ink-muted">
      {t(filled ? 'reading.expiresRead' : 'reading.unclear')}
    </p>
  );
}

function Field({
  label,
  legibility,
  value,
  type = 'text',
  onChange,
}: {
  label: string;
  legibility: Legibility;
  value: string;
  type?: 'text' | 'date';
  onChange: (value: string) => void;
}) {
  const t = useReadingI18n();
  return (
    <TextField
      label={label}
      type={type}
      value={value}
      onChange={onChange}
      maxLength={200}
      {...(legibility === 'clear' ? {} : { hint: t('reading.unclear') })}
    />
  );
}

export function ReadingPanel({
  file,
  read,
  values,
  onChange,
  headingLevel = 2,
}: {
  file: ReadingFile | null;
  read: CertificateRead;
  values: ReadingValues;
  onChange: (values: ReadingValues) => void;
  headingLevel?: 2 | 3;
}) {
  const t = useReadingI18n();
  const titleId = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const setCoverage = (i: number, change: Partial<ReadingValues['coverages'][number]>) => {
    onChange({
      ...values,
      coverages: values.coverages.map((c, j) => (j === i ? { ...c, ...change } : c)),
    });
  };
  const coverage = (c: ReadCoverage, i: number) => {
    const v = values.coverages[i];
    if (!v) return null;
    return (
      <fieldset key={i} className="flex min-w-0 flex-col gap-3 border-t border-line pt-3">
        <legend className="float-left mb-1 w-full font-semibold">
          {t('reading.coverage', { n: i + 1 })}
        </legend>
        <Field
          label={t('reading.type')}
          legibility={c.type.legibility}
          value={v.type}
          onChange={(type) => {
            setCoverage(i, { type });
          }}
        />
        <Field
          label={t('reading.policyNumber')}
          legibility={c.policyNumber.legibility}
          value={v.policyNumber}
          onChange={(policyNumber) => {
            setCoverage(i, { policyNumber });
          }}
        />
        <Field
          label={t('reading.effectiveOn')}
          type="date"
          legibility={c.effectiveOn.legibility}
          value={v.effectiveOn}
          onChange={(effectiveOn) => {
            setCoverage(i, { effectiveOn });
          }}
        />
        <Field
          label={t('reading.expiresOn')}
          type="date"
          legibility={c.expiresOn.legibility}
          value={v.expiresOn}
          onChange={(expiresOn) => {
            setCoverage(i, { expiresOn });
          }}
        />
      </fieldset>
    );
  };
  return (
    <section
      aria-labelledby={titleId}
      className="@container flex min-w-0 flex-col gap-3 rounded-(--radius-control) border border-line p-3"
      data-testid="certificate-reading"
    >
      <Heading id={titleId} className="text-lg font-semibold">
        {t('reading.title')}
      </Heading>
      <p>{t('reading.intro')}</p>
      <div className="grid min-w-0 gap-4 @xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {file && (
          <figure className="flex min-w-0 flex-col gap-2 @xl:sticky @xl:top-4 @xl:self-start">
            <figcaption className="text-sm font-medium">{t('reading.file')}</figcaption>
            {file.type === 'image' ? (
              <img
                src={file.url}
                alt={t('reading.fileAlt')}
                className="max-h-[60vh] w-full rounded-(--radius-control) border border-line object-contain"
              />
            ) : (
              <div className="flex flex-col gap-2 rounded-(--radius-control) border border-line bg-surface p-3">
                <span>{t('reading.pdf')}</span>
                <a
                  href={file.url}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-(--spacing-touch) items-center font-medium underline"
                >
                  {t('reading.openFile')}
                </a>
              </div>
            )}
          </figure>
        )}
        <div className="flex min-w-0 flex-col gap-3">
          <Field
            label={t('reading.insured')}
            legibility={read.insured.legibility}
            value={values.insured}
            onChange={(insured) => {
              onChange({ ...values, insured });
            }}
          />
          <Field
            label={t('reading.insurer')}
            legibility={read.insurer.legibility}
            value={values.insurer}
            onChange={(insurer) => {
              onChange({ ...values, insurer });
            }}
          />
          {read.coverages.map(coverage)}
        </div>
      </div>
    </section>
  );
}
