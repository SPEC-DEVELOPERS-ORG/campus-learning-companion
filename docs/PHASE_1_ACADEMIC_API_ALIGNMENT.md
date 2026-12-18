# Phase 1 — Academic Structure API Alignment (Decisions D1–D3)

This note records the approved Phase 1 API alignment for Module 2 (Academic Structure) and the remaining source-contract inconsistencies. It does not modify the locked source contracts.

## D1 — Own-university scope and university creation

- `GET /api/v1/universities` remains scoped to the authenticated caller's `universityId`.
- `POST /api/v1/universities` is deferred for ordinary Admin HTTP use and returns `403 FORBIDDEN` (`Cross-university administration is deferred for the MVP`).
- `createUniversity()` remains available internally for controlled seed/bootstrap provisioning.
- No Global Admin role or alternative provisioning mechanism was introduced.

**Documented contract conflict:** `docs/contract-regeneration/04-api-contract.md` describes `POST /api/v1/universities` as role **Admin** with **Global Admin** tenant scope. The current role model has only `student`, `moderator`, and `admin`, and `DEC-02 / 03 / 16` requires Admin accounts to carry a single `universityId` (one university in the MVP). The source contract's Global Admin description is therefore inconsistent with the current role model and the approved MVP decision.

## D2 — `PATCH /api/v1/universities/:id`

- Permitted fields: `name`, `requestExpiryDays`, `isActive`.
- `emailDomain` and all unsupported fields are rejected by strict Zod validation and by the service allowlist.
- Both validation and service reject empty update payloads.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks `emailDomain` with `Immut: No` (mutable), while `docs/contract-regeneration/04-api-contract.md` excludes `emailDomain` from the PATCH request body. The source documents are not consistent; Phase 1 follows the API contract and keeps `emailDomain` immutable through PATCH.

## D3 — `PATCH /api/v1/curriculum/:id`

- Permitted fields: `academicYear`, `semester`.
- Strict validation rejects `departmentId`, `courseId`, `universityId`, and all other unsupported fields.
- The service allowlist applies the same restriction.
- Existing model indexes and curriculum-creation referential integrity checks (`departmentId` and `courseId` must belong to the caller's university) are preserved.

**Documented contract inconsistency:** `docs/contract-regeneration/03-database-contract.md` marks curriculum fields including `departmentId`, `courseId`, `academicYear`, and `semester` with `Immut: No`, while `docs/contract-regeneration/04-api-contract.md` only permits `academicYear` and `semester` on PATCH. Phase 1 follows the API contract and rejects reassignment fields.

## Verification scope

Tests are unit tests using in-memory model doubles. No live MongoDB integration tests were run.
