# TRACKORA Admin Dashboard

Web admin dashboard for **TRACKORA – Employee Productivity & Workforce Intelligence**.

> Status: working admin dashboard on the Trackora API. Dashboard, Employees, Departments, Attendance, Activity Logs, Analytics, Reports and Settings use real backend data. Live Monitoring, Screenshots and Screen Recordings are intentionally empty pages: Trackora does not collect screens (see the monitoring policy).

## Tech stack

| Area | Package |
|------|---------|
| UI | React 19, TypeScript 6 (strict), three.js for the Employees orbit view |
| Build | Vite 8 |
| Styling | Tailwind CSS 4 (`@tailwindcss/vite`) |
| Routing | React Router DOM 7 |
| HTTP | Axios |
| State | Zustand |
| Icons / Charts | Lucide React, Recharts |
| Quality | ESLint 10 + typescript-eslint |

TypeScript is pinned to 6.0.x because typescript-eslint does not yet support TypeScript 7.

## Requirements

Node.js >= 20.19 and npm.

## Getting started

```bash
npm install
cp .env.example .env.local   # Windows: copy .env.example .env.local
npm run dev                  # http://localhost:5173
```

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check, then production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | TypeScript checks only |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (Testing Library, jsdom) |

## Environment variables

Only `VITE_`-prefixed variables are exposed to the browser, so never put secrets in them. See `.env.example`.

| Variable | Description |
|----------|-------------|
| `VITE_APP_NAME` | Display name |
| `VITE_API_BASE_URL` | Backend REST base URL |
| `VITE_WS_BASE_URL` | Backend WebSocket base URL |

Access them through the typed helper in `src/utils/env.ts`.

## Structure

```
src/
├── assets/        static assets
├── components/    reusable UI (common, analytics, attendance, employees, departments, settings, auth)
├── layouts/       AdminLayout, Sidebar, Header
├── pages/         route-level screens
├── hooks/         custom hooks
├── services/      API layer (shared Axios client in apiClient.ts)
├── stores/        Zustand stores
├── types/         shared TypeScript types
├── utils/         helpers (env.ts)
├── App.tsx
└── main.tsx
```

The `@` alias maps to `src` (e.g. `import { env } from '@/utils/env'`).

## Conventions

- Functional components with typed props; no `any` unless unavoidable.
- UI components never call Axios directly; go through `src/services`.
- No credentials in source or committed env files.

## Authentication (Step 7)

The dashboard signs in against the FastAPI backend (`POST /auth/login`, `GET /auth/me`).

- Set `VITE_API_BASE_URL` (default `http://127.0.0.1:8000/api/v1`) in `.env.local`.
- The backend must be running and `FRONTEND_URL`/CORS must allow the dev origin (`http://127.0.0.1:5173` and `http://localhost:5173` are allowed in development).
- **Token storage:** the backend returns bearer tokens in JSON, so they are kept **in memory only** (`src/services/tokenStore.ts`). Nothing is written to localStorage, sessionStorage or cookies. A page reload or closing the tab signs the user out. A persistent session needs backend support for HttpOnly cookies, which does not exist yet.
- A user counts as signed in only after `GET /auth/me` succeeds.
- On a 401 the client tries one silent token refresh (`POST /auth/refresh`); if that fails the session is cleared and the user is sent to `/login`.
- "Remember me" is intentionally not offered, because secure persistent sessions are not implemented.
