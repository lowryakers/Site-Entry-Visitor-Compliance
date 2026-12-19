// The site's locations, and adding one (decision 0095). Two steps: the name
// and time zone, then a plain confirmation of what it does to the plan, with
// Stripe's own figures. Nothing is added or charged before "Add location".
import type { LocationAdded, LocationInfo, LocationPreview, Role } from '@app/shared';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { Link } from 'wouter';
import { ApiError } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { dollars, formatDate } from '../format.ts';
import { discountLine } from '../billing-discount.ts';
import { locationsApi } from '../locations-api.ts';
import { trackSave } from '../pending-saves.ts';
import { failureReason } from './SetupPage.tsx';

const LINK =
  'flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4';

/** Every zone the browser knows, with the site's own first if it is missing. */
function zonesWith(zone: string): string[] {
  const known = Intl.supportedValuesOf('timeZone');
  return known.includes(zone) ? known : [zone, ...known];
}

type Step =
  | { at: 'list' }
  | { at: 'details' }
  | { at: 'confirm'; preview: LocationPreview; key: string }
  | { at: 'added'; added: LocationAdded };

export function LocationsSection({
  myRole,
  onLoaded,
  onList,
}: {
  myRole: Role;
  /** Called once the list has loaded (or failed to), so the page knows its height. */
  onLoaded?: () => void;
  /** The list, each time it loads or grows: Team offers its location choices from it (decision 0106). */
  onList?: (locations: LocationInfo[]) => void;
}) {
  const { t, language } = useStaffI18n();
  const zoneId = useId();
  const [locations, setLocations] = useState<LocationInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>({ at: 'list' });
  const [name, setName] = useState('');
  const [zone, setZone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Owners and admins add locations (decision 0095); staff see the list.
  const canAdd = myRole === 'owner' || myRole === 'admin';

  useEffect(() => {
    locationsApi
      .list()
      .then(
        (list) => {
          setLocations(list);
          onList?.(list);
        },
        () => {
          setFailed(true);
        },
      )
      .finally(() => onLoaded?.());
  }, [onLoaded, onList]);

  const first = locations?.[0];
  const count = (n: number) => t(n === 1 ? 'locations.countOne' : 'locations.countMany', { n });

  const start = () => {
    setName('');
    // The first location's zone: most sites add one nearby.
    setZone(first?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    setError(null);
    setStep({ at: 'details' });
  };
  const cancel = () => {
    setError(null);
    setStep({ at: 'list' });
  };

  const review = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const preview = await locationsApi.preview();
      // One key per confirmation: a double tap or a retry adds one location.
      setStep({ at: 'confirm', preview, key: crypto.randomUUID() });
    } catch (err) {
      setError(t('locations.previewFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (step.at !== 'confirm') return;
    setBusy(true);
    setError(null);
    try {
      const added = await trackSave(() =>
        locationsApi.add({ key: step.key, name: name.trim(), timezone: zone }),
      );
      setLocations(added.locations);
      onList?.(added.locations);
      setStep({ at: 'added', added });
    } catch (err) {
      setError(t('locations.addFailed', { reason: failureReason(err) }));
      // The server answered, so nothing was added: the next try is a new add.
      // With no answer the key stays, so a retry finds the location if it was made.
      if (err instanceof ApiError && err.code !== 'network')
        setStep({ ...step, key: crypto.randomUUID() });
    } finally {
      setBusy(false);
    }
  };

  const confirmation = (p: LocationPreview) => {
    const place = name.trim();
    const from = count(p.currentCount);
    const to = count(p.newCount);
    if (p.billing === 'none' || p.newTotalCents === null)
      return [t('locations.confirmNone', { name: place, count: to })];
    const total = dollars(p.newTotalCents);
    const lines = [
      p.trialEnd
        ? t(p.plan === 'yearly' ? 'locations.confirmTrialYear' : 'locations.confirmTrialMonth', {
            name: place,
            from,
            to,
            total,
            date: formatDate(language, p.trialEnd),
          })
        : t(p.plan === 'yearly' ? 'locations.confirmYear' : 'locations.confirmMonth', {
            name: place,
            from,
            to,
            total,
            prorated: dollars(p.prorationCents ?? 0),
          }),
    ];
    // The plan's promotion code or coupon, worded as on Billing (decision 0104).
    if (p.discount)
      lines.push(discountLine(t, language, p.discount, (iso) => formatDate(language, iso)));
    if (p.endsOn) lines.push(t('locations.confirmEnds', { date: formatDate(language, p.endsOn) }));
    return lines;
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="locations-title">
      <h2 id="locations-title" className="text-xl">
        {t('locations.title')}
      </h2>
      <p className="text-ink-muted">{t('locations.hint')}</p>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {locations && (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {locations.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span className="min-w-0">
                <span className="block font-semibold break-words">{l.name}</span>
                <span className="block text-sm break-words text-ink-muted">
                  {l.timezone.replaceAll('_', ' ')} ·{' '}
                  {t('locations.added', { date: formatDate(language, l.createdAt) })}
                </span>
              </span>
              {l.posterEntryPointId && (
                <Link
                  href={`/qr/${l.posterEntryPointId}/poster`}
                  aria-label={t('locations.posterOf', { name: l.name })}
                  className="flex min-h-(--spacing-touch) items-center text-sm font-semibold text-accent underline underline-offset-4"
                >
                  {t('locations.poster')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {canAdd && locations && step.at === 'list' && (
        <button
          type="button"
          onClick={start}
          className="min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface active:bg-line"
        >
          {t('locations.add')}
        </button>
      )}

      {canAdd && step.at === 'details' && (
        <form
          onSubmit={(e) => void review(e)}
          className="flex flex-col gap-3 border-t border-line pt-3"
          aria-labelledby="location-new-title"
        >
          <h3 id="location-new-title" className="font-semibold">
            {t('locations.newTitle')}
          </h3>
          <TextField label={t('locations.name')} value={name} onChange={setName} maxLength={200} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={zoneId} className="text-sm font-medium">
              {t('signup.timezone')}
            </label>
            <select
              id={zoneId}
              value={zone}
              onChange={(e) => {
                setZone(e.target.value);
              }}
              className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base"
            >
              {zonesWith(zone).map((z) => (
                <option key={z} value={z}>
                  {z.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm text-ink-muted">{t('locations.sameSetup')}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={busy || !name.trim()}>
              {t('locations.continue')}
            </Button>
            <Button variant="secondary" onClick={cancel} disabled={busy}>
              {t('locations.cancel')}
            </Button>
          </div>
        </form>
      )}

      {canAdd && step.at === 'confirm' && (
        <div
          className="flex flex-col gap-3 border-t border-line pt-3"
          role="group"
          aria-labelledby="location-confirm-title"
        >
          <h3 id="location-confirm-title" className="font-semibold">
            {t('locations.confirmTitle')}
          </h3>
          {confirmation(step.preview).map((line) => (
            <p key={line}>{line}</p>
          ))}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button onClick={() => void add()} disabled={busy}>
              {busy ? t('locations.adding') : t('locations.confirmAdd')}
            </Button>
            <Button variant="secondary" onClick={cancel} disabled={busy}>
              {t('locations.cancel')}
            </Button>
          </div>
        </div>
      )}

      {step.at === 'added' && (
        <Notice>
          <div className="flex flex-col gap-1">
            <p className="font-semibold">
              {t('locations.done', { name: step.added.location.name })}
            </p>
            {step.added.newTotalCents !== null && (
              <p>
                {t(
                  step.added.plan === 'yearly'
                    ? 'locations.newTotalYear'
                    : 'locations.newTotalMonth',
                  {
                    total: dollars(step.added.newTotalCents),
                  },
                )}
              </p>
            )}
            {step.added.location.posterEntryPointId && (
              <Link href={`/qr/${step.added.location.posterEntryPointId}/poster`} className={LINK}>
                {t('locations.printPoster', { name: step.added.location.name })}
              </Link>
            )}
          </div>
        </Notice>
      )}
      {step.at === 'added' && canAdd && (
        <button
          type="button"
          onClick={start}
          className="min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface active:bg-line"
        >
          {t('locations.addAnother')}
        </button>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
    </section>
  );
}
