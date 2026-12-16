import { router, type Href } from 'expo-router';
import { useState } from 'react';

import { NewContractSheet } from '../contracts/NewContractSheet';
import { ChoiceDialog, type Choice } from './ChoiceDialog';

type StatusResult = { id: string; clientName: string; suggestCalendar?: boolean; suggestContract?: boolean };

/**
 * What to offer right after a client becomes "booked" (the PATCH answer says which apply):
 * a contract when the client has none yet, and blocking the date in the calendar.
 * One dialog with both, so the vendor picks the next step and nothing is created without them.
 * Use: `const booked = useBookedFollowUp();` → `booked.offer(res)` in onSuccess, render `booked.element`.
 */
export function useBookedFollowUp() {
  const [ask, setAsk] = useState<StatusResult | null>(null);
  const [contractFor, setContractFor] = useState<string | null>(null);

  const offer = (res: StatusResult) => {
    if (res.suggestContract || res.suggestCalendar) setAsk(res);
  };

  const close = () => setAsk(null);
  const choices: Choice[] = [];
  if (ask?.suggestContract) {
    choices.push({
      label: 'כן, להוציא חוזה',
      onPress: () => {
        setContractFor(ask.id);
        close();
      },
    });
  }
  if (ask?.suggestCalendar) {
    choices.push({
      label: ask.suggestContract ? 'לסמן את התאריך ביומן' : 'ליומן',
      variant: ask.suggestContract ? 'outline' : 'primary',
      onPress: () => {
        close();
        router.push('/vendor/calendar' as Href);
      },
    });
  }
  choices.push({ label: 'לא עכשיו', variant: 'ghost', onPress: close });

  const element = (
    <>
      <ChoiceDialog
        visible={ask != null}
        icon={ask?.suggestContract ? 'file-text' : 'calendar'}
        title={ask?.suggestContract ? `להוציא חוזה ל-${ask.clientName}?` : 'הלקוח נסגר'}
        message={
          ask?.suggestContract
            ? 'סגרתם, איזה כיף! החוזה ימולא מהפרטים של הלקוח, ואפשר לעבור עליו לפני השליחה.'
            : 'לסמן את התאריך כתפוס ביומן?'
        }
        choices={choices}
        onClose={close}
      />
      {contractFor ? <NewContractSheet visible leadId={contractFor} onClose={() => setContractFor(null)} /> : null}
    </>
  );

  return { offer, element };
}
