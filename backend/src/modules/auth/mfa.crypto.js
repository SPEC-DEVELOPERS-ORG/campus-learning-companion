import crypto from 'crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function encryptionKey() {
  const material = env.mfaEncryptionKey || env.csrfSecret || env.jwtAccessSecret;
  if (!material) {
    throw new AppError(
      'MFA encryption is not configured',
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      'MFA_CONFIGURATION_ERROR'
    );
  }

  return crypto.createHash('sha256').update(material).digest();
}

export function encryptMfaSecret(secret) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join('.');
}

export function decryptMfaSecret(payload) {
  if (typeof payload !== 'string') {
    throw new AppError(
      'MFA secret is invalid',
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      'MFA_CONFIGURATION_ERROR'
    );
  }

  const [ivPart, tagPart, encryptedPart] = payload.split('.');
  if (!ivPart || !tagPart || !encryptedPart) {
    throw new AppError(
      'MFA secret is invalid',
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      'MFA_CONFIGURATION_ERROR'
    );
  }

  try {
    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      encryptionKey(),
      Buffer.from(ivPart, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedPart, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    throw new AppError(
      'MFA secret could not be decrypted',
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      'MFA_CONFIGURATION_ERROR'
    );
  }
}
