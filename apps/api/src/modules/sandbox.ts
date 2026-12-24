import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { config } from '../core/config.js';

export interface SandboxLimits { seconds: number; memoryMb: number; diskMb: number }
export interface SandboxSpec { packageHash: string; packageTgz: Buffer; runtime: 'node' | 'python'; entry: string; limits: SandboxLimits }
export type ExitReason = 'finished' | 'crashed' | 'time' | 'memory' | 'stopped' | 'protocol';
export interface SandboxHandle { send(m: unknown): void; kill(why: ExitReason): void; readonly done: Promise<{ reason: ExitReason; code: number | null; stderr: string; cpuSeconds: number; peakMb: number }> }
export interface SandboxDriver { readonly id: string; start(s: SandboxSpec, onMessage: (m: any) => void): Promise<SandboxHandle>; check(): Promise<string | null> }
export const DEFAULT_LIMITS: SandboxLimits = { seconds: 120, memoryMb: 512, diskMb: 1024 };
const MAX_LINE = 4_000_000;

/** Reads a .tgz without running anything from it. Links, devices and paths that leave the folder are refused. */
export function readTgz(tgz: Buffer, max = { files: 2000, bytes: 60_000_000 }): Map<string, Buffer> {
  let tar: Buffer; try { tar = gunzipSync(tgz, { maxOutputLength: max.bytes + 10_000_000 }); } catch { throw new Error('The archive is damaged or too large'); }
  const files = new Map<string, Buffer>(); let total = 0; let longName: string | null = null;
  for (let at = 0; at + 512 <= tar.length;) {
    const h = tar.subarray(at, at + 512); if (h.every((b) => b === 0)) break;
    const str = (o: number, n: number) => { const s = h.subarray(o, o + n); const z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString('utf8'); };
    const sum = h.reduce((a, b, i) => a + (i >= 148 && i < 156 ? 32 : b), 0); if (sum !== parseInt(str(148, 8).trim() || '0', 8)) throw new Error('The archive is damaged');
    const size = parseInt(str(124, 12).trim() || '0', 8); const type = str(156, 1) || '0'; const magic = str(257, 5); if (!Number.isFinite(size) || size < 0 || at + 512 + size > tar.length) throw new Error('The archive is damaged');
    const data = tar.subarray(at + 512, at + 512 + size); at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = data.toString('utf8').replace(/\0+$/, ''); continue; }
    if (type === 'x' || type === 'g') { const p = /\d+ path=([^\n]+)\n/.exec(data.toString('utf8')); if (type === 'x' && p) longName = p[1]; continue; }
    let name = longName ?? (magic === 'ustar' && str(345, 155) ? `${str(345, 155)}/${str(0, 100)}` : str(0, 100)); longName = null;
    if (type === '5') continue;
    if (type !== '0') throw new Error(`The archive holds a link or a special file: ${name}`);
    name = name.replace(/^\.\//, '').replace(/^package\//, '');
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((p) => p === '..' || p === '') || /[\0-\x1f]/.test(name)) throw new Error(`The archive holds a wrong path: ${name.slice(0, 80)}`);
    total += size; if (files.size >= max.files || total > max.bytes) throw new Error('The archive is too large');
    files.set(name, Buffer.from(data));
  }
  return files;
}

/** The SDK that lives inside the sandbox. The package never brings its own copy. */
const SDK_ROOT = [process.env.AGENTUT_SDK_DIR, resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packages'), '/srv/sdk'].find((d) => d && existsSync(join(d, 'sdk'))) ?? '';

/**
 * Namespaces, no network, no capabilities, an unprivileged user, a read-only package and a temporary disk.
 * Used in development and on hosts without KVM. Production uses the Firecracker driver with the same protocol.
 */
export class BubblewrapDriver implements SandboxDriver {
  readonly id = 'bubblewrap';
  private readonly cache = join(tmpdir(), `agentut-packages-${process.pid}`);
  async check() { return existsSync('/usr/bin/bwrap') ? null : 'bubblewrap is not installed'; }
  /** The package is unpacked once per hash and process, always read-only for the agent. */
  private async unpack(s: SandboxSpec): Promise<string> {
    if (createHash('sha256').update(s.packageTgz).digest('hex') !== s.packageHash) throw new Error('Package hash does not match');
    const dir = join(this.cache, s.packageHash); if (existsSync(dir)) return dir;
    await mkdir(this.cache, { recursive: true, mode: 0o755 }); const tmp = await mkdtemp(join(this.cache, 'new-'));
    for (const [name, data] of readTgz(s.packageTgz)) { const to = resolve(tmp, name); if (!to.startsWith(tmp + sep)) throw new Error('Wrong path in the package'); await mkdir(dirname(to), { recursive: true }); await writeFile(to, data, { mode: 0o644 }); }
    await rm(join(tmp, 'node_modules/@agentut'), { recursive: true, force: true }); await rm(join(tmp, 'agentut'), { recursive: true, force: true });
    if (s.runtime === 'node') { const to = join(tmp, 'node_modules/@agentut/sdk'); await mkdir(to, { recursive: true }); await cp(join(SDK_ROOT, 'sdk/dist'), join(to, 'dist'), { recursive: true }); await cp(join(SDK_ROOT, 'sdk/package.json'), join(to, 'package.json')); }
    else await cp(join(SDK_ROOT, 'sdk-python/agentut'), join(tmp, 'agentut'), { recursive: true });
    await spawnOk('chmod', ['-R', 'a+rX,a-w', tmp]).catch(() => {});
    try { await rename(tmp, dir); } catch { await rm(tmp, { recursive: true, force: true }); }
    return dir;
  }
  async start(s: SandboxSpec, onMessage: (m: any) => void): Promise<SandboxHandle> {
    const app = await this.unpack(s); const node = process.execPath; const nodeRoot = dirname(dirname(node)); const ro = ['/usr', nodeRoot].filter((p, i, a) => a.indexOf(p) === i && existsSync(p));
    const links = ['/lib', '/lib64', '/bin'].filter((p) => existsSync(p)).flatMap((p) => ['--symlink', `usr${p}`, p]);
    const cmd = s.runtime === 'node' ? [node, `--max-old-space-size=${Math.floor(s.limits.memoryMb * 0.7)}`, '--disable-proto=throw', '--no-addons', `/app/${s.entry}`] : ['/usr/bin/env', 'python3', '-B', '-u', '-s', `/app/${s.entry}`];
    const args = ['--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--uid', '65534', '--gid', '65534', '--hostname', 'agent', ...ro.flatMap((p) => ['--ro-bind', p, p]), ...links, '--proc', '/proc', '--dev', '/dev', '--size', String(s.limits.diskMb * 1024 * 1024), '--tmpfs', '/tmp', '--ro-bind', app, '/app', '--chdir', '/tmp', '--clearenv',
      '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'HOME', '/tmp', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'AGENTUT', '1', '--setenv', 'PYTHONPATH', '/app', '--setenv', 'NODE_ENV', 'production', '--', '/usr/bin/prlimit', `--cpu=${s.limits.seconds + 5}`, '--nproc=128', '--nofile=256', `--fsize=${s.limits.diskMb * 1024 * 1024}`, '--core=0', '--', ...cmd];
    const p = spawn('/usr/bin/bwrap', args, { stdio: ['pipe', 'pipe', 'pipe'], env: {}, detached: true });
    return attach(p, s.limits, onMessage);
  }
  async cleanup() { await rm(this.cache, { recursive: true, force: true }).catch(() => {}); }
}

const spawnOk = (c: string, a: string[]) => new Promise<void>((ok, no) => { const p = spawn(c, a, { stdio: 'ignore' }); p.on('error', no); p.on('exit', (x) => (x ? no(new Error(`${c} ${x}`)) : ok())); });
/** Memory and CPU of the whole process tree, read from /proc. */
async function usage(root: number): Promise<{ mb: number; cpu: number }> {
  const kids = new Map<number, number[]>(); const info = new Map<number, { rss: number; cpu: number }>();
  for (const d of await readdir('/proc')) { if (!/^\d+$/.test(d)) continue; try { const t = await readFile(`/proc/${d}/stat`, 'utf8'); const f = t.slice(t.lastIndexOf(')') + 2).split(' '); const pp = Number(f[1]); kids.set(pp, [...(kids.get(pp) ?? []), Number(d)]); info.set(Number(d), { rss: Number(f[21]), cpu: Number(f[11]) + Number(f[12]) }); } catch { /* the process ended */ } }
  let rss = 0; let cpu = 0; const q = [root]; while (q.length) { const x = q.pop()!; const i = info.get(x); if (i) { rss += i.rss; cpu += i.cpu; } q.push(...(kids.get(x) ?? [])); }
  return { mb: (rss * 4096) / 1048576, cpu: cpu / 100 };
}
function attach(p: ChildProcess, limits: SandboxLimits, onMessage: (m: any) => void): SandboxHandle {
  let why: ExitReason | null = null; let stderr = ''; let peakMb = 0; let cpu = 0;
  const kill = (w: ExitReason) => { why ??= w; try { process.kill(-p.pid!, 'SIGKILL'); } catch { p.kill('SIGKILL'); } };
  const clock = setTimeout(() => kill('time'), limits.seconds * 1000);
  const watch = setInterval(() => { void usage(p.pid!).then((u) => { peakMb = Math.max(peakMb, u.mb); cpu = Math.max(cpu, u.cpu); if (u.mb > limits.memoryMb) kill('memory'); }).catch(() => {}); }, 250);
  p.stderr!.on('data', (d: Buffer) => { if (stderr.length < 20_000) stderr += d.toString('utf8'); });
  let size = 0; p.stdout!.on('data', (d: Buffer) => { size = d.includes(10) ? 0 : size + d.length; if (size > MAX_LINE) kill('protocol'); });
  const lines = createInterface({ input: p.stdout!, crlfDelay: Infinity });
  lines.on('line', (l) => { if (!l.trim()) return; let m: any; try { m = JSON.parse(l); } catch { return kill('protocol'); } onMessage(m); });
  p.stdin!.on('error', () => {});
  const done = new Promise<{ reason: ExitReason; code: number | null; stderr: string; cpuSeconds: number; peakMb: number }>((ok) => {
    const end = (code: number | null) => { clearTimeout(clock); clearInterval(watch); ok({ reason: why ?? (code === 0 ? 'finished' : 'crashed'), code, stderr, cpuSeconds: cpu, peakMb }); };
    p.on('error', () => end(-1)); p.on('close', (c) => end(c));
  });
  return { send: (m) => { if (p.stdin!.writable) p.stdin!.write(`${JSON.stringify(m)}\n`); }, kill, done };
}

/**
 * One microVM per run through the jailer. The guest agent speaks the same JSON lines over vsock. This driver needs
 * a host with /dev/kvm, a kernel and a root file system built by infra/sandbox; see docs/runbooks/sandbox.md.
 */
export class FirecrackerDriver implements SandboxDriver {
  readonly id = 'firecracker';
  async check() { return !existsSync('/dev/kvm') ? '/dev/kvm is not available' : !config.FIRECRACKER_KERNEL || !config.FIRECRACKER_ROOTFS ? 'FIRECRACKER_KERNEL and FIRECRACKER_ROOTFS are not set' : null; }
  async start(s: SandboxSpec, onMessage: (m: any) => void): Promise<SandboxHandle> {
    const no = await this.check(); if (no) throw new Error(`Firecracker cannot start: ${no}`);
    const p = spawn(process.env.FIRECRACKER_LAUNCHER ?? '/opt/agentut/bin/agentut-vm', ['--kernel', config.FIRECRACKER_KERNEL!, '--rootfs', config.FIRECRACKER_ROOTFS!, '--memory', String(s.limits.memoryMb), '--cpus', '1', '--disk', String(s.limits.diskMb), '--no-network', '--runtime', s.runtime, '--entry', s.entry, '--package-sha256', s.packageHash, '--package', '/dev/fd/3'], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'], env: {}, detached: true });
    (p.stdio[3] as NodeJS.WritableStream).end(s.packageTgz);
    return attach(p, s.limits, onMessage);
  }
}

@Injectable()
export class Sandbox implements OnModuleDestroy {
  readonly driver: SandboxDriver = config.SANDBOX_DRIVER === 'firecracker' ? new FirecrackerDriver() : new BubblewrapDriver();
  start(s: SandboxSpec, onMessage: (m: any) => void) { return this.driver.start(s, onMessage); }
  async onModuleDestroy() { if (this.driver instanceof BubblewrapDriver) await this.driver.cleanup(); }
}
export const packageExists = async (p: string) => !!(await stat(p).catch(() => null));
