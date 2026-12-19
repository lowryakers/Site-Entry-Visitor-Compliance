// The prompts On site shows above its list (the G2 banner, the testimonial
// prompt, "Tell another plant manager") each load on their own and fill in a
// moment later. The list waits until each has its final size, so a row's
// Sign out button never moves under a finger that is pressing it.
import { useEffect } from 'react';

/** Calls `onSettled` once the prompt's answer is in and it is either not shown or filled in. */
export function usePromptSettled(
  onSettled: (() => void) | undefined,
  answered: boolean,
  show: boolean,
  filled: boolean,
) {
  useEffect(() => {
    if (answered && (!show || filled)) onSettled?.();
  }, [onSettled, answered, show, filled]);
}
