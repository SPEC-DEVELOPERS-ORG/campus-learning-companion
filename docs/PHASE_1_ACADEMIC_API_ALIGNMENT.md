# Phase 1 — Academic Structure API Alignment (Decisions D1–D3)

This note records the approved Phase 1 API alignment for Module 2 (Academic Structure) and the remaining source-contract inconsistencies. It does not modify the locked source contracts.

## Implementation status

- The Academic router/controller/service/models, the shared response/status-code/role/scope/validation dependencies, and the Academic route mount in `backend/src/app.js` are implemented in the working tree. A selective PR update must include those Academic and shared dependency files while excluding the separate Request Center files and Request Center `app.js` import/mount.
- `backend/src/shared/middleware/auth.middleware.js` remains a Module 1 placeholder and does not populate `req.user`. Academic routes fail closed with `401 UNAUTHENTICATED` without authenticated user context. Live authenticated HTTP execution depends on Module 1 supplying `{ userId, role, universityId }`; route tests inject that test user context and do not claim live JWT authentication works.

## D1 — Own-university scope and university creation

- `GET /api/v1/universities` remains scoped to the authenticated caller's `universityId`.
- `POST /api/v1/universities` is deferred for ordinary Admin HTTP use and returns `403 FORBIDDEN` (`Cross-university administration is deferred for the MVP`).
- `createUniversity()` remains available internally for controlled seed/bootstrap provisioning.
- No Global Admin role or alternative provisioning mechanism was introduced.

**Documented contract conflict:** `docs/contract-regeneration/04-api-contract.md` describes `POST /api/v1/universities` as role **Admin** with **Global Admin** tenant scope. The current role model has only `student`, `moderator`, and `admin`, and `DEC-02 / 03 / 16` requires Admin accounts to carry a single `universityId` (one university in the MVP). The source contract's Global Admin description is therefore inconsistent with the current role model and the approved MVP decision.

## D2 — `PATCH /api/v1/universities/:id`

- `PATCH /api/v1/universities/:id` accepts only `name`, `requestExpiryDays`, and `isActive`.
- `emailDomain` and all other unsupported fields are rejected by strict Zod validation and the service allowlist.
- Academic HTTP routes run an Academic-specific guard after authentication and before shared `universityScopeMiddleware`. A client-supplied `universityId` in the request body or query is rejected with `400 VALIDATION_ERROR`; tenant scope continues to come exclusively from `req.user.universityId`.
- Both validation and service reject empty update payloads.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks `emailDomain` with `Immut: No` (mutable), while `docs/contract-regeneration/04-api-contract.md` excludes `emailDomain` from the PATCH request body. The source documents are not consistent; Phase 1 follows the API contract and keeps `emailDomain` immutable through PATCH.

## D3 — `PATCH /api/v1/curriculum/:id`

- `PATCH /api/v1/curriculum/:id` accepts only `academicYear` and `semester`.
- Strict Zod validation rejects `departmentId`, `courseId`, and all other unsupported fields. The Academic-specific guard rejects a client-supplied `universityId` in the request body or query with `400 VALIDATION_ERROR` before shared scope stripping runs.
- Department and Course PATCH schemas also use strict Zod objects to reject unsupported HTTP fields, while their service allowlists continue to reject `universityId`, derived/unknown fields, and empty direct-service payloads.
- The service allowlist applies the same restriction and rejects reassignment fields when called directly.
- Existing model indexes and curriculum-creation referential integrity checks (`departmentId` and `courseId` must belong to the caller's university) are preserved.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks curriculum fields including `departmentId`, `courseId`, `academicYear`, and `semester` with `Immut: No`, while `docs/contract-regeneration/04-api-contract.md` only permits `academicYear` and `semester` on PATCH. Phase 1 follows the API contract and rejects reassignment fields.

## Verification scope

Tests include unit tests using in-memory model doubles, real Mongoose model/middleware checks with stubbed collection methods, and Express HTTP route/middleware checks using simulated authenticated `req.user` context. No live MongoDB/Atlas integration tests were run, and live authenticated HTTP execution remains dependent on Module 1 authentication.

## Term consistency and concurrency

- `createTerm()` and `updateTerm()` use a Mongoose session transaction when switching `isCurrent` terms. The transaction runs through the existing Mongoose model/connection infrastructure; non-current-term operations do not start a session.
- Current-term insertion uses Mongoose's session-compatible array form (`Term.create([data], { session })`). Demotion updates both `isCurrent` and `__v` so stale updates against demoted terms fail with `409 TERM_CONCURRENT_UPDATE`.
- Multi-document transactions require a MongoDB replica-set or sharded-cluster deployment. The shared connection uses `mongoose.connect(env.mongodbUri)`, and Atlas transaction availability has not been verified. Coordination with the database connection owner is required before claiming transaction behavior in deployment.
- Transaction unsupported/topology errors map to `503 TRANSACTIONS_UNAVAILABLE`; transient transaction failures and write conflicts map to a controlled `409 TRANSACTION_CONFLICT` without claiming a stale-term-version conflict; an unknown transaction commit result maps to `503 TRANSACTION_COMMIT_UNKNOWN` and requires reconciling persisted state before any further attempt rather than replaying; recognized database failures map to a controlled `503 DATABASE_UNAVAILABLE` without exposing raw driver messages. Non-current term creation maps recognized database write failures to `503 TERM_CREATE_OUTCOME_UNKNOWN` and requires reconciling persisted terms before retrying because a direct insert may have persisted before the error reached the service. Date-range/cast validation failures map to `400 INVALID_DATE_RANGE`.
- Current-term writes run a readiness gate that awaits `Term.init()` and verifies the exact `{ universityId: 1, isCurrent: 1 }` unique partial index with `partialFilterExpression: { isCurrent: true }`; narrower compound keys or restrictive partial filters are rejected with `503 CURRENT_TERM_INDEX_NOT_READY`, and a successful check is cached only after initialization and verification complete.
- Term updates use optimistic concurrency on the document `__v` version alongside complete resulting date-range validation. Missing terms return `404 TERM_NOT_FOUND`; stale or concurrently modified terms return `409 TERM_CONCURRENT_UPDATE`. If a term disappears between lookup and conditional update, a session-scoped follow-up lookup returns `404 TERM_NOT_FOUND`. Non-boolean `isCurrent` values are rejected before any current-term demotion or promotion decision.
- Term HTTP request schemas accept only full ISO 8601 UTC date-time strings with a literal `Z` designator and transform valid strings to `Date` after validation. `null`, booleans, numbers, empty/malformed strings, date-only strings, and numeric offsets are rejected before range checks; partial updates may supply either date field individually while complete resulting ranges are validated at the service/model layers.
- Date-range validation is enforced at the service layer for complete resulting ranges and at the model layer through document validators plus `findOneAndUpdate` validation of partial plain or `$set` updates (using the same session when supplied). Partial date writes pin the observed counterpart dates in their write filters so the validated range and the write are atomic against concurrent direct date edits. Model middleware runs before Mongoose injects timestamp fields and rejects aggregation pipelines, empty/malformed/mixed structures, unknown/unsupported operators (including `$setOnInsert`), upserts, `$inc` on date fields, date changes through `updateOne`/`updateMany`, `replaceOne`/`findOneAndReplace` replacements, and `bulkWrite` operations; non-date metadata updates with `$set`/`$inc` remain supported for term demotion/version updates. These guards apply to Mongoose model operations only; direct collection/driver writes bypass Mongoose middleware.
- Unit and route tests exercise the in-memory service, the real Mongoose model create/hook middleware (with stubbed collection methods), Express middleware/route chains with simulated user context, and in-memory transaction doubles. Live MongoDB/Atlas execution of transactions, indexes, and update/replacement operations remains pending and is not claimed by these tests.

## Remaining external dependencies and limits

- Module 1 `authMiddleware` must supply verified `req.user`; until it does, live authenticated Academic HTTP requests fail closed with `401 UNAUTHENTICATED` and are not claimed as working.
- Live MongoDB/Atlas replica-set transaction behavior, unique-index enforcement, and seed/bootstrap execution are unverified; `backend/src/scripts/seed.js` remains a placeholder.
