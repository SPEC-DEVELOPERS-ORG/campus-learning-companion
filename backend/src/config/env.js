import 'dotenv/config';

const DEFAULT_AI_PROVIDER = 'mock';
const DEFAULT_AI_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const DEFAULT_AI_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const DEFAULT_AI_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 2147483647;

function readString(value, fallback = '') {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || fallback;
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_TIMEOUT_MS ? parsed : fallback;
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || '',
  mongodbUri: process.env.MONGODB_URI || '',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  dashboardUrl: process.env.DASHBOARD_URL || 'http://localhost:5174',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || '',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || '',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  cookieSecret: process.env.COOKIE_SECRET || '',
  aiProvider: readString(process.env.AI_PROVIDER).toLowerCase() || DEFAULT_AI_PROVIDER,
  aiModel: readString(process.env.AI_MODEL) || DEFAULT_AI_MODEL,
  aiBaseUrl: readString(process.env.AI_BASE_URL).replace(/\/+$/, '') || DEFAULT_AI_BASE_URL,
  aiApiKey: readString(process.env.AI_API_KEY),
  aiTimeoutMs: parsePositiveInteger(process.env.AI_TIMEOUT_MS, DEFAULT_AI_TIMEOUT_MS),
  aiMaxConcurrentRequests: parsePositiveInteger(process.env.AI_MAX_CONCURRENT_REQUESTS, 10),
};
