import type { CareerLibraryItem, EvidenceRecord } from "../resume/model";
import { findTermOverlap } from "../tailoring/matching";
import type { TermOverlap } from "../tailoring/matching";
import type { JobRequirement } from "./model";

export type RequirementEvidenceLink = {
  evidenceId: string;
  label?: string;
  verificationStatus?: EvidenceRecord["verificationStatus"];
  archived: boolean;
  missing: boolean;
};

export type RequirementCandidate = {
  basis: "term-overlap";
  itemId: string;
  canonicalText: string;
  canonicalRevisionId?: string;
  itemVerificationStatus: CareerLibraryItem["verificationStatus"];
  restricted: boolean;
  matchedTerms: TermOverlap[];
  evidence: RequirementEvidenceLink[];
};

/**
 * evidence-linked: a candidate item links at least one active Evidence Record.
 * claim-only: candidate items exist but none link active evidence.
 * unknown: no Career Library item overlaps; this is not a judgement that the qualification is absent.
 */
export type RequirementEvidenceState = "evidence-linked" | "claim-only" | "unknown";

export type RequirementEvidenceMatch = {
  requirementId: string;
  state: RequirementEvidenceState;
  candidates: RequirementCandidate[];
};

/** Read-only: inputs are never modified and no scores are produced. Only confirmed requirements are matched. */
export function matchRequirementsToEvidence(
  requirements: readonly JobRequirement[],
  items: readonly CareerLibraryItem[],
  evidenceRecords: readonly EvidenceRecord[],
): RequirementEvidenceMatch[] {
  const records = new Map(evidenceRecords.map((record) => [record.id, record]));
  return requirements.filter((requirement) => requirement.status === "confirmed").map((requirement) => {
    const candidates = items.flatMap((item): RequirementCandidate[] => {
      const matchedTerms = findTermOverlap(requirement.text, item);
      if (matchedTerms.length === 0) return [];
      return [{
        basis: "term-overlap",
        itemId: item.id,
        canonicalText: item.canonicalText,
        ...(item.canonicalRevisionId ? { canonicalRevisionId: item.canonicalRevisionId } : {}),
        itemVerificationStatus: item.verificationStatus,
        restricted: item.restricted === true,
        matchedTerms,
        evidence: (item.evidenceIds ?? []).map((evidenceId) => {
          const record = records.get(evidenceId);
          return record
            ? { evidenceId, label: record.label, verificationStatus: record.verificationStatus, archived: Boolean(record.archivedAt), missing: false }
            : { evidenceId, archived: false, missing: true };
        }),
      }];
    });
    const state: RequirementEvidenceState = candidates.length === 0
      ? "unknown"
      : candidates.some((candidate) => candidate.evidence.some((link) => !link.missing && !link.archived))
        ? "evidence-linked"
        : "claim-only";
    return { requirementId: requirement.id, state, candidates };
  });
}
