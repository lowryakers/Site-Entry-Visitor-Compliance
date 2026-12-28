// Rules both the API and the phone apply, with no validation library, so the
// browser can import them. One definition: what the phone asks is exactly what
// the API accepts.

export interface ConditionalQuestion {
  key: string;
  /** Ask this question only when an earlier question was answered this way. */
  showIf?: { question: string; equals: string } | undefined;
}

/**
 * The questions actually asked, in order, given the answers so far. A question
 * whose condition refers to a question that was itself not asked is not asked.
 */
export function shownQuestions<Q extends ConditionalQuestion>(
  questions: readonly Q[],
  answers: Readonly<Record<string, string | undefined>>,
): Q[] {
  const asked = new Set<string>();
  const shown: Q[] = [];
  for (const q of questions) {
    const condition = q.showIf;
    if (
      !condition ||
      (asked.has(condition.question) && answers[condition.question] === condition.equals)
    ) {
      asked.add(q.key);
      shown.push(q);
    }
  }
  return shown;
}

/** An email address as the visitor's phone checks it while they type. */
export const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/**
 * A phone number: once spaces, dashes, dots and brackets and one leading "+"
 * are taken out, 7 to 15 digits and nothing else (decision 0044). Stored as
 * typed; this only says whether it can be one.
 */
export const looksLikePhone = (value: string): boolean =>
  /^\d{7,15}$/.test(
    value
      .trim()
      .replace(/[\s\-.()]/g, '')
      .replace(/^\+/, ''),
  );

/**
 * A way to reach the visitor: at least one of an email or a phone number,
 * and each one given must look right (decision 0044).
 */
export function hasContact(email: string | undefined, phone: string | undefined): boolean {
  const e = email?.trim() ?? '';
  const p = phone?.trim() ?? '';
  if (!e && !p) return false;
  return (!e || looksLikeEmail(e)) && (!p || looksLikePhone(p));
}

/**
 * A web address in a name: "://", "www.", or a domain followed by a slash
 * ("evil.example/x"). Names go into emails, where a link would be a lure
 * (the Dec 11 audit), so names never carry one.
 */
export const hasWebAddress = (value: string): boolean =>
  /:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,}\//i.test(value);

/** The English error for a name with a web address; the forms say it in each language. */
export const NO_LINKS_MESSAGE = "Names can't contain web addresses.";

// ── Setup help (decision 0074) ──────────────────────────────────────────────

/** The most people one list adds. */
export const PEOPLE_LIST_MAX = 50;
/** An owner asks Entrisa to help for this many days. It ends by itself. */
export const HELPER_DAYS = 7;
/** How long a form sent for setup help is kept. */
export const SETUP_FORM_DAYS = 30;

// ── Draft a setup from the paper form (decision 0083) ───────────────────────

/** A draft is deleted this many hours after its form was sent (the form itself, once read). */
export const PAPER_FORM_HOURS = 24;
/** The longest pasted form, in characters. */
export const PAPER_FORM_TEXT_MAX = 20_000;
/** Forms one site may have read in a day: each reading is a paid call to the model. */
export const PAPER_FORMS_PER_DAY = 10;

// ── Auditor links (decision 0082) ───────────────────────────────────────────

/** A link to share with an auditor works this many days unless changed. */
export const AUDITOR_LINK_DAYS = 7;
/** And never more than this many. */
export const AUDITOR_LINK_MAX_DAYS = 30;

/** A screening question: yes or no, with the one answer that lets a visitor in (decision 0021). */
export interface ScreeningQuestion extends ConditionalQuestion {
  type: string;
  allowedAnswer?: 'yes' | 'no' | undefined;
}

const isScreening = (
  q: ScreeningQuestion,
): q is ScreeningQuestion & { allowedAnswer: 'yes' | 'no' } =>
  q.type === 'yes_no' && q.allowedAnswer !== undefined;

/**
 * The first screening question asked whose answer stops entry, or null when
 * every one asked was passed. A kiosk with no signal decides here, from the
 * questions it last loaded (decision 0090); the API decides the same way.
 */
export function stoppedBy<Q extends ScreeningQuestion>(
  questions: readonly Q[],
  answers: Readonly<Record<string, string | undefined>>,
): Q | null {
  return (
    shownQuestions(questions, answers).find(
      (q) => isScreening(q) && (answers[q.key] ?? '').trim() !== q.allowedAnswer,
    ) ?? null
  );
}

/** Whether a question is a screening question, whose answer is never kept or sent offline. */
export const isScreeningQuestion = (q: ScreeningQuestion): boolean => isScreening(q);

/**
 * The answers as they must have been for a sign-in that passed screening: the
 * other answers as given, and each screening question asked answered with its
 * allowed answer. An offline kiosk sends only "passed" (decision 0090); the API
 * rebuilds which questions were asked from this, never from a sent answer.
 */
export function withPassedScreening(
  questions: readonly ScreeningQuestion[],
  answers: Readonly<Record<string, string>>,
): Record<string, string> {
  const filled: Record<string, string> = { ...answers };
  const asked = new Set<string>();
  for (const q of questions) {
    const condition = q.showIf;
    if (
      condition &&
      !(asked.has(condition.question) && filled[condition.question] === condition.equals)
    )
      continue;
    asked.add(q.key);
    if (isScreening(q)) filled[q.key] = q.allowedAnswer;
  }
  return filled;
}

/** An offline kiosk sign-in not sent after this long: the tablet tells staff (decision 0090). */
export const OFFLINE_ALERT_HOURS = 24;
/** An offline kiosk sign-in not sent after this long is dropped from the tablet, and refused by the API. */
export const OFFLINE_EXPIRE_DAYS = 7;
/**
 * A visitor's pass link works until this long after its visit signs out, by
 * the API's clock; the copy a phone kept of it goes at the same time, by the
 * phone's (decision 0130).
 */
export const PASS_LINK_HOURS_AFTER_SIGN_OUT = 24;

/**
 * The largest body of one sign-in the API takes, in bytes (anything larger is
 * refused 413): a document's file in base64, a third larger than the file,
 * and room for the rest. A device checks a kept sign-in against it before
 * sending (decision 0124): through a proxy the 413 may arrive as a 502 or a
 * cut connection, and the device would send it again and again.
 */
export const signInBodyLimit = (documentMaxBytes: number) =>
  Math.ceil((documentMaxBytes * 4) / 3) + 256 * 1024;
