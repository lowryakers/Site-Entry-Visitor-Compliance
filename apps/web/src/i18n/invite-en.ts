// The invite page and the gate's greeting for an invited visitor (decision
// 0088). Their own catalog, loaded only with those on-demand files, so the
// visitor check-in's first download does not grow. The Spanish has every key.
export const inviteEn = {
  'invite.notFound': "This invite link isn't valid. Ask the person who invited you for a new one.",
  'invite.ended.title': 'This invite has ended',
  'invite.ended.body': 'Sign in at the site as usual: scan the QR code at the entrance.',
  'invite.arrived.title': 'This invite has been used',
  'invite.arrived.body': 'To sign in again, scan the QR code at the entrance.',
  'invite.canceled.title': 'This invite was canceled',
  'invite.canceled.body':
    'Ask the person who invited you, or sign in at the site as usual: scan the QR code at the entrance.',
  'invite.intro.title': 'Get ready for your visit',
  'invite.intro.day': 'Your visit: {day}',
  'invite.intro.host': 'Visiting: {host}',
  'invite.intro.body':
    "Give your details, sign the site's agreements and add any document it asks for. You answer the screening questions at the site, not here.",
  'invite.intro.start': 'Start',
  'invite.details.title': 'Your details',
  'invite.details.email': 'Email',
  'invite.details.emailNote': 'The email your invite was sent to.',
  'invite.save': 'Save and finish',
  'invite.saving': 'Saving…',
  'invite.failed': 'That did not save. Check your connection and try again.',
  'invite.storage': 'We could not save your document. Try again.',
  'invite.done.title': "You're ready for your visit",
  'invite.done.body':
    "When you arrive, scan the QR code at the entrance with this phone. Answer the screening questions there, and you'll get your pass.",
  'invite.done.otherPhone':
    'Bringing a different phone? Open the link in your email on that phone before you arrive.',
  'invite.done.change': 'Change my details',
  'invite.video.watch': 'Watch the safety video',
  'invite.video.watched': 'You watched the site’s safety video.',
  'invite.video.atGate': 'The site has a safety video. Watch it now, or at the gate.',
  'invite.video.required': 'The site asks you to watch its safety video before you arrive.',
  'invite.welcome.title': 'Welcome, {name}',
  'invite.welcome.ready':
    "You're expected. You signed the site's agreements before arriving: answer the questions below to sign in.",
} as const;

export type InviteMessageKey = keyof typeof inviteEn;
