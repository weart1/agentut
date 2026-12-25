#!/usr/bin/env node
// Writes the list of a finished build and signs it. Runs in the pipeline after the checks, under the role agentut-build.
//   node scripts/release.mjs 2027.3.14-1a2b3c4 --images api=sha256:…,web=sha256:… --worker worker.tar.gz [--settings rollout.json]
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { client, option, run, say, settings, sha256 } from './cloud.mjs';

const version = process.argv[2]; const s = settings(option('settings')); const cloud = client(s.region);
const images = Object.fromEntries((option('images') ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));
for (const n of Object.keys(s.images)) if (!/^sha256:[0-9a-f]{64}$/.test(images[n] ?? '')) throw new Error(`There is no digest of the image ${n}`);
const file = option('worker'); const worker = { key: `worker/${version}.tar.gz`, sha256: sha256(readFileSync(file)) };
const text = JSON.stringify({ version, commit: process.env.GITHUB_SHA ?? null, built_at: new Date().toISOString(), images, worker });
const { Signature } = await cloud('kms', 'sign', { KeyId: s.release_key, MessageType: 'DIGEST', SigningAlgorithm: 'ECDSA_SHA_256', Message: Buffer.from(sha256(text), 'hex').toString('base64') });
const put = (from, key) => run('aws', ['s3', 'cp', '--region', s.region, '--only-show-errors', from, `s3://${s.releases}/${key}`]); put(file, worker.key);
const dir = mkdtempSync(join(tmpdir(), 'agentut-release-')); for (const [kind, body] of [['json', text], ['sig', Signature]]) { const p = join(dir, `release.${kind}`); writeFileSync(p, body); put(p, `releases/${version}.${kind}`); }
say(`Release ${version} is signed`);
