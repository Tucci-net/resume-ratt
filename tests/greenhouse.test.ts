import { describe, expect, it } from "vitest";
import { GreenhouseAdapter } from "../lib/job-discovery/greenhouse";
import type { ConfiguredJobSource } from "../lib/job-discovery/model";

const source: ConfiguredJobSource = {
  id: "sample",
  companyName: "Sample",
  providerId: "greenhouse",
  boardId: "sample",
  careersUrl: "https://example.com/careers",
  enabled: true,
  priority: "normal",
  tags: [],
};
const rawJob = {
  id: 123,
  title: "Engineer",
  location: { name: "Remote" },
  absolute_url: "https://example.com/jobs/123",
  content: "&amp;lt;p&amp;gt;Job description&amp;lt;/p&amp;gt;",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("Greenhouse adapter", () => {
  it("retrieves a complete board and normalizes its jobs", async () => {
    const request: typeof fetch = async (input) => {
      expect(String(input)).toBe(
        "https://boards-api.greenhouse.io/v1/boards/sample/jobs?content=true",
      );
      return Response.json({ jobs: [rawJob], meta: { total: 1 } });
    };
    const adapter = new GreenhouseAdapter(
      request,
      () => new Date("2026-01-02T00:00:00Z"),
    );
    const jobs = await adapter.fetchJobs(source);
    expect(adapter.normalizeJob(jobs[0]!, source)).toMatchObject({
      id: "sample:123",
      sourceJobId: "123",
      providerId: "greenhouse",
      title: "Engineer",
      description: "Job description",
      status: "new",
      lastSeenAt: "2026-01-02T00:00:00.000Z",
    });
  });

  it("rejects failed and incomplete feeds instead of treating them as empty", async () => {
    const failed = new GreenhouseAdapter(async () => new Response(null, { status: 503 }));
    await expect(failed.fetchJobs(source)).rejects.toThrow("HTTP 503");
    const incomplete = new GreenhouseAdapter(async () =>
      Response.json({ jobs: [], meta: { total: 1 } }),
    );
    await expect(incomplete.fetchJobs(source)).rejects.toThrow("incomplete");
    const duplicate = new GreenhouseAdapter(async () =>
      Response.json({ jobs: [rawJob, rawJob], meta: { total: 2 } }),
    );
    await expect(duplicate.fetchJobs(source)).rejects.toThrow("duplicate");
  });

  it("extracts only explicit requisition IDs and preserves their scope and provenance", () => {
    const adapter = new GreenhouseAdapter(fetch, () => new Date("2026-01-02T00:00:00Z"));
    const scoped = { ...source, employerId: "sample-employer", requisitionNamespace: "sample-ats" };
    const raw = { ...rawJob, absolute_url: "https://example.com/jobs/123?posting=42", requisition_id: "  0012  " };
    const result = adapter.normalizeJob(raw, scoped);
    expect(result).toMatchObject({
      sourceJobId: "123", sourceUrl: raw.absolute_url, requisitionId: "0012",
      requisitionEvidence: { employerId: "sample-employer", namespace: "sample-ats", rawValue: "  0012  ",
        value: "0012", sourceId: "sample", sourceField: "requisition_id",
        sourceUrl: raw.absolute_url, observedAt: "2026-01-02T00:00:00.000Z" },
    });
    expect(adapter.normalizeJob(raw, source).requisitionEvidence).toBeUndefined();
    for (const requisition_id of [undefined, null, "   "]) {
      const missing = adapter.normalizeJob({ ...rawJob, requisition_id }, scoped);
      expect(missing.requisitionId).toBeUndefined();
      expect(missing.requisitionEvidence).toBeUndefined();
    }
  });

  it.skipIf(process.env.RESUME_RATT_LIVE_GREENHOUSE !== "true")(
    "normalizes real published jobs from Stripe's public board",
    async () => {
      const liveSource = {
        ...source,
        id: "stripe",
        companyName: "Stripe",
        boardId: "stripe",
        careersUrl: "https://stripe.com/jobs",
      };
      const adapter = new GreenhouseAdapter();
      const rawJobs = await adapter.fetchJobs(liveSource);
      expect(rawJobs.length).toBeGreaterThan(0);
      const normalized = rawJobs.map((raw) => adapter.normalizeJob(raw, liveSource));
      const job = normalized[0]!;
      expect(job.sourceUrl).toMatch(/^https:\/\//);
      console.log(`Live Greenhouse proof: ${rawJobs.length} jobs; first: ${job.title}`);
    },
    45000,
  );
});
