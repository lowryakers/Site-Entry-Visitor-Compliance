// Setup, Integrations: host alerts in chat (decision 0113). Each host alert
// email is also posted to a Slack channel (connected in one click), a
// Microsoft Teams channel or a Google Chat space (a pasted webhook address).
// Email still goes out as always. Owners and admins with every location.
import type {
  ChatAlertsState,
  ChatConnection,
  ChatDelivery,
  ChatService,
  PastedChatService,
} from '@app/shared';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { trackSave } from '../pending-saves.ts';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { formatDateTime } from '../format.ts';
import { failureReason } from './SetupPage.tsx';

const QUIET_BUTTON =
  'min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line';
const SERVICES: ChatService[] = ['slack', 'teams', 'google_chat'];
type T = ReturnType<typeof useStaffI18n>['t'];
type Status = { tone: 'info' | 'warning'; text: string } | null;

const SLACK_RETURNS = ['slack_connected', 'slack_cancelled', 'slack_failed'] as const;
type SlackReturn = (typeof SLACK_RETURNS)[number];

/** What Slack's round trip said, from Setup's address (?chat=...). */
function slackReturn(): SlackReturn | null {
  const back = new URLSearchParams(window.location.search).get('chat');
  return SLACK_RETURNS.find((r) => r === back) ?? null;
}

/** Takes ?chat=... out of the address once it has been shown, so a reload does not repeat it. */
function forgetSlackReturn(): void {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('chat')) return;
  params.delete('chat');
  const query = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  );
}

export function ChatAlertsSection({ onLoaded }: { onLoaded?: () => void }) {
  const { t, language } = useStaffI18n();
  const [state, setState] = useState<ChatAlertsState | null>(null);
  const [status, setStatus] = useState<Status>(() => {
    const back = slackReturn();
    return back
      ? { tone: back === 'slack_failed' ? 'warning' : 'info', text: t(`chat.return.${back}`) }
      : null;
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    forgetSlackReturn();
    staffApi
      .chatAlerts()
      .then((next) => {
        if (live) setState(next);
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

  const run = async (work: () => Promise<ChatAlertsState | null>, done?: string) => {
    setBusy(true);
    setStatus(null);
    try {
      const next = await trackSave(work);
      if (next) setState(next);
      if (done) setStatus({ tone: 'info', text: done });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const reload = () => run(() => staffApi.chatAlerts());

  const connectSlack = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const { url } = await staffApi.startSlack();
      window.location.assign(url);
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
      setBusy(false);
    }
  };

  const services = SERVICES.filter((s) => s !== 'slack' || state?.slackAvailable);
  const connectionOf = (s: ChatService) => state?.connections.find((c) => c.service === s) ?? null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="chat-alerts-title">
      <h3 id="chat-alerts-title" className="text-lg font-semibold">
        {t('chat.title')}
      </h3>
      <p className="text-ink-muted">{t('chat.hint')}</p>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      {state && (
        <ul className="flex flex-col gap-3">
          {services.map((service) => (
            <li
              key={service}
              className="flex min-w-0 flex-col gap-2 rounded-(--radius-control) border border-line p-3"
            >
              <ServiceRow
                service={service}
                connection={connectionOf(service)}
                busy={busy}
                onConnectSlack={() => void connectSlack()}
                onPasted={(next) => {
                  setState(next);
                  setStatus({ tone: 'info', text: t('chat.connected') });
                }}
                onRefused={(text) => {
                  setStatus({ tone: 'warning', text });
                }}
                onTest={() =>
                  void run(() => staffApi.testChat(service, { language }), t('chat.testQueued'))
                }
                onDisconnect={() =>
                  void run(() => staffApi.disconnectChat(service), t('chat.disconnected'))
                }
              />
            </li>
          ))}
        </ul>
      )}
      {state && (state.connections.length > 0 || state.deliveries.length > 0) && (
        <section className="flex flex-col gap-2" aria-labelledby="chat-deliveries">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 id="chat-deliveries" className="font-semibold">
              {t('chat.deliveries')}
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
                      {t(`chat.service.${d.service}`)}: {t(`chat.kind.${kindOf(d)}`)}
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

const kindOf = (d: ChatDelivery) =>
  d.kind === 'test' ? 'test' : d.alert === 'stopped' ? 'stopped' : 'arrived';

function ServiceRow({
  service,
  connection,
  busy,
  onConnectSlack,
  onPasted,
  onRefused,
  onTest,
  onDisconnect,
}: {
  service: ChatService;
  connection: ChatConnection | null;
  busy: boolean;
  onConnectSlack: () => void;
  onPasted: (state: ChatAlertsState) => void;
  onRefused: (text: string) => void;
  onTest: () => void;
  onDisconnect: () => void;
}) {
  const { t } = useStaffI18n();
  const name = t(`chat.service.${service}`);
  const headingId = `chat-${service}`;
  const working = connection && !connection.needsReconnect;
  return (
    <>
      <h4 id={headingId} className="font-semibold">
        {name}
      </h4>
      {!connection && <p className="text-ink-muted">{t('chat.notConnected')}</p>}
      {connection && (
        <p className="break-words">
          {connection.service === 'slack' && connection.channel
            ? connection.workspace
              ? t('chat.connectedSlack', {
                  channel: connection.channel,
                  workspace: connection.workspace,
                })
              : t('chat.connectedTo', { place: connection.channel })
            : t('chat.connectedTo', { place: connection.host })}
        </p>
      )}
      {connection?.needsReconnect && <Notice tone="warning">{t('chat.needsReconnect')}</Notice>}
      {working && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={onTest}>
            {t('chat.test')}
          </Button>
          <button type="button" disabled={busy} onClick={onDisconnect} className={QUIET_BUTTON}>
            {t('chat.disconnect')}
          </button>
        </div>
      )}
      {!working && service === 'slack' && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={onConnectSlack}>
            {t('chat.connectSlack')}
          </Button>
          {connection && (
            <button type="button" disabled={busy} onClick={onDisconnect} className={QUIET_BUTTON}>
              {t('chat.disconnect')}
            </button>
          )}
        </div>
      )}
      {!working && service !== 'slack' && (
        <PastedForm
          service={service}
          busy={busy}
          onPasted={onPasted}
          onRefused={onRefused}
          onDisconnect={connection ? onDisconnect : null}
        />
      )}
    </>
  );
}

function PastedForm({
  service,
  busy,
  onPasted,
  onRefused,
  onDisconnect,
}: {
  service: PastedChatService;
  busy: boolean;
  onPasted: (state: ChatAlertsState) => void;
  onRefused: (text: string) => void;
  onDisconnect: (() => void) | null;
}) {
  const { t } = useStaffI18n();
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSaving(true);
    try {
      const result = await trackSave(() => staffApi.connectChat({ service, url: url.trim() }));
      if (result.saved) {
        setUrl('');
        onPasted(result.state);
      } else
        onRefused(
          result.reason === 'wrong_host'
            ? t(`chat.refused.wrong_host.${service}`)
            : result.reason === 'retired_teams_connector'
              ? t('chat.refused.retired_teams_connector')
              : t(`integrations.refused.${result.reason}`),
        );
    } catch (err) {
      onRefused(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-2">
      <TextField
        label={t(`chat.address.${service}`)}
        hint={t(`chat.addressHint.${service}`)}
        value={url}
        onChange={setUrl}
        maxLength={2000}
        inputMode="text"
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="off"
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" disabled={busy || saving || !url.trim()}>
          {t('chat.connect')}
        </Button>
        {onDisconnect && (
          <button type="button" disabled={busy} onClick={onDisconnect} className={QUIET_BUTTON}>
            {t('chat.disconnect')}
          </button>
        )}
      </div>
    </form>
  );
}

/** The answer code or what went wrong, and how many tries: never the service's reply. */
function detail(t: T, d: ChatDelivery): string {
  const parts: string[] = [];
  if (d.problem === 'gone') parts.push(t('chat.problem.gone'));
  else if (d.responseCode !== null) parts.push(t('integrations.code', { code: d.responseCode }));
  else if (d.problem && d.problem !== 'status') parts.push(t(`integrations.problem.${d.problem}`));
  if (d.attempts > 1) parts.push(t('integrations.tries', { n: d.attempts }));
  return parts.join(' · ');
}
