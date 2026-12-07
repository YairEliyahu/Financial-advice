import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export interface EncryptedIdNumber {
  iv: string;
  ciphertext: string;
  authTag: string;
}

export function idEncryptionKey(): Buffer {
  const raw = process.env.ID_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error('ID_ENCRYPTION_KEY is required');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('ID_ENCRYPTION_KEY must decode to 32 bytes');
  }
  return key;
}

export function encryptIdNumber(plain: string, key = idEncryptionKey()): EncryptedIdNumber {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptIdNumber(payload: EncryptedIdNumber, key = idEncryptionKey()): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function idNumberDigits(plain: string): string {
  return plain.replace(/\D/g, '');
}

/** Marker written on the template example row. Import skips that row and does not treat it as data. */
export const EXAMPLE_ID_TOKEN = 'דוגמה';

export type IsraeliIdProblem = 'empty' | 'example' | 'format' | 'checksum';

function israeliChecksum(padded: string): boolean {
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    let product = Number(padded[index]) * ((index % 2) + 1);
    if (product > 9) product = Math.floor(product / 10) + (product % 10);
    sum += product;
  }
  return sum % 10 === 0;
}

/** Null when the value is empty, the example marker, or not a valid Israeli ID. */
export function canonicalIsraeliId(raw: string): string | null {
  if (israeliIdProblem(raw) != null) return null;
  return raw.trim().replace(/[\s-]/g, '').padStart(9, '0');
}

export function israeliIdProblem(raw: string): IsraeliIdProblem | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'empty';
  if (trimmed === EXAMPLE_ID_TOKEN) return 'example';
  const digits = trimmed.replace(/[\s-]/g, '');
  if (!/^\d{1,9}$/.test(digits)) return 'format';
  if (!israeliChecksum(digits.padStart(9, '0'))) return 'checksum';
  return null;
}

/** Blind index for exact ID search. The SQL path compares this digest and does not decrypt. */
export function idNumberBlindIndex(plain: string, key = idEncryptionKey()): string | null {
  const digits = idNumberDigits(plain.trim());
  if (digits.length < 5) return null;
  return createHmac('sha256', key).update(digits).digest('hex');
}

export function maskIdNumber(plain: string): string {
  const digits = plain.replace(/\D/g, '');
  const tail = digits.slice(-4);
  return tail.length > 0 ? `•••${tail}` : '••••';
}
