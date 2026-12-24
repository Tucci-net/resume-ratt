import { createHash } from "node:crypto";
import { applicationState } from "../application-history/model";
import type { Application } from "../application-history/model";
import type { DiscoveryJob } from "../job-discovery/model";
import type { JobReference, OpportunityMatch, ResearchHandoffRecord, ReviewedOpportunity } from "./model";

const TRACKING_PARAMETER = /^(utm_|gh_src$|source$|ref$|src$)/i;
const GREENHOUSE_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);

export function normalizeText(value: string | undefined): string {
  return (value ?? "").normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Comparable form of a posting URL: lowercase host without www, no fragment, no tracking parameters. */
export function normalizeUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMETER.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.host}${path}${url.search}`;
  } catch {
    return undefined;
  }
}

/** Greenhouse posting ID reported by a hosted board URL or an employer page's gh_jid parameter. */
export function greenhousePostingId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    const direct = GREENHOUSE_HOSTS.has(url.hostname.toLowerCase()) ? /^\/[^/]+\/jobs\/(\d{1,20})\/?$/.exec(url.pathname)?.[1] : undefined;
    const parameter = url.searchParams.get("gh_jid");
    return direct ?? (parameter && /^\d{1,20}$/.test(parameter) ? parameter : undefined);
  } catch {
    return undefined;
  }
}

export function opportunityFingerprint(value: { companyName?: string; title: string; postingUrl?: string }): string {
  return createHash("sha256")
    .update([normalizeText(value.companyName), normalizeText(value.title), normalizeUrl(value.postingUrl) ?? ""].join("\u0000"))
    .digest("hex");
}

function jobUrls(job: DiscoveryJob): string[] {
  if (job.sourceKind === "pasted") return job.userProvidedUrl ? [job.userProvidedUrl.url] : [];
  if (job.sourceKind === "url") return [job.urlImport.submittedUrl, job.urlImport.reportedPostingUrl];
  return [job.sourceUrl, job.applyUrl, ...(job.urlHistory ?? []).flatMap((entry) => [entry.sourceUrl, entry.applyUrl])];
}

function jobGreenhouseIds(job: DiscoveryJob): string[] {
  if (job.sourceKind === "url") return [job.urlImport.postingId];
  if (job.sourceKind !== "pasted" && job.providerId === "greenhouse") return [job.sourceJobId];
  return jobUrls(job).flatMap((url) => greenhousePostingId(url) ?? []);
}

function applicationUrls(application: Application): string[] {
  const opening = application.opening;
  return [
    opening.sourceUrl, opening.applyUrl, opening.userProvidedUrl?.url,
    opening.urlImport?.submittedUrl, opening.urlImport?.reportedPostingUrl,
  ].filter((value): value is string => Boolean(value));
}

function reference(job: DiscoveryJob, reason: string): JobReference {
  return {
    jobId: job.id, title: job.title, ...(job.companyName ? { companyName: job.companyName } : {}),
    sourceKind: job.sourceKind ?? "provider", status: job.status, reason,
  };
}

/**
 * Compares one reviewed opportunity with stored jobs, applications, and earlier handoffs.
 * Exact matches require a shared posting identity or an earlier save of the same opportunity;
 * employer + title agreement is only ever reported as a possible duplicate.
 */
export function matchOpportunity(
  opportunity: ReviewedOpportunity & { applicationIds?: string[] },
  jobs: DiscoveryJob[],
  applications: Application[],
  handoffs: ResearchHandoffRecord[],
  fingerprint: string = opportunityFingerprint(opportunity),
): OpportunityMatch {
  const url = normalizeUrl(opportunity.postingUrl);
  const greenhouseId = greenhousePostingId(opportunity.postingUrl);
  const employer = normalizeText(opportunity.companyName);
  const title = normalizeText(opportunity.title);
  const previousImports = handoffs.flatMap((handoff) => handoff.opportunities
    .filter((item) => item.fingerprint === fingerprint)
    .map((item) => ({ handoffId: handoff.id, receivedAt: handoff.receivedAt, jobId: item.jobId, disposition: item.disposition })));

  const exactJobs: JobReference[] = [];
  const possibleJobs: JobReference[] = [];
  for (const job of jobs) {
    const previous = previousImports.find((item) => item.jobId === job.id);
    if (previous) { exactJobs.push(reference(job, `Saved from an earlier research handoff (${previous.receivedAt})`)); continue; }
    if (url && jobUrls(job).some((candidate) => normalizeUrl(candidate) === url)) { exactJobs.push(reference(job, "Same posting URL")); continue; }
    if (greenhouseId && jobGreenhouseIds(job).includes(greenhouseId)) { exactJobs.push(reference(job, `Same Greenhouse posting ID ${greenhouseId}`)); continue; }
    if (title && normalizeText(job.title) === title) {
      const jobEmployer = normalizeText(job.companyName);
      if (employer && jobEmployer === employer) possibleJobs.push(reference(job, "Same employer and title; posting identity not confirmed"));
      else if (!employer || !jobEmployer) possibleJobs.push(reference(job, "Same title; employer unknown on one side"));
    }
  }

  const exactIds = new Set(exactJobs.map((job) => job.jobId));
  const matchedApplications: OpportunityMatch["applications"] = [];
  for (const application of applications) {
    const status = applicationState(application).status;
    const base = { applicationId: application.id, jobId: application.opening.jobId, status };
    if (exactIds.has(application.opening.jobId)) matchedApplications.push({ ...base, relation: "EXACT", reason: "Recorded for a matching job" });
    else if (url && applicationUrls(application).some((candidate) => normalizeUrl(candidate) === url)) matchedApplications.push({ ...base, relation: "EXACT", reason: "Same posting URL at application time" });
    else if (opportunity.applicationIds?.includes(application.id)) matchedApplications.push({ ...base, relation: "EXACT", reason: "Referenced by the research handoff" });
    else if (title && normalizeText(application.opening.title) === title &&
      (!employer || !application.opening.employerName || normalizeText(application.opening.employerName) === employer)) {
      matchedApplications.push({ ...base, relation: "POSSIBLE", reason: "Same title (and employer where known)" });
    }
  }
  return { exactJobs, possibleJobs, applications: matchedApplications, previousImports };
}
