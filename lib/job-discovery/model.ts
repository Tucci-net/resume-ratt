import { z } from "zod";

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const httpsUrl = z.string().url().refine(
  (value) => new URL(value).protocol === "https:",
  "URL must use HTTPS.",
);
const httpUrl = z.string().url().refine(
  (value) => {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  },
  "URL must use HTTP or HTTPS.",
);

export const ConfiguredJobSourceSchema = z.object({
  id,
  companyName: z.string().trim().min(1),
  providerId: z.enum(["greenhouse", "lever", "ashby"]),
  boardId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
  careersUrl: httpsUrl,
  enabled: z.boolean(),
  priority: z.enum(["high", "normal", "low"]),
  tags: z.array(z.string().trim().min(1)),
});

export const JobStatusSchema = z.enum([
  "new",
  "reviewing",
  "saved",
  "dismissed",
  "possibly-closed",
]);

export const PullSchema = z.number().int().min(0).max(5);

export const VerificationObservationSchema = z.enum([
  "ACTIVE_APPLICATION_PATH",
  "EXPLICITLY_CLOSED",
  "UNAVAILABLE_OR_NOT_FOUND",
  "AMBIGUOUS",
]);

export const JobVerificationEventSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().min(1),
  recordedAt: z.string().datetime({ offset: true }),
  observation: VerificationObservationSchema,
  checkedUrl: httpUrl,
  userNotes: z.string().trim().optional(),
});

export const NormalizedJobSchema = z.object({
  id: z.string().min(1),
  companyName: z.string().trim().min(1),
  title: z.string().trim().min(1),
  location: z.string().optional(),
  description: z.string().optional(),
  employment_type: z.string().trim().min(1).optional(),
  pull: PullSchema.optional(),
  pull_reason: z.string().trim().min(1).optional(),
  providerId: ConfiguredJobSourceSchema.shape.providerId,
  sourceId: id,
  sourceJobId: z.string().min(1),
  requisitionId: z.string().trim().min(1).optional(),
  sourceUrl: httpsUrl,
  applyUrl: httpsUrl,
  firstPublishedAt: z.string().datetime({ offset: true }).optional(),
  updatedAt: z.string().datetime({ offset: true }).optional(),
  industryId: id.optional(),
  compensation: z.object({
    currency: z.string().trim().min(1),
    interval: z.string().trim().min(1),
    minimum: z.number().nonnegative().optional(),
    maximum: z.number().nonnegative().optional(),
  }).optional(),
  discoveredAt: z.string().datetime({ offset: true }),
  lastSeenAt: z.string().datetime({ offset: true }),
  status: JobStatusSchema,
  statusBeforeClosure: JobStatusSchema.exclude(["possibly-closed"]).optional(),
  verificationHistory: z.array(JobVerificationEventSchema).optional(),
});

export type ConfiguredJobSource = z.infer<typeof ConfiguredJobSourceSchema>;
export type NormalizedJob = z.infer<typeof NormalizedJobSchema>;
export type JobStatus = z.infer<typeof JobStatusSchema>;
export type VerificationObservation = z.infer<typeof VerificationObservationSchema>;
export type JobVerificationEvent = z.infer<typeof JobVerificationEventSchema>;
