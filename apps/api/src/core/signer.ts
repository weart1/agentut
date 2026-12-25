import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { kms } from './aws.js';
import { verifyEd25519 } from './crypto.js';

export interface Signer { sign(data: string): Promise<string>; verify(data: string, sig: string): boolean; /** Made with the key that works now, not with a previous one. */ fresh(data: string, sig: string): boolean; publicKey: string; /** Public keys whose signatures count now, the one in work first. */ accepted: string[] }
/**
 * Signs versions of agents. In the cloud the key is an address of KMS (arn:aws:kms:…): it never leaves the hardware module,
 * and only a process with the right role can use it. Another host gives a private key as PEM in base64.
 * Without a key the development one is used: it is the same in every process, and production refuses to start with it.
 * `previous` are public keys whose signatures still count while a change of keys goes on.
 */
export async function signer(key: string | undefined, name: string, previous = ''): Promise<Signer> {
  const old = previous.split(',').map((x) => x.trim()).filter(Boolean); const checks = (publicKey: string) => ({ publicKey, accepted: [publicKey, ...old], fresh: (d: string, s: string) => verifyEd25519(publicKey, d, s), verify: (d: string, s: string) => [publicKey, ...old].some((k) => verifyEd25519(k, d, s)) });
  if (key?.startsWith('arn:')) {
    const { PublicKey } = await kms(key, 'GetPublicKey', { KeyId: key });
    return { ...checks(PublicKey), sign: async (d) => (await kms(key, 'Sign', { KeyId: key, Message: Buffer.from(d).toString('base64'), MessageType: 'RAW', SigningAlgorithm: 'ED25519_SHA_512' })).Signature };
  }
  const own: KeyObject = key ? createPrivateKey(Buffer.from(key, 'base64').toString('utf8')) : createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), createHash('sha256').update(`agentut development key: ${name}`).digest()]), format: 'der', type: 'pkcs8' });
  return { ...checks(createPublicKey(own).export({ type: 'spki', format: 'der' }).toString('base64')), sign: async (d) => sign(null, Buffer.from(d), own).toString('base64') };
}
