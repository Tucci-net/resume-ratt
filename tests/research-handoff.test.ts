import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { submissionConfirmationError } from "../lib/application-history/confirmation";
import { ApplicationSchema, applicationState, pendingFollowUps } from "../lib/application-history/model";
import { JsonApplicationRepository } from "../lib/application-history/repository";
import type { NormalizedJob } from "../lib/job-discovery/model";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { greenhousePostingId, matchOpportunity, normalizeUrl } from "../lib/research-handoff/matching";
import { editedFields, researchDescriptionDraft } from "../lib/research-handoff/model";
import { parseResearchHandoff } from "../lib/research-handoff/parse";
import { JsonResearchHandoffRepository } from "../lib/research-handoff/repository";
import { ResearchHandoffError, ResearchHandoffService } from "../lib/research-handoff/service";
import { dailyQueues } from "../lib/job-discovery/daily-review";

// All employers, postings and people below are synthetic.
const providerJob: NormalizedJob = {
  id: "board:777", companyName: "Synthetic Health", title: "Platform Engineer", location: "Portland, OR",
  providerId: "greenhouse", sourceId: "board", sourceJobId: "777",
  sourceUrl: "https://boards.greenhouse.io/synthetichealth/jobs/777", applyUrl: "https://boards.greenhouse.io/synthetichealth/jobs/777",
  discoveredAt: "2026-03-01T00:00:00.000Z", lastSeenAt: "2026-03-02T00:00:00.000Z", status: "new",
};

function handoff(opportunities: unknown[], extra: Record<string, unknown> = {}) {
  return JSON.stringify({ format: "resume-ratt.research-handoff", version: 1, generatedBy: "Synthetic assistant", opportunities, ...extra }, null, 2);
}
const twoOpportunities = handoff([
  {
    employer: "Synthetic Health", title: "Platform Engineer",
    postingUrl: "https://boards.greenhouse.io/synthetichealth/jobs/777?gh_src=abc#apply",
    requiredQualifications: ["Linux administration"], recommendation: "Apply",
  },
  {
    employer: "Synthetic Utility", title: "Automation Engineer", postingUrl: "https://careers.synthetic-utility.example/jobs/42",
    location: "Hillsboro, OR", compensation: null, employmentType: "", requiredQualifications: ["PLC programming"],
    preferredQualifications: ["Python"], concerns: ["Onsite five days"], nextAction: "Tailor resume", followUpDate: "2026-03-10",
    surprise: "ignored",
  },
]);

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function setup(now = new Date("2026-03-05T12:00:00.000Z")) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-research-"));
  directories.push(directory);
  const jobs = new JsonJobRepository(path.join(directory, "jobs.json"));
  await jobs.upsert(providerJob);
  const applications = new JsonApplicationRepository(path.join(directory, "applications"), () => now);
  const handoffs = new JsonResearchHandoffRepository(path.join(directory, "research-handoffs.json"));
  const service = new ResearchHandoffService({ jobs, applications: () => applications.list("user-a"), handoffs, now: () => now });
  return { directory, jobs, applications, handoffs, service };
}

async function saveDefaults(service: ResearchHandoffService, text: string) {
  const preview = await service.preview(text);
  return service.save(text, preview.opportunities.flatMap((item): unknown[] => {
    if (!item.ok) return [];
    const { action, jobId } = item.defaultAction;
    if (action === "skip") return [{ index: item.index, action }];
    if (action === "attach") return [{ index: item.index, action, jobId, reviewed: item.proposed }];
    return [{ index: item.index, action, reviewed: item.proposed }];
  }));
}

describe("research handoff parsing", () => {
  it("reads raw JSON and fenced JSON, keeps unknown values unknown, and reports ignored fields", () => {
    for (const text of [twoOpportunities, `Here is my research.\n\n\`\`\`json\n${twoOpportunities}\n\`\`\`\nGood luck!`]) {
      const parsed = parseResearchHandoff(text);
      expect(parsed.kind).toBe("structured");
      if (parsed.kind !== "structured") continue;
      expect(parsed.generatedBy).toBe("Synthetic assistant");
      const second = parsed.opportunities[1]!;
      expect(second.ok).toBe(true);
      if (!second.ok) continue;
      expect(second.research).not.toHaveProperty("compensation");
      expect(second.research).not.toHaveProperty("employmentType");
      expect(second.ignoredFields).toEqual(["surprise"]);
    }
  });

  it("validates each opportunity independently", () => {
    const parsed = parseResearchHandoff(handoff([{ title: "Valid" }, { employer: "No title" }, { title: "Bad URL", postingUrl: "javascript:alert(1)" }]));
    expect(parsed.kind === "structured" && parsed.opportunities.map((item) => item.ok)).toEqual([true, false, false]);
  });

  it("falls back to prose for Markdown, unsupported versions, and malformed envelopes", () => {
    expect(parseResearchHandoff("# Notes\nSynthetic Health is hiring.").kind).toBe("prose");
    expect(parseResearchHandoff(handoff([{ title: "x" }], { version: 2 }))).toMatchObject({ kind: "prose", reason: expect.stringContaining("Unsupported") });
    expect(parseResearchHandoff(handoff([]))).toMatchObject({ kind: "prose", reason: expect.stringContaining("invalid") });
  });

  it("labels compiled descriptions as assistant research and tracks edited fields", () => {
    const research = { title: "Automation Engineer", requiredQualifications: ["PLC programming"] };
    expect(researchDescriptionDraft(research)).toContain("assistant-generated; not the employer's posting text");
    expect(researchDescriptionDraft({ ...research, description: "Posting text" })).toBe("Posting text");
    expect(editedFields(research, { title: "Automation Engineer II", description: researchDescriptionDraft(research) })).toEqual(["title"]);
  });
});

describe("research handoff matching", () => {
  it("normalizes posting URLs and Greenhouse IDs", () => {
    expect(normalizeUrl("https://WWW.Example.com/jobs/1/?utm_source=x&b=2#top")).toBe("https://example.com/jobs/1?b=2");
    expect(greenhousePostingId("https://job-boards.greenhouse.io/acme/jobs/123")).toBe("123");
    expect(greenhousePostingId("https://acme.example/careers?gh_jid=456")).toBe("456");
  });

  it("treats shared posting identity as exact and employer+title as only possible", () => {
    const byUrl = matchOpportunity({ title: "Different title", postingUrl: "https://acme.example/careers?gh_jid=777" }, [providerJob], [], []);
    expect(byUrl.exactJobs.map((job) => job.reason)).toEqual(["Same Greenhouse posting ID 777"]);
    const byName = matchOpportunity({ title: "platform engineer", companyName: "SYNTHETIC HEALTH" }, [providerJob], [], []);
    expect(byName.exactJobs).toEqual([]);
    expect(byName.possibleJobs).toHaveLength(1);
  });
});

describe("research handoff save", () => {
  it("previews without writing and cancelling leaves no data", async () => {
    const { directory, service } = await setup();
    const preview = await service.preview(twoOpportunities);
    expect(preview.opportunities.map((item) => item.ok && item.defaultAction.action)).toEqual(["attach", "create"]);
    expect(await service.save(twoOpportunities, [{ index: 0, action: "skip" }, { index: 1, action: "skip" }])).toEqual({ saved: [], skipped: [0, 1] });
    expect(await readdir(directory)).toEqual(["jobs.json"]);
  });

  it("creates pasted jobs, attaches to provider jobs without changing them, and never creates applications", async () => {
    const { jobs, applications, handoffs, service } = await setup();
    const before = await jobs.get(providerJob.id);
    const result = await saveDefaults(service, twoOpportunities);
    expect(result.saved.map((item) => item.disposition)).toEqual(["attached", "created"]);
    expect(await jobs.get(providerJob.id)).toEqual(before);
    const created = await jobs.get(result.saved[1]!.jobId);
    expect(created).toMatchObject({
      sourceKind: "pasted", companyName: "Synthetic Utility", location: "Hillsboro, OR", status: "new",
      userProvidedUrl: { url: "https://careers.synthetic-utility.example/jobs/42", verification: "UNVERIFIED" },
    });
    expect(created).not.toHaveProperty("providerId");
    expect(created).not.toHaveProperty("compensation");
    expect(await applications.list("user-a")).toEqual([]);
    const [record] = await handoffs.list();
    expect(record).toMatchObject({ format: "structured", originalText: twoOpportunities, generatedBy: "Synthetic assistant" });
    expect(record!.opportunities[1]!.research).toMatchObject({ concerns: ["Onsite five days"] });
    expect(await handoffs.summaries()).toMatchObject({ [created!.id]: { count: 1, nextAction: "Tailor resume", followUpDate: "2026-03-10" } });
  });

  it("re-importing the same handoff defaults to skip and refuses duplicate creation", async () => {
    const { jobs, service } = await setup();
    const first = await saveDefaults(service, twoOpportunities);
    const preview = await service.preview(twoOpportunities);
    expect(preview.previousHandoffs).toHaveLength(1);
    expect(preview.opportunities.map((item) => item.ok && item.defaultAction.action)).toEqual(["skip", "skip"]);
    expect(await saveDefaults(service, twoOpportunities)).toMatchObject({ saved: [] });
    const second = preview.opportunities[1]!;
    if (!second.ok) throw new Error("expected valid opportunity");
    const duplicate = service.save(twoOpportunities, [{ index: 1, action: "create", reviewed: second.proposed }]);
    await expect(duplicate).rejects.toMatchObject({ status: 409, details: { existingJobId: first.saved[1]!.jobId } });
    expect(await jobs.list()).toHaveLength(2);
  });

  it("identifies jobs already applied to", async () => {
    const { applications, service } = await setup();
    await applications.create("user-a", providerJob, "board", "SUBMITTED");
    const preview = await service.preview(twoOpportunities);
    const first = preview.opportunities[0]!;
    expect(first.ok && first.match.applications).toEqual([expect.objectContaining({ relation: "EXACT", status: "SUBMITTED" })]);
  });

  it("keeps prose for manual review and validates before any write", async () => {
    const { directory, jobs, handoffs, service } = await setup();
    const prose = "Synthetic Museum is hiring a Systems Administrator. Pay unknown.";
    const preview = await service.preview(prose);
    expect(preview).toMatchObject({ format: "prose", opportunities: [{ ok: true, proposed: { title: "", description: prose }, defaultAction: { action: "skip" } }] });
    await expect(service.save(prose, [{ index: 0, action: "attach", jobId: "missing", reviewed: { title: "Systems Administrator" } }])).rejects.toBeInstanceOf(ResearchHandoffError);
    await expect(service.save(prose, [{ index: 3, action: "skip" }])).rejects.toMatchObject({ status: 400 });
    expect(await readdir(directory)).toEqual(["jobs.json"]);
    const saved = await service.save(prose, [{ index: 0, action: "create", inboxStatus: "saved", reviewed: { title: "Systems Administrator", companyName: "Synthetic Museum", description: prose } }]);
    expect(await jobs.get(saved.saved[0]!.jobId)).toMatchObject({ status: "saved", title: "Systems Administrator" });
    expect((await handoffs.list())[0]).toMatchObject({ format: "prose", originalText: prose, opportunities: [{ editedFields: ["companyName", "description", "title"] }] });
  });
});

describe("application recording safeguards", () => {
  it("requires explicit confirmation for submissions and confirmed historical times", () => {
    expect(submissionConfirmationError({ action: "create", type: "SUBMITTED" })).toBeTruthy();
    expect(submissionConfirmationError({ action: "create", type: "SUBMITTED", confirmSubmitted: true })).toBeUndefined();
    expect(submissionConfirmationError({ action: "create", type: "SUBMITTED", confirmSubmitted: true, occurredAt: "2026-03-01T10:00:00Z" })).toBeTruthy();
    expect(submissionConfirmationError({ action: "create", type: "SUBMITTED", confirmSubmitted: true, confirmOccurredAt: true, occurredAt: "2026-03-01T10:00:00Z" })).toBeUndefined();
    expect(submissionConfirmationError({ action: "create", type: "STARTED" })).toBeUndefined();
    expect(submissionConfirmationError({ action: "event", event: { type: "SUBMITTED" } })).toBeTruthy();
    expect(submissionConfirmationError({ action: "event", event: { type: "CORRECTION", replacement: { type: "SUBMITTED" } } })).toBeTruthy();
  });

  it("tracks follow-ups without changing status and keeps legacy records readable", async () => {
    const { directory, applications } = await setup();
    const created = await applications.create("user-a", providerJob, "board", "SUBMITTED");
    const planned = await applications.append("user-a", created.id, { type: "FOLLOW_UP_PLANNED", dueAt: "2026-03-04T00:00:00.000Z", note: "Email recruiter" });
    const followUpId = planned.events[1]!.id;
    expect(applicationState(planned).status).toBe("SUBMITTED");
    expect(pendingFollowUps(planned, new Date("2026-03-05T00:00:00Z"))).toEqual([{ eventId: followUpId, dueAt: "2026-03-04T00:00:00.000Z", note: "Email recruiter", due: true }]);
    const done = await applications.append("user-a", created.id, { type: "FOLLOW_UP_DONE", followUpEventId: followUpId });
    expect(pendingFollowUps(done, new Date("2026-03-05T00:00:00Z"))).toEqual([]);
    await expect(applications.append("user-a", created.id, { type: "FOLLOW_UP_DONE", followUpEventId: followUpId })).rejects.toThrow("already marked done");
    await expect(applications.append("user-a", created.id, { type: "RETRACTION", referencesEventId: followUpId, reason: "x" })).rejects.toThrow();

    const file = (await readdir(path.join(directory, "applications")))[0]!;
    const stored = JSON.parse(await readFile(path.join(directory, "applications", file), "utf8"));
    const legacy = { ...stored.applications[0], events: [stored.applications[0].events[0]] };
    expect(ApplicationSchema.safeParse(legacy).success).toBe(true);
    await writeFile(path.join(directory, "applications", file), JSON.stringify({ ...stored, applications: [legacy] }));
    expect(applicationState((await applications.list("user-a"))[0]!).status).toBe("SUBMITTED");
  });
});

describe("daily review queues", () => {
  it("separates review, selected, in-progress, follow-up and awaiting-response work", async () => {
    const { applications } = await setup();
    const saved = { ...providerJob, id: "board:2", sourceJobId: "2", title: "Saved role", status: "saved" as const };
    const started = { ...providerJob, id: "board:3", sourceJobId: "3", title: "Started role", status: "saved" as const };
    const submitted = { ...providerJob, id: "board:4", sourceJobId: "4", title: "Submitted role", status: "saved" as const };
    const startedApplication = await applications.create("user-a", started, "board", "STARTED");
    const submittedApplication = await applications.create("user-a", submitted, "board", "SUBMITTED");
    await applications.append("user-a", submittedApplication.id, { type: "FOLLOW_UP_PLANNED", dueAt: "2026-03-01T00:00:00.000Z" });
    const opportunity = (job: NormalizedJob) => ({ id: job.id, sightings: [{ job, match: { classification: "REVIEW" } }] });
    const queues = dailyQueues(
      [providerJob, saved, started, submitted].map(opportunity),
      await applications.list("user-a"),
      { [saved.id]: { count: 1, latestReceivedAt: "2026-03-01T00:00:00Z", followUpDate: "2026-03-05", nextAction: "Ask referral" } },
      new Date("2026-03-05T12:00:00"),
    );
    expect(queues.review.map((item) => item.title)).toEqual(["Platform Engineer"]);
    expect(queues.selected).toEqual([expect.objectContaining({ title: "Saved role", nextAction: "Ask referral" })]);
    expect(queues.inProgress.map((item) => item.key)).toEqual([startedApplication.id]);
    expect(queues.awaiting.map((item) => item.key)).toEqual([submittedApplication.id]);
    expect(queues.followUps.map((item) => item.title).sort()).toEqual(["Saved role", "Submitted role"]);
  });
});
