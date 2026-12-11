# Campus Learning Companion

A companion app that supports students throughout their learning journey on campus.

## Overview

Campus Learning Companion helps students stay organized and learn more effectively:

- **Courses & schedules** — keep track of classes, deadlines, and events.
- **Study resources** — access notes, materials, and curated content.
- **Reminders & planning** — tasks, assignments, and exam prep.
- **Collaboration** — connect with peers and study groups.

## Status

🚧 Early development — structure and features are being defined.

## Getting Started

1. Copy `.env.example` to `.env` inside `backend/`, `frontend/`, and `dashboard/`.
2. Install dependencies in each application:
   ```bash
   npm install
   npm --prefix backend install
   npm --prefix frontend install
   npm --prefix dashboard install
   ```
3. Run each application in development mode:
   ```bash
   npm run dev:backend
   npm run dev:frontend
   npm run dev:dashboard
   ```

## Maintained by

[SPEC Developers](https://github.com/SPEC-DEVELOPERS-ORG)

## Project Structure

This project is organized as a monorepo with three applications sharing **one** centralized backend:

```
campus-learning-companion/
├── backend/     # Database, auth, shared services, APIs, core business logic (single source of truth)
├── dashboard/   # Admin dashboard — own env config, administrative operations
└── frontend/    # User-facing app — user interactions and role-based access control (RBAC)
```

> **Important:** The dashboard and frontend both connect to the **same** backend. Do not create separate backends for them.

Mentors initialize each of the three applications and keep the implementation clean.
