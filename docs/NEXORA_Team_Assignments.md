# NEXORA Student Resource Hub — Team Assignments & Delivery Plan

**Project:** NEXORA Student Resource Hub  
**Version:** 1.0  
**Team size:** 6 developers + 1 Project Mentor  
**Project timeline:** Start date TBD – Target date TBD (~6 weeks planned)  
**Delivery milestones:** Foundation → Core Modules → AI & BuildLab → Integration & Release

---

## 1. Purpose

This document distributes the work defined in the System Design and Architecture documents across the NEXORA project team. It identifies task owners, contributors, dependencies, expected outcomes, and verification criteria.

Companion documents:

- `NEXORA_System_Design_Architecture_v1.0.docx` — System Design
- Full Software Architecture Document (Parts I–XV)
- Future: `task.md` and `git-workflow.md`

---

## 2. Team Members & Responsibilities

| Member | Primary responsibility | Secondary responsibility | Availability |
|---|---|---|---|
| **Fuad.S** | Engineering Lead + Authentication & Profile | Architecture coordination, Security | Full |
| **Abdulhamid.J** | Library + Moderation | Backend services, File handling (GridFS) | Full |
| **Wezir.M** | Request Center + Academic Structure | Database models & indexes | Full |
| **Sudeys.K** | Frontend Lead + Shared UI components | Auth screens, Layout, Routing | Full |
| **Musab.** | AI Assistant (Frontend + Backend integration) | BuildLab support, SSE handling | Full |
| **Kalid.B** | BuildLab + Academic Structure UI | Testing support, Deployment assistance | Full |
| **Obsa.** | Project Mentor / Reviewer | Pull request reviews, architecture guidance, final approval | Mentor |

### Responsibility guidelines

- Assign one accountable owner to each task.
- A task owner is responsible for progress and coordination, not isolated from team support.
- Identify shared tasks explicitly.
- Do not assign the same implementation task to multiple people without defining how they will collaborate.
- Assign work according to skills, availability, dependencies, and project priorities.
- Revisit assignments when scope or availability changes.

---

## 3. Planning & Timeline

Timeline is not yet fixed. The structure below follows the recommended 6-week delivery plan from the Architecture document. Dates will be filled once the start date is known.

| Phase | Suggested focus | Planned dates | Exit condition |
|---|---|---|---|
| Phase 1 | Foundation, Auth, Academic Structure, project setup | Week 1 | Auth works, university isolation proven, repo + CI ready |
| Phase 2 | Library + Moderation + Request Center | Week 2–3 | Resources can be uploaded, moderated, requested and fulfilled |
| Phase 3 | AI Assistant + BuildLab | Week 4–5 | AI streams answers, suggestions generate, projects can be started |
| Phase 4 | Integration, hardening, testing, pilot release | Week 6 | End-to-end flows work, isolation tests pass, mentor sign-off |

---

## 4. Fuad.S — Engineering Lead + Authentication & Profile

**Primary responsibility:** Overall technical coordination, Authentication & Profile module, security foundation.  
**Secondary responsibility:** Architecture decisions, cross-module reviews, university isolation enforcement.

### Task 1 — Project foundation & repository setup

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** None  
**Collaborates with:** All (especially Sudeys.K for frontend structure)

**Objective**  
Create the monorepo (or separate frontend/backend repos), folder structure according to the Hybrid Clean Architecture, environment configuration, and basic CI.

**Scope**
- Backend Express skeleton with module folders
- Frontend Vite + React skeleton with feature folders
- Shared ESLint / Prettier / basic scripts
- Environment variable templates (no secrets committed)
- Protected `main` branch rules

**Acceptance / verification criteria**
- Both apps start locally
- Folder structure matches Architecture document (Part V)
- Mentor can clone and run with clear README instructions

**Status:** Not started  
**Evidence:** —

### Task 2 — Authentication & Profile module (Backend + core logic)

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** Task 1  
**Collaborates with:** Sudeys.K (Auth UI), Wezir.M (User model)

**Objective**  
Implement registration with university email domain check, email verification, login/logout, access + refresh token lifecycle, password reset, and profile management.

**Scope**
- Argon2id password hashing
- Short-lived access tokens + HttpOnly refresh cookies (hashed storage)
- Token rotation and family reuse detection
- University email verification flow
- Public profile rules (AUTH-01 to AUTH-09)
- MFA preparation for Admin accounts

**Acceptance / verification criteria**
- Student can register only with allowed domain
- Unverified users cannot access protected routes
- Refresh token reuse revokes the family
- Public profile never exposes email or private fields
- Unit + integration tests for auth flows

**Status:** Not started  
**Evidence:** —

### Task 3 — Security middleware & university isolation helper

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** Task 2  
**Collaborates with:** All backend members

**Objective**  
Implement centralized authentication middleware, role checks, and the university scope helper that every module must use.

**Scope**
- Auth middleware that attaches `userId`, `role`, `universityId`
- Role-based guards
- Query-scope helper that forces `universityId` from context
- Rate limiting setup

**Acceptance / verification criteria**
- No route can access another university’s data when isolation tests run
- Client-supplied `universityId` is ignored for normal operations

**Status:** Not started  
**Evidence:** —

---

## 5. Abdulhamid.J — Library + Moderation

**Primary responsibility:** Library module (resources, upload, search, download) and Moderation module.  
**Secondary responsibility:** GridFS streaming, file hash uniqueness, backend service patterns.

### Task 1 — Library module (Backend)

**Priority:** P0  
**Phase / milestone:** Phase 2  
**Depends on:** Auth module, Academic Structure (course references)  
**Collaborates with:** Wezir.M (models), Sudeys.K (Library UI), Musab. (AI indexing trigger)

**Objective**  
Implement resource upload, metadata, status workflow, search, download, exam support, and duplicate blocking.

**Scope**
- Resource types: notes, slides, books, video links, exams (`examYear`)
- GridFS streaming upload & download
- File hash uniqueness per university (LIB-06)
- Student uploads → pending; Moderator/Admin → auto-approved
- Unpublish behaviour (hide from search + delete vector chunks)
- Right-to-share notice before upload

**Acceptance / verification criteria**
- Duplicate file is rejected
- Only approved & not-unpublished resources are downloadable
- Unpublish removes resource from search and AI eligibility
- Tests cover happy path + rejection + unpublish

**Status:** Not started  
**Evidence:** —

### Task 2 — Moderation module

**Priority:** P0  
**Phase / milestone:** Phase 2  
**Depends on:** Library Task 1  
**Collaborates with:** Fuad.S (audit trail), Sudeys.K (Moderation UI)

**Objective**  
Implement the moderation queue (query-based), approve/reject/unpublish actions, report handling, and profile/suggestion moderation.

**Scope**
- Approve / Reject / Unpublish resources
- Report resolution
- Soft-delete for inappropriate requests
- Record every decision (activityLogs – required MVP collection per DEC-14)
- Moderator scoped to one university

**Acceptance / verification criteria**
- Moderator of University A cannot see or act on University B content
- Rejected resource and its hash are deleted
- Decision is recorded

**Status:** Not started  
**Evidence:** —

---

## 6. Wezir.M — Request Center + Academic Structure + Database

**Primary responsibility:** Request Center module and Academic Structure & Administration module.  
**Secondary responsibility:** MongoDB schemas, indexes, and data integrity rules.

### Task 1 — Academic Structure module

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** Auth (Admin role)  
**Collaborates with:** Fuad.S, Kalid.B (UI)

**Objective**  
Implement universities, departments, courses, curriculum records, terms, and course outlines.

**Scope**
- Separate entities as defined in Architecture (ACAD-01 to ACAD-07)
- Courses stored independently and linked via curriculum
- Admin-only management
- Plain-text course outlines
- Seed data for Software Engineering – Jimma University

**Acceptance / verification criteria**
- Curriculum correctly links department + year + semester + course
- Shared course is not duplicated
- Seed data loads successfully

**Status:** Not started  
**Evidence:** —

### Task 2 — Request Center module

**Priority:** P0  
**Phase / milestone:** Phase 2  
**Depends on:** Library, Academic Structure, Auth  
**Collaborates with:** Abdulhamid.J (fulfillment link), Sudeys.K (UI)

**Objective**  
Implement request creation, similarity check, voting, popularity sorting, fulfillment, and automatic expiry.

**Scope**
- Request statuses: open, fulfilled, closed
- “I need this too” votes (unique requestId + userId)
- Similar requests & resources shown before creating
- Fulfillment only after linked resource is approved
- 90-day auto-close (configurable)
- In-app notifications only

**Acceptance / verification criteria**
- Vote cannot be duplicated
- Request becomes fulfilled only after resource approval
- Expired requests move to closed via scheduled job

**Status:** Not started  
**Evidence:** —

### Task 3 — Database schemas, indexes & integrity

**Priority:** P0  
**Phase / milestone:** Phase 1–2  
**Depends on:** Module designs  
**Collaborates with:** All backend members

**Objective**  
Define all Mongoose schemas and critical compound unique indexes.

**Scope**
- 17 approved collections (including activityLogs per DEC-14)
- University-scoped unique indexes
- Referential checks in services

**Acceptance / verification criteria**
- Unique constraints prevent the race conditions described in Architecture
- Isolation tests pass

**Status:** Not started  
**Evidence:** —

---

## 7. Sudeys.K — Frontend Lead + Shared Components

**Primary responsibility:** Frontend architecture, shared UI components, routing, layout, and Auth screens.  
**Secondary responsibility:** Overall frontend quality and consistency.

### Task 1 — Frontend foundation

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** Backend foundation (Fuad.S)  
**Collaborates with:** All frontend members

**Objective**  
Set up React + Vite project structure, routing, auth context, API client, and design system basics.

**Scope**
- Feature-based folder structure
- Auth context + protected routes
- Reusable API client with token handling
- Layout, navigation, mobile-first base styles
- Error boundary and loading states

**Acceptance / verification criteria**
- App runs and protects routes correctly
- Token refresh works silently
- Mobile layout is usable

**Status:** Not started  
**Evidence:** —

### Task 2 — Authentication & Profile screens

**Priority:** P0  
**Phase / milestone:** Phase 1  
**Depends on:** Frontend foundation + Auth backend  
**Collaborates with:** Fuad.S

**Objective**  
Implement registration, login, verification notice, password reset, and profile pages.

**Scope**
- Forms with client-side validation
- Public profile view (limited fields)
- Hide profile toggle

**Acceptance / verification criteria**
- Matches AUTH rules
- Works on mobile

**Status:** Not started  
**Evidence:** —

### Task 3 — Shared components & design consistency

**Priority:** P1  
**Phase / milestone:** Continuous  
**Depends on:** —  
**Collaborates with:** Musab., Kalid.B

**Objective**  
Provide buttons, inputs, cards, modals, empty states, and notification components used by all features.

**Status:** Not started  
**Evidence:** —

---

## 8. Musab. — AI Assistant

**Primary responsibility:** AI Assistant module (backend service + frontend chat UI + SSE).  
**Secondary responsibility:** Support BuildLab suggestion generation and vector indexing triggers.

### Task 1 — AI Assistant backend

**Priority:** P0  
**Phase / milestone:** Phase 3  
**Depends on:** Library (eligible resources), Auth, provider adapters  
**Collaborates with:** Abdulhamid.J (indexing trigger), Fuad.S (limits & security)

**Objective**  
Implement the `/api/v1/ai/ask` endpoint with streaming, daily/monthly limits, and optional Library retrieval.

**Scope**
- SSE events: start, token, done, error
- University-filtered retrieval of approved resources
- Daily question limit + monthly spend limit (values TBD)
- No conversation history stored on server
- Provider adapter pattern

**Acceptance / verification criteria**
- Answers stream word-by-word
- Limits pause AI with clear message
- Only eligible resources are used as context
- Isolation tests pass for retrieval

**Status:** Not started  
**Evidence:** —

### Task 2 — AI chat UI

**Priority:** P0  
**Phase / milestone:** Phase 3  
**Depends on:** AI backend + Frontend foundation  
**Collaborates with:** Sudeys.K

**Objective**  
Build the chat interface that consumes the SSE stream and keeps history only in browser session.

**Acceptance / verification criteria**
- Streaming feels responsive
- History disappears on refresh (by design)
- Mobile usable

**Status:** Not started  
**Evidence:** —

---

## 9. Kalid.B — BuildLab + Academic UI + Support

**Primary responsibility:** BuildLab module and Academic Structure screens.  
**Secondary responsibility:** Testing support and deployment assistance.

### Task 1 — BuildLab module (Backend + Frontend)

**Priority:** P0  
**Phase / milestone:** Phase 3  
**Depends on:** Academic Structure (outlines), AI adapter, Auth  
**Collaborates with:** Musab. (AI generation), Wezir.M (models), Sudeys.K (UI patterns)

**Objective**  
Implement suggestion generation job, publication at semester start, student project creation, and tracking.

**Scope**
- Generate suggestions from course name + outline
- Idempotent scheduled job
- One project per student per suggestion
- AI-generated label + reporting
- Optional GitHub link
- Archive old suggestions (never delete)

**Acceptance / verification criteria**
- Suggestions appear for seeded courses
- Student can start only one project per suggestion
- Previous suggestions remain if generation fails

**Status:** Not started  
**Evidence:** —

### Task 2 — Academic Structure UI (Admin)

**Priority:** P1  
**Phase / milestone:** Phase 1–2  
**Depends on:** Academic backend  
**Collaborates with:** Wezir.M, Sudeys.K

**Objective**  
Admin screens for managing departments, courses, curriculum, terms, and outlines.

**Status:** Not started  
**Evidence:** —

### Task 3 — Testing & deployment support

**Priority:** P1  
**Phase / milestone:** Phase 4  
**Depends on:** All modules  
**Collaborates with:** Fuad.S, Obsa.

**Objective**  
Help write isolation tests, end-to-end smoke tests, and assist with Vercel + Render deployment.

**Status:** Not started  
**Evidence:** —

---

## 10. Shared Team Tasks

### Shared Task 1 — Requirements and scope agreement

**Participants:** All developers + Obsa.  
**Coordinator:** Fuad.S  
**Phase:** Before / early Phase 1

**Objective**  
Confirm the final scope, open questions (external providers, AI monthly spend cap), and acceptance criteria (activityLogs, AI daily limits, and Admin moderation scope locked in v2.1).

**Verification**
- Open questions recorded
- Team agrees on what is in and out of MVP

### Shared Task 2 — Architecture and interface agreement

**Participants:** All  
**Coordinator:** Fuad.S  
**Phase:** Phase 1

**Objective**  
Agree on API contracts, folder structure, university isolation helper, and error format before parallel work.

**Verification**
- OpenAPI skeleton exists
- Isolation helper is reviewed
- Everyone understands module boundaries

### Shared Task 3 — Integration

**Participants:** All  
**Coordinator:** Fuad.S  
**Phase:** Phase 4

**Objective**  
Connect all modules and verify the complete student journey works end-to-end.

**Verification**
- Register → Upload → Moderate → Download → Request → AI → Project flow succeeds
- Cross-university isolation still holds

### Shared Task 4 — Quality and release review

**Participants:** All + Obsa.  
**Coordinator:** Fuad.S  
**Phase:** End of Phase 4

**Objective**  
Final review of functionality, security, reliability, and release readiness.

**Verification**
- Critical defects resolved or accepted
- Isolation and smoke tests pass
- Mentor sign-off obtained

---

## 11. Ownership Summary

| Area / component | Accountable owner | Contributors / backup | Related modules |
|---|---|---|---|
| Architecture & coordination | Fuad.S | All | — |
| Authentication & Profile | Fuad.S | Sudeys.K (UI) | Module 1 |
| Academic Structure | Wezir.M | Kalid.B (UI) | Module 2 |
| Library | Abdulhamid.J | Wezir.M, Musab. | Module 3 |
| Moderation | Abdulhamid.J | Fuad.S | Module 4 |
| Request Center | Wezir.M | Abdulhamid.J | Module 5 |
| AI Assistant | Musab. | Abdulhamid.J, Fuad.S | Module 6 |
| BuildLab | Kalid.B | Musab., Wezir.M | Module 7 |
| Frontend architecture & shared UI | Sudeys.K | Musab., Kalid.B | — |
| Database schemas & indexes | Wezir.M | Abdulhamid.J, Fuad.S | — |
| Security & isolation | Fuad.S | All backend | — |
| Testing & deployment support | Kalid.B | Fuad.S | — |
| Mentorship & review | Obsa. | — | All |

---

## 12. Dependency Order

```text
Project foundation + Auth (Fuad.S)
        ↓
Academic Structure (Wezir.M) + Frontend foundation (Sudeys.K)
        ↓
Library + Moderation (Abdulhamid.J)
        ↓
Request Center (Wezir.M)
        ↓
AI Assistant (Musab.) + BuildLab (Kalid.B)
        ↓
Integration + Hardening + Release (All + Obsa.)
```

Parallel work is encouraged once the foundation and shared contracts are stable.

---

## 13. Working Rules

1. **Ownership means accountability, not isolation.** Team members support one another.
2. **Agree on shared contracts before dependent implementation begins.**
3. **Do not silently change shared APIs, schemas, or interfaces.**
4. **Review important changes before merging** (Obsa. reviews key PRs).
5. **Integrate continuously.** Do not postpone all integration until the end.
6. **Prioritize a complete working flow over many disconnected features.**
7. **Communicate blockers as soon as they appear.**
8. **Record evidence for completed work:** commits, PRs, tests, or documents.
9. **Keep task status accurate.**
10. **Update assignments when scope, dependencies, or availability changes.**

---

## 14. Definition of Done

A task is complete only when:

- Implementation is finished according to the Architecture and System Design.
- Acceptance and verification criteria pass.
- Relevant tests are written and passing.
- University isolation is respected.
- Code is reviewed and merged.
- Related documentation or OpenAPI is updated if needed.
- Another teammate can understand and use the result.

---

## 15. Team Progress Update (Template)

```text
Person:
Date:

Completed:
- 

Next:
- 

Blockers:
- None / ...

Need from:
- 

Evidence:
- 
```

---

## 16. Final Team Principle

> **The team should build one coherent product, with clear ownership, shared standards, and continuous collaboration.**

The final project should make it clear:

- What each person is responsible for.
- How individual tasks depend on one another.
- How the components fit together.
- How the team verifies that the product works.
- What has actually been completed.

---

**Document maintained by:** NEXORA Engineering Team  
**Mentor:** Obsa.  
**Version:** 1.0 — December 2026
