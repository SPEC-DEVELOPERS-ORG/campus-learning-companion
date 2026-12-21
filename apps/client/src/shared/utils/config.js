/**
 * Runtime configuration for the client.
 *
 * VITE_API_BASE_URL should point at the backend origin (e.g. https://api.example.com).
 * Leave it empty to use same-origin requests (recommended with the Vite dev proxy).
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

/** API versioned base path (per NEXORA API docs). */
export const API_V1_PATH = '/api/v1';
