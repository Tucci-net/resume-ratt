import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonApplicationRepository } from "../lib/application-history/repository";
import { applicationState } from "../lib/application-history/model";
import { reviewApplications } from "../lib/application-history/matching";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { getApplicationProfileId } from "../lib/application-history/profile";
import type { ConfiguredJobSource, NormalizedJob } from "../lib/job-discovery/model";

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-applications-"));
  directories.push(directory);
  return {
    directory,
    applications: new JsonApplicationRepository(path.join(directory, "applications"), () => new Date("2026-02-05T00:00:00Z")),
    jobs: new JsonJobRepository(path.join(directory, "jobs.json")),
  };
}
const source: ConfiguredJobSource = {
  id: "board", companyName: "Example", employerId: "example", requisitionNamespace: "issuer",
  providerId: "greenhouse", boardId: "example", careersUrl: "https://example.com/careers",
  enabled: true, priority: "normal", tags: [],
};
const boards = [{ sourceId: "board", providerId: "greenhouse", boardId: "example", enabled: true, continuousMonitoringSince: "2026-01-01T00:00:00Z" }];
const job: NormalizedJob = {
  id: "board:1", companyName: "Example", employerId: "example", title: "Engineer", location: "Boston, MA",
  providerId: "greenhouse", sourceId: "board", sourceJobId: "1",
  sourceUrl: "https://example.com/jobs/1?ref=x", applyUrl: "https://example.com/jobs/1?ref=x",
  requisitionId: "REQ-1", requisitionEvidence: { employerId: "example", namespace: "issuer", rawValue: "REQ-1",
    value: "REQ-1", sourceId: "board", sourceField: "requisition_id", sourceUrl: "https://example.com/jobs/1?ref=x", observedAt: "2026-01-01T00:00:00Z" },
  discoveredAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z",
  firstPublishedAt: "2026-01-01T00:00:00Z", status: "new", appearanceTrackingSince: "2026-01-01T00:00:00Z",
};

describe("application history", () => {
  it("persists separate attempts and immutable opening snapshots within each profile", async () => {
    const { directory, applications, jobs } = await setup();
    const link = { id: "snapshot-1", label: "Résumé snapshot", store: "BROWSER_LOCAL" as const };
    const first = await applications.create("user-a", job, "example", "SUBMITTED", undefined, link);
    const second = await applications.create("user-a", job, "example", "STARTED");
    await applications.create("user-b", job, "example", "SUBMITTED");
    await jobs.upsert({ ...job, title: "Changed after application", location: "Elsewhere" });
    expect(first.id).not.toBe(second.id);
    expect(first.events[0]).not.toHaveProperty("occurredAt");
    expect(first.resumeSnapshot).toEqual(link);
    expect(applicationState(second)).toMatchObject({ status: "STARTED", submissions: [] });
    const reopened = new JsonApplicationRepository(path.join(directory, "applications"));
    expect(await reopened.list("user-a")).toHaveLength(2);
    expect(await reopened.list("user-b")).toHaveLength(1);
    expect((await reopened.list("user-a"))[0]?.opening).toMatchObject({
      title: "Engineer", employerId: "example", boardId: "example", sourceUrl: job.sourceUrl,
      requisitionEvidence: { namespace: "issuer", value: "REQ-1" },
    });
    await expect(reopened.list("")).rejects.toThrow("profile");
    await expect(reopened.list("../user-a")).rejects.toThrow("profile");
  });

  it("derives explicit status and preserves corrections and retractions without inventing dates", async () => {
    const { applications } = await setup();
    let app = await applications.create("user-a", job, "example", "STARTED");
    app = await applications.append("user-a", app.id, { type: "SUBMITTED" });
    const submission = app.events[1]!.id;
    expect(applicationState(app)).toMatchObject({ status: "SUBMITTED", submissions: [{ occurredAt: undefined }] });
    app = await applications.append("user-a", app.id, { type: "STATUS_RECORDED", status: "INTERVIEWING" });
    const interview = app.events[2]!.id;
    app = await applications.append("user-a", app.id, { type: "CORRECTION", referencesEventId: interview, reason: "Wrong stage",
      replacement: { type: "STATUS_RECORDED", status: "ACKNOWLEDGED" } });
    expect(applicationState(app).status).toBe("ACKNOWLEDGED");
    const correction = app.events[3]!.id;
    await expect(applications.append("user-a", app.id, { type: "RETRACTION", referencesEventId: interview, reason: "Already corrected" })).rejects.toThrow("already");
    app = await applications.append("user-a", app.id, { type: "RETRACTION", referencesEventId: correction, reason: "Wrong update" });
    expect(applicationState(app).status).toBe("SUBMITTED");
    app = await applications.append("user-a", app.id, { type: "RETRACTION", referencesEventId: submission, reason: "Not submitted" });
    expect(applicationState(app)).toMatchObject({ status: "STARTED", submissions: [] });
    expect(app.events).toHaveLength(6);
    await expect(applications.append("user-b", app.id, { type: "STARTED" })).rejects.toThrow("not found");
    await expect(applications.append("user-a", app.id, { type: "SUBMITTED", occurredAt: "2030-01-01T00:00:00Z" })).rejects.toThrow("future");
  });

  it("uses scoped identity conservatively and preserves changed or reused identifiers for review", async () => {
    const { applications } = await setup();
    const app = await applications.create("user-a", job, "example", "SUBMITTED", "2026-02-01T00:00:00Z");
    const match = (item: NormalizedJob) => reviewApplications([item], [app], boards);
    expect(match(job)).toMatchObject({ relation: "EXACT", visibility: "SUPPRESSED" });
    expect(match({ ...job, title: "Senior Engineer" }).relation).toBe("PROBABLE");
    expect(match({ ...job, location: "Seattle, WA" }).relation).toBe("PROBABLE");
    expect(match({ ...job, firstPublishedAt: "2026-02-02T00:00:00Z" }).relation).toBe("PROBABLE");
    expect(match({ ...job, requisitionEvidence: undefined }).relation).toBe("PROBABLE");
    expect(match({ ...job, sourceUrl: "https://example.com/jobs/1?ref=new", applyUrl: "https://example.com/jobs/1?ref=new" }).relation).toBe("PROBABLE");
    expect(match({ ...job, applyUrl: "https://example.com/jobs/1?ref=new" }).relation).toBe("PROBABLE");
    expect(match({ ...job, urlHistory: [{ sourceUrl: "https://example.com/jobs/2", applyUrl: "https://example.com/jobs/2", observedAt: "2026-02-02T00:00:00Z" }] }).relation).toBe("PROBABLE");
    const other = { ...job, id: "other:2", sourceId: "other", sourceJobId: "2", providerId: "lever" as const,
      sourceUrl: "https://other.example.com/jobs/2", applyUrl: "https://other.example.com/jobs/2",
      requisitionEvidence: { ...job.requisitionEvidence!, sourceId: "other" } };
    expect(match({ ...other, providerId: "greenhouse" }).relation).toBe("EXACT");
    expect(match(other).relation).toBe("PROBABLE");
    expect(match({ ...job, id: "board:2", sourceJobId: "2", sourceUrl: "https://example.com/jobs/2", applyUrl: "https://example.com/jobs/2" }).relation).toBe("PROBABLE");
    const otherReq = { ...other, requisitionEvidence: { ...other.requisitionEvidence, value: "REQ-2", rawValue: "REQ-2" } };
    expect(match(otherReq).relation).toBe("SAME_EMPLOYER_DIFFERENT_ROLE");
    expect(match({ ...other, requisitionEvidence: { ...other.requisitionEvidence, namespace: "different" } }).relation).toBe("PROBABLE");
    expect(match({ ...other, employerId: "different", requisitionEvidence: { ...other.requisitionEvidence, employerId: "different" } }).relation).toBe("NO_KNOWN_APPLICATION");
    expect(match({ ...other, requisitionEvidence: undefined }).relation).toBe("PROBABLE");
    const unscoped = await applications.create("user-a", { ...job, employerId: undefined, requisitionEvidence: undefined }, "example", "STARTED");
    expect(reviewApplications([{ ...other, requisitionEvidence: undefined, title: "Unrelated" }], [unscoped], boards).relation).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("keeps a different scoped role eligible after rejection and does not equate provider collisions", async () => {
    const { applications } = await setup();
    let app = await applications.create("user-a", job, "example", "SUBMITTED", "2026-02-01T00:00:00Z");
    app = await applications.append("user-a", app.id, { type: "STATUS_RECORDED", status: "REJECTED" });
    const differentRole = {
      ...job, id: "board:2", sourceJobId: "2", title: "Other Engineer",
      sourceUrl: "https://example.com/jobs/2", applyUrl: "https://example.com/jobs/2",
      requisitionId: "REQ-2", requisitionEvidence: { ...job.requisitionEvidence!, value: "REQ-2", rawValue: "REQ-2" },
    };
    expect(reviewApplications([differentRole], [app], boards)).toMatchObject({
      relation: "SAME_EMPLOYER_DIFFERENT_ROLE", visibility: "NORMAL",
    });
    const collision = { ...differentRole, sourceId: "other", providerId: "lever" as const,
      sourceJobId: job.sourceJobId, employerId: "another-employer",
      requisitionEvidence: { ...differentRole.requisitionEvidence, employerId: "another-employer", value: "REQ-1", rawValue: "REQ-1" } };
    expect(reviewApplications([collision], [app], boards)).toMatchObject({ relation: "NO_KNOWN_APPLICATION", visibility: "NORMAL" });
  });

  it("retains uncertain identity and reappearance coverage rather than hiding jobs", async () => {
    const { applications } = await setup();
    const app = await applications.create("user-a", job, "example", "SUBMITTED");
    expect(reviewApplications([job], [app], boards)).toMatchObject({ relation: "EXACT", visibility: "COVERAGE_UNKNOWN" });
    const changed = { ...job, title: "Different Engineer" };
    expect(reviewApplications([changed], [app], boards)).toMatchObject({ relation: "PROBABLE", visibility: "NORMAL" });
    const repost = { ...job, reappearanceHistory: [{ reappearedAt: "2026-02-06T00:00:00Z" }] };
    expect(reviewApplications([repost], [app], boards)).toMatchObject({ relation: "EXACT", visibility: "POSSIBLE_REPOST" });
    expect(reviewApplications([job], [], boards).relation).toBe("NO_KNOWN_APPLICATION");
    expect(reviewApplications([job], [await applications.create("user-a", job, "example", "SUBMITTED", "2026-02-01T00:00:00Z")],
      [{ ...boards[0]!, enabled: false }]).visibility).toBe("COVERAGE_UNKNOWN");
    const dated = await applications.create("user-a", job, "example", "SUBMITTED", "2026-02-01T00:00:00Z");
    expect(reviewApplications([job], [dated], [{ ...boards[0]!, continuousMonitoringSince: undefined }]).visibility).toBe("COVERAGE_UNKNOWN");
  });

  it("requires an explicitly selected profile for application history", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CAREER_PROFILE_ID", "");
    expect(getApplicationProfileId()).toBeNull();
    vi.stubEnv("CAREER_PROFILE_ID", "user-a");
    expect(getApplicationProfileId()).toBe("user-a");
  });

  it("records missing/reappearance transitions and failed-refresh coverage gaps", async () => {
    const { jobs, applications } = await setup();
    await jobs.successfulRefresh(source, [job], "2026-01-01T00:00:00Z");
    await jobs.setPull(job.id, 4, "Interest");
    const original = (await jobs.get(job.id))!;
    const app = await applications.create("user-a", original, "example", "SUBMITTED", "2026-02-01T00:00:00Z");
    expect(reviewApplications([original], [app], boards).visibility).toBe("SUPPRESSED");
    await jobs.failedRefresh(source, "2026-02-02T00:00:00Z", "offline");
    expect((await jobs.get(job.id))?.status).toBe("new");
    expect(reviewApplications([(await jobs.get(job.id))!], [app], boards).visibility).toBe("COVERAGE_UNKNOWN");
    await jobs.successfulRefresh(source, [job], "2026-02-03T00:00:00Z");
    expect(reviewApplications([(await jobs.get(job.id))!], [app], boards).visibility).toBe("COVERAGE_UNKNOWN");
    await jobs.successfulRefresh(source, [], "2026-02-04T00:00:00Z");
    expect((await jobs.get(job.id))?.missingSince).toBe("2026-02-04T00:00:00Z");
    await jobs.successfulRefresh(source, [job], "2026-02-05T00:00:00Z");
    const restored = (await jobs.get(job.id))!;
    expect(restored).toMatchObject({ status: "new", pull: 4, reappearanceHistory: [
      { missingAt: "2026-02-04T00:00:00Z", reappearedAt: "2026-02-05T00:00:00Z" },
    ] });
    expect(reviewApplications([restored], [app], boards).visibility).toBe("POSSIBLE_REPOST");
    expect((await applications.list("user-a"))[0]?.opening.reappearanceHistory).toBeUndefined();
  });

  it("surfaces storage failures without overwriting existing data", async () => {
    const { directory } = await setup();
    const blocked = path.join(directory, "not-a-directory");
    await writeFile(blocked, "keep", "utf8");
    const repo = new JsonApplicationRepository(blocked);
    await expect(repo.create("user-a", job, "example", "STARTED")).rejects.toThrow();
    expect(await readFile(blocked, "utf8")).toBe("keep");
  });
});
