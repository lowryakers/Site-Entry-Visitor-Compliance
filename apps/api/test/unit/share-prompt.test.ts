// Every rule of "Tell another plant manager" (decision 0100), one at a time.
import { describe, expect, it } from 'vitest';
import { sharePromptDecision, type SharePromptFacts } from '../../src/domain/share-prompt.ts';

const ready: SharePromptFacts = {
  role: 'owner',
  isDemo: false,
  hadVisitor: true,
  reviewAskShowing: false,
  testimonialShowing: false,
  dismissed: false,
};

describe('sharePromptDecision', () => {
  it('shows to an owner or admin of a set-up site', () => {
    expect(sharePromptDecision(ready)).toBe('show');
    expect(sharePromptDecision({ ...ready, role: 'admin' })).toBe('show');
  });
  it.each([
    [{ role: 'staff' }, 'not_editor'],
    [{ isDemo: true }, 'demo'],
    [{ hadVisitor: false }, 'not_set_up'],
    [{ reviewAskShowing: true }, 'review_ask'],
    [{ testimonialShowing: true }, 'testimonial'],
    [{ dismissed: true }, 'dismissed'],
  ] as const)('%o: %s', (change, reason) => {
    expect(sharePromptDecision({ ...ready, ...change })).toBe(reason);
  });
});
