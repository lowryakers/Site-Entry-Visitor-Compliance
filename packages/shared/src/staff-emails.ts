// Staff emails (decision 0085): the owners' weekly summary and the daily
// on-site log, both chosen on Setup by an owner.
import { z } from 'zod';
import { Language } from './content.ts';

export const StaffEmailSettings = z.object({
  /** The one-line weekly summary to every owner. On until an owner turns it off. */
  weeklySummary: z.boolean(),
  /** Where yesterday's sign-ins go each morning; null when off. */
  dailyLogTo: z.string().nullable(),
});
export type StaffEmailSettings = z.infer<typeof StaffEmailSettings>;

export const StaffEmailSettingsUpdate = z.strictObject({
  weeklySummary: z.boolean(),
  dailyLogTo: z.string().trim().toLowerCase().max(254).pipe(z.email()).nullable(),
  /** The screen's language when saved: the emails are written in it. */
  language: Language,
});
export type StaffEmailSettingsUpdate = z.input<typeof StaffEmailSettingsUpdate>;
