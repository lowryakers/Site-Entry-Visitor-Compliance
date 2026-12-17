// A visitor's own phone with no signal (decision 0093). Its own catalog,
// loaded only with the phone's on-demand files, never in the first download.
// The Spanish has every key.
export const phoneEn = {
  'phone.waiting.signIn':
    'Not sent yet. Your sign-in is kept on this phone and will be sent when you have signal.',
  'phone.waiting.signOut':
    'Not sent yet. Your sign-out is kept on this phone and will be sent when you have signal.',
  'phone.waiting.keep': 'Until then, do not clear this browser’s history or website data.',
  'phone.notSent.title': 'Not sent',
  'phone.notSent.signIn.expired':
    'Your sign-in from {time} was not sent. It waited more than {days} days for signal. Please tell site staff.',
  'phone.notSent.signIn.refused':
    'Your sign-in from {time} was not sent. The site could not accept it. Please tell site staff.',
  'phone.notSent.signOut.expired':
    'Your sign-out from {time} was not sent. It waited more than {days} days for signal. Please tell site staff.',
  'phone.notSent.signOut.refused':
    'Your sign-out from {time} was not sent. The site could not accept it. Please tell site staff.',
  'phone.notSent.signIn.cleared':
    'Your sign-in was not sent. It was deleted from this phone before it could be sent, when the browser’s data was cleared. Please sign in again.',
  'phone.notSent.signOut.cleared':
    'Your sign-out was not sent. It was deleted from this phone before it could be sent, when the browser’s data was cleared. You are still signed in. Please sign out again.',
  'phone.notSent.unknown':
    'This phone no longer has what was waiting to be sent, and with no signal it cannot check whether it was sent. Open this page again when you have signal, or tell site staff.',
  'phone.video.missed':
    'This site asks you to watch its safety video. With no signal it could not play, so please see the front desk before you go in.',
  'phone.ok': 'OK',
  'phone.signInAgain': 'Sign in again',
} as const;

export type PhoneMessageKey = keyof typeof phoneEn;
