import { env } from '../config/env.js';

// Placeholder HTTP client for communicating with the centralized backend API.
export const apiClient = {
  baseUrl: env.apiBaseUrl,
};
