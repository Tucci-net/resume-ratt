import { describe, expect, it } from "vitest";
import {
  createResumeSnapshot,
  getStaleResumeReferences,
  proposeCareerLibraryVariant,
  updateDraftPresentationReferences,
} from "../lib/resume/lifecycle";
import {
  createInitialResumeDraftStore,
  parseResumeDraftStore,
  serializeResumeDraftStore,
} from "../lib/resume/persistence";
import { INITIAL_RESUME } from "../lib/resume/model";
import type { CareerLibraryItem } from "../lib/resume/model";

const item: CareerLibraryItem = {
  id: "experience-1",
  type: "experience",
  canonicalText: "Engineer — Example Co",
  canonicalRevisionId: "revision-1",
  tags: [],
  skills: [],
  metrics: [],
  verificationStatus: "unverified",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Career Library and résumé lifecycle boundaries", () => {
  it("keeps draft wording edits local to the presentation snapshot", () => {
    const previous = {
      ...INITIAL_RESUME,
      experience: [
        {
          id: item.id,
          employer: "Example Co",
          jobTitle: "Engineer",
          location: "",
          startDate: "",
          endDate: "",
          currentRole: false,
          accomplishments: [],
        },
      ],
      careerLibraryReferences: [
        {
          libraryItemId: item.id,
          type: "experience" as const,
          section: "experience" as const,
          relationship: "reference" as const,
          resumeText: item.canonicalText,
          canonicalRevisionId: item.canonicalRevisionId,
          canonicalTextAtLink: item.canonicalText,
        },
      ],
    };
    const edited = updateDraftPresentationReferences(previous, {
      ...previous,
      experience: [
        { ...previous.experience[0]!, jobTitle: "Staff Engineer" },
      ],
    });

    expect(edited.experience[0]?.jobTitle).toBe("Staff Engineer");
    expect(edited.careerLibraryReferences[0]?.resumeText).toContain(
      "Staff Engineer",
    );
    expect(item.canonicalText).toBe("Engineer — Example Co");
    expect(item.canonicalRevisionId).toBe("revision-1");
  });

  it("marks changed linked wording ambiguous and restores exact status when reverted", () => {
    const previous = {
      ...INITIAL_RESUME,
      experience: [{
        id: item.id,
        employer: "Example Co",
        jobTitle: "Engineer",
        location: "",
        startDate: "",
        endDate: "",
        currentRole: false,
        accomplishments: [],
      }],
      careerLibraryReferences: [{
        libraryItemId: item.id,
        type: item.type,
        section: "experience" as const,
        relationship: "reference" as const,
        resumeText: item.canonicalText,
        canonicalTextAtLink: item.canonicalText,
        provenanceStatus: "exact" as const,
        evidenceIds: ["evidence-1"],
      }],
    };
    const changed = updateDraftPresentationReferences(previous, {
      ...previous,
      experience: [{
        ...previous.experience[0]!,
        jobTitle: "Staff Engineer",
      }],
    });

    expect(changed.careerLibraryReferences[0]).toMatchObject({
      resumeText: "Staff Engineer — Example Co",
      provenanceStatus: "ambiguous",
      evidenceIds: ["evidence-1"],
    });

    const reverted = updateDraftPresentationReferences(changed, {
      ...changed,
      experience: [{
        ...changed.experience[0]!,
        jobTitle: "Engineer",
      }],
    });
    expect(reverted.careerLibraryReferences[0]?.provenanceStatus).toBe("exact");
  });

  it("flags a working draft when its linked canonical revision changes", () => {
    const resume = {
      ...INITIAL_RESUME,
      careerLibraryReferences: [
        {
          libraryItemId: item.id,
          type: item.type,
          section: "experience" as const,
          relationship: "reference" as const,
          resumeText: item.canonicalText,
          canonicalRevisionId: "revision-1",
        },
      ],
    };
    const changed = {
      ...item,
      canonicalText: "Staff Engineer — Example Co",
      canonicalRevisionId: "revision-2",
    };

    expect(getStaleResumeReferences(resume, [changed])).toHaveLength(1);
    expect(getStaleResumeReferences(resume, [item])).toEqual([]);
  });

  it("clears linked experience wording when its role or accomplishment is removed", () => {
    const previous = {
      ...INITIAL_RESUME,
      experience: [{
        id: item.id, employer: "Example Co", jobTitle: "Engineer", location: "",
        startDate: "", endDate: "", currentRole: false, accomplishments: ["Maintained systems"],
      }],
      careerLibraryReferences: [
        {
          libraryItemId: item.id, type: "experience" as const, section: "experience" as const,
          relationship: "reference" as const, resumeText: item.canonicalText,
        },
        {
          libraryItemId: "accomplishment-1", type: "accomplishment" as const, section: "experience" as const,
          relationship: "reference" as const, resumeText: "Maintained systems",
        },
      ],
    };
    const removed = updateDraftPresentationReferences(previous, { ...previous, experience: [] });
    expect(removed.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual(["", ""]);
  });

  it("does not retarget an evidence link when an earlier accomplishment is removed", () => {
    const previous = {
      ...INITIAL_RESUME,
      experience: [{
        id: "role-1", employer: "Example Co", jobTitle: "Engineer", location: "",
        startDate: "", endDate: "", currentRole: false,
        accomplishments: ["First result", "Second result"],
      }],
      careerLibraryReferences: ["First result", "Second result"].map((text, index) => ({
        libraryItemId: `item-${index}`, type: "accomplishment" as const,
        section: "experience" as const, relationship: "reference" as const, resumeText: text,
      })),
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      experience: [{ ...previous.experience[0]!, accomplishments: ["Second result"] }],
    });
    expect(updated.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual([
      "", "Second result",
    ]);
  });

  it("keeps existing summary and skill links unchanged when adding other library items", () => {
    const makeReference = (text: string, type: "summary" | "skill") => ({
      libraryItemId: text,
      type,
      section: type === "skill" ? "skills" as const : "summary" as const,
      relationship: "reference" as const,
      resumeText: text,
    });
    const previous = {
      ...INITIAL_RESUME,
      summary: "First summary",
      skills: "Python",
      careerLibraryReferences: [
        makeReference("First summary", "summary"),
        makeReference("Python", "skill"),
      ],
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      summary: "First summary\n\nSecond summary",
      skills: "Python, Linux",
      careerLibraryReferences: [
        ...previous.careerLibraryReferences,
        makeReference("Second summary", "summary"),
        makeReference("Linux", "skill"),
      ],
    });
    expect(updated.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual([
      "First summary", "Python", "Second summary", "Linux",
    ]);
  });

  it("omits a removed summary passage from submitted sources while retaining the other passage", () => {
    const summaries = ["First summary", "Second summary"];
    const previous = {
      ...INITIAL_RESUME,
      summary: summaries.join("\n\n"),
      careerLibraryReferences: summaries.map((text, index) => ({
        libraryItemId: `summary-${index}`,
        type: "summary" as const,
        section: "summary" as const,
        relationship: "reference" as const,
        resumeText: text,
        canonicalTextAtLink: text,
      })),
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      summary: summaries[1]!,
    });
    expect(updated.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual([
      "", "Second summary",
    ]);

    const draft = createInitialResumeDraftStore().drafts[0]!;
    draft.resume = updated;
    const snapshot = createResumeSnapshot(draft, [], "application-1");
    expect(snapshot.sources.map((source) => source.libraryItemId)).toEqual(["summary-1"]);
  });

  it("clears a removed skill link without clearing the remaining skill", () => {
    const previous = {
      ...INITIAL_RESUME,
      skills: "Python, Linux",
      careerLibraryReferences: ["Python", "Linux"].map((text, index) => ({
        libraryItemId: `skill-${index}`,
        type: "skill" as const,
        section: "skills" as const,
        relationship: "reference" as const,
        resumeText: text,
      })),
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      skills: "Linux",
    });
    expect(updated.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual([
      "", "Linux",
    ]);
  });

  it("clears a linked summary that spans multiple paragraphs when removed", () => {
    const text = "First paragraph.\n\nSecond paragraph.";
    const previous = {
      ...INITIAL_RESUME,
      summary: `${text}\n\nRetained passage`,
      careerLibraryReferences: [{
        libraryItemId: "summary-1",
        type: "summary" as const,
        section: "summary" as const,
        relationship: "reference" as const,
        resumeText: text,
      }],
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      summary: "Retained passage",
    });
    expect(updated.careerLibraryReferences[0]?.resumeText).toBe("");
  });

  it("does not retarget a cleared summary link when new text is entered", () => {
    const previous = {
      ...INITIAL_RESUME,
      summary: "Original evidence",
      careerLibraryReferences: [{
        libraryItemId: "summary-1",
        type: "summary" as const,
        section: "summary" as const,
        relationship: "reference" as const,
        resumeText: "Original evidence",
      }],
    };
    const cleared = updateDraftPresentationReferences(previous, { ...previous, summary: "" });
    const edited = updateDraftPresentationReferences(cleared, { ...cleared, summary: "Unrelated wording" });
    expect(edited.careerLibraryReferences[0]?.resumeText).toBe("");
  });

  it("preserves existing wording when a cleared library link is reused", () => {
    const previous = {
      ...INITIAL_RESUME,
      summary: "Retained passage",
      careerLibraryReferences: [
        {
          libraryItemId: "removed", type: "summary" as const, section: "summary" as const,
          relationship: "reference" as const, resumeText: "",
        },
        {
          libraryItemId: "retained", type: "summary" as const, section: "summary" as const,
          relationship: "reference" as const, resumeText: "Retained passage",
        },
      ],
    };
    const updated = updateDraftPresentationReferences(previous, {
      ...previous,
      summary: "Retained passage\n\nReused passage",
      careerLibraryReferences: [
        { ...previous.careerLibraryReferences[0]!, resumeText: "Reused passage" },
        previous.careerLibraryReferences[1]!,
      ],
    });
    expect(updated.careerLibraryReferences.map((reference) => reference.resumeText)).toEqual([
      "Reused passage", "Retained passage",
    ]);
  });

  it("promotes draft wording only as a proposed variant, preserving canonical evidence", () => {
    const result = proposeCareerLibraryVariant(
      { ...item, evidenceIds: ["evidence-1"] },
      "Staff Engineer at Example Co",
      "draft-1",
      "2026-02-01T00:00:00.000Z",
      "variant-1",
    );

    expect(result.item.canonicalText).toBe(item.canonicalText);
    expect(result.item.canonicalRevisionId).toBe(item.canonicalRevisionId);
    expect(result.variant).toMatchObject({
      id: "variant-1",
      text: "Staff Engineer at Example Co",
      status: "proposed",
      evidenceIds: ["evidence-1"],
      sourceDraftId: "draft-1",
    });
  });

  it("adds artifact relationships to new snapshots without rewriting draft references", () => {
    const draft = createInitialResumeDraftStore().drafts[0]!;
    draft.resume.careerLibraryReferences = [{
      libraryItemId: item.id,
      type: item.type,
      section: "summary",
      relationship: "reference",
      resumeText: item.canonicalText,
      evidenceIds: ["evidence-1"],
    }];
    const artifact = {
      schemaVersion: 1 as const,
      id: "artifact-related",
      kind: "document" as const,
      label: "Supporting review",
      careerLibraryItemIds: [item.id],
      evidenceIds: ["evidence-1"],
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-03T04:05:06.000Z",
    };

    const snapshot = createResumeSnapshot(
      draft,
      [item],
      "application-artifact-1",
      "2026-02-03T04:05:06.000Z",
      "snapshot-artifact-1",
      [artifact],
    );

    expect(snapshot.sources[0]?.artifactIds).toEqual(["artifact-related"]);
    expect(draft.resume.careerLibraryReferences[0]?.artifactIds).toBeUndefined();
  });

  it("freezes reproducible submitted snapshots independently of later edits", () => {
    const draft = createInitialResumeDraftStore().drafts[0]!;
    draft.resume.name = "Jordan Lee";
    draft.resume.experience = [
      {
        id: item.id,
        employer: "Example Co",
        jobTitle: "Engineer",
        location: "",
        startDate: "",
        endDate: "",
        currentRole: false,
        accomplishments: [],
      },
    ];
    draft.resume.careerLibraryReferences = [
      {
        libraryItemId: item.id,
        type: item.type,
        section: "experience",
        relationship: "reference",
        resumeText: item.canonicalText,
        canonicalRevisionId: "revision-1",
        canonicalTextAtLink: item.canonicalText,
        evidenceIds: ["evidence-1"],
        artifactIds: ["artifact-1"],
        provenanceStatus: "user-confirmed",
      },
    ];

    const snapshot = createResumeSnapshot(
      draft,
      [item],
      "application-42",
      "2026-02-02T00:00:00.000Z",
      "snapshot-1",
    );
    draft.resume.name = "Changed after submission";
    const currentItem = {
      ...item,
      canonicalText: "Changed canonical evidence",
      canonicalRevisionId: "revision-2",
    };

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.content.experience)).toBe(true);
    expect(snapshot.content.name).toBe("Jordan Lee");
    expect(snapshot.sources[0]).toMatchObject({
      libraryItemId: item.id,
      evidenceIds: ["evidence-1"],
      artifactIds: ["artifact-1"],
      provenanceStatus: "user-confirmed",
      canonicalRevisionId: "revision-1",
      canonicalTextAtSubmission: item.canonicalText,
    });
    expect(currentItem.canonicalText).not.toBe(
      snapshot.sources[0]?.canonicalTextAtSubmission,
    );

    const store = createInitialResumeDraftStore();
    const serialized = serializeResumeDraftStore({
      ...store,
      snapshots: [snapshot],
    });
    const restored = parseResumeDraftStore(serialized).store.snapshots[0]!;
    expect(restored.content.name).toBe("Jordan Lee");
    expect(restored.sources[0]?.canonicalTextAtSubmission).toBe(
      item.canonicalText,
    );
    expect(restored.sources[0]?.artifactIds).toEqual(["artifact-1"]);
    expect(Object.isFrozen(restored.content)).toBe(true);
  });
});
