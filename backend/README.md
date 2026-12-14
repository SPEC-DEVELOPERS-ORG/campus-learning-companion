# Campus Learning Companion — Backend

The **single, centralized backend** for Campus Learning Companion. Both the [dashboard](../dashboard) and [frontend](../frontend) connect to this same backend — do not create separate backends for them.

## Responsibilities

- **Database** — data models, migrations, and persistence.
- **Authentication & authorization** — identity, sessions/tokens, and permission checks.
- **Shared services & modules** — reusable domain and infrastructure logic.
- **APIs** — the contract consumed by both the dashboard and frontend.
- **Core business logic** — the single source of truth for all rules.

## Environment

Uses its own `.env` (see `.env.example` once added). Keep secrets out of version control.

## Getting Started

```bash
cp .env.example .env
npm install
npm run dev
```

## Status

Scaffolding initialized (Node.js + Express + ES Modules). Module routes, models, and services are structural placeholders ready for implementation.
