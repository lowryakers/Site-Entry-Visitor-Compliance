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

// ── Auditor links (decision 0082) ───────────────────────────────────────────

/** A link to share with an auditor works this many days unless changed. */
export const AUDITOR_LINK_DAYS = 7;
/** And never more than this many. */
export const AUDITOR_LINK_MAX_DAYS = 30;

// ── Paper sheets (decision 0086) ────────────────────────────────────────────

/** A paper sheet covers at most this many days, first and last included. */
export const PAPER_SHEET_MAX_DAYS = 31;
/** The most names typed from one sheet. */
export const PAPER_SHEET_MAX_NAMES = 100;
/** The longest name typed from a sheet. */
export const PAPER_SHEET_NAME_MAX = 100;

/**
 * The names typed from a sheet, one a line: trimmed, blank lines dropped.
 * The phone and the API read them the same way.
 */
export const paperSheetNames = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((n) => n.trim())
    .filter((n) => n !== '');
