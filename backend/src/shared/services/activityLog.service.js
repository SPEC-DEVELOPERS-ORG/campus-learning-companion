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

const DIAGNOSTIC_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const DIAGNOSTIC_UNIVERSITY_ID_PATTERN = /^[a-f0-9]{24}$/i;

export function sanitizeDiagnosticRequestId(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100 || !DIAGNOSTIC_REQUEST_ID_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function sanitizeDiagnosticUniversityId(value) {
  if (value === null || value === undefined) {
    return null;
  }
  let text;
  try {
    text = String(value);
  } catch {
    return null;
  }
  return DIAGNOSTIC_UNIVERSITY_ID_PATTERN.test(text) ? text : null;
}

const TRUSTED_ACTIVITY_ACTIONS = new Set(Object.values(ACTIVITY_ACTIONS));

function trustedDiagnosticAction(action) {
  return typeof action === 'string' && TRUSTED_ACTIVITY_ACTIONS.has(action) ? action : null;
}

export async function recordActivity({
  universityId,
  actorUserId,
  action,
  targetType,
  targetId,
  reason,
  context = {},
}) {
  if (!universityId || !actorUserId || !action) {
    return null;
  }

  const entry = {
    universityId,
    actorUserId,
    action,
    requestId: boundedString(context.requestId, 100),
  };
  if (targetType) {
    entry.targetType = targetType;
  }
  if (targetId) {
    entry.targetId = targetId;
  }
  if (reason) {
    entry.reason = boundedString(reason, 500);
  }

  try {
    return await ActivityLog.create(entry);
  } catch {
    logger.error('Failed to record activity log', {
      event: 'ACTIVITY_LOG_PERSISTENCE_FAILED',
      action: trustedDiagnosticAction(action),
    });
    return null;
  }
}

export function recordActivityBestEffort(params) {
  const action = trustedDiagnosticAction(params?.action);
  const logScheduleFailure = () => {
    logger.error('Failed to schedule activity log', {
      event: 'ACTIVITY_LOG_SCHEDULE_FAILED',
      action,
    });
  };

  try {
    const pending = recordActivity(params);
    if (pending && typeof pending.catch === 'function') {
      pending.catch(logScheduleFailure);
    }
  } catch {
    logScheduleFailure();
  }
}
