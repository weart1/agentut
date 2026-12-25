import { ExpoSpeechRecognitionModule as Speech, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useState } from 'react';
import { useAccess } from './access';
import { C, IconButton, useOver } from './index';

/** Words appear in the field and are sent only by the person. The sound is not kept. */
export function Voice({ heard }: { heard: (t: string) => void }) {
  const [on, setOn] = useState(false); const need = useAccess(); const { toast } = useOver();
  useSpeechRecognitionEvent('result', (e) => { if (on && e.isFinal && e.results[0]?.transcript) heard(e.results[0].transcript); }); useSpeechRecognitionEvent('end', () => setOn(false)); useSpeechRecognitionEvent('error', (e) => { setOn(false); if (e.error !== 'aborted' && e.error !== 'no-speech') toast('We couldn’t hear you. Try again or type the task', 'bad'); });
  return <IconButton icon={on ? 'stop' : 'mic'} color={on ? C.danger : C.ink} label={on ? 'Stop listening' : 'Say it'} onPress={() => { if (on) return Speech.stop(); need('microphone', () => { setOn(true); Speech.start({ lang: 'en-US', interimResults: false, continuous: false, addsPunctuation: true, requiresOnDeviceRecognition: Speech.supportsOnDeviceRecognition() }); }); }} />;
}
