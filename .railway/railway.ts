// Trackora - Railway Infrastructure as Code (IaC).
//
// Config as Code (railway.json / railway.toml) is DEPRECATED by Railway: new services cannot opt
// into it, and existing files stop working after the 2026-12-01 hard cutoff. This file is the
// supported replacement. It is evaluated by the Railway CLI (`railway config plan` /
// `railway config apply`) - it is NOT auto-read on git push. See
// docs/deployment/STAGING_DEPLOYMENT.md for the workflow.
//
// Fields are from the Railway IaC TypeScript reference (module "railway/iac"):
//   source/github(rootDirectory), build, start, healthcheck, healthcheckTimeout, replicas, preDeploy.
// NOT expressible in the IaC DSL today (set in the service dashboard, see the runbook):
//   - explicit Dockerfile path  -> Railway auto-detects `backend/Dockerfile` from the root directory
//   - restart policy (type / max retries) -> dashboard setting

import { defineRailway, project, service, github } from "railway/iac";

export default defineRailway((ctx) => {
  // Migrations run ONLY on the staging environment. Every other environment (including a future
  // production) gets no preDeploy, so production can never auto-migrate from this file.
  const isStaging = ctx.isEnvironment("staging");

  const backend = service("trackora-backend", {
    // Replace GITHUB_OWNER/REPO with your repository slug. `rootDirectory` makes the build context
    // `backend/`, where Railway auto-detects the Dockerfile.
    source: github("GITHUB_OWNER/REPO", { rootDirectory: "backend" }),
    // Start command comes from the Dockerfile CMD (binds 0.0.0.0:$PORT); not overridden here.
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 300,
    replicas: 1,
    // Staging-only migration (object spread includes the key for staging, omits it otherwise):
    ...(isStaging ? { preDeploy: "alembic upgrade head" } : {}),
  });

  // Static SPA (Vite) served by nginx from frontend/admin-dashboard/Dockerfile. It has no database and
  // never migrates. VITE_API_BASE_URL / VITE_WS_BASE_URL are BUILD-time variables (Vite inlines them),
  // so set them as Railway *build* variables on this service, pointing at the backend's public URL.
  const frontend = service("trackora-frontend", {
    source: github("GITHUB_OWNER/REPO", { rootDirectory: "frontend/admin-dashboard" }),
    healthcheck: "/healthz",
    healthcheckTimeout: 300,
    replicas: 1,
  });

  return project("trackora", { resources: [backend, frontend] });
});
