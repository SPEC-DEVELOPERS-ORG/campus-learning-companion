# Campus Learning Companion — Dashboard

The **admin dashboard** for Campus Learning Companion, dedicated to administrative operations and management.

It has its **own environment configuration** and connects to the shared [backend](../backend) — it must **not** use a separate backend.

## Responsibilities

- Administrative operations and management workflows.
- Admin-facing views, reports, and controls.
- Consumes the shared backend APIs.

## Environment

Uses its own `.env` pointing at the shared backend's API base URL.

## Getting Started

```bash
cp .env.example .env
npm install
npm run dev
```

Runs on `http://localhost:5174` by default.

## Status

Scaffolding initialized (React + Vite) for Admin and Moderator workflows. Feature modules are structural placeholders ready for implementation.
