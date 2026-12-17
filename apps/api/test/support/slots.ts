/**
 * Open start times far enough ahead to book. A site's list of open times can
 * begin with one that starts within seconds (the next half hour on the grid),
 * and a booking that reaches the server after that start is rightly refused as
 * started (slot_started). A test that books a time it listed picks from these,
 * so it passes at any time of day, including a few seconds before a boundary.
 */
export const BOOKING_LEAD_MINUTES = 5;

/** The starts at least `minutes` after `now`, in the order given. */
export function slotsAfter(
  starts: readonly string[],
  minutes = BOOKING_LEAD_MINUTES,
  now = new Date(),
): string[] {
  const from = now.getTime() + minutes * 60_000;
  return starts.filter((s) => new Date(s).getTime() >= from);
}
