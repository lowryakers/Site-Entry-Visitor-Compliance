// The reader behind "Start from your current form" (decision 0078): something
// that reads a site's sign-in form and answers with a draft. Two kinds: the
// fake (every test, the browser suites, development) and Anthropic's Messages
// API (anthropic.ts). The route never trusts what a reader returns: it is
// checked by checkPaperFormReading (the Pack schema) before anyone sees it.

/** The form, as sent. Bytes are never logged, and leave only through a reader. */
export type PaperFormInput =
  | { kind: 'text'; text: string }
  | { kind: 'photo'; contentType: 'image/jpeg' | 'image/png' | 'image/webp'; data: Buffer }
  | { kind: 'pdf'; data: Buffer };

/** The reader found no sign-in form in what was sent. */
export const NOT_A_FORM = { notAForm: true } as const;
/** The form had a visitor's details or answers written on it: nothing is drafted. */
export const FILLED_IN = { filledIn: true } as const;

/** The reader did not answer: down, slow, out of credit, or it declined. */
export class ReaderUnavailable extends Error {
  override name = 'ReaderUnavailable';
}

export interface PaperFormReader {
  readonly provider: 'fake' | 'anthropic';
  /**
   * The reader's answer, parsed from JSON but otherwise unchecked: a
   * PaperFormReading, NOT_A_FORM or FILLED_IN. Throws ReaderUnavailable when there is none.
   */
  read(input: PaperFormInput, signal: AbortSignal): Promise<unknown>;
}

// ── The fake ────────────────────────────────────────────────────────────────

/**
 * Pasted text containing this answers NOT_A_FORM, and this one a draft that
 * fails the Pack check, so the browser suites can reach both screens.
 */
export const FAKE_NOT_A_FORM = 'FAKE: NOT A FORM';
export const FAKE_INVALID = 'FAKE: INVALID';
export const FAKE_FILLED_IN = 'FAKE: FILLED IN';

/**
 * A draft built from the input: the first lines of pasted text become the
 * rules agreement word for word (the owner's words), so a test can see the
 * text went through. Deterministic, instant, and never leaves the process.
 */
export function fakeDraft(input: PaperFormInput): unknown {
  if (input.kind === 'text' && input.text.includes(FAKE_NOT_A_FORM)) return NOT_A_FORM;
  if (input.kind === 'text' && input.text.includes(FAKE_FILLED_IN)) return FILLED_IN;
  if (input.kind === 'text' && input.text.includes(FAKE_INVALID))
    // Two visitor types with one key, and a question with no label: the Pack refuses it.
    return {
      agreements: [],
      visitorTypes: [
        { key: 'guest', name: { en: 'Guest', es: 'Invitado' }, questions: [], agreements: [] },
        {
          key: 'guest',
          name: { en: 'Guest', es: 'Invitado' },
          questions: [{ key: 'q', type: 'yes_no' }],
          agreements: [],
        },
      ],
      unsure: [],
    };
  const rules =
    input.kind === 'text'
      ? input.text.trim().split('\n').slice(0, 12).join('\n').slice(0, 2000)
      : 'Stay with your host at all times.\nWear the safety glasses you are given.';
  return {
    agreements: [
      {
        key: 'site_rules',
        title: { en: 'Site rules', es: 'Reglas del sitio' },
        body: { en: rules, es: `(ES) ${rules}` },
      },
    ],
    visitorTypes: [
      {
        key: 'visitor',
        name: { en: 'Visitor', es: 'Visitante' },
        questions: [
          {
            key: 'feeling_well',
            type: 'yes_no',
            label: {
              en: 'Have you had a fever or stomach illness in the last 48 hours?',
              es: '¿Ha tenido fiebre o una enfermedad estomacal en las últimas 48 horas?',
            },
            allowedAnswer: 'no',
            blockedMessage: {
              en: 'Please do not enter. Call your host.',
              es: 'Por favor no entre. Llame a su anfitrión.',
            },
          },
        ],
        agreements: ['site_rules'],
      },
      {
        key: 'contractor',
        name: { en: 'Contractor', es: 'Contratista' },
        questions: [
          {
            key: 'hot_work',
            type: 'yes_no',
            label: {
              en: 'Will you do any welding or cutting?',
              es: '¿Va a soldar o cortar?',
            },
          },
        ],
        agreements: ['site_rules'],
        documents: ['insurance'],
      },
    ],
    unsure: [
      {
        visitorType: 'contractor',
        item: 'hot_work',
        note: {
          en: 'The form asks about "hot work"; we read it as welding or cutting.',
          es: 'El formulario pregunta por "trabajo en caliente"; lo leímos como soldar o cortar.',
        },
      },
    ],
  };
}

export interface FakeReader extends PaperFormReader {
  /** What it was asked to read, in order (tests check what reached it). */
  readonly calls: PaperFormInput[];
}

/** The fake. `answer` replaces fakeDraft (a test's invalid output, or a throw). */
export function fakeReader(answer: (input: PaperFormInput) => unknown = fakeDraft): FakeReader {
  const calls: PaperFormInput[] = [];
  return {
    provider: 'fake',
    calls,
    read: (input) => {
      calls.push(input);
      try {
        return Promise.resolve(answer(input));
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    },
  };
}
