/**
 * Server implementation of the Platform port: password hashing with scrypt,
 * random tokens, SHA-256 and the system clock.
 */
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Platform } from '@/core/ports';

/**
 * scrypt cost parameters (N = 2^16, r = 8, p = 2: about 64 MB per hash), one of
 * the configurations OWASP lists for password storage. The parameters are
 * stored with each hash, so they can be raised later without a reset.
 */
const COST = { N: 2 ** 16, r: 8, p: 2 };
const KEY_BYTES = 32;

function derive(password: string, salt: Buffer, cost: typeof COST, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      length,
      { N: cost.N, r: cost.r, p: cost.p, maxmem: 256 * cost.N * cost.r },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST, KEY_BYTES);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const cost = { N: Number(n), r: Number(r), p: Number(p) };
  if (![cost.N, cost.r, cost.p].every((v) => Number.isInteger(v) && v > 0) || cost.N > 2 ** 20) return false;
  const expected = Buffer.from(hash, 'base64');
  try {
    const actual = await derive(password, Buffer.from(salt, 'base64'), cost, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export const serverPlatform: Platform = {
  hashPassword,
  verifyPassword,
  randomToken: () => randomBytes(32).toString('base64url'),
  sha256: async (text) => createHash('sha256').update(text).digest('hex'),
  uuid: () => randomUUID(),
  now: () => new Date(),
};
