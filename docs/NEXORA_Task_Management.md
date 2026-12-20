# NEXORA Student Resource Hub — Task Management & Implementation Plan

**Project:** NEXORA Student Resource Hub  
**Project type:** Web (React + Node.js modular monolith) + AI  
**Version:** 1.0  
**Status:** Planning  
**Target milestone:** First pilot release for Software Engineering – Jimma University  
**Team:** Fuad.S, Abdulhamid.J, Wezir.M, Sudeys.K, Musab., Kalid.B  
**Mentor:** Obsa.

---

## 1. Purpose

This document is the master implementation checklist for **NEXORA Student Resource Hub**. It defines the work required to plan, design, build, test, integrate, document, and deliver the MVP.

### Project overview

NEXORA solves the problem of scattered, low-trust academic materials at Ethiopian universities. Students currently rely on messaging groups and personal devices. NEXORA provides a moderated Resource Library, Exam Archive, AI Assistant, Request Center, and BuildLab, starting with Software Engineering students at Jimma University.

### Product scope

**In scope (MVP)**
- 7 modules: Authentication & Profile, Academic Structure, Library, Moderation, Request Center, AI Assistant, BuildLab
- University email verification and universityId isolation
- Resource upload/moderation/search/download (including exams)
- Request creation, voting, and fulfillment
- AI answers streamed via SSE with optional Library context
- Course-related project suggestions and individual project tracking
- Mobile-first React frontend + Node.js/Express modular monolith + MongoDB Atlas + GridFS

**Out of scope**
- Team projects, scoring, leaderboards
- OCR, video AI, persisted chat history
- Email notifications, Redis, cloud object storage, microservices
- Opportunity discovery, skill passport, monetization

### Core project principle

> Build a secure, modular, university-isolated foundation first, then deliver the complete student journey (find → request → learn → build) before adding polish or scale features.

---

## 2. Status, Priority, and Ownership

### Task status

- `[ ]` Not started
- `[-]` In progress
- `[x]` Completed
- `[!]` Blocked
- `[?]` Needs a decision

### Priority

- **P0 — Critical:** Required for the first usable pilot release.
- **P1 — High:** Important for a complete and reliable release.
- **P2 — Medium:** Valuable, but can follow core functionality.
- **P3 — Low:** Optional improvement or future work.

### Task ownership

Every task has one accountable owner (see Team Assignments). Contributors may assist. Shared tasks explicitly identify everyone involved.

---

## 3. Phase 0 — Project Foundation

**Owner coordination:** Fuad.S  
**Supports:** All

- [ ] **P0** Create the project repository (or monorepo).
- [ ] **P0** Add `README.md`, `task.md` (this file), `team_assignments.md`, and `git-workflow.md`.
- [ ] **P0** Add `.gitignore` and `.env.example`.
- [ ] **P0** Initialize backend (Node.js + Express) with module folder structure.
- [ ] **P0** Initialize frontend (React + Vite) with feature folder structure.
- [ ] **P0** Configure formatting, linting (ESLint + Prettier), and basic scripts.
- [ ] **P0** Establish shared conventions (error envelope, response format, naming).
- [ ] **P1** Configure development and basic CI (lint + test on PR).

### Suggested repository structure

```text
nexora/
├── apps/
│   ├── client/                 # React + Vite
│   └── server/                 # Node.js + Express
├── packages/                   # optional shared types later
├── docs/
│   ├── architecture/
│   ├── system-design/
│   └── api/
├── scripts/
├── .github/workflows/
├── README.md
├── task.md
├── team_assignments.md
└── git-workflow.md
```

---

## 4. Phase 1 — Research & Product Definition

Most of this work is already completed in the Architecture and System Design documents.

- [x] **P0** Describe the problem being solved.
- [x] **P0** Identify the target users (Student, Moderator, Admin).
- [x] **P0** Define functional and non-functional requirements.
- [x] **P0** Define constraints (JS only, modular monolith, MongoDB, etc.).
- [ ] **P1** Finalize remaining open questions (AI limits, providers).
- [ ] **P1** Confirm seed data plan for Software Engineering – Jimma University.

---

## 5. Phase 2 — Product Planning & UX

**Owner:** Sudeys.K (Frontend Lead) + support from all

- [ ] **P0** Define the main user flows (register → browse → upload → request → AI → project).
- [ ] **P0** Identify required screens for each module.
- [ ] **P0** Define navigation and information hierarchy.
- [ ] **P1** Define loading, empty, error, and success states.
- [ ] **P1** Confirm mobile-first behavior.
- [ ] **P1** Review key screens with the team.

### Primary student journey

```text
Student registers with university email
    ↓
Verifies email and logs in
    ↓
Browses / searches resources by course
    ↓
Downloads approved resources or uploads new ones
    ↓
Creates or votes on a request for missing material
    ↓
Asks the AI Assistant (optionally grounded in Library)
    ↓
Starts a course-related project in BuildLab
```

---

## 6. Phase 3 — Architecture & Technical Design

Already largely completed. Remaining actions:

- [x] **P0** Choose modular monolith architecture.
- [x] **P0** Select technology stack.
- [x] **P0** Define module boundaries and communication.
- [x] **P0** Design data model (17 collections, including required `activityLogs`).
- [ ] **P0** Finalize OpenAPI skeleton for core endpoints.
- [ ] **P1** Confirm external providers (email, AI, vector DB) or keep as TBD adapters.
- [ ] **P1** Record any remaining technical decisions in the Architecture document.

---

## 7. Phase 4 — Data Model & Shared Contracts

**Owner:** Wezir.M  
**Contributors:** Fuad.S, Abdulhamid.J

- [ ] **P0** Implement all Mongoose schemas for the 17 approved collections (including `activityLogs` per DEC-14).
- [ ] **P0** Add critical compound unique indexes (universityId + hash, requestId + userId, etc.).
- [ ] **P0** Define shared validation helpers and error types.
- [ ] **P0** Define standard API response and error envelope.
- [x] **P0** Confirm `activityLogs` as the required 17th MVP collection (locked decision DEC-14).
- [ ] **P1** Prepare seed script for Jimma University Software Engineering.

---

## 8. Phase 5 — Core Business Logic (by Module)

### Module 1 — Authentication & Profile
**Owner:** Fuad.S

- [ ] **P0** Registration with university email domain check.
- [ ] **P0** Email verification flow.
- [ ] **P0** Login / logout + access & refresh token lifecycle.
- [ ] **P0** Refresh token rotation and family reuse detection.
- [ ] **P0** Password reset and change.
- [ ] **P0** Public profile rules (limited fields, hide option).
- [ ] **P1** MFA preparation for Admin accounts.
- [ ] **P1** Account deletion request handling.

### Module 2 — Academic Structure
**Owner:** Wezir.M

- [ ] **P0** University, Department, Course, Curriculum, Term models and Admin APIs.
- [ ] **P0** Course outline (plain text) support.
- [ ] **P0** Seed data for pilot department.

### Module 3 — Library
**Owner:** Abdulhamid.J

- [ ] **P0** Resource upload (GridFS streaming).
- [ ] **P0** File hash uniqueness per university.
- [ ] **P0** Status workflow (pending → approved / rejected).
- [ ] **P0** Search, list, and download of approved resources.
- [ ] **P0** Exam type with examYear.
- [ ] **P0** Unpublish behaviour (hide + delete vector chunks).

### Module 4 — Moderation
**Owner:** Abdulhamid.J

- [ ] **P0** Moderation queue (query-based).
- [ ] **P0** Approve / Reject / Unpublish actions.
- [ ] **P0** Report handling.
- [ ] **P0** University-scoped moderator permissions.
- [ ] **P0** Audit trail recording in the required `activityLogs` collection for moderation decisions, important admin actions and security events.

### Module 5 — Request Center
**Owner:** Wezir.M

- [ ] **P0** Create request + similarity check.
- [ ] **P0** Voting (“I need this too”) with unique constraint.
- [ ] **P0** Popularity sorting.
- [ ] **P0** Fulfillment linkage to Library resource.
- [ ] **P0** Auto-close after 90 days (scheduled job).
- [ ] **P0** In-app notifications.

### Module 6 — AI Assistant
**Owner:** Musab.

- [ ] **P0** Provider adapter pattern.
- [ ] **P0** `/api/v1/ai/ask` with SSE streaming.
- [ ] **P0** Optional Library retrieval filtered by university + eligibility.
- [ ] **P0** Daily question + monthly spend limits.
- [ ] **P0** No server-side conversation history.
- [ ] **P1** Vector indexing pipeline for approved text PDFs/slides.

### Module 7 — BuildLab
**Owner:** Kalid.B

- [ ] **P0** Suggestion generation from course name + outline.
- [ ] **P0** Idempotent scheduled generation job.
- [ ] **P0** Publication at semester start.
- [ ] **P0** Student project creation (one per suggestion).
- [ ] **P0** Optional GitHub link + public profile visibility.
- [ ] **P1** Reporting and post-publication moderation of suggestions.

---

## 9. Phase 6 — Backend / Core Services

**Owners:** Fuad.S, Abdulhamid.J, Wezir.M, Musab., Kalid.B

- [ ] **P0** Centralized auth + role + university scope middleware.
- [ ] **P0** Zod validation on all endpoints.
- [ ] **P0** Centralized error handling.
- [ ] **P0** Request ID logging.
- [ ] **P0** Rate limiting (no account lockout).
- [ ] **P1** Scheduled jobs runner (request expiry, BuildLab generation).
- [ ] **P1** OpenAPI documentation.

---

## 10. Phase 7 — Frontend / Client Application

**Owner:** Sudeys.K  
**Contributors:** Musab., Kalid.B

- [ ] **P0** Frontend foundation (routing, auth context, API client, layout).
- [ ] **P0** Auth screens (register, login, verify, profile).
- [ ] **P0** Library browse / search / upload / download screens.
- [ ] **P0** Moderation queue UI.
- [ ] **P0** Request Center UI (create, vote, list).
- [ ] **P0** AI chat UI (SSE consumer).
- [ ] **P0** BuildLab screens (suggestions + projects).
- [ ] **P0** Academic Structure Admin screens.
- [ ] **P1** Loading, empty, and error states everywhere.
- [ ] **P1** Mobile-first polish.

---

## 11. Phase 8 — Integrations

- [ ] **P0** Email provider adapter (verification + password reset) — provider TBD.
- [ ] **P0** AI provider adapter — provider TBD.
- [ ] **P0** Vector database adapter — provider TBD.
- [ ] **P1** Confirm free-tier limits and fallback behaviour.

---

## 12. Phase 9 — Authentication, Security & Privacy

**Owner:** Fuad.S  
**Reviewer:** Obsa.

- [ ] **P0** Argon2id password hashing.
- [ ] **P0** Short-lived access tokens + HttpOnly refresh cookies.
- [ ] **P0** Token rotation and family reuse detection.
- [ ] **P0** University isolation enforced centrally.
- [ ] **P0** No secrets in source control or logs.
- [ ] **P0** Strict CORS and CSRF protection.
- [ ] **P1** MFA for Admin accounts.
- [ ] **P1** Isolation test suite (cross-university read/write/download/AI/moderation).

---

## 13. Phase 10 — Testing

- [ ] **P0** Unit tests for core business rules (especially Auth, Library hash, voting uniqueness).
- [ ] **P0** Integration tests for module service contracts.
- [ ] **P0** University isolation tests (mandatory).
- [ ] **P0** API contract tests.
- [ ] **P0** End-to-end smoke test of the primary student journey.
- [ ] **P1** Failure testing (invalid input, unauthorized access, provider errors).

---

## 14. Phase 11 — Integration & Quality Review

**Coordinator:** Fuad.S  
**Participants:** All + Obsa.

- [ ] **P0** Connect all modules.
- [ ] **P0** Replace temporary mocks.
- [ ] **P0** Verify shared contracts.
- [ ] **P0** Run primary workflow end to end.
- [ ] **P0** Resolve critical integration failures.
- [ ] **P1** Review maintainability and technical debt.
- [ ] **P1** Confirm documentation matches implementation.

---

## 15. Phase 12 — Observability & Maintenance

- [ ] **P1** Structured logging with request IDs.
- [ ] **P1** Basic uptime monitoring and downtime alerts.
- [ ] **P0** Business audit trail in the required `activityLogs` collection covering moderation decisions, important admin actions and security events.
- [ ] **P2** Deeper metrics after pilot usage is known.

---

## 16. Phase 13 — Deployment & Release

- [ ] **P0** Configure Vercel (frontend) and Render (backend).
- [ ] **P0** Configure production environment variables and secrets.
- [ ] **P0** Deploy and verify.
- [ ] **P0** Run smoke tests on production.
- [ ] **P1** Document deployment and rollback steps.
- [ ] **P1** Perform Atlas backup restore drill.

---

## 17. Phase 14 — CI/CD

- [ ] **P0** Protect `main` branch.
- [ ] **P0** Require pull requests and status checks.
- [ ] **P1** Automated lint + test on PR.
- [ ] **P1** Automatic deploy from `main` after merge.

---

## 18. Phase 15 — Documentation

- [x] Architecture Document
- [x] System Design Document
- [x] Team Assignments
- [x] Git Workflow (this set)
- [ ] **P0** README with setup instructions.
- [ ] **P0** OpenAPI / Swagger for the API.
- [ ] **P1** Environment variable reference.
- [ ] **P1** Known limitations and future roadmap.

---

## 19. Phase 16 — Release Readiness

- [ ] Core requirements are implemented.
- [ ] Critical tests (including isolation) pass.
- [ ] No known release-blocking defects remain.
- [ ] Security and access rules are reviewed.
- [ ] Deployment is verified.
- [ ] Documentation is up to date.
- [ ] Backup / rollback plan exists.
- [ ] Mentor (Obsa.) sign-off is recorded.

---

## 20. MVP / First Release Definition

**First release must include:**

- [ ] Working Authentication & Profile with university email verification
- [ ] Academic Structure seeded for Software Engineering – Jimma University
- [ ] Library upload, moderation, search, and download
- [ ] Request Center with voting and fulfillment
- [ ] AI Assistant with streaming answers
- [ ] BuildLab suggestions and individual projects
- [ ] University isolation proven by tests
- [ ] Deployed on Vercel + Render
- [ ] Mentor-reviewed and approved

**Not included in the first release:**

- Team projects, leaderboards, OCR, persisted AI history
- Email notifications, Redis, cloud object storage
- Multi-university production rollout beyond the pilot design
- Opportunity discovery and skill passport

---

## 21. Definition of Done

A task is complete only when all applicable conditions are met:

1. Implementation is finished according to Architecture and System Design.
2. Acceptance criteria pass.
3. Relevant tests are completed (isolation tests where applicable).
4. Dependencies and limitations are documented.
5. Work is committed and pushed.
6. Related documentation or OpenAPI is updated if needed.
7. The work is integrated with dependent components.
8. Another teammate can understand or use the result.

---

## 22. Daily Team Update

```text
Person:
Date:

Yesterday:
- What did I complete?

Today:
- What am I working on?

Blockers:
- What is preventing progress?

Dependencies:
- What do I need from another person?

Evidence:
- Related task, commit, PR, test, or design link.
```

---

## 23. Priority Rule

```text
Foundation + Auth + Academic Structure
    ↓
Library + Moderation + Request Center
    ↓
AI Assistant + BuildLab
    ↓
Integration + Isolation tests + Hardening
    ↓
Deployment + Mentor sign-off
    ↓
Polish and optional enhancements
```

---

## 24. Decision Gates

### Gate 1 — Project definition
- [x] Problem and users are understood.
- [x] Requirements are documented.
- [ ] Remaining open questions resolved or explicitly deferred.

### Gate 2 — Architecture
- [x] Architecture is agreed.
- [x] Data model and module boundaries are agreed.
- [ ] OpenAPI skeleton and shared contracts reviewed.

### Gate 3 — Core implementation
- [ ] Main modules are implemented.
- [ ] Core workflow works locally.
- [ ] Basic tests pass.

### Gate 4 — Integrated product
- [ ] Components communicate correctly.
- [ ] Main user journey works end to end.
- [ ] University isolation holds under test.

### Gate 5 — Release ready
- [ ] Quality checks pass.
- [ ] Deployment is verified.
- [ ] Documentation is complete.
- [ ] Obsa. (Mentor) sign-off is recorded.

---

## 25. Final Project Principle

> **Build the smallest reliable product that solves the agreed student problem, with clear ownership, university isolation, and every important decision and contribution traceable.**
