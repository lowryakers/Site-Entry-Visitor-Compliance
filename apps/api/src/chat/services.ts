// Where each chat service's webhook addresses live (decision 0113), checked
// before an address is saved, on top of decision 0077's checks (an https
// address with no login, whose every address is public), which are reused,
// not rewritten.
import type { ChatRefusal, ChatService } from '@app/shared';
import { checkWebhookUrl } from '../webhooks/address.ts';
import { allowedAddress, type EgressSettings } from '../webhooks/sender.ts';

/** Teams Workflows (Power Automate) webhook hosts. */
const TEAMS_HOSTS = ['.logic.azure.com', '.environment.api.powerplatform.com'];
/** The Office 365 connectors Microsoft retired: a Workflows address replaces them. */
const RETIRED_TEAMS = /(^|\.)webhook\.office\.com$|^outlook\.office(365)?\.com$/;

const endsWithLabel = (host: string, suffix: string) =>
  host.endsWith(suffix) && host.length > suffix.length;

function serviceRule(service: ChatService, url: URL): ChatRefusal | null {
  const host = url.hostname;
  // Each service's addresses are on the standard port (Teams' often say :443,
  // which is the same and reads back without it).
  if (url.port !== '') return 'wrong_host';
  switch (service) {
    case 'slack':
      return host === 'hooks.slack.com' && url.pathname.startsWith('/services/')
        ? null
        : 'wrong_host';
    case 'google_chat':
      return host === 'chat.googleapis.com' && url.pathname.startsWith('/v1/spaces/')
        ? null
        : 'wrong_host';
    case 'teams':
      if (RETIRED_TEAMS.test(host)) return 'retired_teams_connector';
      return TEAMS_HOSTS.some((s) => endsWithLabel(host, s)) && url.pathname.length > 1
        ? null
        : 'wrong_host';
  }
}

/** The address as it will be stored, or why not. Asks DNS: call it outside a transaction. */
export async function checkChatUrl(
  service: ChatService,
  raw: string,
  settings: EgressSettings,
): Promise<{ ok: true; url: string; host: string } | { ok: false; reason: ChatRefusal }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'not_an_address' };
  }
  // A retired Teams address gets its own hint, whatever else is wrong with it.
  if (service === 'teams' && RETIRED_TEAMS.test(url.hostname))
    return { ok: false, reason: 'retired_teams_connector' };
  if (url.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (url.username || url.password) return { ok: false, reason: 'has_credentials' };
  const wrong = serviceRule(service, url);
  if (wrong) return { ok: false, reason: wrong };
  const checked = await checkWebhookUrl(url.href, settings.resolve, allowedAddress(settings));
  if (!checked.ok) return checked;
  return { ok: true, url: checked.url, host: new URL(checked.url).host };
}

/** The host, never the path: the path and query hold the address's token. */
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};
