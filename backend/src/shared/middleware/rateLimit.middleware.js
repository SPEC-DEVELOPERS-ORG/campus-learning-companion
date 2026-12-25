/**
 * Rate limiting middleware for authentication endpoints.
 * 
 * Uses express-rate-limit with IP-based tracking.
 * Configurable per-endpoint limits to prevent abuse while allowing normal usage.
 * 
 * Configuration:
 * - Limits are configurable via environment variables
 * - In test mode (NODE_ENV=test), uses email from request body as key for isolation
 * - Behind proxy: Does not blindly trust forwarded headers (requires explicit app.set('trust proxy'))
 * - Store: Default memory store (suitable for single-instance deployment)
 * - Standard headers: Includes RateLimit-* headers for clients
 * 
 * Environment Variables:
 * - NODE_ENV: Set to 'test' for test-specific behavior
 * - RATE_LIMIT_LOGIN_MAX: Max login attempts (default: 5)
 * - RATE_LIMIT_LOGIN_WINDOW_MIN: Login window in minutes (default: 15)
 * - RATE_LIMIT_REGISTER_MAX: Max registration attempts (default: 5)
 * - RATE_LIMIT_REGISTER_WINDOW_MIN: Registration window in minutes (default: 60)
 * - RATE_LIMIT_REFRESH_MAX: Max refresh attempts (default: 10)
 * - RATE_LIMIT_REFRESH_WINDOW_MIN: Refresh window in minutes (default: 15)
 * - RATE_LIMIT_VERIFY_MAX: Max verification attempts (default: 5)
 * - RATE_LIMIT_VERIFY_WINDOW_MIN: Verification window in minutes (default: 15)
 * - RATE_LIMIT_FORGOT_MAX: Max forgot password attempts (default: 5)
 * - RATE_LIMIT_FORGOT_WINDOW_MIN: Forgot password window in minutes (default: 60)
 * - RATE_LIMIT_RESET_MAX: Max reset password attempts (default: 5)
 * - RATE_LIMIT_RESET_WINDOW_MIN: Reset password window in minutes (default: 60)
 */

import rateLimit from 'express-rate-limit';

// Check if running in test mode
const isTestMode = process.env.NODE_ENV === 'test';

/**
 * Custom key generator for test mode.
 * Uses email from request body to isolate tests instead of IP.
 * Falls back to IP if email not present.
 */
function testKeyGenerator(req) {
  if (isTestMode && req.body && req.body.email) {
    return `test-${req.body.email}`;
  }
  return req.ip;
}

/**
 * Get rate limit configuration from environment with defaults.
 */
function getRateLimitConfig(configKey, defaultMax, defaultWindowMinutes) {
  const max = parseInt(process.env[`RATE_LIMIT_${configKey}_MAX`]) || defaultMax;
  const windowMinutes = parseInt(process.env[`RATE_LIMIT_${configKey}_WINDOW_MIN`]) || defaultWindowMinutes;
  return {
    max,
    windowMs: windowMinutes * 60 * 1000,
  };
}

/**
 * Rate limiter for login attempts.
 * Stricter limit to prevent credential stuffing attacks.
 */
export const loginRateLimiter = rateLimit({
  ...getRateLimitConfig('LOGIN', 5, 15),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? testKeyGenerator : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many login attempts. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for registration.
 * Prevents mass account creation.
 */
export const registerRateLimiter = rateLimit({
  ...getRateLimitConfig('REGISTER', 5, 60),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? testKeyGenerator : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many registration attempts. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for token refresh.
 * More lenient than login since it's needed for normal session maintenance.
 */
export const refreshRateLimiter = rateLimit({
  ...getRateLimitConfig('REFRESH', 10, 15),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? (req) => {
    if (req.cookies && req.cookies.refreshToken) {
      return `test-refresh-${req.cookies.refreshToken}`;
    }
    return req.ip;
  } : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many token refresh attempts. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for email verification.
 * Prevents verification token brute-forcing.
 */
export const verifyEmailRateLimiter = rateLimit({
  ...getRateLimitConfig('VERIFY', 5, 15),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? (req) => {
    if (req.body && req.body.token) {
      return `test-verify-${req.body.token}`;
    }
    return req.ip;
  } : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many verification attempts. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for resending verification email.
 * Prevents email spam and abuse.
 * 5 requests per hour per IP/email.
 */
export const resendVerificationRateLimiter = rateLimit({
  ...getRateLimitConfig('RESEND_VERIFICATION', 5, 60),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? testKeyGenerator : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many verification email requests. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for forgot password.
 * Prevents email enumeration and spam.
 */
export const forgotPasswordRateLimiter = rateLimit({
  ...getRateLimitConfig('FORGOT', 5, 60),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? testKeyGenerator : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many password reset requests. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for password reset.
 * Prevents reset token brute-forcing.
 */
export const resetPasswordRateLimiter = rateLimit({
  ...getRateLimitConfig('RESET', 5, 60),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? (req) => {
    if (req.body && req.body.token) {
      return `test-reset-${req.body.token}`;
    }
    return req.ip;
  } : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many password reset attempts. Please try again later.',
      },
    });
  },
});

/**
 * Rate limiter for email checking.
 * Prevents user enumeration attacks by limiting /check-email endpoint.
 * 10 requests per 15 minutes per IP/email.
 */
export const checkEmailRateLimiter = rateLimit({
  ...getRateLimitConfig('CHECK_EMAIL', 10, 15),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode ? testKeyGenerator : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many email check requests. Please try again later.',
      },
    });
  },
});

export const mfaVerifyRateLimiter = rateLimit({
  ...getRateLimitConfig('MFA_VERIFY', 5, 15),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: isTestMode
    ? (req) => {
        if (req.body && req.body.mfaToken) {
          return `test-mfa-${req.body.mfaToken}`;
        }
        return req.ip;
      }
    : undefined,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many MFA verification attempts. Please try again later.',
      },
    });
  },
});
