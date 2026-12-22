import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_STEP_SECONDS = 30;
const DEFAULT_DIGITS = 6;

export function generateTotpSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }

    value &= (1 << bits) - 1;
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(secret) {
  const normalized = String(secret)
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/=+$/g, '');

  if (!normalized) {
    throw new Error('MFA secret is empty');
  }

  let bits = 0;
  let value = 0;
  const output = [];

  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error('MFA secret is not valid base32');
    }

    value = (value << 5) | index;
    bits += 5;

    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }

    value &= (1 << bits) - 1;
  }

  return Buffer.from(output);
}

function hotp(secretBuffer, counter, digits = DEFAULT_DIGITS) {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const digest = crypto
    .createHmac('sha1', secretBuffer)
    .update(counterBuffer)
    .digest();

  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function generateTotp(
  secret,
  { time = Date.now(), step = DEFAULT_STEP_SECONDS, digits = DEFAULT_DIGITS } = {}
) {
  const counter = Math.floor(time / 1000 / step);
  return hotp(base32Decode(secret), counter, digits);
}

export function verifyTotp(
  secret,
  token,
  { time = Date.now(), window = 1, step = DEFAULT_STEP_SECONDS, digits = DEFAULT_DIGITS } = {}
) {
  const candidate = String(token || '').trim();
  if (!new RegExp(`^\\d{${digits}}$`).test(candidate)) {
    return null;
  }

  const secretBuffer = base32Decode(secret);
  const counter = Math.floor(time / 1000 / step);
  const expectedBuffer = Buffer.from(candidate);

  for (let offset = -window; offset <= window; offset += 1) {
    const candidateCounter = counter + offset;
    if (candidateCounter < 0) {
      continue;
    }

    const expected = Buffer.from(hotp(secretBuffer, candidateCounter, digits));
    if (
      expected.length === expectedBuffer.length &&
      crypto.timingSafeEqual(expected, expectedBuffer)
    ) {
      return candidateCounter;
    }
  }

  return null;
}

export function buildOtpauthUrl({ secret, accountName, issuer }) {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(DEFAULT_DIGITS),
    period: String(DEFAULT_STEP_SECONDS),
  });

  return `otpauth://totp/${label}?${params.toString()}`;
}

export function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(10).toString('hex').toUpperCase();
    return raw.match(/.{5}/g).join('-');
  });
}

export function normalizeRecoveryCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(code) {
  return crypto
    .createHash('sha256')
    .update(normalizeRecoveryCode(code))
    .digest('hex');
}
