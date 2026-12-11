# NEXORA Student Resource Hub — Git Workflow & Collaboration Standard

**Project:** NEXORA Student Resource Hub  
**Repository:** TBD (to be created)  
**Version:** 1.0  
**Last updated:** December 2026  
**Team:** Fuad.S, Abdulhamid.J, Wezir.M, Sudeys.K, Musab., Kalid.B  
**Mentor / Reviewer:** Obsa.

---

## 1. Purpose

This document defines how the NEXORA team uses Git and GitHub to collaborate safely and consistently.

Goals:

- Keep the `main` branch stable and always deployable.
- Make every change traceable to a task and a contributor.
- Prevent accidental overwrites and conflicting work.
- Make reviews predictable and efficient.
- Keep the project easy to maintain and release.
- Make rollback possible when necessary.

---

## 2. Branch Structure

```text
main
├── feat/...
├── fix/...
├── refactor/...
├── docs/...
├── test/...
└── chore/...
```

`main` is the protected integration and production branch.

Rules:

- Do not develop directly on `main`.
- Do not force-push to `main`.
- Do not merge unfinished work.
- Keep `main` in a buildable, usable state.
- Use a separate branch for each meaningful task or change.

---

## 3. Branch Naming

Use lowercase kebab-case.

| Branch type | Purpose | Example |
|---|---|---|
| `feat/` | New functionality | `feat/auth-registration` |
| `fix/` | Bug fixes | `fix/token-refresh` |
| `refactor/` | Internal restructuring | `refactor/library-service` |
| `docs/` | Documentation | `docs/api-openapi` |
| `test/` | Tests | `test/university-isolation` |
| `chore/` | Tooling and maintenance | `chore/configure-ci` |

Examples for NEXORA modules:

```text
feat/auth-registration
feat/library-upload
feat/moderation-queue
feat/request-center
feat/ai-streaming
feat/buildlab-suggestions
feat/academic-structure
fix/gridfs-download
test/cross-university-isolation
```

Avoid vague names such as `work`, `new-branch`, `updates`, or `final`.

---

## 4. Branch Ownership

- Normally, one person is responsible for a task branch (see Team Assignments).
- Other teammates may contribute when the owner coordinates the work.
- Avoid multiple people independently rewriting the same files or branch.
- Agree on ownership before starting work on shared or high-impact components (Auth middleware, shared schemas, university isolation helper, API contracts).

---

## 5. Create a Branch

Start from the latest `main`:

```bash
git switch main
git pull origin main
git switch -c feat/your-feature
```

Replace `feat/your-feature` with the appropriate branch name.

---

## 6. Before Starting Work

```bash
git status
git branch
git switch main
git pull origin main
git switch feat/your-feature   # or create a new one
```

Confirm that you are on the correct branch and understand the current state of your working directory.

---

## 7. Commit Convention

Use this format:

```text
type(scope): short description
```

Examples for NEXORA:

```text
feat(auth): add user registration with university email check
feat(auth): implement refresh token rotation
feat(library): add GridFS upload endpoint
feat(library): enforce file hash uniqueness per university
feat(moderation): implement approve and reject actions
feat(request): add voting with unique constraint
feat(ai): stream answers with Server-Sent Events
feat(buildlab): generate course project suggestions
fix(auth): handle expired refresh token family
refactor(library): extract file streaming service
test(isolation): add cross-university access tests
docs(api): document resource endpoints
chore(ci): configure GitHub Actions for lint and test
```

### Commit types

| Type | Meaning |
|---|---|
| `feat` | New functionality |
| `fix` | Bug fix |
| `refactor` | Behavior-preserving restructuring |
| `test` | Adding or updating tests |
| `docs` | Documentation changes |
| `chore` | Tooling or maintenance |
| `perf` | Performance improvement |
| `build` | Build or dependency changes |

Avoid unclear messages such as `update`, `changes`, `final`, or `everything`.

---

## 8. Commit Size

Prefer small, focused commits that represent one logical change.

```text
feat(auth): add user schema
feat(auth): implement registration endpoint
feat(auth): add email verification flow
test(auth): add registration tests
```

Avoid combining unrelated features, fixes, and documentation into one opaque commit.

---

## 9. Task-to-PR Workflow

```text
Task / Issue
    ↓
Create branch from latest main
    ↓
Implement change
    ↓
Run local checks (lint, tests)
    ↓
Commit with conventional message
    ↓
Push branch
    ↓
Open Pull Request
    ↓
Review (at least one teammate + mentor for high-impact)
    ↓
Address feedback
    ↓
Merge (squash preferred)
    ↓
Delete branch
```

---

## 10. Push Changes

First push:

```bash
git push -u origin feat/your-feature
```

Later pushes from the same branch:

```bash
git push
```

---

## 11. Pull Request Requirements

### Title

Use the commit convention:

```text
feat(auth): implement user registration
```

### Description template

```markdown
## What
What was implemented or changed?

## Why
Which requirement, issue, or Architecture rule does this address?
(Reference rule IDs when possible: AUTH-01, LIB-06, etc.)

## How
Briefly explain the implementation.

## Testing
What checks or tests were performed? Include results.
Especially note any university isolation tests.

## Dependencies
Does this change depend on another task or PR?

## Risks / Notes
Are there limitations, migration steps, or areas that need special attention?

## Related task
Closes #[issue-number]
```

---

## 12. Pull Request Checklist

- [ ] The project builds successfully (backend + frontend).
- [ ] Relevant tests pass.
- [ ] Linting and formatting checks pass.
- [ ] No secrets or credentials are committed.
- [ ] No unrelated or unnecessary files are included.
- [ ] API, schema, or interface changes are documented (OpenAPI if applicable).
- [ ] University isolation is respected (no client-supplied universityId trusted).
- [ ] Relevant documentation is updated.
- [ ] Error and edge cases are considered.
- [ ] The PR description is complete.
- [ ] The change meets the task's acceptance criteria.

---

## 13. Review Rules

At least one other teammate should review meaningful changes before they are merged.

**Obsa. (Mentor)** should review high-impact changes:

- Authentication and authorization
- University isolation helper and security middleware
- Database schema or index changes
- Shared API contracts
- Security-sensitive functionality
- Core business logic of any module
- Production configuration and deployment

Review for correctness, maintainability, security, consistency, tests, and scope. Reviewers should explain requested changes clearly and respectfully.

---

## 14. Merge Strategy

**Preferred:** Squash and merge for feature branches (keeps `main` history clean and readable).

Do not merge a PR with:

- Unresolved critical review comments
- Failing required checks
- Incomplete acceptance criteria

---

## 15. Keeping a Feature Branch Updated

```bash
git fetch origin
git switch main
git pull origin main
git switch feat/your-feature
git merge main
```

Alternatively (experienced developers only):

```bash
git fetch origin
git rebase origin/main
```

Do not rewrite a shared branch without agreement from everyone using it.

---

## 16. Merge Conflicts

When a conflict occurs:

1. Stop and inspect the conflicting changes.
2. Understand what each change is intended to do.
3. Do not blindly choose `ours` or `theirs`.
4. Resolve the conflict logically.
5. Run relevant tests (especially isolation tests if Auth, Library, or models are involved).
6. Review the final diff.
7. Commit the resolution if required.

Ask the relevant teammate for help when the intended behavior is unclear.

---

## 17. Commands and Actions to Avoid

Never force-push to `main`:

```bash
git push --force origin main   # FORBIDDEN
```

Never commit:

```text
.env
API keys
access tokens
private credentials
database passwords
service secrets
JWT secrets
```

If a secret is committed accidentally, removing it in a later commit is **not enough**. Revoke or rotate the exposed secret immediately and inform the team.

---

## 18. Environment Variables

Keep local secrets in `.env`. Commit a safe `.env.example` containing variable names and placeholders only.

Example for NEXORA:

```env
# Server
PORT=
NODE_ENV=

# Database
MONGODB_URI=

# Auth
JWT_ACCESS_SECRET=
JWT_ACCESS_EXPIRES_IN=
JWT_REFRESH_SECRET=
JWT_REFRESH_EXPIRES_IN=
COOKIE_SECRET=

# University
DEFAULT_UNIVERSITY_EMAIL_DOMAIN=

# AI (TBD provider)
AI_API_KEY=
AI_BASE_URL=
AI_DAILY_LIMIT=
AI_MONTHLY_BUDGET=

# Email (TBD provider)
EMAIL_API_KEY=
EMAIL_FROM=

# Vector DB (TBD)
VECTOR_DB_URL=
VECTOR_DB_API_KEY=

# Frontend
CLIENT_URL=
VITE_API_BASE_URL=
```

Never place real credentials in `.env.example`.

---

## 19. `.gitignore`

```gitignore
node_modules/
.env
.env.*
!.env.example
dist/
build/
coverage/
.DS_Store
*.log
.vscode/
.idea/
uploads/
tmp/
```

Add IDE, framework, and OS files as needed.

---

## 20. Issues and Task Tracking

Use GitHub Issues (or the team’s chosen tracker).

Recommended labels:

```text
priority:p0
priority:p1
priority:p2

type:feature
type:bug
type:docs
type:security
type:testing

area:auth
area:library
area:moderation
area:request-center
area:ai
area:buildlab
area:academic
area:frontend
area:backend
area:database
area:security
area:deployment

status:blocked
status:in-progress
status:needs-review
status:ready
```

Optional ownership labels:

```text
owner:fuad
owner:abdulhamid
owner:wezir
owner:sudeys
owner:musab
owner:kalid
```

---

## 21. Task-to-Code Traceability

```text
Issue #12
    ↓
Branch feat/auth-registration
    ↓
Commits
    ↓
PR #18
    ↓
Review and merge
```

Use issue-closing syntax:

```text
Closes #12
```

---

## 22. Daily Git Routine

**Start of task:**

```bash
git switch main
git pull origin main
git switch -c feat/your-feature
```

**During work:**

```bash
git status
git diff
```

**Commit:**

```bash
git add .
git commit -m "feat(scope): describe the change"
```

**Push:**

```bash
git push -u origin feat/your-feature
```

Before opening a PR, review the complete diff and run the relevant checks.

---

## 23. End-of-Day Routine

- [ ] Push work that is ready to share.
- [ ] Make unfinished work identifiable (clear commits or WIP notes).
- [ ] Use clear commit messages.
- [ ] Update task status.
- [ ] Record blockers.
- [ ] Tell teammates about integration dependencies.
- [ ] Do not leave important work only on one computer.

---

## 24. Hotfix Workflow

For an urgent production or integration issue:

```text
Identify issue
    ↓
Create fix/short-description from main
    ↓
Implement focused fix
    ↓
Run relevant tests (especially isolation if security-related)
    ↓
Open expedited PR
    ↓
Review (Obsa. for high-impact)
    ↓
Merge and verify
```

Follow the same review and safety rules even when the process is expedited.

---

## 25. Release Tags

Tag meaningful, verified milestones:

```bash
git tag v0.1.0
git push origin v0.1.0
```

Suggested milestones for NEXORA:

```text
v0.1.0 — Foundation + Auth
v0.2.0 — Library + Moderation + Request Center
v0.3.0 — AI Assistant + BuildLab
v1.0.0 — First stable pilot release (Jimma University SE)
```

Only tag genuine, verified releases.

---

## 26. Shared Files and Interfaces

Coordinate before making major changes to:

```text
README.md
task.md
team_assignments.md
git-workflow.md
.env.example
shared types / constants
Mongoose schemas
API contracts (OpenAPI)
university isolation helper
security middleware
architecture documents
```

Agree on shared interfaces before parallel implementation begins.

---

## 27. High-Impact Change Rule

Changes to security, university isolation, data integrity, shared contracts, core business rules, or production infrastructure require extra care.

Before merging:

1. Obtain review from an appropriate teammate **and** Obsa. when the change is high-impact.
2. Run relevant tests (especially isolation tests).
3. Document the change and any migration steps.
4. Confirm dependent components remain compatible.
5. Verify acceptance criteria.

---

## 28. Definition of Done for Code

A code task is complete when the applicable items are satisfied:

```text
Implementation
    +
Relevant tests (including isolation where applicable)
    +
Review
    +
Documentation / OpenAPI update if needed
    +
Integration
    +
Task traceability
    =
DONE
```

A task is not complete merely because the code was written.

---

## 29. Repository Protection (Recommended)

Configure GitHub so that:

- `main` is protected.
- Pull requests are required.
- Required checks (lint, test) pass before merge.
- Force pushes to protected branches are disabled.
- At least one review is required (two for high-impact if possible).
- Secret scanning is enabled.

---

## 30. Communication Rule

Git is not a substitute for communication.

Tell affected teammates **before**:

- Changing an API or shared interface.
- Changing a database schema or index.
- Changing the university isolation helper.
- Changing shared types or error formats.
- Replacing a major dependency.
- Changing architecture or deployment configuration.

---

## 31. Final Git Principle

> **Make the repository tell the truth about how the product was built.**

A healthy project history should make it possible to follow:

```text
Problem
  → Requirements and Architecture
  → Planning and Team Assignments
  → Implementation
  → Testing (especially isolation)
  → Review and iteration
  → Integration
  → Pilot Release
```
