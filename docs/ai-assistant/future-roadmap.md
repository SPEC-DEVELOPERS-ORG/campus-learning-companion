# AI Assistant Future Roadmap

All versions continue on the single permanent development branch `feature/ai-assistant`. Future items are documented extension points only; they are not implemented in V1.0.

## V1.0 — Basic complete AI Assistant

- Student chat interface with in-memory session messages.
- JSON `POST /api/v1/ai/ask`.
- SSE `POST /api/v1/ai/ask/stream` used by the student assistant.
- Provider abstraction with mock and NVIDIA Nemotron providers.
- Validation, timeout, provider error handling, automated backend tests.
- Development-only boundary until authentication exists.

## V1.1 — Reliability and observability

- Structured safe logging/metrics for provider latency, failure category, timeout rate, and request volume.
- Timeout tuning and provider error classification.
- Configuration validation improvements.
- Optional retry/backoff policy if justified by observed failures.
- Keep the V1 JSON API contract unchanged.

## V2.0 — SSE streaming (shipped)

- Streaming is implemented on `POST /api/v1/ai/ask/stream` with SSE events (`start`, `token`, `done`, `error`).
- The V1 JSON endpoint and response format remain unchanged.
- Request validation, provider selection, error mapping, and security rules are shared with the JSON route.
- Remaining work is production authentication, usage limits, and Library-grounded retrieval rather than adding the stream transport itself.

## V3.0 — Library integration and RAG

- Use the existing `vector.adapter.js` boundary and Library eligibility rules (approved, published, same-university resources).
- Extend the AI service input to accept optional retrieved context and source metadata.
- Return citations/resources through an additive response shape that keeps `data.answer` compatible.
- Do not add vector or ingestion code until Library integration is in scope.

## V4.0 — Authentication, university isolation, usage management

- Integrate with the real authentication module (implemented on an unmerged branch at the time of the Stage 0 audit) rather than placeholder middleware.
- Attach trusted user identity from the authenticated token context.
- Enforce university isolation for retrieval and usage.
- Implement daily question and monthly spending limits via the existing `aiUsage.model.js` boundary and `AI_DAILY_LIMIT` / `AI_MONTHLY_BUDGET` configuration.
- Remove the development-only production rejection once authentication and limits are in place.

## V5.0 — Production readiness and deployment

- Production environment/secret management, monitoring, alerting, and operational runbooks.
- Rate limiting enabled and verified.
- Deployment with the centralized backend and existing frontend.
- Security review and production smoke tests.

## Extension strategy and reuse

- **Provider abstraction:** The `generateAnswer({ question })` contract remains the core text-generation interface. Streaming is already exposed as an additional provider/factory method and does not expose vendor specifics to controllers or other modules.
- **BuildLab reuse:** BuildLab can later import the same AI provider adapter/factory instead of implementing a second NVIDIA integration. No BuildLab code is changed in V1.0.
- **Library reuse:** Library maintains retrieval and eligibility; AI consumes context through the service boundary. Provider code never queries the Library database directly.
- **Frontend compatibility:** The shared `apiClient` already includes a streaming helper alongside the JSON request helper. No second API client is needed.
- **Backward compatibility:** Do not silently change the V1 `POST /api/v1/ai/ask` JSON response to SSE. Keep V1 consumers working through versioning, a separate route, or explicit documented negotiation.
