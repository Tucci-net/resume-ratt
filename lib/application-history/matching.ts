import { jobDetailUrl } from "../job-discovery/deduplication";
import type { DiscoveryJob } from "../job-discovery/model";
import { applicationState } from "./model";
import type { Application, ApplicationReview } from "./model";

type Relation = ApplicationReview["relation"];
type SourceBoard = { sourceId: string; providerId: string; boardId: string; enabled?: boolean; error?: string; continuousMonitoringSince?: string };

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function relation(job: DiscoveryJob, application: Application, boards: SourceBoard[]): Relation {
  const old = application.opening;
  const oldLocal = old.sourceKind === "pasted" || old.sourceKind === "url";
  if (job.sourceKind === "pasted" || job.sourceKind === "url" || oldLocal) {
    return job.sourceKind === old.sourceKind && old.jobId === job.id
      ? "EXACT" : "INSUFFICIENT_EVIDENCE";
  }
  const board = boards.find((item) => item.sourceId === job.sourceId && item.providerId === job.providerId)?.boardId;
  const samePosting = old.sourceId === job.sourceId && old.providerId === job.providerId &&
    old.sourceJobId === job.sourceJobId && old.boardId !== undefined && old.boardId === board;
  const sameEmployer = Boolean(old.employerId && job.employerId && old.employerId === job.employerId);
  const differentEmployer = Boolean(old.employerId && job.employerId && old.employerId !== job.employerId);
  const oldReq = old.requisitionEvidence;
  const newReq = job.requisitionEvidence;
  const sameNamespace = Boolean(sameEmployer && oldReq && newReq && oldReq.namespace === newReq.namespace);
  const sameReq = Boolean(sameNamespace && oldReq!.value === newReq!.value);
  const differentReq = Boolean(sameNamespace && oldReq!.value !== newReq!.value);
  const sameTitle = normalized(old.title) === normalized(job.title);
  const sameLocation = Boolean(old.location?.trim() && job.location?.trim() &&
    normalized(old.location) === normalized(job.location));
  const locationConflict = Boolean(old.location?.trim() && job.location?.trim() && !sameLocation);
  const oldUrls = [old.sourceUrl, old.applyUrl].filter((url): url is string => Boolean(url)).map(jobDetailUrl);
  const sharedUrl = [job.sourceUrl, job.applyUrl].map(jobDetailUrl).some((url) => url && oldUrls.includes(url));
  const changedPublication = Boolean(old.firstPublishedAt && job.firstPublishedAt && old.firstPublishedAt !== job.firstPublishedAt);
  const changedNamespace = Boolean(oldReq && newReq && oldReq.namespace !== newReq.namespace);
  const changedRequisition = Boolean(oldReq) !== Boolean(newReq) ||
    Boolean(old.requisitionId && job.requisitionId && old.requisitionId !== job.requisitionId);
  const changedProvider = old.providerId !== job.providerId;
  const reusedOnBoard = Boolean(old.boardId && old.boardId === board && old.providerId === job.providerId && old.sourceJobId !== job.sourceJobId);
  const changedPostingUrls = samePosting && (old.sourceUrl !== job.sourceUrl || old.applyUrl !== job.applyUrl);
  const changedHistoricalIdentity = samePosting && (
    (job.urlHistory ?? []).some((entry) => Date.parse(entry.observedAt) >= Date.parse(old.lastSeenAt) &&
      (entry.sourceUrl !== old.sourceUrl || entry.applyUrl !== old.applyUrl)) ||
    (job.requisitionEvidenceHistory ?? []).some((entry) => Date.parse(entry.observedAt) >= Date.parse(old.lastSeenAt) &&
      (!oldReq || entry.namespace !== oldReq.namespace || entry.value !== oldReq.value))
  );

  if ((samePosting || sameReq || sharedUrl) && (differentEmployer || differentReq || changedNamespace ||
      changedRequisition || changedProvider || changedPublication || changedPostingUrls || changedHistoricalIdentity || reusedOnBoard || !sameTitle || locationConflict)) return "PROBABLE";
  if (samePosting && !differentEmployer && !differentReq && sameTitle && !locationConflict) return "EXACT";
  if (sameEmployer && sameTitle && sameLocation && (sameReq || sharedUrl)) return "EXACT";
  if (differentReq) return "SAME_EMPLOYER_DIFFERENT_ROLE";
  if (samePosting || sameReq || sharedUrl || (sameEmployer && sameTitle)) return "PROBABLE";
  if (sameEmployer || !job.employerId || !old.employerId) return "INSUFFICIENT_EVIDENCE";
  return "NO_KNOWN_APPLICATION";
}

export function reviewApplications(jobs: DiscoveryJob[], applications: Application[], boards: SourceBoard[]): ApplicationReview {
  if (!applications.length) {
    return { relation: "NO_KNOWN_APPLICATION", reasons: ["No applications are recorded for this profile."], applicationIds: [], visibility: "NORMAL" };
  }
  const candidates = applications.map((application) => {
    const relations = jobs.map((job) => relation(job, application, boards));
    const result: Relation = relations.every((item) => item === "EXACT") ? "EXACT"
      : relations.some((item) => item === "EXACT" || item === "PROBABLE") ? "PROBABLE"
      : relations.every((item) => item === "SAME_EMPLOYER_DIFFERENT_ROLE") ? "SAME_EMPLOYER_DIFFERENT_ROLE"
      : relations.some((item) => item === "INSUFFICIENT_EVIDENCE" || item === "SAME_EMPLOYER_DIFFERENT_ROLE") ? "INSUFFICIENT_EVIDENCE"
      : "NO_KNOWN_APPLICATION";
    return { application, result };
  });
  const order: Relation[] = ["PROBABLE", "EXACT", "INSUFFICIENT_EVIDENCE", "SAME_EMPLOYER_DIFFERENT_ROLE", "NO_KNOWN_APPLICATION"];
  const selected = order.find((item) => candidates.some((candidate) => candidate.result === item))!;
  const matches = candidates.filter((candidate) => candidate.result === selected);
  let visibility: ApplicationReview["visibility"] = "NORMAL";
  const submitted = selected === "EXACT"
    ? matches.flatMap(({ application }) => applicationState(application).submissions)
    : [];
  if (submitted.length) {
    const possibleRepost = submitted.some((submission) => jobs.some((job) =>
      (job.reappearanceHistory ?? []).some((event) =>
        Date.parse(event.reappearedAt) > Date.parse(submission.occurredAt ?? submission.recordedAt)),
    ));
    const coverageUnknown = submitted.some((submission) => !submission.occurredAt || jobs.some((job) =>
      !job.appearanceTrackingSince || Date.parse(job.appearanceTrackingSince) > Date.parse(submission.occurredAt!) ||
      Boolean(job.missingSince) || job.status === "possibly-closed" ||
      !boards.some((board) => board.sourceId === job.sourceId && board.providerId === job.providerId &&
        board.enabled === true && !board.error && board.continuousMonitoringSince &&
        Date.parse(board.continuousMonitoringSince) <= Date.parse(submission.occurredAt!)) ||
      (job.appearanceCoverageGaps ?? []).some((gap) =>
        !gap.recoveredAt || Date.parse(gap.recoveredAt) >= Date.parse(submission.occurredAt!)),
    ));
    visibility = possibleRepost ? "POSSIBLE_REPOST" : coverageUnknown ? "COVERAGE_UNKNOWN" : "SUPPRESSED";
  }
  const reasons: Record<Relation, string> = {
    EXACT: "The selected source posting or scoped identity matches without contradictory evidence.",
    PROBABLE: "Some identity evidence overlaps, but a match is uncertain or conflicts.",
    SAME_EMPLOYER_DIFFERENT_ROLE: "The same employer has a different scoped requisition.",
    NO_KNOWN_APPLICATION: "No matching application is recorded for this profile.",
    INSUFFICIENT_EVIDENCE: "Available identity evidence cannot establish the relationship.",
  };
  const evidence = matches.map(({ application }) => application.opening.sourceKind === "pasted" || application.opening.sourceKind === "url"
    ? `Recorded ${application.opening.sourceKind === "url" ? "URL-imported" : "pasted"} job ${application.opening.jobId}.`
    : `Recorded ${application.opening.providerId} source ${application.opening.sourceId}, board ${application.opening.boardId ?? "unknown"}, posting ${application.opening.sourceJobId}` +
    (application.opening.requisitionEvidence ? `; requisition ${application.opening.requisitionEvidence.namespace}:${application.opening.requisitionEvidence.value}` : "") + ".",
  );
  return { relation: selected, reasons: [reasons[selected], ...evidence], applicationIds: matches.map(({ application }) => application.id), visibility };
}
