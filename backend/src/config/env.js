import 'dotenv/config';

const MIN_SECRET_LENGTH = 32;

export function validateSigningSecrets({ jwtAccessSecret, jwtRefreshSecret }) {
  if (!jwtAccessSecret) {
    throw new Error('Configuration error: JWT_ACCESS_SECRET is required.');
  }
  if (!jwtRefreshSecret) {
    throw new Error('Configuration error: JWT_REFRESH_SECRET is required.');
  }
  if (jwtAccessSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `Configuration error: JWT_ACCESS_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`
    );
  }
  if (jwtRefreshSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `Configuration error: JWT_REFRESH_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`
    );
  }
  if (jwtAccessSecret === jwtRefreshSecret) {
    throw new Error(
      'Configuration error: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.'
    );
  }
}

export function validateSecuritySecrets({
  nodeEnv,
  jwtAccessSecret,
  jwtRefreshSecret,
  csrfSecret,
  mfaEncryptionKey,
  cookieSecret,
}) {
  validateSigningSecrets({ jwtAccessSecret, jwtRefreshSecret });

  if (nodeEnv !== 'production') {
    return;
  }

  const requiredSecrets = {
    CSRF_SECRET: csrfSecret,
    MFA_ENCRYPTION_KEY: mfaEncryptionKey,
  };

  for (const [name, value] of Object.entries(requiredSecrets)) {
    if (!value) {
      throw new Error(`Configuration error: ${name} is required in production.`);
    }
    if (value.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `Configuration error: ${name} must be at least ${MIN_SECRET_LENGTH} characters in production.`
      );
    }
  }

  const entries = [
    ['JWT_ACCESS_SECRET', jwtAccessSecret],
    ['JWT_REFRESH_SECRET', jwtRefreshSecret],
    ['CSRF_SECRET', csrfSecret],
    ['MFA_ENCRYPTION_KEY', mfaEncryptionKey],
  ];

  if (cookieSecret) {
    if (cookieSecret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `Configuration error: COOKIE_SECRET must be at least ${MIN_SECRET_LENGTH} characters when set.`
      );
    }
    entries.push(['COOKIE_SECRET', cookieSecret]);
  }

  const seen = new Map();
  for (const [name, value] of entries) {
    if (seen.has(value)) {
      throw new Error(
        `Configuration error: ${name} and ${seen.get(value)} must be different.`
      );
    }
    seen.set(value, name);
  }
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || '',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  dashboardUrl: process.env.DASHBOARD_URL || 'http://localhost:5174',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || '',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || '',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  cookieSecret: process.env.COOKIE_SECRET || '',
  csrfSecret:
    process.env.CSRF_SECRET ||
    process.env.COOKIE_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    '',
  mfaEncryptionKey:
    process.env.MFA_ENCRYPTION_KEY ||
    process.env.CSRF_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    '',
  mfaTokenExpiresIn: process.env.MFA_TOKEN_EXPIRES_IN || '5m',
  mfaIssuer: process.env.MFA_ISSUER || 'Campus Learning Companion',
  // Email configuration (Resend)
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'noreply@example.com',
  emailFromName: process.env.EMAIL_FROM_NAME || 'Campus Learning Companion',
  appUrl: process.env.APP_URL || 'http://localhost:5173',
};

validateSecuritySecrets(env);
