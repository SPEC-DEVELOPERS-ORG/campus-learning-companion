# AI Assistant V1.0 Scope

Status: planned V1.0 scope. Acceptance criteria describe target behavior for later prompts; they are not implemented by this documentation stage.

## Included features

- Student-facing AI Assistant page in the existing student frontend.
- Message display, question input, send button, loading state, error state, and empty-input validation.
- Temporary in-memory session messages (cleared on refresh; no persistence).
- Responsive mobile-first layout.
- Minimal navigation entry in the existing `MainLayout`.
- Backend REST endpoint: `POST /api/v1/ai/ask`.
- Backend streaming endpoint: `POST /api/v1/ai/ask/stream`.
- JSON and SSE request/response contracts described in [api-contract.md](./api-contract.md).
- Provider-independent AI service.
- Deterministic mock provider for local development and automated tests.
- NVIDIA-hosted Nemotron provider behind the same abstraction.
- Secure server-side environment configuration using the existing `env.js` pattern.
- Request validation with existing Zod dependency.
- Provider timeout and safe error handling.
- Automated backend tests using Node.js built-in test tooling.
- Complete frontend/backend integration through the existing shared `apiClient`.

## Explicitly excluded from V1.0

- Library RAG and academic-resource retrieval.
- Document extraction, chunking, embeddings, and vector databases.
- Backend conversation-history persistence and MongoDB collections for AI.
- New authentication system or invented user identity.
- University isolation enforcement.
- Daily question limits and monthly AI spending limits.
- Production deployment.
- Dashboard AI features.

Existing placeholder files `aiUsage.model.js` and `vector.adapter.js` remain untouched in V1.0.

## Development-only limitation

On the current `staging` base, authentication, role, university-scope, validation, and rate-limit middleware are no-op placeholders. Therefore:

- The AI endpoint is development-only and is not authenticated.
- Placeholder authentication middleware must not be mounted as if it provided security.
- AI requests must be rejected in production until real authentication is integrated.
- The endpoint must not be publicly deployed or presented as production-ready.
- Credentials remain backend-only; prompts and provider responses are not logged in full.

## Acceptance criteria

### Backend

- [ ] `POST /api/v1/ai/ask` is mounted under `/api/v1/ai` in `backend/src/app.js`.
- [ ] Valid question returns HTTP 200 with `{ success: true, data: { answer } }`.
- [ ] Missing, non-string, empty, whitespace-only, and over-4,000-character questions return HTTP 400 with code `VALIDATION_ERROR` and the documented message.
- [ ] Question is trimmed before validation and provider invocation.
- [ ] `AI_PROVIDER=mock` returns a deterministic, clearly simulated answer without network or API key.
- [ ] `AI_PROVIDER=nvidia` uses server-side configuration, native `fetch`, `AbortController` timeout, and defensive response parsing; it never silently falls back to mock.
- [ ] Provider failures return HTTP 502 with code `AI_PROVIDER_ERROR` and no provider/internal details.
- [ ] Production requests are rejected with HTTP 503 code `AI_UNAVAILABLE` until real authentication exists.
- [ ] No prompt content, answer content, API key, or raw provider response is logged.
- [ ] Automated backend tests cover validation, mock provider, NVIDIA adapter with mocked fetch, and response envelopes.

### Frontend

- [ ] `/ai` route is registered under the existing `MainLayout`; existing routes remain intact.
- [ ] A minimal navigation link reaches the AI Assistant page.
- [ ] Page provides question input, send action, message history, loading indicator, error display, and empty-input handling.
- [ ] Requests go through the shared `frontend/src/services/apiClient.js` to the backend API base URL.
- [ ] No direct NVIDIA calls or credentials exist in frontend code.
- [ ] Messages remain in memory only and disappear on refresh.
- [ ] Layout works on mobile-width screens using existing lightweight CSS conventions.
- [ ] Frontend build succeeds when Node/npm are available.

### Documentation and dependencies

- [ ] Architecture, contract, scope, roadmap, and decisions remain consistent with implementation.
- [ ] No new runtime dependencies are added without documented justification and approval.
- [ ] No unrelated modules, dashboard files, lockfiles, or shared middleware are modified.
