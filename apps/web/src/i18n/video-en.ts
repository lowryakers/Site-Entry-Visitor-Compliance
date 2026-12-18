// The site's safety video (decision 0089): the player at the gate and on the
// invite page, and the screen that asks for it before signing in. Its own
// catalog, loaded only with the player's file: a first visit to a site with no
// video never downloads it.
export const videoEn = {
  'video.title': 'Safety video',
  'video.intro':
    'Watch the site’s safety video to the end. You can pause it, but you can’t skip ahead.',
  'video.track.en': 'English',
  'video.track.es': 'Spanish',
  'video.continue': 'Continue',
  'video.locked': 'Continue opens when the video ends.',
  'video.done': 'Thank you for watching. You can continue.',
  'video.noSkip': 'Skipping ahead is off. The video went back to where you were.',
  'video.loading': 'Loading the video…',
  'video.failed': 'The video did not load. Check your connection and try again.',
  'video.retry': 'Try again',
  // Owner's exact text (decision 0092, December 15, 2026).
  'video.slow': 'The video is taking a while to load.',
  'video.frontDesk': 'If it still won’t load, see the front desk.',
  'video.saveFailed': 'Your watch was not saved. Check your connection and try again.',
  'video.later': 'Watch it at the gate instead',
  'video.beforeArrival': 'This site asks you to watch it before you arrive.',
  'video.first.title': 'Watch the safety video first',
  'video.first.body':
    'This site asks visitors to watch its safety video on their own phone before signing in. Scan this code with your phone, or open the link, and watch it to the end. Then sign in here.',
  'video.first.bodyPhone':
    'This site asks visitors to watch its safety video before signing in. Watch it to the end, then come back here to sign in.',
  'video.first.watch': 'Watch the safety video',
  'video.first.link': 'Or open this link on your phone:',
  'video.first.qrLabel': 'Code that opens the safety video on your phone',
  'video.first.waiting': 'Waiting for the video to be watched on your phone…',
  'video.first.watched': 'Watched on your phone. You can sign in now.',
  'video.first.ended': 'This code has run out. Get a new one.',
  'video.first.newCode': 'Get a new code',
  'video.phone.doneTitle': 'Thank you for watching',
  'video.phone.done': 'Go back to the sign-in screen at the gate to finish signing in.',
  'video.phone.endedTitle': 'This link has ended',
  'video.phone.ended': 'Get a new code at the gate, then watch the video again.',
} as const;

export type VideoMessageKey = keyof typeof videoEn;
