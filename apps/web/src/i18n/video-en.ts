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
  'video.saveFailed': 'Your watch was not saved. Check your connection and try again.',
  'video.later': 'Watch it at the gate instead',
  'video.beforeArrival': 'This site asks you to watch it before you arrive.',
  'video.first.title': 'Watch the safety video first',
  'video.first.body':
    'This site asks visitors to watch its safety video on their own phone before signing in. If you were invited, open the invite link from your email on this phone, watch the video there, then scan the code again.',
  'video.first.noInvite': 'No invite? Ask the person you are visiting to send you one.',
} as const;

export type VideoMessageKey = keyof typeof videoEn;
