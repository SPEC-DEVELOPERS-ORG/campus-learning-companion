# AI Assistant Architecture Decisions

These decisions apply to Module 6 V1.0 on the existing `staging`-based repository. They are grounded in the Stage 0 audit.

## ADR-001 — Keep the JSON REST endpoint and add a separate SSE route

**Context:** Existing planning documentation (`docs/finalDoc.pdf`) specified a JSON request/response contract for V1.0. Streaming was later implemented on a separate route so existing JSON consumers stay compatible.

**Decision:** `POST /api/v1/ai/ask` remains the JSON endpoint with `{ success: true, data: { answer } }`. `POST /api/v1/ai/ask/stream` is the shipped SSE endpoint and emits `start`, `token`, `done`, and `error` events. Validation and production-guard failures stay JSON even on the streaming route; provider failures after HTTP 200 are SSE `error` events.

**Consequences:** JSON clients keep working. The student assistant uses the streaming route. Architecture, contract, scope, and roadmap documents describe both shipped transports.

## ADR-002 — Reuse existing shared infrastructure without relying on placeholder middleware

**Context:** The repository already provides `sendSuccess`, `AppError`, `errorHandler`, `logger`, Zod, Express, `env.js`, React Router, `MainLayout`, and a placeholder `apiClient`. On `staging`, shared `validate`, auth, role, university-scope, and rate-limit middleware are no-op placeholders. An implemented auth/validation branch exists but is not merged.

**Decision:** Reuse the existing response/error/logger utilities, Zod, routing, layout, and extend `apiClient` minimally. Implement AI validation directly in the AI module rather than relying on the placeholder `validate` middleware. Do not modify shared middleware or auth files.

**Consequences:** Module 6 stays self-contained and avoids merge conflicts with pending auth work. When shared validation/auth middleware is implemented and merged, the AI route can adopt it later without changing the API contract. No duplicate API client, router, or backend is created.

## ADR-003 — Defer authentication and keep V1.0 development-only

**Context:** Authentication is not implemented on `staging`, and Module 6 V1.0 excludes building an authentication system. Mounting placeholder auth middleware would imply protection that does not exist.

**Decision:** V1.0 does not mount placeholder authentication middleware and does not invent user identity. AI requests are rejected in production until real authentication is integrated. Credentials remain server-side; prompts and answers are not fully logged.

**Consequences:** The endpoint is usable only for local development and tests. Deploying it publicly in production is blocked by design. Integrating real auth later (planned V4.0) becomes a localized route/service change.

## ADR-004 — No conversation database in V1.0

**Context:** The product stores chat history only in the browser session. V1.0 excludes backend history persistence, usage limits, and MongoDB requirements for AI.

**Decision:** Keep conversation messages in React in-memory state. The AI endpoint does not read or write MongoDB and does not use existing placeholder models `aiUsage.model.js` or `vector.adapter.js`.

**Consequences:** No migrations, models, or database availability are required to test or run the AI endpoint. History disappears on refresh by design. Future usage tracking and retrieval can be added behind explicit service boundaries.

## ADR-005 — Separate mock and NVIDIA providers behind one contract

**Context:** Local development and automated tests must not require network access or credentials, while the product needs a real NVIDIA-hosted Nemotron integration. Provider details must not leak into controllers or the frontend.

**Decision:** Define `generateAnswer({ question }) -> Promise<string>` in `ai.adapter.js`. Implement `mock` and `nvidia` providers separately and select them with `AI_PROVIDER=mock|nvidia`. Never silently fall back from NVIDIA to mock. Use native Node.js `fetch` and `AbortController`; no provider SDK is required in V1.0.

**Consequences:** Tests can run deterministically with the mock provider. The NVIDIA endpoint, model ID, and authentication format were verified against official NVIDIA documentation in Stage 3A and implemented behind the provider contract in Stage 3B. Both the frontend and future BuildLab module can reuse the backend provider abstraction without duplicating vendor integrations.

## ADR-006 — Safe provider error mapping

**Context:** The existing `errorHandler` returns `err.message` to clients. Provider responses or internal errors could contain sensitive or confusing details.

**Decision:** AI validation errors use HTTP 400 `VALIDATION_ERROR`. Provider failures, timeouts, malformed output, and missing configuration map to HTTP 502 `AI_PROVIDER_ERROR` with a generic message. Only safe operational messages are passed through `AppError`.

**Consequences:** Clients get stable error codes and messages without provider internals. Debugging relies on safe structured server logs (request ID, provider, status/latency category) rather than exposing raw provider responses.
