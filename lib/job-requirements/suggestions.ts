import type { DiscoveryJob, NormalizedJob } from "../job-discovery/model";
import { jobDescriptionText } from "../job-discovery/text";
import type { JobRequirement, RequirementSourceField, RequirementSuggestion } from "./model";

const MAX_UNITS_PER_FIELD = 40;
const FIELD_PATHS: Array<[RequirementSourceField, (descriptor: Record<string, unknown>) => unknown]> = [
  ["usajobs.QualificationSummary", (descriptor) => descriptor.QualificationSummary],
  ["usajobs.Requirements", (descriptor) => record(record(descriptor.UserArea)?.Details)?.Requirements],
  ["usajobs.Education", (descriptor) => record(record(descriptor.UserArea)?.Details)?.Education],
];

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function usaJobsJob(job: DiscoveryJob): NormalizedJob | undefined {
  return job.sourceKind !== "pasted" && job.sourceKind !== "url" && job.providerId === "usajobs" ? job : undefined;
}

// Splits only on structure already present in the source (line breaks, list items, paragraphs, bullets).
export function sourceTextUnits(value: string): string[] {
  const units = value
    .replace(/<\s*(br|\/p|\/li|li|\/div|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/&lt;\s*(br|\/p|\/li|li|\/div|\/h[1-6])\b.*?&gt;/gi, "\n")
    .split(/\r?\n|\u2022|\u25aa|\u25cf/)
    .map(jobDescriptionText)
    .filter((unit) => unit.length >= 3);
  return [...new Set(units)].slice(0, MAX_UNITS_PER_FIELD);
}

export function requirementSourceFields(job: DiscoveryJob): Array<{ field: RequirementSourceField; units: string[] }> {
  const descriptor = record(record(record(usaJobsJob(job)?.rawSource)?.item)?.MatchedObjectDescriptor);
  if (!descriptor) return [];
  return FIELD_PATHS.flatMap(([field, read]) => {
    const value = read(descriptor);
    return typeof value === "string" ? [{ field, units: sourceTextUnits(value) }] : [];
  }).filter((entry) => entry.units.length > 0);
}

export function sourceExcerptExists(job: DiscoveryJob, field: RequirementSourceField, excerpt: string): boolean {
  return requirementSourceFields(job).some((entry) => entry.field === field && entry.units.includes(excerpt));
}

/** Source-field units the user has not yet confirmed or rejected. Suggestions only; never persisted. */
export function suggestRequirements(job: DiscoveryJob, reviewed: JobRequirement[]): RequirementSuggestion[] {
  const providerJob = usaJobsJob(job);
  if (!providerJob) return [];
  const decided = new Set(reviewed.flatMap((requirement) =>
    requirement.jobId === job.id && requirement.origin.type === "source-field"
      ? [`${requirement.origin.field}\u0000${requirement.origin.excerpt}`]
      : []));
  return requirementSourceFields(providerJob).flatMap(({ field, units }) => units
    .filter((excerpt) => !decided.has(`${field}\u0000${excerpt}`))
    .map((excerpt) => ({ field, excerpt, observedAt: providerJob.lastSeenAt })));
}
