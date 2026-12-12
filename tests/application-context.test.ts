import { describe, expect, it } from "vitest";
import { AssessmentSchema } from "../lib/job-discovery/assessment";
import { createApplicationContext } from "../lib/application-history/context";
import { YamlRoleTaxonomyRepository } from "../lib/taxonomy/repository";

const unknownSignal = { state: "UNKNOWN" as const, reasons: ["Not assessed."], evidence: [] };
const assessment = AssessmentSchema.parse({
  constraints: { compensation: unknownSignal },
  attainability: {
    ...unknownSignal,
    signals: {
      title: unknownSignal,
      roleFamily: unknownSignal,
      skills: unknownSignal,
      seniority: unknownSignal,
      location: unknownSignal,
    },
  },
  trajectory: unknownSignal,
  employerAffinity: unknownSignal,
  lifestyleAccess: unknownSignal,
});

describe("application-time context", () => {
  it("uses one canonical family and typed taxonomy references while preserving assessment provenance", async () => {
    const taxonomy = await new YamlRoleTaxonomyRepository().load();
    const context = createApplicationContext({
      classification: {
        roleFamilyId: "systems-integration",
        careerLane: "bridge",
        applicationTier: "primary",
        seniority: "mid",
        tags: [
          { entityType: "skill", id: "networking" },
          { entityType: "responsibility", id: "systems-integration" },
          { entityType: "tag", id: "av-ip" },
        ],
      },
      referral: "UNKNOWN",
      applicationChannel: "UNKNOWN",
    }, taxonomy, { version: 3, taxonomyVersion: "1.1.0" }, assessment, "2026-12-12T12:00:00Z");

    expect(context).toMatchObject({
      capturedAt: "2026-12-12T12:00:00Z",
      classification: {
        roleFamilyId: "systems-integration",
        roleFamilyLabel: "Systems Integration",
        careerLane: "bridge",
        applicationTier: "primary",
        seniority: "mid",
        tags: [
          { entityType: "skill", id: "networking", label: "Networking" },
          { entityType: "responsibility", id: "systems-integration", label: "Systems integration" },
          { entityType: "tag", id: "av-ip", label: "Audio-video over IP" },
        ],
      },
      referral: "UNKNOWN",
      applicationChannel: "UNKNOWN",
      assessmentSnapshot: {
        searchProfileVersion: 3,
        taxonomyVersion: "1.1.0",
        assessment,
      },
    });
  });

  it("rejects taxonomy IDs that do not exist instead of storing ungrounded labels", async () => {
    const taxonomy = await new YamlRoleTaxonomyRepository().load();
    const base = {
      classification: { tags: [] },
      referral: "NO" as const,
      applicationChannel: "EMPLOYER_SITE" as const,
    };
    const profile = { version: 1, taxonomyVersion: "1.1.0" };

    expect(() => createApplicationContext({
      ...base, classification: { roleFamilyId: "unknown-family", tags: [] },
    }, taxonomy, profile, assessment, "2026-12-12T12:00:00Z")).toThrow("role family");
    expect(() => createApplicationContext({
      ...base, classification: { tags: [{ entityType: "skill", id: "unknown-skill" }] },
    }, taxonomy, profile, assessment, "2026-12-12T12:00:00Z")).toThrow("skill tag");
  });
});
