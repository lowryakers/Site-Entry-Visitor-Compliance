// A kiosk tablet's words for signing in with no signal (decision 0090). Their
// own catalog, loaded only with the kiosk's on-demand file, so a visitor's own
// phone never downloads them. The Spanish has every key.
export const kioskEn = {
  'kiosk.queue.one': '1 sign-in on this tablet is waiting for signal to be sent.',
  'kiosk.queue.other': '{n} sign-ins on this tablet are waiting for signal to be sent.',
  'kiosk.queue.late.one':
    'Staff: 1 sign-in on this tablet has not been sent for more than a day. Check the tablet’s connection.',
  'kiosk.queue.late.other':
    'Staff: {n} sign-ins on this tablet have not been sent for more than a day. Check the tablet’s connection.',
  // At a site with a safety video, a sign-in kept with no signal (decision 0090).
  'kiosk.video.title': 'The safety video couldn’t play without a connection.',
  'kiosk.video.body': 'Please see the front desk before entering.',
  'kiosk.saved.body':
    'There is no signal right now. Your sign-in is kept on this tablet and will be sent when the signal is back.',
} as const;

export type KioskMessageKey = keyof typeof kioskEn;
