// English is the source catalog. Every other language must supply every key,
// which the type of `es` enforces at compile time. Use {name} for values.
export const en = {
  'app.name': 'Site Entry',
  'app.tagline': 'Visitor and contractor compliance for plants, warehouses and job sites.',
  'language.switchTo': 'Español',

  'common.continue': 'Continue',
  'common.back': 'Back',
  'common.optional': 'optional',
  'common.loading': 'Loading…',
  'common.retry': 'Try again',
  'common.required': 'Required',

  'entry.chooseType': 'What brings you here?',
  'entry.notFound.title': 'This QR code isn’t active',
  'entry.notFound.body': 'Please ask site staff to help you sign in.',
  'entry.loadFailed': 'We couldn’t load the sign-in form. Check your connection and try again.',
  'entry.alreadySignedIn': 'You’re signed in here.',
  'entry.viewPass': 'View my pass',
  'entry.someoneElse': 'Sign in someone else',

  'details.title': 'Your details',
  'details.firstName': 'First name',
  'details.lastName': 'Last name',
  'details.email': 'Email',
  'details.emailHint': 'So we recognize you next time.',
  'details.emailInvalid': 'Check the email address.',
  'details.phone': 'Mobile phone',
  'details.company': 'Company',
  'details.host': 'Who are you here to see?',

  'questions.title': 'A few questions',
  'questions.yes': 'Yes',
  'questions.no': 'No',
  'questions.answerThis': 'Please answer this question.',

  'agreement.progress': 'Agreement {n} of {total}',
  'agreement.typeName': 'Type your full name to sign',
  'agreement.nameRequired': 'Type your full name.',
  'agreement.draw': 'Sign here',
  'agreement.drawHint': 'Use your finger or a stylus.',
  'agreement.clear': 'Clear',
  'agreement.typedOnly': 'I can’t draw a signature. Sign with my typed name only.',
  'agreement.drawingRequired': 'Draw your signature, or choose to sign with your typed name only.',
  'agreement.sign': 'I agree and sign',
  'agreement.changed': 'An agreement was just updated. Please read it again.',

  'signIn.submitting': 'Signing you in…',
  'signIn.failed': 'Sign-in didn’t go through. Please try again.',
  'signIn.rateLimited': 'Too many attempts. Wait a minute and try again.',

  'blocked.title': 'Please don’t enter yet',

  'pass.title': 'Visitor pass',
  'pass.now': 'Now',
  'pass.signedIn': 'Signed in',
  'pass.visiting': 'Visiting',
  'pass.signOut': 'Sign out',
  'pass.confirmSignOut': 'Yes, sign me out',
  'pass.cancel': 'Cancel',
  'pass.signingOut': 'Signing out…',
  'pass.signedOut': 'Signed out',
  'pass.signedOutBody': 'Thanks for visiting. You can close this page.',
  'pass.keep': 'Keep this page, or scan the QR code again, to sign out when you leave.',
  'pass.invalid': 'This pass isn’t valid.',

  'notFound.title': 'Page not found',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
