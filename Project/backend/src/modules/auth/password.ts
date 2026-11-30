import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('base64');
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  const algorithm = parts[0];
  const salt = parts[1];
  const hash = parts[2];
  if (algorithm !== 'scrypt' || !salt || !hash) {
    return false;
  }
  const actual = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  const expected = Buffer.from(hash, 'base64');
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function normalizePhone(phone: string): string {
  let digits = phone.trim().replace(/[\s()-]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (digits.startsWith('00972')) digits = digits.slice(2);
  if (digits.startsWith('972')) {
    const national = digits.slice(3);
    return national.startsWith('0') ? national : `0${national}`;
  }
  if (/^5\d{8}$/.test(digits)) return `0${digits}`;
  return digits;
}
