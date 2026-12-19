# Phase 1 — Academic Structure API Alignment (Decisions D1–D3)

This note records the approved Phase 1 API alignment for Module 2 (Academic Structure) and the remaining source-contract inconsistencies. It does not modify the locked source contracts.

## D1 — Own-university scope and university creation

- `GET /api/v1/universities` remains scoped to the authenticated caller's `universityId`.
- `POST /api/v1/universities` is deferred for ordinary Admin HTTP use and returns `403 FORBIDDEN` (`Cross-university administration is deferred for the MVP`).
- `createUniversity()` remains available internally for controlled seed/bootstrap provisioning.
- No Global Admin role or alternative provisioning mechanism was introduced.

**Documented contract conflict:** `docs/contract-regeneration/04-api-contract.md` describes `POST /api/v1/universities` as role **Admin** with **Global Admin** tenant scope. The current role model has only `student`, `moderator`, and `admin`, and `DEC-02 / 03 / 16` requires Admin accounts to carry a single `universityId` (one university in the MVP). The source contract's Global Admin description is therefore inconsistent with the current role model and the approved MVP decision.

## D2 — `PATCH /api/v1/universities/:id`

- `PATCH /api/v1/universities/:id` accepts only `name`, `requestExpiryDays`, and `isActive`.
- `emailDomain` and all other unsupported fields are rejected by strict Zod validation and by the service allowlist.
- Shared `universityScopeMiddleware` strips any client-supplied `universityId` from the request body and query before route validation. A `universityId` supplied to PATCH is therefore ignored rather than returned as a validation error; the service allowlist still rejects `universityId` if it is passed directly.
- Both validation and service reject empty update payloads.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks `emailDomain` with `Immut: No` (mutable), while `docs/contract-regeneration/04-api-contract.md` excludes `emailDomain` from the PATCH request body. The source documents are not consistent; Phase 1 follows the API contract and keeps `emailDomain` immutable through PATCH.

## D3 — `PATCH /api/v1/curriculum/:id`

- `PATCH /api/v1/curriculum/:id` accepts only `academicYear` and `semester`.
- Strict validation rejects `departmentId`, `courseId`, and all other unsupported fields. Shared `universityScopeMiddleware` strips client-supplied `universityId` before validation, so HTTP PATCH ignores that field rather than returning a validation error; the service allowlist rejects it when called directly.
- The service allowlist applies the same restriction and rejects reassignment fields when called directly.
- Existing model indexes and curriculum-creation referential integrity checks (`departmentId` and `courseId` must belong to the caller's university) are preserved.

**Known cross-layer follow-ups (outside the approved correction files):**
- Rejecting `universityId` at the HTTP layer would require changing middleware/route ordering or validation so scope stripping does not hide it from strict validation.
- Term request schemas use `z.coerce.date()`, which can coerce JSON `null` or booleans into epoch dates when combined with a valid opposing date; tightening the API schema to accept only real date strings is still required in `academic.validation.js`.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks curriculum fields including `departmentId`, `courseId`, `academicYear`, and `semester` with `Immut: No`, while `docs/contract-regeneration/04-api-contract.md` only permits `academicYear` and `semester` on PATCH. Phase 1 follows the API contract and rejects reassignment fields.

## Verification scope

Tests are unit tests using in-memory model doubles and real Mongoose model/middleware checks with stubbed collection methods. No live MongoDB integration tests were run.

## Term consistency and concurrency

- `createTerm()` and `updateTerm()` use a Mongoose session transaction when switching `isCurrent` terms. The transaction runs through the existing Mongoose model/connection infrastructure; non-current-term operations do not start a session.
- Current-term insertion uses Mongoose's session-compatible array form (`Term.create([data], { session })`). Demotion updates both `isCurrent` and `__v` so stale updates against demoted terms fail with `409 TERM_CONCURRENT_UPDATE`.
- Multi-document transactions require a MongoDB replica-set or sharded-cluster deployment. The shared connection uses `mongoose.connect(env.mongodbUri)`, and Atlas transaction availability has not been verified. Coordination with the database connection owner is required before claiming transaction behavior in deployment.
- Transaction unsupported/topology errors map to `503 TRANSACTIONS_UNAVAILABLE`; transient transaction failures and write conflicts map to a controlled `409 TRANSACTION_CONFLICT` without claiming a stale-term-version conflict; recognized database failures map to a controlled `503 DATABASE_UNAVAILABLE` without exposing raw driver messages. Date-range/cast validation failures map to `400 INVALID_DATE_RANGE`.
- Term updates use optimistic concurrency on the document `__v` version alongside complete resulting date-range validation. Missing terms return `404 TERM_NOT_FOUND`; stale or concurrently modified terms return `409 TERM_CONCURRENT_UPDATE`. If a term disappears between lookup and conditional update, a session-scoped follow-up lookup returns `404 TERM_NOT_FOUND`.
- Date-range validation is enforced at the service layer for complete resulting ranges and at the model layer through document validators plus `findOneAndUpdate` validation of partial plain or `$set` updates (using the same session when supplied). Model middleware runs before Mongoose injects timestamp fields and rejects aggregation pipelines, empty/malformed/mixed structures, unknown/unsupported operators (including `$setOnInsert`), upserts, `$inc` on date fields, date changes through `updateOne`/`updateMany`, `replaceOne`/`findOneAndReplace` replacements, and `bulkWrite` operations; non-date metadata updates with `$set`/`$inc` remain supported for term demotion/version updates. These guards apply to Mongoose model operations only; direct collection/driver writes bypass Mongoose middleware.
- Unit tests exercise the in-memory service, the real Mongoose model create/hook middleware (with stubbed collection methods), and in-memory transaction doubles. Live MongoDB execution of transactions, indexes, and update/replacement operations remains pending and is not claimed by these tests.
