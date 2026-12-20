# 0113 Host alerts in Slack, Microsoft Teams and Google Chat

**Status: Proposed (December 19, 2026)**, for the owner's review. Numbered 0113
because open PR #185 holds 0112; renumber at merge if main has moved.

**Problem:** a host's alert is an email (decision 0017). At many plants the
people who meet visitors live in a team chat, not an inbox, and an email read
twenty minutes late leaves a driver or a contractor waiting at the gate.
Customers asked for the alert where the team already looks.

## Decided

- **Email stays the baseline.** Every host alert email goes out exactly as
  before: same templates, same Hosts list and failed-alert note (decision
  0085). Chat is added on top. A chat failure never delays, blocks or changes
  an email: chat deliveries have their own outbox and job, and the email's
  sender never waits on them.
- **Three services, one connection each per site,** in Setup, Integrations,
  for owners and admins with every location (decision 0106):
  - **Slack, one click.** "Connect Slack" sends the person to Slack's own
    screen (OAuth v2, scope `incoming-webhook`), where they pick a workspace
    and channel. Slack sends them back to
    `GET /api/staff/chat-alerts/slack/callback`; the code is traded server to
    server at `oauth.v2.access` (plain HTTPS, no SDK) for the channel's
    incoming webhook address. We keep that address (encrypted), and the
    channel's and workspace's names for display. The token Slack also returns
    is dropped unread. The address is accepted only on
    `https://hooks.slack.com/services/...`, through the same checks as a
    pasted address. The round trip carries a random state: tied to the person
    who started it (and so their site), single use, ten minutes, stored only as
    a hash. Cancel on Slack's side comes back as a plain "nothing changed".
  - **Microsoft Teams, by pasted Workflows address:** https on
    `*.logic.azure.com` (an explicit `:443` is the same address) or
    `*.environment.api.powerplatform.com`. The retired Office 365 connector
    addresses (`*.webhook.office.com`, `outlook.office.com`) are refused with a
    hint to use the Workflows template "Post to a channel when a webhook
    request is received". We send the message with one Adaptive Card that
    template expects. Some newer Power Platform addresses may need an OAuth
    token; if one refuses us, staff see the failure in the delivery list.
  - **Google Chat, by pasted space webhook:** `https://chat.googleapis.com/v1/spaces/...`
    only. We send `{ "text": ... }`.
  - Anything else is refused with a plain reason, in English and Spanish, that
    says where to copy the right address from.
- **Channel alerts are V1.** Every alert at the site goes to the channel the
  site connected, saying who the visitor is there to see. Direct messages to
  each host (Slack DMs) are left for a possible V2: they need a bot token,
  `chat:write` and `users:read.email`, a host-to-Slack-user match by email, and
  a token we would have to keep and refresh.
- **Where alerts are queued:** `queueHostAlert` (`domain/hosts.ts`), the one
  place host alerts are made: arrivals, screening stops and document stops go
  through it; offline sign-ins never call it, so they tell nobody, by email or
  chat. In the same transaction as the host alert email, one chat delivery per
  working connection is queued, pointing at that email's `outbound_emails` row.
  A stopped visitor has no visit, so the email row, not the visit, is what a
  delivery hangs off. The demo site queues nothing: its emails are dropped
  before they are stored (decision 0049), so there is no row to point at.
- **The queue holds no personal data of its own.** The message is built when
  it is sent, from that email row's template, language and data, through an
  allowlist (`CHAT_FIELDS`, like the webhook's `PAYLOAD_KEYS`). An email's data
  used to be cleared as soon as it was sent (0003); it is now kept while a chat
  delivery that repeats it still waits, and `app.claim_chat_deliveries` clears
  it on its next run once none does (within ten seconds). A delivery goes with
  its email row (`ON DELETE CASCADE`), so retention and site deletion need
  nothing new.
- **What a message says:** what the host's email says, in the host's
  language. Arrived: who, company, visitor type, site, the time in the site's
  time, and the same certificate notes. Stopped: the email's safe sentence
  ("... could not sign in at ... They may be waiting at the entrance."), never
  why. A channel is seen by more people than an inbox, so the host's name is
  in the message (it is how the channel knows who should go), and the host's
  email address is not.
- **Privacy (decisions 0017, 0021, 0091) is not negotiable.** A chat message
  never carries a screening answer or question, the reason for a stop, a
  signature or its image, a document or its file, or the visitor's phone or
  email. Tests sign in visitors with distinctive answers, phone and email,
  stop one at screening and one for a missing certificate, with hosts in both
  languages, and fail if any of it reaches any service's request body.
- **Escaping.** Everything that came from a person (the visitor's name and
  company, the site's own names) is escaped for each service so it cannot
  become a link, a mention or formatting: Slack's `& < >` with `mrkdwn` off;
  Teams' and Google Chat's marks turned into their full-width look-alikes; a
  dot between letters becomes a one-dot leader and `@` a full-width one, so a
  name never auto-links; line breaks become spaces.
- **Network safety: decision 0077's checks, reused.** Saving runs
  `checkWebhookUrl` (https, no login, every resolved address public); sending
  goes through the webhook's pinned-lookup sender (fresh DNS every delivery,
  connect to exactly the addresses checked, no redirects, 10 seconds, the
  reply's body never read). The sender's test-only door stays in the tests
  (`webhook-egress.test.ts`); the chat code asks the sender which addresses a
  check allows instead of reading the door itself.
- **Encryption at rest under its own key.** Each address is a secret (whoever
  holds it can post to the channel), stored with AES-256-GCM under
  `CHAT_ALERTS_KEY` (32 bytes, base64, the same rules as `WEBHOOK_SECRET_KEY`
  but a separate key), bound to the site and connection as additional data.
  Only the host is kept in the clear. Without `CHAT_ALERTS_KEY` the feature is
  off: Setup shows nothing and every route answers 404. Slack's button also
  needs `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`. None is logged.
- **Delivery:** `chat_deliveries`, claimed across sites through one
  `SECURITY DEFINER` function owned by `app_resolver`
  (`app.claim_chat_deliveries`, on the reviewed list), the webhook's retry
  spacing (1, 2, 4 ... minutes, at most 2 hours) and give-up point
  (`MAX_ATTEMPTS`, 10). The demo site is never claimed and never sent to.
  Disconnecting or replacing a connection marks what was waiting "Not sent".
  A 404 or 410 means the channel, space or flow is gone: that delivery stops,
  the connection is marked to reconnect (Setup says so), the rest of its
  queue is not sent, and nothing more is queued for it until the site
  connects again.
- **What staff see:** per service, connected or not, the Slack channel and
  workspace or the address's host (never its path or query), "Send a test
  message", Disconnect, and the last 20 chat deliveries with a plain reason.
  The section shows wherever `CHAT_ALERTS_KEY` is set, with or without
  `WEBHOOK_SECRET_KEY` (its own session flag, `chatAlerts`).
- **Audit log:** connect, replace, disconnect and test sends, and a connection
  found gone, with the service and the address's host only. Failure log lines
  follow the webhook's: delivery id, host, problem, status, attempt; never the
  address, a token or the message.

## Rejected

- **SMS and WhatsApp:** a cost per message we would carry inside a flat
  price, numbers to verify and keep, and carrier and Meta rules for business
  messages. The pricing page keeps "Text-message alerts" under Not included.
- **Basecamp:** few customers, and its chatbot lines need a per-account
  integration with no channel picker; revisit on demand.
- **Slack direct messages to each host in V1:** see above.
- **A copy of the message in the chat queue:** simpler to send, but the queue
  would hold visitor names of its own; pointing at the email row keeps one
  copy, cleared on the same rule.
- **Reusing `WEBHOOK_SECRET_KEY`:** one leaked or rotated key would take both
  features with it, and a site can have one without the other.
- **A Slack SDK:** one form POST does not need a dependency.

## Not done here

- The Privacy Policy is not changed by this PR: a sentence for a new dated
  version is proposed in the PR for the owner's review.
- No Slack, Microsoft or Google sub-processor entry: like the webhook, these
  are integrations the customer connects and controls.
