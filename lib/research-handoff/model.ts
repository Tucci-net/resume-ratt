import { z } from "zod";

export const RESEARCH_HANDOFF_FORMAT = "resume-ratt.research-handoff";
export const RESEARCH_HANDOFF_VERSION = 1;
export const RESEARCH_HANDOFF_MAX_BYTES = 1024 * 1024;
export const RESEARCH_HANDOFF_MAX_OPPORTUNITIES = 50;

const datetime = z.string().datetime({ offset: true });
const text = (max: number) => z.string().trim().min(1).max(max);
const textList = z.array(text(4000)).max(200);
const httpUrl = z.string().trim().url().refine((value) => /^https?:$/.test(new URL(value).protocol), "Use an http or https URL.");
// A calendar date (YYYY-MM-DD) or a full timestamp with offset.
const dateOrDatetime = z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), datetime]);

export const ResearchSourceReferenceSchema = z.object({
  url: httpUrl.optional(),
  label: text(500).optional(),
  retrievedAt: dateOrDatetime.optional(),
  note: text(2000).optional(),
});

export const ResearchApplicationReferenceSchema = z.object({
  applicationId: text(200).optional(),
  status: text(200).optional(),
  date: dateOrDatetime.optional(),
  note: text(2000).optional(),
});

/** One opportunity exactly as the research assistant reported it. Nothing here is employer-verified. */
export const ResearchOpportunitySchema = z.object({
  employer: text(500).optional(),
  title: text(500),
  postingUrl: httpUrl.optional(),
  source: text(500).optional(),
  retrievedAt: dateOrDatetime.optional(),
  location: text(500).optional(),
  worksite: text(500).optional(),
  compensation: text(500).optional(),
  employmentType: text(200).optional(),
  description: text(200000).optional(),
  requiredQualifications: textList.optional(),
  preferredQualifications: textList.optional(),
  sourceReferences: z.array(ResearchSourceReferenceSchema).max(50).optional(),
  observations: textList.optional(),
  concerns: textList.optional(),
  recommendation: text(200).optional(),
  rationale: text(4000).optional(),
  nextAction: text(1000).optional(),
  followUpDate: dateOrDatetime.optional(),
  applicationHistory: z.array(ResearchApplicationReferenceSchema).max(50).optional(),
});
export const RESEARCH_OPPORTUNITY_FIELDS = Object.keys(ResearchOpportunitySchema.shape);

export const ResearchHandoffEnvelopeSchema = z.object({
  format: z.literal(RESEARCH_HANDOFF_FORMAT),
  version: z.literal(RESEARCH_HANDOFF_VERSION),
  generatedAt: dateOrDatetime.optional(),
  generatedBy: text(500).optional(),
  opportunities: z.array(z.unknown()).min(1).max(RESEARCH_HANDOFF_MAX_OPPORTUNITIES),
});

/** Values the user reviewed (and possibly corrected) before saving. */
export const ReviewedOpportunitySchema = z.object({
  title: text(500),
  companyName: text(500).optional(),
  location: text(500).optional(),
  postingUrl: httpUrl.optional(),
  employmentType: text(200).optional(),
  description: text(200000).optional(),
  nextAction: text(1000).optional(),
  followUpDate: dateOrDatetime.optional(),
}).strict();

export const SaveDecisionSchema = z.discriminatedUnion("action", [
  z.object({ index: z.number().int().min(0), action: z.literal("skip") }).strict(),
  z.object({ index: z.number().int().min(0), action: z.literal("create"), reviewed: ReviewedOpportunitySchema, inboxStatus: z.enum(["new", "saved"]).default("new") }).strict(),
  z.object({ index: z.number().int().min(0), action: z.literal("attach"), jobId: z.string().min(1), reviewed: ReviewedOpportunitySchema }).strict(),
]);

export const SavedResearchOpportunitySchema = z.object({
  index: z.number().int().min(0),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  // Absent for prose handoffs, where only the original text and the user's reviewed values exist.
  research: ResearchOpportunitySchema.optional(),
  reviewed: ReviewedOpportunitySchema,
  editedFields: z.array(z.string()),
  disposition: z.enum(["created", "attached"]),
  jobId: z.string().min(1),
  savedAt: datetime,
}).strict();

export const ResearchHandoffRecordSchema = z.object({
  id: z.string().uuid(),
  receivedAt: datetime,
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  format: z.enum(["structured", "prose"]),
  // Exactly what the user pasted; preserved separately from reviewed values.
  originalText: z.string().max(RESEARCH_HANDOFF_MAX_BYTES),
  generatedAt: dateOrDatetime.optional(),
  generatedBy: text(500).optional(),
  opportunities: z.array(SavedResearchOpportunitySchema).min(1),
}).strict();

export type ResearchOpportunity = z.infer<typeof ResearchOpportunitySchema>;
export type ReviewedOpportunity = z.infer<typeof ReviewedOpportunitySchema>;
export type SaveDecision = z.infer<typeof SaveDecisionSchema>;
export type SavedResearchOpportunity = z.infer<typeof SavedResearchOpportunitySchema>;
export type ResearchHandoffRecord = z.infer<typeof ResearchHandoffRecordSchema>;

export type ParsedOpportunity =
  | { index: number; ok: true; research: ResearchOpportunity; ignoredFields: string[] }
  | { index: number; ok: false; errors: string[] };

export type ParsedHandoff =
  | { kind: "structured"; generatedAt?: string; generatedBy?: string; opportunities: ParsedOpportunity[] }
  | { kind: "prose"; reason: string };

export type JobReference = { jobId: string; title: string; companyName?: string; sourceKind: string; status: string; reason: string };
export type OpportunityMatch = {
  exactJobs: JobReference[];
  possibleJobs: JobReference[];
  applications: Array<{ applicationId: string; jobId: string; status: string; relation: "EXACT" | "POSSIBLE"; reason: string }>;
  previousImports: Array<{ handoffId: string; receivedAt: string; jobId: string; disposition: "created" | "attached" }>;
};

/** Per-job research summary exposed to the inbox and daily review. */
export type JobResearchSummary = {
  count: number;
  latestReceivedAt: string;
  nextAction?: string;
  followUpDate?: string;
  recommendation?: string;
};

/**
 * Deterministic starting description for review when research did not include posting text.
 * It is labeled as assistant research so it is never mistaken for the employer's own wording.
 */
export function researchDescriptionDraft(research: ResearchOpportunity): string {
  if (research.description) return research.description;
  const lines = ["Research summary (assistant-generated; not the employer's posting text)."];
  const section = (label: string, values?: string[]) => {
    if (values?.length) lines.push("", `${label}:`, ...values.map((value) => `- ${value}`));
  };
  section("Required qualifications (research-reported)", research.requiredQualifications);
  section("Preferred qualifications (research-reported)", research.preferredQualifications);
  if (research.worksite) lines.push("", `Worksite (research-reported): ${research.worksite}`);
  return lines.join("\n");
}

export function reviewedFromResearch(research: ResearchOpportunity): ReviewedOpportunity {
  return {
    title: research.title,
    ...(research.employer ? { companyName: research.employer } : {}),
    ...(research.location ? { location: research.location } : {}),
    ...(research.postingUrl ? { postingUrl: research.postingUrl } : {}),
    ...(research.employmentType ? { employmentType: research.employmentType } : {}),
    description: researchDescriptionDraft(research),
    ...(research.nextAction ? { nextAction: research.nextAction } : {}),
    ...(research.followUpDate ? { followUpDate: research.followUpDate } : {}),
  };
}

/** Reviewed fields whose value differs from what the research reported. */
export function editedFields(research: ResearchOpportunity | undefined, reviewed: ReviewedOpportunity): string[] {
  if (!research) return Object.keys(reviewed).filter((key) => reviewed[key as keyof ReviewedOpportunity] !== undefined).sort();
  const original = reviewedFromResearch(research);
  return (Object.keys({ ...original, ...reviewed }) as Array<keyof ReviewedOpportunity>)
    .filter((key) => (original[key] ?? "") !== (reviewed[key] ?? "")).sort();
}
