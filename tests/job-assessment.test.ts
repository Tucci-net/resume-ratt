import { describe, expect, it } from "vitest";
import { assessOpportunity } from "../lib/job-discovery/assessment";
import { compareJobsForReview, matchJob } from "../lib/job-discovery/matching";
import type { NormalizedJob } from "../lib/job-discovery/model";
import { SearchProfileSchema } from "../lib/search-intelligence/model";
import { createDefaultSearchPreferences } from "../lib/search-preferences/model";
import { parseSearchPreferencesMarkdown, serializeSearchPreferencesMarkdown } from "../lib/search-preferences/format";

const profile = SearchProfileSchema.parse({
  profileId: "example", version: 1, taxonomyVersion: "1.0.0",
  userInput: { name: "Example", targetIdentity: "Engineer", professionalDirection: "",
    preferredRoleFamilies: [], seedTitles: [], desiredResponsibilities: [], primarySkills: [], transferableSkills: [], negativeKeywords: [] },
  roleFamilies: [], terms: [], approvedRoleFamilyIds: [],
  seedTitles: [{ id: "engineer", value: "Engineer", type: "title", status: "seed", source: "user", sourceReference: "profile",
    triggeringInputs: [], rationale: "User title", confidence: 1, roleFamilyIds: [],
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }],
  approvedTitles: [], approvedAdjacentTitles: [], proposedTitles: [], rejectedTitles: [], deferredTitles: [],
  responsibilities: [], proposedResponsibilities: [], primarySkills: ["TypeScript"], transferableSkills: [], proposedSkills: [],
  negativeKeywords: [], preferredIndustries: [], excludedIndustries: [], seniorityPreferences: ["senior"],
  locationRules: { preferredLocations: [{ city: "Boston", region: "Massachusetts" }], excludedLocations: [] },
  compensationRules: { currency: "USD", minimumAnnual: 100000, basis: "base" },
  workArrangement: { preferredModes: [] },
  workAuthorization: { countries: [], requiresSponsorship: null },
  sourcePreferences: [], queryPlanning: { allowTaxonomyExpansion: true, minimumConfidence: 0.65, maximumQueries: 12 },
});
const job: NormalizedJob = {
  id: "source:1", companyName: "Example", title: "Junior Engineer",
  location: "Boston, Massachusetts", description: "TypeScript experience",
  providerId: "lever", sourceId: "source", sourceJobId: "1", employment_type: "Full-time",
  sourceUrl: "https://example.com/jobs/1", applyUrl: "https://example.com/jobs/1",
  compensation: { currency: "USD", interval: "yearly", basis: "base", minimum: 80000, maximum: 90000 },
  discoveredAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z", status: "new",
};

function compensation(item: NormalizedJob) {
  return assessOpportunity([item], profile).constraints.compensation;
}

describe("read-time assessment", () => {
  it("compares explicit full-time annual compensation inclusively and explains its sources", () => {
    const below = compensation(job);
    expect(below.state).toBe("VIOLATED");
    expect(below.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "sighting", id: job.id, url: job.sourceUrl }),
      expect.objectContaining({ kind: "profile", id: profile.profileId }),
    ]));
    for (const minimum of [100000, 110000]) {
      expect(compensation({ ...job, compensation: { ...job.compensation!, minimum, maximum: 120000 } }).state).toBe("SATISFIED");
    }
    expect(compensation({ ...job, compensation: { ...job.compensation!, minimum: 90000, maximum: 110000 } }).state).toBe("UNKNOWN");
    expect(compensation({ ...job, compensation: { ...job.compensation!, minimum: 80000, maximum: 100000 } }).state).toBe("UNKNOWN");
    expect(compensation({ ...job, compensation: { ...job.compensation!, minimum: undefined, maximum: 120000 } }).state).toBe("UNKNOWN");
  });

  it("does not compare missing, ambiguous or incompatible inputs", () => {
    const variants: NormalizedJob[] = [
      { ...job, compensation: undefined, description: "Salary may be $80,000 per year." },
      { ...job, employment_type: undefined },
      { ...job, employment_type: "Part-time" },
      { ...job, compensation: { ...job.compensation!, basis: undefined } },
      { ...job, compensation: { ...job.compensation!, basis: "total" } },
      { ...job, compensation: { ...job.compensation!, currency: "EUR" } },
      { ...job, compensation: { ...job.compensation!, interval: "hourly" } },
      { ...job, compensation: { ...job.compensation!, interval: "monthly" } },
    ];
    for (const variant of variants) expect(compensation(variant).state).toBe("UNKNOWN");
    expect(assessOpportunity([job], { ...profile, compensationRules: { ...profile.compensationRules, basis: undefined } }).constraints.compensation.state).toBe("UNKNOWN");
  });

  it("flags contradictory ranges within and across sightings", () => {
    const reversed = { ...job, compensation: { ...job.compensation!, minimum: 120000, maximum: 80000 } };
    expect(compensation(reversed).state).toBe("CONFLICTING");
    const other = { ...job, id: "other:2", sourceId: "other", sourceUrl: "https://example.com/jobs/2",
      compensation: { ...job.compensation!, minimum: 110000, maximum: 120000 } };
    const assessment = assessOpportunity([job, other], profile);
    expect(assessment.constraints.compensation.state).toBe("CONFLICTING");
    expect(assessment.constraints.compensation.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: job.id }), expect.objectContaining({ id: other.id }),
    ]));
    const ambiguous = { ...other, compensation: { ...other.compensation, minimum: 80000, maximum: 120000 } };
    expect(assessOpportunity([job, ambiguous], profile).constraints.compensation.state).toBe("UNKNOWN");
    const unknownBasis = { ...other, compensation: { ...other.compensation, basis: undefined } };
    expect(assessOpportunity([job, unknownBasis], profile).constraints.compensation.state).toBe("UNKNOWN");
  });

  it("keeps qualification and preference signals separate from the hard constraint", () => {
    const assessment = assessOpportunity([job], profile);
    expect(assessment.constraints.compensation.state).toBe("VIOLATED");
    expect(assessment.attainability).toMatchObject({
      state: "PARTIAL", signals: {
        title: { state: "SUPPORTED" }, skills: { state: "SUPPORTED" },
        seniority: { state: "PARTIAL" },
      },
    });
    expect(assessment.attainability.reasons.join(" ")).toContain("not been evaluated");
    expect(assessment.trajectory.state).toBe("UNKNOWN");
    expect(assessment.employerAffinity.state).toBe("UNKNOWN");
    expect(assessment.lifestyleAccess.state).toBe("UNKNOWN");
    const noSkills = { ...job, description: "", compensation: { ...job.compensation!, minimum: 100000, maximum: 120000 } };
    const result = assessOpportunity([noSkills], profile);
    expect(result.constraints.compensation.state).toBe("SATISFIED");
    expect(result.attainability.signals.skills.state).toBe("UNKNOWN");
    expect(result.attainability.signals.seniority.state).toBe("PARTIAL");
  });

  it("does not allow Pull or favorable signals to change a proven violation", () => {
    const highPull = { ...job, pull: 5, title: "Senior Engineer" };
    const result = assessOpportunity([highPull], profile);
    expect(result.attainability.signals.title.state).toBe("SUPPORTED");
    expect(result.attainability.signals.skills.state).toBe("SUPPORTED");
    expect(result.constraints.compensation.state).toBe("VIOLATED");
  });

  it("keeps optional compensation basis backward compatible in preferences", () => {
    const old = createDefaultSearchPreferences("example");
    expect(parseSearchPreferencesMarkdown(serializeSearchPreferencesMarkdown(old))).toEqual(old);
    const withBasis = { ...old, compensationRules: { currency: "USD", minimumAnnual: 100000, basis: "base" as const } };
    expect(parseSearchPreferencesMarkdown(serializeSearchPreferencesMarkdown(withBasis))).toEqual(withBasis);
  });

  it("is deterministic and does not change legacy classification or ordering", () => {
    const other = { ...job, id: "source:2", pull: 5, title: "Senior Engineer" };
    const evaluate = () => [job, other].map((item) => ({ job: item, match: matchJob(item, profile, new Date("2026-01-02T00:00:00Z")) })).sort(compareJobsForReview);
    const before = evaluate();
    expect(assessOpportunity([job, other], profile)).toEqual(assessOpportunity([job, other], profile));
    expect(evaluate()).toEqual(before);
    expect(matchJob(job, profile).classification).toBe("SKIP");
  });
});
