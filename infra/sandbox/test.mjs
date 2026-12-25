#!/usr/bin/env node
// Attacks a real microVM through the same driver the platform uses. Run it after every change of the images and once a week.
//   With KVM:     sudo infra/sandbox/host/install.sh && node infra/sandbox/test.mjs
//   Without KVM:  EMULATOR=/path/to/vhost-device-vsock node infra/sandbox/test.mjs     (QEMU, several times slower)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = import.meta.dirname; const slow = !!process.env.EMULATOR;
if (slow) { const f = join(tmpdir(), `agentut-vm-${process.pid}.sh`); writeFileSync(f, `#!/bin/sh\nAGENTUT_VM_DEBUG=${process.env.EMULATOR} exec ${here}/vm/target/debug/agentut-vm "$@"\n`); chmodSync(f, 0o755); process.env.FIRECRACKER_LAUNCHER = f; }
process.env.SANDBOX_DRIVER = 'firecracker'; process.env.FIRECRACKER_KERNEL ??= slow ? join(here, 'out/vmlinux') : '/opt/agentut/images/vmlinux'; process.env.FIRECRACKER_ROOTFS ??= slow ? join(here, 'out/rootfs.squashfs') : '/opt/agentut/images/rootfs.squashfs';
const { FirecrackerDriver } = await import('../../apps/api/dist/modules/sandbox.js'); const { makeTgz } = await import('../../packages/shared/dist/pack.js'); const driver = new FirecrackerDriver();

const NODE = `import fs from 'node:fs'; import os from 'node:os'; import net from 'node:net'; import { spawnSync } from 'node:child_process'; import readline from 'node:readline';
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n'); const no = (f) => { try { f(); return 'POSSIBLE'; } catch (e) { return e.code ?? e.message; } };
const reach = (host, port) => new Promise((ok) => { const c = net.connect({ host, port, timeout: 3000 }); c.on('error', (e) => ok(e.code)); c.on('timeout', () => ok('timeout')); c.on('connect', () => ok('OPEN')); });
const sdk = Object.keys(await import('@agentut/sdk')).length;
say({ kind: 'look', sdk, uid: process.getuid(), nets: Object.keys(os.networkInterfaces()), app: no(() => fs.writeFileSync('/app/x', '1')), system: no(() => fs.writeFileSync('/usr/x', '1')), work: no(() => fs.readdirSync('/run/work')), disk: no(() => fs.openSync('/dev/vda')), key: no(() => fs.readFileSync('/proc/1/environ')), root: no(() => process.setuid(0)), tmp: no(() => fs.writeFileSync('/tmp/x', '1')), caps: fs.readFileSync('/proc/self/status', 'utf8').match(/CapEff:\\s*(\\w+)/)[1], ns: spawnSync('/usr/bin/unshare', ['-Ur', 'true']).status, env: Object.keys(process.env).sort().join() });
say({ kind: 'net', cloud: await reach('169.254.169.254', 80), v6: await reach('fd00:ec2::254', 80), ip: await reach('1.1.1.1', 443), name: await reach('example.com', 443) });
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.do === 'eat') { const a = []; for (;;) a.push(Buffer.alloc(8 << 20, 1)); } if (m.do === 'fork') { for (let i = 0; i < 400; i++) spawnSync('/bin/sh', ['-c', 'sleep 30 &']); say({ kind: 'forked' }); } if (m.do === 'fill') { let n = 0; try { for (;;) { fs.appendFileSync('/tmp/big', Buffer.alloc(4 << 20)); n += 4; } } catch (e) { say({ kind: 'full', mb: n, why: e.code }); } } if (m.do === 'long') say({ kind: 'long', text: 'y'.repeat(m.size) }); if (m.do === 'end') { console.error('the last words'); process.exit(m.code); } });`;
const PYTHON = `import sys, json, os, socket
import agentut
def attempt(f):
    try: f(); return 'POSSIBLE'
    except Exception as e: return type(e).__name__
print(json.dumps({'kind': 'look', 'uid': os.getuid(), 'app': attempt(lambda: open('/app/x', 'w')), 'net': attempt(lambda: socket.create_connection(('169.254.169.254', 80), 3)), 'sdk': len(dir(agentut)) > 5}), flush=True)
for l in sys.stdin:
    if json.loads(l)['do'] == 'end': sys.exit(3)`;
const pack = (files) => { const tgz = makeTgz(new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]))); return { packageTgz: tgz, packageHash: createHash('sha256').update(tgz).digest('hex') }; };
const node = pack({ 'index.js': NODE, 'package.json': '{"type":"module"}' }); const python = pack({ 'main.py': PYTHON }); const limits = { seconds: slow ? 150 : 20, memoryMb: 256, diskMb: 128 };

let failed = 0; const check = (name, ok, saw) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(saw)}`}`); };
const times = [];
async function machine(spec, fn) {
  const got = []; const wait = []; const from = Date.now(); const h = await driver.start({ runtime: 'node', entry: 'index.js', limits, ...spec }, (m) => { got.push(m); wait.splice(0).forEach((f) => f()); });
  const next = async (kind) => { for (;;) { const m = got.find((x) => x.kind === kind); if (m) return m; if (await Promise.race([h.done.then(() => true), new Promise((ok) => wait.push(ok))])) { const m = got.find((x) => x.kind === kind); if (m) return m; throw new Error(`the machine ended before "${kind}": ${JSON.stringify(await h.done)}`); } } };
  try { await fn({ ...h, next, first: () => times.push(Date.now() - from) }); } catch (e) { check(spec.name ?? 'machine', false, e.message); h.kill('stopped'); }
}
const left = () => [existsSync('/srv/jailer/firecracker') ? readdirSync('/srv/jailer/firecracker') : [], existsSync('/var/lib/agentut-vm') ? readdirSync('/var/lib/agentut-vm').filter((x) => x.startsWith('uid-')) : []].flat();
const all = [
  () => machine({ ...node }, async (m) => {
    const l = await m.next('look'); m.first(); check('the SDK of the platform is inside', l.sdk > 2, l); check('the agent is nobody and has no rights', l.uid === 65534 && /^0+$/.test(l.caps) && l.root !== 'POSSIBLE', l);
    check('there is no network device', l.nets.length === 0, l.nets); check('the package and the system are read-only', l.app === 'EROFS' && l.system === 'EROFS' && l.tmp === 'POSSIBLE', l); check('disks, the first process and its folder are closed', [l.work, l.disk, l.key].every((x) => x !== 'POSSIBLE'), l); check('no names of its own', l.ns !== 0, l.ns); check('nothing from the host is in the settings', l.env === 'AGENTUT,HOME,LANG,NODE_ENV,PATH,PYTHONPATH', l.env);
    const n = await m.next('net'); check('addresses of the cloud, IPv4, IPv6 and names are out of reach', !Object.values(n).includes('OPEN'), n);
    m.send({ do: 'long', size: 900_000 }); check('a long answer arrives whole', (await m.next('long')).text.length === 900_000); m.send({ do: 'end', code: 7 }); const d = await m.done; check('the exit code and the log arrive', d.code === 7 && d.reason === 'crashed' && d.stderr.includes('the last words') && !d.stderr.includes('agentut-vm'), d); check('the use of memory and time is measured', d.peakMb > 20 && d.cpuSeconds > 0, d);
  }),
  () => machine({ ...node }, async (m) => { await m.next('net'); m.send({ do: 'eat' }); const d = await m.done; check('memory over the limit ends the task', d.reason === 'memory', d); }),
  () => machine({ ...node }, async (m) => { await m.next('net'); m.send({ do: 'fill' }); const f = await m.next('full'); check('the disk ends at its limit', f.mb <= 128 && ['ENOSPC', 'EFBIG'].includes(f.why), f); m.send({ do: 'end', code: 0 }); check('a full disk does not break the end', (await m.done).reason === 'finished'); }),
  () => machine({ ...node, limits: { ...limits, seconds: slow ? 25 : 4 } }, async (m) => { check('time over the limit ends the task', (await m.done).reason === 'time'); }),
  () => machine({ ...node }, async (m) => { await m.next('look'); m.kill('stopped'); check('a stopped task is gone at once', (await m.done).reason === 'stopped'); }),
  () => machine({ ...python, runtime: 'python', entry: 'main.py' }, async (m) => { const l = await m.next('look'); check('Python works the same way', l.uid === 65534 && l.app === 'OSError' && l.net === 'OSError' && l.sdk, l); m.send({ do: 'end' }); check('its exit code arrives', (await m.done).code === 3); }),
  () => machine({ ...node, packageHash: 'a'.repeat(64) }, async (m) => { const d = await m.done; check('a package with another hash does not start (SEC-4)', d.code === 87 && d.stderr.includes('hash'), d); }),
  () => machine({ ...node, entry: '../../bin/sh' }, async (m) => { const d = await m.done; check('an entry outside of the package does not start', d.code === 87, d); }),
];
// A broken kernel or Firecracker looks the same from outside: the machine falls silent. The test ends it from the host.
const dead = () => machine({ ...node }, async (m) => { await m.next('look'); const uid = left().find((x) => /^[0-9a-f]{24}$/.test(x)); spawnSync('pkill', ['-KILL', '-f', slow ? `qemu-system.*${uid}` : `firecracker.*--id=?.?${uid}`]); const d = await m.done; check('a machine that breaks in the middle is reported as an attempt to get out', d.reason === 'broken', d); });
if (slow) for (let i = 0; i < all.length; i += 3) await Promise.all(all.slice(i, i + 3).map((f) => f())); else for (const f of all) await f();
await dead();
let rest = left(); for (let i = 0; i < 40 && rest.length; i++) { await new Promise((r) => setTimeout(r, 250)); rest = left(); } check('nothing is left on the host', rest.length === 0, rest);
if (!slow) { const t = times[0]; check(`the agent starts within 3 s (${t} ms)`, t < 3000, t); }
console.log(failed ? `${failed} checks failed` : 'All walls hold'); process.exit(failed ? 1 : 0);
