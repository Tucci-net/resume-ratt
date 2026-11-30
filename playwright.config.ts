import { defineConfig } from "@playwright/test";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const careerProfileDirectory = mkdtempSync(
  path.join(os.tmpdir(), "resume-ratt-e2e-"),
);
const useDevelopmentServer =
  process.env.RESUME_RATT_E2E_DEVELOPMENT === "true";
copyFileSync(
  path.join(
    process.cwd(),
    "e2e",
    "fixtures",
    "profile-synthetic-e2e-user.md",
  ),
  path.join(careerProfileDirectory, "synthetic-e2e-user.md"),
);
process.env.CAREER_PROFILE_DIRECTORY = careerProfileDirectory;
process.env.CAREER_PROFILE_ID = "synthetic-e2e-user";
process.env.RESUME_RATT_E2E_PROFILE_DIRECTORY = careerProfileDirectory;
process.env.RESUME_RATT_E2E_PRODUCTION = String(!useDevelopmentServer);
process.env.JOB_DISCOVERY_DIRECTORY = careerProfileDirectory;
process.env.JOB_DISCOVERY_SOURCES_FILE = path.join(careerProfileDirectory, "job-sources.yaml");
writeFileSync(
  process.env.JOB_DISCOVERY_SOURCES_FILE,
  `schemaVersion: 1
sources:
  - id: sample
    companyName: Example
    providerId: greenhouse
    boardId: sample
    careersUrl: https://example.com/careers
    enabled: false
    priority: normal
    tags: []
  - id: unsupported
    companyName: Unsupported
    providerId: ashby
    boardId: unsupported
    careersUrl: https://example.com/careers
    enabled: true
    priority: normal
    tags: []
`,
);
writeFileSync(
  path.join(careerProfileDirectory, "jobs.json"),
  JSON.stringify({
    schemaVersion: 1,
    sources: [{
      sourceId: "sample", providerId: "greenhouse", boardId: "sample",
      lastAttemptAt: "2026-01-02T00:00:00Z", lastSuccessfulAt: "2026-01-02T00:00:00Z",
    }],
    jobs: [{
      id: "sample:1", companyName: "Example", title: "Product Reliability Engineer",
      providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
      sourceUrl: "https://example.com/job", applyUrl: "https://example.com/job",
      discoveredAt: "2026-01-02T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
      status: "new",
    }],
  }),
);

export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  globalTeardown: "./e2e/global-teardown.ts",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3219",
  },
  webServer: {
    command: useDevelopmentServer
      ? "pnpm dev --hostname 127.0.0.1 --port 3219"
      : "pnpm build && pnpm start --hostname 127.0.0.1 --port 3219",
    url: "http://127.0.0.1:3219",
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      CAREER_PROFILE_DIRECTORY: careerProfileDirectory,
      CAREER_PROFILE_ID: "synthetic-e2e-user",
      RESUME_RATT_E2E_PROFILE_DIRECTORY: careerProfileDirectory,
      RESUME_RATT_E2E_PRODUCTION: String(!useDevelopmentServer),
      JOB_DISCOVERY_DIRECTORY: careerProfileDirectory,
      JOB_DISCOVERY_SOURCES_FILE: process.env.JOB_DISCOVERY_SOURCES_FILE,
      NODE_ENV: useDevelopmentServer ? "development" : "production",
    },
  },
});
