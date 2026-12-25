import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NAMES = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_EC2_METADATA_SERVICE_ENDPOINT']; const kept = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
beforeEach(() => { for (const n of NAMES) delete process.env[n]; vi.resetModules(); }); afterEach(() => { vi.useRealTimers(); for (const n of NAMES) if (kept[n] === undefined) delete process.env[n]; else process.env[n] = kept[n]; });
const load = async () => (await import('../src/core/aws.js')).signAws;

describe('requests to the cloud', () => {
  it('are signed as in the example of the AWS documentation', async () => {
    process.env.AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE'; process.env.AWS_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'; vi.useFakeTimers({ toFake: ['Date'], now: new Date('2013-05-24T00:00:00Z') });
    const h = await (await load())({ service: 's3', region: 'us-east-1', method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', body: '', headers: { range: 'bytes=0-9' } }); expect(h.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
  it('a worker takes the role of its machine, asks with a token and once', async () => {
    const seen: string[] = []; const s: Server = createServer((q, r) => {
      seen.push(`${q.method} ${q.url}`); const token = q.headers['x-aws-ec2-metadata-token'];
      if (q.url === '/latest/api/token') return void (q.method === 'PUT' && q.headers['x-aws-ec2-metadata-token-ttl-seconds'] ? r.end('t-1') : r.writeHead(400).end());
      if (token !== 't-1') return void r.writeHead(401).end(); if (q.url === '/latest/meta-data/iam/security-credentials/') return void r.end('agentut-own-7d3c1f0e\n');
      r.end(JSON.stringify({ AccessKeyId: 'ASIAMACHINE', SecretAccessKey: 'secret', Token: 'session', Expiration: new Date(Date.now() + 3_600_000).toISOString() }));
    }); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); process.env.AWS_EC2_METADATA_SERVICE_ENDPOINT = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    const sign = await load(); const ask = () => sign({ service: 'kms', region: 'eu-central-1', method: 'POST', url: 'https://kms.eu-central-1.amazonaws.com/', body: '{}' }); const h = await ask(); expect(h['x-amz-security-token']).toBe('session'); expect(h.authorization).toContain('Credential=ASIAMACHINE/'); await ask();
    expect(seen).toEqual(['PUT /latest/api/token', 'GET /latest/meta-data/iam/security-credentials/', 'GET /latest/meta-data/iam/security-credentials/agentut-own-7d3c1f0e']); s.close();
  });
  it('without a role nothing is sent', async () => { process.env.AWS_EC2_METADATA_SERVICE_ENDPOINT = 'http://127.0.0.1:1'; await expect((await load())({ service: 'kms', region: 'us-east-1', method: 'POST', url: 'https://kms.us-east-1.amazonaws.com/', body: '{}' })).rejects.toThrow('No AWS credentials'); });
});
