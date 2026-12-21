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
// Synthetic Greenhouse API responses served by the development-only URL-import fixture seam.
process.env.RESUME_RATT_E2E_GREENHOUSE_FIXTURES = path.join(careerProfileDirectory, "greenhouse-fixtures.json");
writeFileSync(
  process.env.RESUME_RATT_E2E_GREENHOUSE_FIXTURES,
  JSON.stringify({
    "synthetic-e2e/1001": {
      status: 200,
      body: {
        id: 1001,
        title: "Synthetic Imported Platform Engineer",
        company_name: "Synthetic Import Org",
        location: { name: "Portland, OR" },
        absolute_url: "https://careers.synthetic-import.example/jobs?gh_jid=1001",
        content: "&lt;p&gt;Operate TypeScript services &amp;amp; improve reliability.&lt;/p&gt;",
        requisition_id: "SYN-1001",
        first_published: "2026-01-05T09:00:00-08:00",
        updated_at: "2026-01-06T09:00:00-08:00",
        pay_input_ranges: [{ min_cents: 10000000, max_cents: 13000000, currency_type: "USD", title: "Portland" }],
      },
    },
    "synthetic-e2e/1003": { status: 503, body: {} },
  }),
);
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
      description: "Build reliable services with TypeScript and improve platform observability.",
      providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
      sourceUrl: "https://example.com/job", applyUrl: "https://example.com/job",
      discoveredAt: "2026-01-02T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
      status: "new",
    }, {
      id: "duplicate-a:123", companyName: "Example", employerId: "example", title: "Duplicate Test Engineer",
      providerId: "greenhouse", sourceId: "duplicate-a", sourceJobId: "123",
      sourceUrl: "https://example.com/jobs/123", applyUrl: "https://example.com/jobs/123",
      discoveredAt: "2026-01-02T00:00:00Z", lastSeenAt: "2026-01-02T00:00:00Z",
      status: "dismissed",
    }, {
      id: "duplicate-b:456", companyName: "Example", employerId: "example", title: "Duplicate Test Engineer",
      providerId: "lever", sourceId: "duplicate-b", sourceJobId: "456",
      sourceUrl: "https://other.example.com/jobs/456", applyUrl: "https://example.com/jobs/123",
      discoveredAt: "2026-01-03T00:00:00Z", lastSeenAt: "2026-01-03T00:00:00Z",
      status: "dismissed",
      verificationHistory: [{
        id: "00000000-0000-4000-8000-000000000001", jobId: "duplicate-b:456",
        recordedAt: "2026-01-04T00:00:00Z", observation: "AMBIGUOUS",
        checkedUrl: "https://other.example.com/jobs/456", userNotes: "Review source",
      }],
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
      RESUME_RATT_E2E_GREENHOUSE_FIXTURES: process.env.RESUME_RATT_E2E_GREENHOUSE_FIXTURES,
      NODE_ENV: useDevelopmentServer ? "development" : "production",
    },
  },
});
