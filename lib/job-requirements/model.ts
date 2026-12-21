import { z } from "zod";

export const RequirementKindSchema = z.enum(["required", "preferred", "unspecified"]);
export const RequirementStatusSchema = z.enum(["confirmed", "rejected"]);
export const RequirementSourceFieldSchema = z.enum([
  "usajobs.QualificationSummary",
  "usajobs.Requirements",
  "usajobs.Education",
]);

const text = z.string().trim().min(1).max(4000);

export const RequirementOriginSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("source-field"),
    field: RequirementSourceFieldSchema,
    // Verbatim unit of the source field as stored when the user reviewed it.
    excerpt: text,
    observedAt: z.string().datetime({ offset: true }),
  }).strict(),
  z.object({ type: z.literal("user") }).strict(),
]);

// Only user-reviewed decisions are stored; source suggestions are derived and never persisted.
export const JobRequirementSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().min(1),
  text,
  kind: RequirementKindSchema,
  origin: RequirementOriginSchema,
  status: RequirementStatusSchema,
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).strict();

export const JobRequirementInputSchema = z.object({
  jobId: z.string().min(1),
  text,
  kind: RequirementKindSchema,
  status: RequirementStatusSchema,
  origin: z.discriminatedUnion("type", [
    z.object({ type: z.literal("source-field"), field: RequirementSourceFieldSchema, excerpt: text }).strict(),
    z.object({ type: z.literal("user") }).strict(),
  ]),
}).strict();

export const JobRequirementUpdateSchema = z.object({
  id: z.string().uuid(),
  text: text.optional(),
  kind: RequirementKindSchema.optional(),
  status: RequirementStatusSchema.optional(),
}).strict().refine((value) => value.text !== undefined || value.kind !== undefined || value.status !== undefined, {
  message: "Provide text, kind, or status to update.",
});

export type RequirementKind = z.infer<typeof RequirementKindSchema>;
export type RequirementStatus = z.infer<typeof RequirementStatusSchema>;
export type RequirementSourceField = z.infer<typeof RequirementSourceFieldSchema>;
export type JobRequirement = z.infer<typeof JobRequirementSchema>;
export type JobRequirementInput = z.infer<typeof JobRequirementInputSchema>;
export type JobRequirementUpdate = z.infer<typeof JobRequirementUpdateSchema>;

export type RequirementSuggestion = {
  field: RequirementSourceField;
  excerpt: string;
  observedAt: string;
};

export const REQUIREMENT_FIELD_LABELS: Record<RequirementSourceField, string> = {
  "usajobs.QualificationSummary": "USAJOBS qualification summary",
  "usajobs.Requirements": "USAJOBS requirements / conditions of employment",
  "usajobs.Education": "USAJOBS education",
};
