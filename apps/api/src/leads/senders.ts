// Where a lead touch goes. Until a provider is chosen and switched on, nothing
// leaves the server: the touch is logged and recorded as a dry run.
import type { LeadSender } from './scheduler.ts';

export function dryRunSender(log: { info: (obj: object, msg: string) => void }): LeadSender {
  return {
    send: (lead, key) => {
      log.info({ leadId: lead.id, touch: key }, 'lead touch (dry run: nothing sent)');
      return Promise.resolve({ dryRun: true });
    },
  };
}
