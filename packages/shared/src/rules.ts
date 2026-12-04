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
