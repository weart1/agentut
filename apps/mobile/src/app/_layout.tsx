import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { Unbounded_600SemiBold } from '@expo-google-fonts/unbounded';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useSession } from '../lib/app';
import { useShortcuts } from '../lib/shortcuts';
import { AccessProvider } from '../ui/access';
import { C, OverProvider } from '../ui';

void SplashScreen.preventAutoHideAsync();
/** A chat or a sum must not be seen in the list of open apps, so the content is under the splash there (see app.config.ts). */
function Pages() {
  const { ready } = useSession(); const router = useRouter(); useShortcuts(router); useEffect(() => { if (ready) void SplashScreen.hideAsync(); }, [ready]); if (!ready) return null;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.page } }}><Stack.Screen name="(tabs)" /><Stack.Screen name="welcome" options={{ gestureEnabled: false }} /><Stack.Screen name="approval/[id]" options={{ presentation: 'modal' }} /><Stack.Screen name="share" options={{ presentation: 'modal' }} /></Stack>;
}
export default function Root() {
  const [fonts, bad] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Unbounded_600SemiBold }); if (!fonts && !bad) return null;
  return <SafeAreaProvider><StatusBar style="dark" /><OverProvider><AppProvider><AccessProvider><Pages /></AccessProvider></AppProvider></OverProvider></SafeAreaProvider>;
}
