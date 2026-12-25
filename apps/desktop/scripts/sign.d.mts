export interface Release { version: string; notes: string[]; security?: boolean; reason?: string; released_at?: string; builds: Record<string, { data: Buffer; url: string }> }
export function pair(): { secret: string; key: string };
export function publicKey(secret: string): string;
export function signature(data: Buffer, secret: string, comment?: string): string;
export function feed(release: Release, secret: string): { json: string; signature: string };
