import type { LeadDetailDTO } from '@soon/shared';

import { keys, useApiMutation } from '@/lib/query';

/** PATCH a client: the response replaces the client card; lists, dashboard and calendar refresh. */
export function useLeadUpdate(id: string) {
  return useApiMutation<LeadDetailDTO & { suggestCalendar?: boolean; suggestContract?: boolean }>({
    setData: keys.lead(id),
    invalidate: [keys.leads, keys.dashboard, keys.calendar],
  });
}
