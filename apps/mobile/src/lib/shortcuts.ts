import { clearPendingInvocationsAsync, donateIntentAsync, useAppIntents } from 'expo-app-intents';
import * as Quick from 'expo-quick-actions';
import { useIncomingShare } from 'expo-sharing';
import { useEffect, useRef } from 'react';
import { system } from './device';

/** «Run the day plan»: Siri and Shortcuts on iOS, a long press on the icon on Android. Both only open the page that starts the task. */
export function useShortcuts(router: { push: (to: any) => void }) {
  const go = (name?: string) => { if (name === 'dayPlan') router.push('/day-plan'); if (name === 'approvals') router.push('/approvals'); if (name === 'task') router.push('/'); };
  useAppIntents((pending, now) => { const x = now ?? pending.at(-1); if (!x) return; go(x.name); void clearPendingInvocationsAsync(); });
  useEffect(() => { void Quick.setItems([{ id: 'dayPlan', title: 'Run the day plan', icon: system === 'ios' ? 'symbol:calendar' : 'shortcut_day' }, { id: 'approvals', title: 'Waiting decisions', icon: system === 'ios' ? 'symbol:hand.raised' : 'shortcut_hand' }]).catch(() => {}); if (Quick.initial) go(Quick.initial.id); const s = Quick.addListener((a) => go(a.id)); return () => s.remove(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { sharedPayloads } = useIncomingShare(); const seen = useRef(0); useEffect(() => { if (sharedPayloads.length && seen.current !== sharedPayloads.length) router.push('/share'); seen.current = sharedPayloads.length; }, [sharedPayloads.length, router]);
}
export const donateDayPlan = async () => { if (system === 'ios') await donateIntentAsync('RunDayPlanIntent').catch(() => {}); };
