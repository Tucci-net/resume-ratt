import { activeEvents, applicationState, effectiveEvent } from "../application-history/model";
import type { Application, ApplicationReview } from "../application-history/model";
import { hasPhrase } from "./matching";
import type { JobMatch } from "./matching";
import type { DiscoveryJob, JobStatus } from "./model";

export type RoleFamilyOption = { id: string; label: string; terms: string[] };
type Classification = JobMatch["classification"];
type ApplicationFilterStatus = ReturnType<typeof applicationState>["status"] | "NONE";

export type InboxFilters = {
  search: string;
  source: string;
  location: string;
  roleFamily: string;
  reviewStatus: string;
  applicationStatus: string;
  compensation: "all" | "known" | "unknown";
  includeUnknown: boolean;
  sort: "current" | "newest" | "closing" | "pull" | "relevance";
};

export const defaultInboxFilters: InboxFilters = {
  search: "", source: "", location: "", roleFamily: "", reviewStatus: "",
  applicationStatus: "", compensation: "all", includeUnknown: true, sort: "current",
};

type Candidate = {
  title: string;
  employer?: string;
  description?: string;
  location?: string;
  providerId?: string;
  sourceId?: string;
  sourceKind?: "provider" | "pasted" | "url";
  reviewStatus?: JobStatus;
  roleFamilies: string[];
  compensationKnown: boolean;
  publishedAt?: string;
  newestAt?: string;
  closingDate?: string;
  pull?: number;
  classification?: Classification;
};

export type InboxEntry<T> = {
  item: T;
  candidates: Candidate[];
  applicationStatuses: ApplicationFilterStatus[];
};

type Sighting = { job: DiscoveryJob; match: Pick<JobMatch, "classification"> };
export type InboxOpportunity = {
  sightings: Sighting[];
  applicationReview?: ApplicationReview;
};

function roleFamilies(title: string, families: RoleFamilyOption[]): string[] {
  return families.filter((family) => family.terms.some((term) => hasPhrase(title, term)))
    .map((family) => family.id);
}

function candidate(sighting: Sighting, families: RoleFamilyOption[]): Candidate {
  const { job, match } = sighting;
  return {
    title: job.title, employer: job.companyName, description: job.description, location: job.location,
    providerId: job.providerId, sourceId: job.sourceId, sourceKind: job.sourceKind ?? "provider",
    reviewStatus: job.status, roleFamilies: roleFamilies(job.title, families),
    compensationKnown: job.compensation?.minimum !== undefined || job.compensation?.maximum !== undefined,
    publishedAt: job.firstPublishedAt ?? job.discoveredAt, closingDate: job.closingDate,
    pull: job.pull, classification: match.classification,
  };
}

function opportunityApplicationStatuses(review: ApplicationReview | undefined, applications: Application[] | undefined): ApplicationFilterStatus[] {
  if (!review || !applications) return ["UNKNOWN"];
  if (review.relation === "NO_KNOWN_APPLICATION") return ["NONE"];
  if (review.relation !== "EXACT") return ["UNKNOWN"];
  const statuses = review.applicationIds.map((id) => {
    const application = applications.find((item) => item.id === id);
    return application ? applicationState(application).status : "UNKNOWN";
  });
  return statuses.length ? statuses : ["UNKNOWN"];
}

function mostRecentApplicationActivity(application: Application): string {
  const timestamps = activeEvents(application).flatMap((event) => {
    const value = effectiveEvent(event);
    if (!value) return [];
    return [value.occurredAt ?? event.recordedAt];
  });
  return timestamps.length
    ? timestamps.reduce((latest, timestamp) =>
      Date.parse(timestamp) > Date.parse(latest) ? timestamp : latest,
    )
    : application.createdAt;
}

export function opportunityEntry<T extends InboxOpportunity>(
  opportunity: T, applications: Application[] | undefined, families: RoleFamilyOption[],
): InboxEntry<T> {
  return {
    item: opportunity,
    candidates: opportunity.sightings.map((item) => candidate(item, families)),
    applicationStatuses: opportunityApplicationStatuses(opportunity.applicationReview, applications),
  };
}

export function applicationEntry(
  application: Application, opportunities: InboxOpportunity[], families: RoleFamilyOption[],
): InboxEntry<Application> {
  const opening = application.opening;
  const sighting = opportunities
    .filter((opportunity) => opportunity.applicationReview?.relation === "EXACT" &&
      opportunity.applicationReview.applicationIds.includes(application.id))
    .flatMap((opportunity) => opportunity.sightings)
    .find(({ job }) => job.id === opening.jobId);
  const current = sighting ? candidate(sighting, families) : undefined;
  const recordedFamily = application.applicationContext?.classification.roleFamilyId;
  return {
    item: application,
    candidates: [{
      title: opening.title,
      employer: opening.employerName,
      description: opening.description ?? current?.description,
      location: opening.location ?? current?.location,
      providerId: opening.providerId,
      sourceId: opening.sourceId,
      sourceKind: opening.sourceKind ?? (opening.providerId ? "provider" : undefined),
      reviewStatus: current?.reviewStatus,
      roleFamilies: recordedFamily ? [recordedFamily] : roleFamilies(opening.title, families),
      compensationKnown: current?.compensationKnown ?? false,
      publishedAt: opening.firstPublishedAt ?? opening.discoveredAt,
      newestAt: mostRecentApplicationActivity(application),
      closingDate: current?.closingDate,
      pull: current?.pull,
      classification: current?.classification,
    }],
    applicationStatuses: [applicationState(application).status],
  };
}

type Result = "match" | "unknown" | "no";
const text = (value: string) => value.trim().toLocaleLowerCase();

function candidateMatch(item: Candidate, filters: InboxFilters): Result {
  const checks: Result[] = [];
  const query = text(filters.search);
  if (query) {
    const fields = [item.title, item.employer, item.description];
    checks.push(fields.some((value) => value && text(value).includes(query)) ? "match"
      : fields.some((value) => !value?.trim()) ? "unknown" : "no");
  }
  if (filters.source) {
    if (filters.source === "pasted" || filters.source === "url") {
      checks.push(item.sourceKind === filters.source ? "match" : item.sourceKind ? "no" : "unknown");
    } else {
      const [kind, value] = filters.source.split(":", 2);
      const actual = kind === "provider" ? item.providerId : item.sourceId;
      checks.push(actual ? actual === value ? "match" : "no"
        : item.sourceKind === "pasted" || item.sourceKind === "url" ? "no" : "unknown");
    }
  }
  if (filters.location.trim()) checks.push(item.location?.trim()
    ? text(item.location).includes(text(filters.location)) ? "match" : "no"
    : "unknown");
  if (filters.roleFamily) {
    checks.push(filters.roleFamily === "UNKNOWN" ? item.roleFamilies.length ? "no" : "match"
      : !item.roleFamilies.length ? "unknown" : item.roleFamilies.includes(filters.roleFamily) ? "match" : "no");
  }
  if (filters.reviewStatus) checks.push(item.reviewStatus
    ? item.reviewStatus === filters.reviewStatus ? "match" : "no" : "unknown");
  if (filters.compensation !== "all") checks.push(filters.compensation === "unknown"
    ? item.compensationKnown ? "no" : "match" : item.compensationKnown ? "match" : "unknown");
  return checks.includes("no") ? "no" : checks.includes("unknown") ? "unknown" : "match";
}

function compareCandidates(a: Candidate[], b: Candidate[], sort: InboxFilters["sort"], now: number): number {
  if (sort === "current") return 0;
  const best = (items: Candidate[], value: (candidate: Candidate) => number) => Math.min(...items.map(value));
  if (sort === "newest") return best(a, (item) => {
    const timestamp = item.newestAt ?? item.publishedAt;
    return timestamp ? -Date.parse(timestamp) : Infinity;
  }) - best(b, (item) => {
    const timestamp = item.newestAt ?? item.publishedAt;
    return timestamp ? -Date.parse(timestamp) : Infinity;
  });
  if (sort === "pull") return best(a, (item) => item.pull === undefined ? Infinity : -item.pull) -
    best(b, (item) => item.pull === undefined ? Infinity : -item.pull);
  if (sort === "relevance") {
    const order = { STRONG: 0, REVIEW: 1, STRETCH: 2, SKIP: 3 };
    return best(a, (item) => item.classification ? order[item.classification] : Infinity) -
      best(b, (item) => item.classification ? order[item.classification] : Infinity);
  }
  const closing = (items: Candidate[]) => {
    const dates = items.flatMap((item) => item.closingDate ? [Date.parse(item.closingDate)] : []);
    const future = dates.filter((date) => date >= now);
    return future.length ? [0, Math.min(...future)] : dates.length ? [1, -Math.max(...dates)] : [2, 0];
  };
  const first = closing(a);
  const second = closing(b);
  return first[0]! - second[0]! || first[1]! - second[1]!;
}

export function filterInbox<T>(
  entries: InboxEntry<T>[], filters: InboxFilters, page: number, pageSize: number, now = Date.now(),
) {
  const results = entries.flatMap((entry, index) => {
    const statuses = entry.applicationStatuses;
    const applicationMatch: Result = !filters.applicationStatus ? "match"
      : statuses.some((status) => status === filters.applicationStatus) ? "match"
      : statuses.includes("UNKNOWN") && filters.applicationStatus !== "UNKNOWN" ? "unknown" : "no";
    if (applicationMatch === "no") return [];
    const evaluated = entry.candidates.map((item) => ({ item, result: candidateMatch(item, filters) }));
    const matching = evaluated.filter(({ result }) => result === "match" || (result === "unknown" && filters.includeUnknown));
    if (!matching.length || (applicationMatch === "unknown" && !filters.includeUnknown)) return [];
    return [{
      item: entry.item, index, candidates: matching.map(({ item }) => item),
      uncertain: applicationMatch === "unknown" || matching.every(({ result }) => result === "unknown"),
    }];
  });
  results.sort((a, b) => compareCandidates(a.candidates, b.candidates, filters.sort, now) || a.index - b.index);
  const total = results.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), pages);
  return { total, pages, page: currentPage, items: results.slice((currentPage - 1) * pageSize, currentPage * pageSize) };
}
