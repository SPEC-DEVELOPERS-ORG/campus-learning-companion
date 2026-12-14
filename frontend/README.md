# Campus Learning Companion — Frontend

The **user-facing application** for Campus Learning Companion, responsible for user interactions and role-based access control (RBAC).

Connects to the shared [backend](../backend) — it must **not** use a separate backend.

## Responsibilities

- End-user interactions and experience.
- Role-based access control (RBAC) on the client.
- Consumes the shared backend APIs.

## Environment

Uses its own `.env` pointing at the shared backend's API base URL.

## Getting Started

```bash
cp .env.example .env
npm install
npm run dev
```

Runs on `http://localhost:5173` by default.

## Status

Scaffolding initialized (React + Vite). Feature modules are structural placeholders ready for implementation.
