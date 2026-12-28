import { Unbounded_600SemiBold } from '@expo-google-fonts/unbounded';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useSession } from '../lib/app';
import { coverInList } from '../lib/device';
import { useShortcuts } from '../lib/shortcuts';
import { AccessProvider } from '../ui/access';
import { C, OverProvider } from '../ui';

void SplashScreen.preventAutoHideAsync();
void coverInList();
function Pages() {
  const { ready } = useSession(); const router = useRouter(); useShortcuts(router); useEffect(() => { if (ready) void SplashScreen.hideAsync(); }, [ready]); if (!ready) return null;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.page } }}><Stack.Screen name="(tabs)" /><Stack.Screen name="welcome" options={{ gestureEnabled: false }} /><Stack.Screen name="approval/[id]" options={{ presentation: 'modal' }} /><Stack.Screen name="share" options={{ presentation: 'modal' }} /></Stack>;
}
export default function Root() {
  const [fonts, bad] = useFonts({ 'AgentutSans-Regular': require('../../assets/fonts/AgentutSans-Regular.ttf'), 'AgentutSans-Medium': require('../../assets/fonts/AgentutSans-Medium.ttf'), 'AgentutSans-SemiBold': require('../../assets/fonts/AgentutSans-SemiBold.ttf'), 'AgentutSans-Bold': require('../../assets/fonts/AgentutSans-Bold.ttf'), Unbounded_600SemiBold }); if (!fonts && !bad) return null;
  return <SafeAreaProvider><StatusBar style="dark" /><OverProvider><AppProvider><AccessProvider><Pages /></AccessProvider></AppProvider></OverProvider></SafeAreaProvider>;
}
