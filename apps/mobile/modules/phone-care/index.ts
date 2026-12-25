import { requireOptionalNativeModule } from 'expo';

export interface InstalledApp { id: string; name: string; size: number | null; lastUsed: number | null; system: boolean; work: boolean; signIn: boolean; category: string | null }
export interface PhotoPrint { id: string; size: number; digest: string | null; look: string | null }
/** Small native part: what React Native has no ready module for. It reads and never deletes by itself; Android shows its own window for every app. */
interface Native {
  /** Size, exact digest and picture hash of photos and videos, counted on the phone. */ prints(ids: string[], kind: 'photo' | 'video'): Promise<PhotoPrint[]>;
  /** Bytes in use and in total. */ storage(): Promise<{ used: number; total: number }>;
  hasUsage(): Promise<boolean>; openUsageSettings(): Promise<void>; openStorage(): Promise<boolean>;
  apps(): Promise<InstalledApp[]>; /** True when the person agreed in the system window. */ uninstall(id: string): Promise<boolean>;
  /** Android: the list of open apps shows no picture of this app. */ hideInList?(): Promise<void>;
}
export const PhoneCare = requireOptionalNativeModule<Native>('PhoneCare');
