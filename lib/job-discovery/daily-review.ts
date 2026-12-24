import { applicationState, pendingFollowUps } from "../application-history/model";
import type { Application } from "../application-history/model";
import type { DiscoveryJob } from "./model";
import type { JobResearchSummary } from "../research-handoff/model";

const AWAITING_EMPLOYER = new Set(["SUBMITTED", "ACKNOWLEDGED", "INTERVIEWING", "OFFER"]);

export type DailyOpportunity = {
  id: string;
  sightings: Array<{ job: DiscoveryJob; match: { classification: string } }>;
};
export type DailyItem = { key: string; title: string; employer?: string; detail: string; nextAction: string; jobId?: string; application?: boolean };

function dueDate(value: string): number {
  // A plain date is due from the start of that local day.
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`).getTime() : Date.parse(value);
}

export function dailyQueues(opportunities: DailyOpportunity[], applications: Application[], research: Record<string, JobResearchSummary>, now: Date) {
  const appliedJobIds = new Set(applications.map((application) => application.opening.jobId));
  const queue = (status: (job: DiscoveryJob) => boolean) => opportunities.flatMap((opportunity) => {
    const sighting = opportunity.sightings.find(({ job, match }) => status(job) && match.classification !== "SKIP");
    if (!sighting || opportunity.sightings.some(({ job }) => appliedJobIds.has(job.id))) return [];
    const { job } = sighting;
    const summary = research[job.id];
    return [{
      key: job.id, title: job.title, employer: job.companyName, jobId: job.id,
      detail: `Job ${job.id}${summary ? ` · Research attached (${summary.count})` : ""}`,
      nextAction: summary?.nextAction ?? "",
    }];
  });
  const review: DailyItem[] = queue((job) => job.status === "new" || job.status === "reviewing")
    .map((item) => ({ ...item, nextAction: item.nextAction || "Review requirements and decide: Save or Dismiss." }));
  const selected: DailyItem[] = queue((job) => job.status === "saved")
    .map((item) => ({ ...item, nextAction: item.nextAction || "Tailor a resume, apply on the employer site, then record the application." }));

  const jobs = new Map(opportunities.flatMap((opportunity) => opportunity.sightings.map(({ job }) => [job.id, job] as const)));
  const inProgress: DailyItem[] = [];
  const awaiting: DailyItem[] = [];
  const followUps: DailyItem[] = [];
  for (const application of applications) {
    const { status } = applicationState(application);
    const base = { title: application.opening.title, employer: application.opening.employerName, ...(jobs.has(application.opening.jobId) ? { jobId: application.opening.jobId } : {}), application: true };
    if (status === "STARTED") inProgress.push({ ...base, key: application.id, detail: `Application ${application.id} · STARTED`, nextAction: "Finish and submit on the employer site, then record the confirmed submission." });
    if (AWAITING_EMPLOYER.has(status)) awaiting.push({ ...base, key: application.id, detail: `Application ${application.id} · ${status}`, nextAction: "Wait for the employer, or plan a follow-up." });
    for (const followUp of pendingFollowUps(application, now).filter((item) => item.due)) {
      followUps.push({ ...base, key: followUp.eventId, detail: `Application ${application.id} · ${status} · Due ${followUp.dueAt}`, nextAction: followUp.note ?? "Follow up, then mark the follow-up done." });
    }
  }
  for (const [jobId, summary] of Object.entries(research)) {
    const job = jobs.get(jobId);
    if (!job || !summary.followUpDate || dueDate(summary.followUpDate) > now.getTime() || job.status === "dismissed") continue;
    followUps.push({ key: `research-${jobId}`, title: job.title, employer: job.companyName, jobId, detail: `Job ${jobId} · Research follow-up date ${summary.followUpDate}`, nextAction: summary.nextAction ?? "Revisit this opportunity." });
  }
  return { review, selected, inProgress, followUps, awaiting };
}
