export const env = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1',
  // Frontend mock mode is dev-only and must be explicitly enabled.
  aiMockMode: import.meta.env.DEV === true && import.meta.env.VITE_AI_MOCK_MODE === 'true',
};
