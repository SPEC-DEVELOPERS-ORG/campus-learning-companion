# Module 6 — AI Assistant Architecture (V1.0)

Status: design baseline for V1.0. No application code is implemented by this document.

## 1. Existing SPEC integration

Campus Learning Companion is an existing three-application monorepo:

- `backend/` — centralized Express + Mongoose API shared by frontend and dashboard.
- `frontend/` — React 19 + Vite student application.
- `dashboard/` — React admin application (not modified by Module 6).
- `docs/` — project documentation.

The AI Assistant extends existing locations:

```text
backend/src/modules/ai/
  ai.routes.js
  ai.controller.js
  ai.service.js
  ai.validation.js
  ai.adapter.js
  aiUsage.model.js       # untouched in V1.0
  vector.adapter.js      # untouched in V1.0

frontend/src/features/ai/
  api/
  components/
  hooks/
  pages/
```

Planned backend additions are limited to provider implementations and tests, for example:

```text
backend/src/modules/ai/providers/mock.provider.js
backend/src/modules/ai/providers/nvidia.provider.js
```

Existing backend integration files to extend in the backend stage:

- `backend/src/app.js` — mount `/api/v1/ai`.
- `backend/src/config/env.js` — load server-side AI configuration.
- `backend/.env.example` — document variable names only.

Existing frontend integration files to extend in the frontend stage:

- `frontend/src/routes/AppRoutes.jsx` — register the AI route under `MainLayout`.
- `frontend/src/layouts/MainLayout.jsx` — add a minimal navigation entry.
- `frontend/src/services/apiClient.js` — add the shared JSON request helper.
- `frontend/src/config/env.js` — only frontend-visible configuration.
- `frontend/src/styles/index.css` — minimal mobile-first styling.

No second backend, frontend, monorepo, router, layout, API client, or authentication system may be created.

## 2. Responsibilities

### Backend

| File | Responsibility |
|---|---|
| `ai.routes.js` | Registers `POST /api/v1/ai/ask` and applies route-level production guard. |
| `ai.controller.js` | Validates `req.body` with the AI Zod schema, invokes `aiService`, returns `sendSuccess(res, { answer })`, forwards errors to `errorHandler`. |
| `ai.service.js` | Coordinates provider selection and invocation. Contains no NVIDIA-specific HTTP details. Maps provider errors to safe `AppError` responses. |
| `ai.validation.js` | Zod schema for `{ question }`: string, trimmed, non-empty, max 4,000 characters. |
| `ai.adapter.js` | Defines the provider boundary and selects `mock` or `nvidia` from configuration. |
| `providers/mock.provider.js` | Deterministic, offline, key-free simulated answer. |
| `providers/nvidia.provider.js` | NVIDIA-hosted Nemotron adapter using native `fetch` and `AbortController`. |

Reused existing backend infrastructure:

- `AppError` (`shared/errors/AppError.js`).
- `sendSuccess` (`shared/utils/response.js`).
- `errorHandler` (`shared/errors/errorHandler.js`).
- `logger` (`shared/utils/logger.js`) with safe metadata only.
- Existing `zod`, `dotenv`, Express, and Node.js `fetch`/`AbortController`.

The shared `validate` middleware on `staging` is a no-op placeholder. The AI module validates directly with Zod instead of relying on it. Shared middleware and authentication files are not modified by Module 6.

### Frontend

| Path | Responsibility |
|---|---|
| `features/ai/pages/AiAssistantPage.jsx` | AI Assistant page, message list, input form, loading/error feedback. |
| `features/ai/components/` | Small presentational components such as message item and composer. |
| `features/ai/hooks/useAiAssistant.js` | Client-side conversation state and request lifecycle. |
| `features/ai/api/aiApi.js` | Calls `POST /ai/ask` through the shared `apiClient`. |

The page lives in temporary React state (in-memory only, no local storage or backend persistence). The frontend calls only the centralized backend API and never contacts NVIDIA directly.

### Backend environment configuration

Server-side AI configuration is loaded in `backend/src/config/env.js` and documented with safe placeholders in `backend/.env.example`:

- `AI_PROVIDER` defaults to `mock` and is trimmed/lowercased. Supported values are `mock` and `nvidia`; any unsupported value fails with a safe `502 AI_PROVIDER_ERROR` rather than falling back.
- `AI_MODEL` defaults to `nvidia/nemotron-3.5-lightning-30b-a3b` and is not used by the mock provider.
- `AI_BASE_URL` defaults to `https://integrate.api.nvidia.com/v1` and trailing slashes are removed.
- `AI_API_KEY` defaults to empty. The mock provider does not require it, and the NVIDIA provider reads it only server-side as a Bearer token.
- `AI_TIMEOUT_MS` defaults to `30000`. Values must be positive integers within Node's timer range; missing or invalid values fall back to the default.

### Selecting the NVIDIA provider

`mock` remains the default provider for offline development and automated tests. The NVIDIA provider is enabled explicitly in `backend/.env` (never committed):

```env
AI_PROVIDER=nvidia
AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
AI_BASE_URL=https://integrate.api.nvidia.com/v1
AI_API_KEY=
AI_TIMEOUT_MS=30000
```

Set `AI_API_KEY` to a key generated from the NVIDIA API Catalog at `https://build.nvidia.com` (for example through the model page's **Generate API Key** flow). Keep the key in `backend/.env` only; it must never appear in `frontend/.env`, a `VITE_` variable, browser code, logs, tests, or Git.

The NVIDIA provider sends `POST <AI_BASE_URL>/chat/completions` with `Authorization: Bearer <AI_API_KEY>`, `Content-Type: application/json`, and `Accept: application/json`. It builds `messages` via `buildNexoraMessages(question)`: first the Nexora system prompt (`NEXORA_SYSTEM_PROMPT`), then the validated question as a `user` message. JSON answers use `stream: false`. The streaming route uses the same provider with `stream: true` and forwards tokens through `POST /api/v1/ai/ask/stream`. Both paths set `max_tokens: 2048`, `temperature: 1`, and `top_p: 0.95`, apply `AI_TIMEOUT_MS` through `AbortController`, and reject empty provider output. They do not send `chat_template_kwargs`.

To return to mock mode, set `AI_PROVIDER=mock` or remove the override, then restart the backend. No API key or network access is required in mock mode.

Development and trial limitations:

- The AI endpoint remains available only when `NODE_ENV` is `development` or `test`; production requests still return `503 AI_UNAVAILABLE` until real authentication is integrated.
- **`NODE_ENV` alone does not provide network isolation.** `backend/src/server.js` currently calls `app.listen(env.port, ...)` without a host argument, which listens on all network interfaces (`0.0.0.0` / `::`). In local development on shared or untrusted networks, protect port `5000` with a host firewall or restrict binding to loopback (`127.0.0.1`) rather than assuming `NODE_ENV=development` limits access to your machine. Hosting environments such as Render still require binding to all interfaces in production.
- When `AI_PROVIDER=nvidia`, a missing `AI_API_KEY` fails safely before any network request and never falls back to `mock`.
- The NVIDIA API Catalog free/trial endpoint is intended for prototyping, testing, and evaluation, not production. NVIDIA's trial terms permit logging and use of content to improve its services, and prohibit sensitive or personal data. Do not send real student personal information, confidential campus documents, or other sensitive data to the trial endpoint. Production use requires a paid NVIDIA offering and institutional privacy review.

## 3. Provider abstraction

The provider contract is:

```text
generateAnswer({ question }) -> Promise<string>
```

The provider returns a validated, non-empty answer string. The service returns `{ answer }`; the controller formats the HTTP response.

Provider selection is explicit through `AI_PROVIDER`:

- `AI_PROVIDER=mock` — deterministic simulated answer, no network or API key.
- `AI_PROVIDER=nvidia` — real NVIDIA-hosted model using server-side credentials.

Rules:

- No silent fallback from `nvidia` to `mock`.
- Missing or invalid provider configuration fails with a safe server-side error.
- Invalid provider output (empty or non-string answer) is treated as a provider failure.
- No plugin framework, SDK wrapper, or unnecessary abstraction is introduced.

The NVIDIA model ID, endpoint, authentication header format, request shape, and response shape are verified against official NVIDIA documentation for V1.0: model `nvidia/nemotron-3.5-lightning-30b-a3b`, endpoint `POST https://integrate.api.nvidia.com/v1/chat/completions`, and Bearer token authentication.

## 4. Request lifecycle

1. Client sends `POST /api/v1/ai/ask` with `{ "question": "..." }`.
2. Route production guard rejects the request in production until real authentication is integrated.
3. Controller validates and trims the body with the AI Zod schema.
4. Controller calls `aiService.ask({ question })`.
5. Service resolves the configured provider through `ai.adapter`.
6. Provider (`mock` or `nvidia`) returns an answer string.
7. Service validates that the answer is a non-empty string.
8. Controller returns HTTP 200 with `sendSuccess(res, { answer })`.
9. Any validation, provider, or unexpected error is passed to the existing `errorHandler`, which produces the standard error envelope.

The AI service has no MongoDB dependency and writes no conversation or usage records in V1.0.

## 5. Security boundaries

- On `staging`, authentication, role, university-scope, validation, and rate-limit middleware are placeholders. Module 6 does not mount placeholder auth as if it were security.
- V1.0 is development-only. Requests are rejected in production until real authentication is integrated.
- No student identity is invented or stored.
- `AI_API_KEY` and all NVIDIA configuration exist only in backend environment variables. No credential uses a `VITE_` prefix or reaches browser code.
- Logs may include safe metadata such as request ID, provider name, model name, status, latency, and error category. They must not include credentials, complete prompts, complete answers, or raw provider responses.
- Provider failures are returned as a generic `AI_PROVIDER_ERROR`; internal URLs, response bodies, and stack traces are never returned to clients.
- The global error handler is not weakened or bypassed.

## 6. Frontend development configuration

The student frontend displays a clearly labeled `Demo Mode — Simulated Response` indicator when the development-only mock adapter is active. Mock mode is off by default and is only honored while Vite runs in development mode.

Enable frontend mock mode by creating `frontend/.env` (not committed) with:

```env
VITE_AI_MOCK_MODE=true
```

Disable it by setting `VITE_AI_MOCK_MODE=false` or removing the variable. Mock mode is ignored in production builds and never silently falls back from a failed real API request. The real API mode uses `VITE_API_BASE_URL` (default `http://localhost:5000/api/v1`) and calls `POST /api/v1/ai/ask` through the shared `frontend/src/services/apiClient.js`.
