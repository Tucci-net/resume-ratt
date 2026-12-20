import { z } from "zod";
import type { SearchProfile } from "../search-intelligence/model";
import type { DiscoveryJob } from "./model";
import { hasPhrase, locationFit } from "./matching";

const EvidenceSchema = z.object({
  kind: z.enum(["sighting", "profile"]),
  id: z.string(),
  detail: z.string(),
  url: z.string().optional(),
});
const SignalSchema = z.object({
  state: z.enum(["SUPPORTED", "PARTIAL", "UNKNOWN", "CONFLICTING"]),
  reasons: z.array(z.string()),
  evidence: z.array(EvidenceSchema),
});
const ConstraintSchema = z.object({
  state: z.enum(["SATISFIED", "VIOLATED", "UNKNOWN", "CONFLICTING"]),
  reasons: z.array(z.string()),
  evidence: z.array(EvidenceSchema),
});

export const AssessmentSchema = z.object({
  constraints: z.object({ compensation: ConstraintSchema }),
  attainability: SignalSchema.extend({
    signals: z.object({
      title: SignalSchema,
      roleFamily: SignalSchema,
      skills: SignalSchema,
      seniority: SignalSchema,
      location: SignalSchema,
    }),
  }),
  trajectory: SignalSchema,
  employerAffinity: SignalSchema,
  lifestyleAccess: SignalSchema,
}).superRefine((assessment, context) => {
  const results = [
    assessment.constraints.compensation,
    assessment.attainability,
    ...Object.values(assessment.attainability.signals),
    assessment.trajectory,
    assessment.employerAffinity,
    assessment.lifestyleAccess,
  ];
  if (results.some((result) => result.state !== "UNKNOWN" && (!result.reasons.length || !result.evidence.length))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Every non-unknown assessment requires reasons and evidence." });
  }
});
export type Assessment = z.infer<typeof AssessmentSchema>;
type Evidence = z.infer<typeof EvidenceSchema>;
type Signal = z.infer<typeof SignalSchema>;
type Constraint = z.infer<typeof ConstraintSchema>;

function sightingEvidence(job: DiscoveryJob, detail: string): Evidence {
  return { kind: "sighting", id: job.id, url: job.sourceUrl, detail };
}

function profileEvidence(profile: SearchProfile, detail: string): Evidence {
  return { kind: "profile", id: profile.profileId, detail };
}

function annual(job: DiscoveryJob): boolean {
  return Boolean(job.compensation && ["year", "yearly", "annual", "annually"]
    .includes(job.compensation.interval.trim().toLowerCase()));
}

function fullTime(job: DiscoveryJob): boolean {
  return Boolean(job.employment_type && /^full[\s-]*time$/i.test(job.employment_type.trim()));
}

function compensationDetail(job: DiscoveryJob): string {
  const salary = job.compensation!;
  return `${salary.currency ?? "unknown currency"} ${salary.interval}; basis: ${salary.basis ?? "unknown"}; minimum: ${salary.minimum ?? "unknown"}; maximum: ${salary.maximum ?? "unknown"}; employment: ${job.employment_type ?? "unknown"}`;
}

function compensationConstraint(jobs: DiscoveryJob[], profile: SearchProfile): Constraint {
  const salaryJobs = jobs.filter((job) => job.compensation);
  const evidence = salaryJobs.map((job) => sightingEvidence(job, compensationDetail(job)));
  const invalid = salaryJobs.some((job) => {
    const salary = job.compensation!;
    return salary.minimum !== undefined && salary.maximum !== undefined && salary.minimum > salary.maximum;
  });
  if (invalid) {
    return { state: "CONFLICTING", reasons: ["A compensation range has a minimum above its maximum."], evidence };
  }

  for (const [index, first] of salaryJobs.entries()) {
    const a = first.compensation!;
    for (const second of salaryJobs.slice(index + 1)) {
      const b = second.compensation!;
      if (!a.basis || a.basis !== b.basis || !a.currency || !b.currency || a.currency.toUpperCase() !== b.currency.toUpperCase() ||
          !annual(first) || !annual(second) || !fullTime(first) || !fullTime(second)) continue;
      if ((a.maximum !== undefined && b.minimum !== undefined && a.maximum < b.minimum) ||
          (b.maximum !== undefined && a.minimum !== undefined && b.maximum < a.minimum)) {
        return { state: "CONFLICTING", reasons: ["Comparable source compensation ranges do not overlap."], evidence };
      }
    }
  }

  const floor = profile.compensationRules;
  if (floor.minimumAnnual === undefined || !floor.currency || !floor.basis) {
    return { state: "UNKNOWN", reasons: ["An annual floor, currency, and compensation basis must all be specified."], evidence };
  }
  const floorEvidence = profileEvidence(profile, `Annual ${floor.basis} floor: ${floor.currency} ${floor.minimumAnnual}`);
  const comparable = salaryJobs.filter((job) =>
    annual(job) && fullTime(job) && job.compensation!.basis === floor.basis &&
    job.compensation!.currency?.toUpperCase() === floor.currency,
  );
  const violated = comparable.filter((job) =>
    job.compensation!.maximum !== undefined && job.compensation!.maximum! < floor.minimumAnnual!,
  );
  const satisfied = comparable.filter((job) =>
    job.compensation!.minimum !== undefined && job.compensation!.minimum! >= floor.minimumAnnual!,
  );
  if (violated.length && satisfied.length) {
    return { state: "CONFLICTING", reasons: ["Comparable sightings disagree about the compensation floor."], evidence: [...evidence, floorEvidence] };
  }
  if (!salaryJobs.length || comparable.length !== salaryJobs.length ||
      violated.length + satisfied.length !== salaryJobs.length) {
    return {
      state: "UNKNOWN",
      reasons: ["Not every supplied compensation range reliably establishes whether the floor is met."],
      evidence: [...evidence, floorEvidence],
    };
  }
  if (violated.length) {
    return { state: "VIOLATED", reasons: ["A comparable full-time annual range is entirely below the configured floor."], evidence: [...violated.map((job) => sightingEvidence(job, compensationDetail(job))), floorEvidence] };
  }
  if (satisfied.length) {
    return { state: "SATISFIED", reasons: ["A comparable full-time annual range starts at or above the configured floor."], evidence: [...satisfied.map((job) => sightingEvidence(job, compensationDetail(job))), floorEvidence] };
  }
  return { state: "UNKNOWN", reasons: ["Compensation evidence is insufficient."], evidence: [...evidence, floorEvidence] };
}

function signal(evidence: Evidence[], reason: string, unknown: string): Signal {
  return evidence.length
    ? { state: "SUPPORTED", reasons: [reason], evidence }
    : { state: "UNKNOWN", reasons: [unknown], evidence: [] };
}

export function assessOpportunity(jobs: DiscoveryJob[], profile: SearchProfile): Assessment {
  const titles = [...profile.seedTitles, ...profile.approvedTitles];
  const skills = [...profile.primarySkills, ...profile.transferableSkills];
  const titleEvidence: Evidence[] = [];
  const familyEvidence: Evidence[] = [];
  const skillEvidence: Evidence[] = [];
  const seniorityEvidence: Evidence[] = [];
  const locationEvidence: Evidence[] = [];
  let seniorityMismatch = false;
  let locationMismatch = false;
  let locationMatch = false;
  for (const job of jobs) {
    const title = titles.find((term) => hasPhrase(job.title, term.value));
    if (title) titleEvidence.push(sightingEvidence(job, `Title mentions ${title.value}`), profileEvidence(profile, `Approved or seed title: ${title.value}`));
    const family = profile.roleFamilies.find((item) => item.status === "approved" && hasPhrase(job.title, item.label));
    if (family) familyEvidence.push(sightingEvidence(job, `Title mentions approved role family ${family.label}`), profileEvidence(profile, `Approved role family: ${family.label}`));
    for (const skill of skills) {
      if (hasPhrase(`${job.title} ${job.description ?? ""}`, skill)) {
        skillEvidence.push(sightingEvidence(job, `Posting mentions ${skill}`), profileEvidence(profile, `Profile skill: ${skill}`));
      }
    }
    const seniority = (["intern", "junior", "senior", "staff", "principal", "lead"] as const).find((level) => hasPhrase(job.title, level));
    if (seniority) {
      seniorityEvidence.push(sightingEvidence(job, `Title indicates ${seniority}; qualifications need review`));
      if (profile.seniorityPreferences.length) {
        seniorityEvidence.push(profileEvidence(profile, `Preferred seniority: ${profile.seniorityPreferences.join(", ")}`));
        if (!profile.seniorityPreferences.includes(seniority)) seniorityMismatch = true;
      }
    }
    if (job.location) {
      const location = locationFit(job, profile);
      locationEvidence.push(sightingEvidence(job, `Posting location: ${job.location}; legacy location match: ${location}`));
      if (location !== "UNKNOWN") {
        locationEvidence.push(profileEvidence(profile, `Preferred locations: ${profile.locationRules.preferredLocations.map((item) => `${item.city}, ${item.region}`).join("; ") || "none"}; willing to relocate: ${profile.locationRules.willingToRelocate ?? "unknown"}`));
      }
      if (location === "PREFERRED" || location === "NEARBY") locationMatch = true;
      if (location === "NONLOCAL_REVIEW") locationMismatch = true;
    }
  }
  const signals = {
    title: signal(titleEvidence, "An approved or seed title appears in the posting title.", "No approved or seed title match was found."),
    roleFamily: signal(familyEvidence, "An approved role family appears in the posting title.", "No approved role-family match was found."),
    skills: signal(skillEvidence, "Profile skills appear in the posting; this does not establish requirements or qualifications.", "No profile skill mentions were found; qualifications are unknown."),
    seniority: seniorityMismatch
      ? { state: "PARTIAL" as const, reasons: ["The title differs from a seniority preference; it is not a hard constraint."], evidence: seniorityEvidence }
      : signal(seniorityEvidence, "The title contains a seniority term; it is not a hard constraint.", "The title does not provide a recognized seniority term."),
    location: locationMismatch && locationMatch
      ? { state: "CONFLICTING" as const, reasons: ["Sightings have different legacy location signals; review them."], evidence: locationEvidence }
      : locationMismatch
        ? { state: "PARTIAL" as const, reasons: ["The legacy location signal needs review; it is not a hard constraint."], evidence: locationEvidence }
        : locationMatch
          ? { state: "SUPPORTED" as const, reasons: ["The legacy location signal indicates a preferred or nearby location."], evidence: locationEvidence }
          : { state: "UNKNOWN" as const, reasons: ["Location suitability is not established by the legacy signal."], evidence: locationEvidence },
  };
  const overlap = [...titleEvidence, ...familyEvidence, ...skillEvidence];
  const unknownDimension = (reason: string): Signal => ({ state: "UNKNOWN", reasons: [reason], evidence: [] });
  return AssessmentSchema.parse({
    constraints: { compensation: compensationConstraint(jobs, profile) },
    attainability: {
      state: overlap.length ? "PARTIAL" : "UNKNOWN",
      reasons: overlap.length
        ? ["Posting/profile overlap is a signal only; required qualifications and resume evidence have not been evaluated."]
        : ["Insufficient evidence to assess present-day qualifications."],
      evidence: overlap,
      signals,
    },
    trajectory: unknownDimension("Trajectory assessment is not implemented."),
    employerAffinity: unknownDimension("Employer affinity has not been assessed."),
    lifestyleAccess: unknownDimension("Lifestyle and access assessment is not implemented."),
  });
}
