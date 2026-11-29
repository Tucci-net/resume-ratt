import type { SearchProfile } from "../search-intelligence/model";
import type { NormalizedJob } from "./model";

export type JobMatch = {
  classification: "STRONG" | "REVIEW" | "STRETCH" | "SKIP";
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

export function matchJob(job: NormalizedJob, profile: SearchProfile): JobMatch {
  const reasons: string[] = [];
  const gaps: string[] = [];
  const reject = (reason: string): JobMatch => ({
    classification: "SKIP", reasons, gaps, dismissReason: reason,
  });
  if (profile.rejectedTitles.some((term) => normalized(term.value) === normalized(job.title))) {
    return reject("Excluded title");
  }
  const text = `${job.title} ${job.description ?? ""}`;
  const negative = profile.negativeKeywords.find((term) => hasPhrase(text, term));
  if (negative) return reject(`Excluded keyword: ${negative}`);
  if (job.industryId && profile.excludedIndustries.includes(job.industryId)) {
    return reject(`Excluded industry: ${job.industryId}`);
  }
  if (job.location && profile.locationRules.excludedLocations.some((location) => {
    const components = [location.city, location.region, location.countryCode]
      .filter((value): value is string => Boolean(value));
    return components.length > 0 && components.every((value) => hasPhrase(job.location ?? "", value));
  })) return reject(`Excluded location: ${job.location}`);

  const seniority = (["intern", "junior", "senior", "staff", "principal", "lead"] as const)
    .find((level) => hasPhrase(job.title, level));
  if (seniority && profile.seniorityPreferences.length && !profile.seniorityPreferences.includes(seniority)) {
    return reject(`Seniority excluded: ${seniority}`);
  }
  const salary = job.compensation;
  const desired = profile.compensationRules;
  if (salary?.maximum !== undefined && desired.minimumAnnual !== undefined &&
      salary.currency.toUpperCase() === desired.currency &&
      ["year", "yearly", "annual", "annually"].includes(salary.interval.toLowerCase()) &&
      salary.maximum < desired.minimumAnnual) {
    return reject("Compensation below minimum");
  }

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
  return {
    classification: (title || family) && skillCount > 0
      ? "STRONG"
      : title || family || skillCount > 0 ? "REVIEW" : "STRETCH",
    reasons,
    gaps,
  };
}
