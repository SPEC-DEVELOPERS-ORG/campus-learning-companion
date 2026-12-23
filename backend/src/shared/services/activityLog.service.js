import { ActivityLog } from '../models/activityLog.model.js';
import { logger } from '../utils/logger.js';

export const ACTIVITY_ACTIONS = Object.freeze({
  USER_REGISTERED: 'USER_REGISTERED',
  EMAIL_VERIFIED: 'EMAIL_VERIFIED',
  EMAIL_VERIFICATION_REQUESTED: 'EMAIL_VERIFICATION_REQUESTED',
  LOGIN_SUCCESS: 'LOGIN_SUCCESS',
  LOGIN_FAILED: 'LOGIN_FAILED',
  TOKEN_REFRESHED: 'TOKEN_REFRESHED',
  TOKEN_REUSE_DETECTED: 'TOKEN_REUSE_DETECTED',
  LOGOUT: 'LOGOUT',
  PASSWORD_RESET_REQUESTED: 'PASSWORD_RESET_REQUESTED',
  PASSWORD_RESET_COMPLETED: 'PASSWORD_RESET_COMPLETED',
  PASSWORD_CHANGED: 'PASSWORD_CHANGED',
  ACCOUNT_DELETION_REQUESTED: 'ACCOUNT_DELETION_REQUESTED',
  ACCOUNT_DELETION_REQUEST_CANCELLED: 'ACCOUNT_DELETION_REQUEST_CANCELLED',
  MFA_CHALLENGE_ISSUED: 'MFA_CHALLENGE_ISSUED',
  MFA_ENROLLMENT_STARTED: 'MFA_ENROLLMENT_STARTED',
  MFA_ENABLED: 'MFA_ENABLED',
  MFA_VERIFICATION_SUCCEEDED: 'MFA_VERIFICATION_SUCCEEDED',
  MFA_VERIFICATION_FAILED: 'MFA_VERIFICATION_FAILED',
  MFA_RECOVERY_CODE_USED: 'MFA_RECOVERY_CODE_USED',
  MFA_DISABLED: 'MFA_DISABLED',
  MFA_RECOVERY_CODES_REGENERATED: 'MFA_RECOVERY_CODES_REGENERATED',
});

export function getActivityContext(req) {
  return {
    ipAddress: req?.ip || req?.socket?.remoteAddress || null,
    userAgent: req?.get?.('user-agent') || null,
    requestId: req?.requestId || null,
  };
}

/**
 * Coerce an optional value to a string bounded by the schema limit.
 * Oversized request metadata must never invalidate the audit event.
 */
function boundedString(value, maxLength) {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value);
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

export async function recordActivity({
  universityId,
  actorId = null,
  action,
  entityType,
  entityId = null,
  metadata = {},
  context = {},
}) {
  if (!universityId || !action || !entityType) {
    return null;
  }

  try {
    return await ActivityLog.create({
      universityId,
      actorId: actorId || null,
      action,
      entityType,
      entityId: boundedString(entityId, 128),
      metadata,
      ipAddress: boundedString(context.ipAddress, 100),
      userAgent: boundedString(context.userAgent, 500),
      requestId: boundedString(context.requestId, 100),
    });
  } catch (error) {
    logger.error('Failed to record activity log', {
      action,
      entityType,
      error: error.message,
    });
    return null;
  }
}
