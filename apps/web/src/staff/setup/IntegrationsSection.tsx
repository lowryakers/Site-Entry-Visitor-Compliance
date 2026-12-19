// Setup, Integrations: host alerts in chat (decision 0113), where the server
// has CHAT_ALERTS_KEY and the person has every location, and the signed
// webhook (decision 0077), where it has WEBHOOK_SECRET_KEY. Either alone is
// enough to show the section.
//
// The webhook: an address that gets each sign-in and sign-out, signed. The secret is shown once, right after saving;
// saving again makes a new one. The last 20 deliveries show how each went:
// status and the receiver's answer code, never its reply.
import type { WebhookDelivery, WebhookState } from '@app/shared';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { trackSave } from '../pending-saves.ts';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { formatDateTime } from '../format.ts';
import { failureReason } from './SetupPage.tsx';
import { ChatAlertsSection } from './ChatAlertsSection.tsx';

const QUIET_BUTTON =
  'min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line';

export function IntegrationsSection({
  webhooks,
  chatAlerts,
  onLoaded,
}: {
  webhooks: boolean;
  chatAlerts: boolean;
  onLoaded?: () => void;
}) {
  const { t } = useStaffI18n();
  // Loaded once every part shown has loaded.
  const [chatIn, setChatIn] = useState(!chatAlerts);
  const [webhookIn, setWebhookIn] = useState(!webhooks);
  useEffect(() => {
    if (chatIn && webhookIn) onLoaded?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatIn, webhookIn]);
  return (
    <section className="flex flex-col gap-6">
      <h2 id="integrations-title" className="text-xl">
        {t('integrations.title')}
      </h2>
      {chatAlerts && (
        <ChatAlertsSection
          onLoaded={() => {
            setChatIn(true);
          }}
        />
      )}
      {webhooks && (
        <WebhookSection
          onLoaded={() => {
            setWebhookIn(true);
          }}
        />
      )}
    </section>
  );
}

function WebhookSection({ onLoaded }: { onLoaded?: () => void }) {
  const { t, language } = useStaffI18n();
  const [state, setState] = useState<WebhookState | null>(null);
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  const reload = async () => {
    try {
      setState(await staffApi.webhook());
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    }
  };

  useEffect(() => {
    let live = true;
    staffApi
      .webhook()
      .then((next) => {
        if (!live) return;
        setState(next);
        if (next.endpoint) setUrl(next.endpoint.url);
      })
      .catch((err: unknown) => {
        if (live)
          setStatus({
            tone: 'warning',
            text: t('setup.saveFailed', { reason: failureReason(err) }),
          });
      })
      .finally(() => onLoaded?.());
    return () => {
      live = false;
    };
    // Loaded once, when Setup opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setStatus(null);
    setSecret(null);
    setCopied(false);
    try {
      const saved = await trackSave(() => staffApi.saveWebhook({ url: url.trim() }));
      if (saved.saved) {
        setState(saved.state);
        setSecret(saved.secret);
      } else {
        setStatus({ tone: 'warning', text: t(`integrations.refused.${saved.reason}`) });
      }
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setStatus(null);
    setSecret(null);
    try {
      setState(await trackSave(() => staffApi.removeWebhook()));
      setUrl('');
      setStatus({ tone: 'info', text: t('integrations.removed') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      // No clipboard (an older browser, or permission refused): the secret
      // is on screen and selectable.
    }
  };

  const endpoint = state?.endpoint ?? null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="webhook-title">
      <h3 id="webhook-title" className="text-lg font-semibold">
        {t('integrations.webhookTitle')}
      </h3>
      <p className="text-ink-muted">{t('integrations.hint')}</p>

      {endpoint && (
        <p className="text-sm text-ink-muted">
          {t('integrations.since', { date: formatDateTime(language, endpoint.createdAt) })}
        </p>
      )}

      <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3">
        <TextField
          label={t('integrations.address')}
          hint={t('integrations.addressHint')}
          value={url}
          onChange={setUrl}
          maxLength={2000}
          inputMode="text"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
        />
        {endpoint && <p className="text-sm text-ink-muted">{t('integrations.newSecretNote')}</p>}
        <Button type="submit" variant="secondary" disabled={busy || !url.trim()}>
          {endpoint ? t('integrations.saveNew') : t('integrations.save')}
        </Button>
      </form>

      {secret && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-(--radius-control) border border-notice-line bg-notice p-4"
        >
          <h4 className="font-semibold">{t('integrations.secretTitle')}</h4>
          <p>{t('integrations.secretOnce')}</p>
          <code className="block rounded-(--radius-control) border border-line bg-paper p-3 font-mono text-sm break-all select-all">
            {secret}
          </code>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copy()}
              className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface active:bg-line"
            >
              {copied ? t('integrations.copied') : t('integrations.copy')}
            </button>
            <button
              type="button"
              onClick={() => {
                setSecret(null);
              }}
              className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface active:bg-line"
            >
              {t('integrations.done')}
            </button>
          </div>
        </div>
      )}

      {status && <Notice tone={status.tone}>{status.text}</Notice>}

      {endpoint && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void remove()}
          className={`${QUIET_BUTTON} self-start`}
        >
          {t('integrations.remove')}
        </button>
      )}

      <details className="rounded-(--radius-control) border border-line p-3">
        <summary className="flex min-h-(--spacing-touch) cursor-pointer items-center font-semibold">
          {t('integrations.verifyTitle')}
        </summary>
        <div className="flex flex-col gap-2 pt-2 text-sm">
          <p>{t('integrations.verify1')}</p>
          <p>{t('integrations.verify2')}</p>
          <p>{t('integrations.verify3')}</p>
          <p className="break-words text-ink-muted">{t('integrations.fields')}</p>
        </div>
      </details>

      {state && (state.endpoint || state.deliveries.length > 0) && (
        <section className="flex flex-col gap-2" aria-labelledby="integrations-deliveries">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 id="integrations-deliveries" className="font-semibold">
              {t('integrations.deliveries')}
            </h4>
            <button type="button" onClick={() => void reload()} className={QUIET_BUTTON}>
              {t('integrations.refresh')}
            </button>
          </div>
          {state.deliveries.length === 0 ? (
            <p className="text-ink-muted">{t('integrations.none')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
              {state.deliveries.map((d) => (
                <li key={d.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      {t(`integrations.event.${d.event}`)}
                    </span>
                    <span className="block text-sm text-ink-muted">
                      {formatDateTime(language, d.createdAt)}
                    </span>
                  </span>
                  <span className="min-w-0 text-right text-sm">
                    <span className="block font-medium">
                      {t(`integrations.status.${d.status}`)}
                    </span>
                    <span className="block text-ink-muted">{detail(t, d)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}

/** The answer code or what went wrong, and how many tries: never the receiver's reply. */
function detail(t: ReturnType<typeof useStaffI18n>['t'], d: WebhookDelivery): string {
  const parts: string[] = [];
  if (d.responseCode !== null) parts.push(t('integrations.code', { code: d.responseCode }));
  else if (d.problem && d.problem !== 'status') parts.push(t(`integrations.problem.${d.problem}`));
  if (d.attempts > 1) parts.push(t('integrations.tries', { n: d.attempts }));
  return parts.join(' · ');
}
