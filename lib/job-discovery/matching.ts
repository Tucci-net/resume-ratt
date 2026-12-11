import type { SearchProfile } from "../search-intelligence/model";
import type { NormalizedJob } from "./model";
import { assessJobFreshness, deriveEmployerVerification, deriveVerificationDisplayState } from "./verification";
import type { JobFreshness } from "./verification";

export type JobMatch = {
  classification: "STRONG" | "REVIEW" | "STRETCH" | "SKIP";
  technical_fit: "STRONG" | "REVIEW" | "STRETCH";
  seniority_fit: string;
  location_fit: "PREFERRED" | "NEARBY" | "REMOTE_REVIEW" | "NONLOCAL_REVIEW" | "UNKNOWN";
  compensation_fit: string;
  employment_type: string | null;
  verified_open: ReturnType<typeof deriveVerificationDisplayState>["displayState"];
  employer_verification: ReturnType<typeof deriveEmployerVerification>;
  freshness: JobFreshness;
  reasons: string[];
  gaps: string[];
  dismissReason?: string;
};

function normalized(value: string): string {
  return value.toLowerCase().replace(/<[^>]*>/g, " ").replace(/[^\p{L}\p{N}+#.]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function hasPhrase(text: string, phrase: string): boolean {
  const target = normalized(phrase);
  return target.length > 0 && ` ${normalized(text)} `.includes(` ${target} `);
}

export function locationFit(job: NormalizedJob, profile: SearchProfile): JobMatch["location_fit"] {
  const location = job.location?.trim();
  if (!location) return "UNKNOWN";
  const isPortlandProfile = profile.locationRules.preferredLocations.some((item) =>
    normalized(item.city) === "portland" && ["oregon", "or"].includes(normalized(item.region)),
  );
  // Only classify a single, recognizable city/state; multi-location postings need review.
  const cityState = /^([^,;/]+),\s*([a-zA-Z ]+)(?:,\s*(?:US|USA|United States))?$/i.exec(location);
  if (cityState) {
    const city = normalized(cityState[1]!);
    const region = normalized(cityState[2]!);
    if (profile.locationRules.preferredLocations.some((item) =>
      city === normalized(item.city) &&
      (region === normalized(item.region) ||
        (normalized(item.region) === "oregon" && region === "or")),
    )) return "PREFERRED";
    if (isPortlandProfile && (
      (["hillsboro", "beaverton", "gresham", "tigard", "lake oswego", "tualatin", "milwaukie", "oregon city", "west linn"].includes(city) && ["or", "oregon"].includes(region)) ||
      (["vancouver", "camas", "washougal"].includes(city) && ["wa", "washington"].includes(region))
    )) return "NEARBY";
    if (!hasPhrase(location, "remote") && profile.locationRules.willingToRelocate === false) {
      return "NONLOCAL_REVIEW";
    }
  }
  if (hasPhrase(location, "remote")) return "REMOTE_REVIEW";
  return "UNKNOWN";
}

export function matchJob(job: NormalizedJob, profile: SearchProfile, now: Date = new Date()): JobMatch {
  const reasons: string[] = [];
  const gaps: string[] = [];
  const text = `${job.title} ${job.description ?? ""}`;
  const negative = profile.negativeKeywords.find((term) => hasPhrase(text, term));
  const excludedLocation = job.location && profile.locationRules.excludedLocations.some((location) => {
    const components = [location.city, location.region, location.countryCode]
      .filter((value): value is string => Boolean(value));
    return components.length > 0 && components.every((value) => hasPhrase(job.location ?? "", value));
  });

  const seniority = (["intern", "junior", "senior", "staff", "principal", "lead"] as const)
    .find((level) => hasPhrase(job.title, level));
  const seniorityConflict = Boolean(seniority && profile.seniorityPreferences.length && !profile.seniorityPreferences.includes(seniority));
  const salary = job.compensation;
  const desired = profile.compensationRules;
  const salaryComparable = salary?.maximum !== undefined && desired.minimumAnnual !== undefined &&
      salary.currency.toUpperCase() === desired.currency &&
      ["year", "yearly", "annual", "annually"].includes(salary.interval.toLowerCase());
  const salaryConflict = salaryComparable && salary.maximum! < desired.minimumAnnual!;

  const titles = [...profile.seedTitles, ...profile.approvedTitles];
  const title = titles.find((term) =>
    hasPhrase(job.title, term.value),
  );
  if (title) reasons.push(`Title matches: ${title.value}`);
  const family = profile.roleFamilies.find((item) =>
    item.status === "approved" && hasPhrase(job.title, item.label),
  );
  if (family) reasons.push(`Approved role family: ${family.label}`);
  const skills = [...profile.primarySkills, ...profile.transferableSkills];
  for (const skill of skills) {
    if (hasPhrase(text, skill)) reasons.push(`Skill mentioned: ${skill}`);
  }
  for (const responsibility of profile.responsibilities) {
    if (hasPhrase(text, responsibility.value)) reasons.push(`Responsibility mentioned: ${responsibility.value}`);
  }
  if (job.location && profile.locationRules.preferredLocations.some((location) =>
    hasPhrase(job.location ?? "", location.city),
  )) reasons.push(`Preferred location: ${job.location}`);
  else if (!job.location) gaps.push("Location not provided.");
  if (!job.description) gaps.push("Description not provided.");
  if (!title && !family) gaps.push("No approved title or role-family match found.");
  const skillCount = reasons.filter((reason) => reason.startsWith("Skill mentioned:")).length;
  const technicalFit = (title || family) && skillCount > 0
    ? "STRONG" : title || family || skillCount > 0 ? "REVIEW" : "STRETCH";
  const dismissReason = profile.rejectedTitles.some((term) => normalized(term.value) === normalized(job.title))
    ? "Excluded title"
    : negative ? `Excluded keyword: ${negative}`
    : job.industryId && profile.excludedIndustries.includes(job.industryId) ? `Excluded industry: ${job.industryId}`
    : excludedLocation ? `Excluded location: ${job.location}`
    : seniorityConflict ? `Seniority excluded: ${seniority}`
    : salaryConflict ? "Compensation below minimum"
    : undefined;
  return {
    classification: dismissReason ? "SKIP" : technicalFit,
    technical_fit: technicalFit,
    seniority_fit: seniorityConflict ? `Excluded: ${seniority}` : seniority ? `Title indicates ${seniority}; review` : "Unknown",
    location_fit: locationFit(job, profile),
    compensation_fit: salaryConflict ? "Below minimum" : salaryComparable ? "Range reaches minimum; review" : "Unknown",
    employment_type: job.employment_type ?? null,
    verified_open: deriveVerificationDisplayState(job, now).displayState,
    employer_verification: deriveEmployerVerification(job, now),
    freshness: assessJobFreshness(job, now),
    reasons,
    gaps,
    dismissReason,
  };
}

const freshnessOrder = { CURRENT_MANUAL: 0, RECENT_SOURCE: 1, RECHECK: 2, CONFLICT: 3 };

export function compareJobsForReview(a: { job: NormalizedJob; match: JobMatch }, b: { job: NormalizedJob; match: JobMatch }): number {
  const locationOrder = { PREFERRED: 0, NEARBY: 1, REMOTE_REVIEW: 2, UNKNOWN: 2, NONLOCAL_REVIEW: 3 };
  const pullOrder = (pull: number | undefined) => pull === undefined ? 3 : pull <= 2 ? 6 - pull : 5 - pull;
  const technicalOrder = { STRONG: 0, REVIEW: 1, STRETCH: 2 };
  return freshnessOrder[a.match.freshness.review] - freshnessOrder[b.match.freshness.review] ||
    Number(a.match.location_fit === "NONLOCAL_REVIEW") - Number(b.match.location_fit === "NONLOCAL_REVIEW") ||
    pullOrder(a.job.pull) - pullOrder(b.job.pull) ||
    locationOrder[a.match.location_fit] - locationOrder[b.match.location_fit] ||
    technicalOrder[a.match.technical_fit] - technicalOrder[b.match.technical_fit];
}

export function compareOpportunitiesForReview(
  a: { sightings: Array<{ job: NormalizedJob; match: JobMatch }> },
  b: { sightings: Array<{ job: NormalizedJob; match: JobMatch }> },
): number {
  const worstFreshness = (sightings: typeof a.sightings) =>
    Math.max(...sightings.map((item) => freshnessOrder[item.match.freshness.review]));
  return worstFreshness(a.sightings) - worstFreshness(b.sightings) ||
    compareJobsForReview(a.sightings[0]!, b.sightings[0]!);
}
