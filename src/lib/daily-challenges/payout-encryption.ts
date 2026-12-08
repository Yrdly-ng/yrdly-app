import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const KEY_ENV = 'DAILY_CHALLENGE_PAYOUT_ENCRYPTION_KEY';

function getKey(): Buffer {
  const encoded = process.env[KEY_ENV];
  if (!encoded) throw new Error('Daily Challenge payout encryption is not configured');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('Daily Challenge payout encryption key must be 32 bytes');
  return key;
}

// Keyed fingerprint binds a telecom reward to the exact verified number the winner confirmed.
export function fingerprintPhone(phone: string): string {
  return createHmac('sha256', getKey()).update(phone.trim()).digest('hex');
}

export function encryptPayoutPayload(value: Record<string, string>): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function decryptPayoutPayload(payload: string): Record<string, string> {
  const [version, ivText, tagText, encryptedText] = payload.split('.');
  if (version !== 'v1' || !ivText || !tagText || !encryptedText) throw new Error('Invalid encrypted payout payload');
  const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  const clear = Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64url')), decipher.final()]);
  const parsed: unknown = JSON.parse(clear.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid payout payload');
  return parsed as Record<string, string>;
}
