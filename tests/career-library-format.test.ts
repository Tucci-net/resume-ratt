import { describe, expect, it } from "vitest";
import {
  parseCareerLibraryJson,
  parseCareerLibraryJsonDocument,
  parseCareerLibraryMarkdown,
  parseCareerLibraryMarkdownDocument,
  serializeCareerLibraryJson,
  serializeCareerLibraryMarkdown,
} from "../lib/career-library/format";
import type { CareerLibraryItem } from "../lib/resume/model";

const items: CareerLibraryItem[] = [
  {
    id: "accomplishment-stable-id",
    type: "accomplishment",
    canonicalText: "Reduced deployment time by 35% using CI/CD automation.",
    tags: ["engineering", "impact"],
    skills: ["CI/CD", "automation"],
    metrics: ["35%"],
    source: "Platform engineering role",
    verificationStatus: "self-verified",
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-02-03T04:05:06.000Z",
  },
  {
    id: "project-stable-id",
    type: "project",
    canonicalText: "Built a volunteer scheduling application.",
    tags: [],
    skills: ["React"],
    metrics: [],
    verificationStatus: "unverified",
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:05.000Z",
  },
];

describe("Career Library interchange formats", () => {
  it("round-trips JSON with stable item metadata", () => {
    expect(
      parseCareerLibraryJson(serializeCareerLibraryJson(items)),
    ).toEqual(items);
  });

  it("round-trips Markdown documents with YAML front matter", () => {
    expect(
      parseCareerLibraryMarkdown(serializeCareerLibraryMarkdown(items)),
    ).toEqual(items);
  });

  it("preserves canonical revisions and proposed variants in JSON and Markdown", () => {
    const revised = [
      {
        ...items[0]!,
        canonicalRevisionId: "canonical-revision-2",
        variants: [
          {
            id: "variant-1",
            text: "Improved deployment time by 35%.",
            status: "proposed" as const,
            sourceDraftId: "draft-1",
            createdAt: "2026-02-03T04:05:06.000Z",
          },
        ],
      },
    ];

    expect(parseCareerLibraryJson(serializeCareerLibraryJson(revised))).toEqual(
      revised,
    );
    expect(
      parseCareerLibraryMarkdown(serializeCareerLibraryMarkdown(revised)),
    ).toEqual(revised);
  });

  it("round-trips restricted evidence metadata in JSON and Markdown", () => {
    const restrictedItems = [{ ...items[0]!, restricted: true }];

    expect(
      parseCareerLibraryJson(serializeCareerLibraryJson(restrictedItems)),
    ).toEqual(restrictedItems);
    expect(
      parseCareerLibraryMarkdown(
        serializeCareerLibraryMarkdown(restrictedItems),
      ),
    ).toEqual(restrictedItems);
  });

  it("round-trips evidence records and claim links in JSON and Markdown", () => {
    const store = {
      version: 3 as const,
      items: [{
        ...items[0]!,
        evidenceIds: ["evidence-1"],
        variants: [{
          id: "variant-evidence-1",
          text: "Reduced deployment time by 35% with automation.",
          status: "approved" as const,
          evidenceIds: ["evidence-1"],
          approvedAt: "2026-02-03T04:05:06.000Z",
          approvedBy: "local-user",
          createdAt: "2026-02-03T04:05:06.000Z",
        }, {
          id: "variant-archived",
          text: "Previously proposed wording.",
          status: "archived" as const,
          evidenceIds: ["evidence-1"],
          createdAt: "2026-02-03T04:05:06.000Z",
        }],
      }],
      evidenceRecords: [{
        schemaVersion: 1 as const,
        id: "evidence-1",
        sourceType: "document" as const,
        label: "Employment review",
        reference: "review.pdf",
        excerpt: "Reduced deployment time by 35%.",
        verificationStatus: "self-verified" as const,
        createdAt: "2026-01-02T03:04:05.000Z",
        updatedAt: "2026-02-03T04:05:06.000Z",
      }],
      artifactReferences: [{
        schemaVersion: 1 as const,
        id: "artifact-1",
        kind: "document" as const,
        label: "Performance review",
        uri: "file:///local/review.pdf",
        detail: "Annual review excerpt.",
        careerLibraryItemIds: [items[0]!.id],
        evidenceIds: ["evidence-1"],
        createdAt: "2026-01-02T03:04:05.000Z",
        updatedAt: "2026-02-03T04:05:06.000Z",
      }],
    };

    expect(parseCareerLibraryJsonDocument(serializeCareerLibraryJson(store))).toEqual(store);
    expect(
      parseCareerLibraryMarkdownDocument(serializeCareerLibraryMarkdown(store)),
    ).toEqual(store);
  });

  it("reads legacy version 2 JSON and version 1 Markdown evidence blocks", () => {
    const record = {
      schemaVersion: 1 as const,
      id: "legacy-evidence",
      sourceType: "document" as const,
      label: "Legacy review",
      verificationStatus: "legacy-derived" as const,
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-02-03T04:05:06.000Z",
    };
    const v2Json = JSON.stringify({
      version: 2,
      items: [items[0]],
      evidenceRecords: [record],
    });
    const v1Markdown = [
      serializeCareerLibraryMarkdown(items),
      "<!-- resume-ratt-evidence-records:v1 -->",
      "```json",
      JSON.stringify([record], null, 2),
      "```",
    ].join("\n\n");

    expect(parseCareerLibraryJsonDocument(v2Json)).toMatchObject({
      version: 3,
      evidenceRecords: [record],
      artifactReferences: [],
    });
    expect(parseCareerLibraryMarkdownDocument(v1Markdown)).toMatchObject({
      version: 3,
      evidenceRecords: [record],
      artifactReferences: [],
    });
  });

  it("rejects Artifact References without a claim or Evidence Record relationship", () => {
    expect(() =>
      serializeCareerLibraryJson({
        version: 3,
        items: [],
        evidenceRecords: [],
        artifactReferences: [{
          schemaVersion: 1,
          id: "unlinked-artifact",
          kind: "document",
          label: "Unlinked document",
          careerLibraryItemIds: [],
          evidenceIds: [],
          createdAt: "2026-01-02T03:04:05.000Z",
          updatedAt: "2026-01-02T03:04:05.000Z",
        }],
      }),
    ).toThrow("must relate to at least one claim or Evidence Record");
  });

  it("accepts block-style YAML string arrays", () => {
    const markdown = `---
id: block-list
type: skill
tags:
  - engineering
  - platform work
skills: []
metrics: []
verificationStatus: verified
createdAt: "2026-01-02T03:04:05.000Z"
updatedAt: "2026-01-02T03:04:05.000Z"
---

TypeScript`;

    expect(parseCareerLibraryMarkdown(markdown)[0]?.tags).toEqual([
      "engineering",
      "platform work",
    ]);
  });

  it("accepts YAML flow-style arrays with quoted commas", () => {
    const markdown = `---
id: flow-list
type: skill
tags: [design, "research, testing"]
skills: [Figma]
metrics: []
verificationStatus: verified
createdAt: "2026-01-02T03:04:05.000Z"
updatedAt: "2026-01-02T03:04:05.000Z"
---

Product design`;

    expect(parseCareerLibraryMarkdown(markdown)[0]?.tags).toEqual([
      "design",
      "research, testing",
    ]);
  });

  it("rejects duplicate IDs and invalid JSON schemas", () => {
    expect(() => parseCareerLibraryJson('{"version":2,"items":[]}')).toThrow(
      "version 1",
    );
    expect(() =>
      serializeCareerLibraryMarkdown([items[0]!, items[0]!]),
    ).toThrow("Duplicate career library item ID");
  });
});
