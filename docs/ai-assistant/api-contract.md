# AI Assistant API Contract (V1.0)

Endpoint:

```http
POST /api/v1/ai/ask
Content-Type: application/json
```

Base path follows the existing `/api/v1` backend convention. `POST /api/v1/ai/ask` remains the JSON endpoint. The assistant UI uses the shipped streaming endpoint `POST /api/v1/ai/ask/stream`.

## Request

```json
{
  "question": "Explain what a database is."
}
```

Validation rules:

- `question` must be present and must be a string.
- Leading and trailing whitespace is trimmed.
- The trimmed question must not be empty or whitespace-only.
- The trimmed question must be at most 4,000 characters.
- Validation is performed by the AI module using Zod. It does not depend on the shared `validate` middleware, which is a placeholder on `staging`.

## Successful response

HTTP `200 OK`:

```json
{
  "success": true,
  "data": {
    "answer": "A database is an organized collection of information..."
  }
}
```

`answer` is a non-empty string returned by the selected provider. This matches the existing `sendSuccess(res, { answer })` envelope.

## Error responses

All errors use the existing error envelope produced by `errorHandler`:

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Safe client-facing message."
  }
}
```

### Validation failure

HTTP `400 Bad Request`:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "A valid question is required."
  }
}
```

Missing, non-string, empty, whitespace-only, and over-length questions all return this validation error.

### AI provider failure

HTTP `502 Bad Gateway`:

```json
{
  "success": false,
  "error": {
    "code": "AI_PROVIDER_ERROR",
    "message": "The AI service could not generate an answer. Please try again."
  }
}
```

This covers provider timeouts, network failures, non-success provider status codes, malformed provider responses, invalid/empty provider output, and missing provider configuration. Internal provider details, URLs, response bodies, credentials, and stack traces are never included. The backend provider can be selected with `AI_PROVIDER=mock` or `AI_PROVIDER=nvidia` without changing this public request or response contract.

### Production development-only guard

While real authentication is not integrated, AI requests are rejected in production.

HTTP `503 Service Unavailable`:

```json
{
  "success": false,
  "error": {
    "code": "AI_UNAVAILABLE",
    "message": "The AI Assistant is not available in this environment."
  }
}
```

### Unexpected server error

HTTP `500 Internal Server Error`, handled by the existing `errorHandler` as:

```json
{
  "success": false,
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Internal server error"
  }
}
```

The AI module passes only safe operational messages to `AppError`. It must not forward provider error messages as client-facing errors.

## Streaming endpoint

```http
POST /api/v1/ai/ask/stream
Content-Type: application/json
Accept: text/event-stream
```

The request body is the same `{ "question": "..." }` payload and uses the same validation rules as `POST /api/v1/ai/ask`. The JSON endpoint is unchanged.

Validation failures and the production `503 AI_UNAVAILABLE` guard are returned as JSON **before** streaming starts, using the same error envelope as the JSON endpoint.

After HTTP `200`, the response is `text/event-stream` with these events:

- `start` — `{ "requestId": "<id>" }`
- `token` — `{ "text": "<chunk>" }`
- `done` — `{ "answer": "<full answer>" }`
- `error` — `{ "code": "AI_PROVIDER_ERROR" | "AI_UNAVAILABLE" | "...", "message": "Safe client-facing message." }`

If the provider fails after streaming has started, the server writes an SSE `error` event instead of switching back to a JSON error body. Clients should treat a stream that ends without `done` or `error` as interrupted.

## Status code summary

| Status | Code | Meaning |
|---|---|---|
| `200` | — | Answer returned successfully (`success: true`). |
| `400` | `VALIDATION_ERROR` | Request question failed validation. |
| `502` | `AI_PROVIDER_ERROR` | Approved provider failed or returned invalid output. |
| `503` | `AI_UNAVAILABLE` | AI endpoint rejected because it is development-only. |
| `500` | `INTERNAL_ERROR` | Unexpected server error. |

All responses may include the existing `x-request-id` header set by `requestIdMiddleware`.
