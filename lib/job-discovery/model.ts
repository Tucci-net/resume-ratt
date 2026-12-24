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

const USAJobsSearchSchema = z.object({
  keyword: z.string().trim().min(1).optional(),
  locationName: z.string().trim().min(1).optional(),
  organization: z.string().trim().min(1).optional(),
  jobCategoryCode: z.string().trim().min(1).optional(),
  resultsPerPage: z.number().int().min(1).max(500).optional(),
}).strict();

export const ConfiguredJobSourceSchema = z.object({
  id,
  companyName: z.string().trim().min(1),
  employerId: id.optional(),
  requisitionNamespace: id.optional(),
  providerId: z.enum(["greenhouse", "lever", "ashby", "usajobs"]),
  boardId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
  careersUrl: httpsUrl,
  enabled: z.boolean(),
  priority: z.enum(["high", "normal", "low"]),
  tags: z.array(z.string().trim().min(1)),
  search: USAJobsSearchSchema.optional(),
  expandPreferredLocations: z.boolean().optional(),
});

export const ProviderQuerySummarySchema = z.object({
  sourceId: id,
  search: USAJobsSearchSchema.optional(),
  addedLocations: z.array(z.string()),
  unapplied: z.array(z.string()),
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

export const EmployerAttestationSchema = z.object({
  employerId: id,
  authorityAttested: z.literal(true),
  sameOpeningConfirmed: z.literal(true),
  openingExplicitlyOpen: z.literal(true).optional(),
  method: z.literal("USER_ATTESTED"),
});

export const JobVerificationEventSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().min(1),
  recordedAt: z.string().datetime({ offset: true }),
  observation: VerificationObservationSchema,
  checkedUrl: httpUrl,
  userNotes: z.string().trim().optional(),
  kind: z.enum(["observation", "correction", "retraction"]).optional(),
  referencesEventId: z.string().uuid().optional(),
  employerAttestation: EmployerAttestationSchema.optional(),
}).superRefine((event, context) => {
  const referencesPrior = event.kind === "correction" || event.kind === "retraction";
  if (referencesPrior !== Boolean(event.referencesEventId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["referencesEventId"], message: "Corrections and retractions must reference an earlier observation." });
  }
  if (event.kind === "retraction" && (!event.userNotes || event.employerAttestation)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Retractions require a reason and cannot include an attestation." });
  }
  if (event.employerAttestation && event.observation === "ACTIVE_APPLICATION_PATH" &&
      event.employerAttestation.openingExplicitlyOpen !== true) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["employerAttestation", "openingExplicitlyOpen"], message: "An employer-open attestation requires explicit confirmation the opening is open." });
  }
});

export const RequisitionEvidenceSchema = z.object({
  employerId: id,
  namespace: id,
  rawValue: z.string().min(1),
  value: z.string().trim().min(1),
  sourceId: id,
  sourceField: z.string().trim().min(1),
  sourceUrl: httpsUrl,
  observedAt: z.string().datetime({ offset: true }),
}).refine((value) => value.rawValue.trim() === value.value, "Requisition value must preserve the raw value apart from surrounding whitespace.");

const jobFields = z.object({
  id: z.string().min(1),
  companyName: z.string().trim().min(1),
  employerId: id.optional(),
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
  requisitionEvidence: RequisitionEvidenceSchema.optional(),
  requisitionEvidenceHistory: z.array(RequisitionEvidenceSchema).optional(),
  legacyRequisitionIds: z.array(z.string().trim().min(1)).optional(),
  sourceUrl: httpsUrl,
  applyUrl: httpsUrl,
  urlHistory: z.array(z.object({
    sourceUrl: httpsUrl,
    applyUrl: httpsUrl,
    observedAt: z.string().datetime({ offset: true }),
  })).optional(),
  firstPublishedAt: z.string().datetime({ offset: true }).optional(),
  updatedAt: z.string().datetime({ offset: true }).optional(),
  closingDate: z.string().datetime({ offset: true }).optional(),
  rawSource: z.object({
    providerId: z.literal("usajobs"),
    search: USAJobsSearchSchema,
    item: z.record(z.unknown()),
  }).optional(),
  industryId: id.optional(),
  compensation: z.object({
    currency: z.string().trim().min(1).optional(),
    interval: z.string().trim().min(1),
    basis: z.enum(["base", "total"]).optional(),
    minimum: z.number().nonnegative().optional(),
    maximum: z.number().nonnegative().optional(),
  }).optional(),
  discoveredAt: z.string().datetime({ offset: true }),
  lastSeenAt: z.string().datetime({ offset: true }),
  appearanceTrackingSince: z.string().datetime({ offset: true }).optional(),
  reappearanceHistory: z.array(z.object({
    missingAt: z.string().datetime({ offset: true }).optional(),
    reappearedAt: z.string().datetime({ offset: true }),
  })).optional(),
  appearanceCoverageGaps: z.array(z.object({
    startedAt: z.string().datetime({ offset: true }),
    recoveredAt: z.string().datetime({ offset: true }).optional(),
  })).optional(),
  missingSince: z.string().datetime({ offset: true }).optional(),
  status: JobStatusSchema,
  statusBeforeClosure: JobStatusSchema.exclude(["possibly-closed"]).optional(),
  verificationHistory: z.array(JobVerificationEventSchema).optional(),
});

export const NormalizedJobSchema = jobFields.extend({
  sourceKind: z.literal("provider").optional(),
}).superRefine((job, context) => {
  if (job.requisitionEvidence && (
    job.employerId !== job.requisitionEvidence.employerId ||
    job.sourceId !== job.requisitionEvidence.sourceId
  )) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["requisitionEvidence"], message: "Requisition evidence must belong to this employer and source." });
  }
});

// A link the user typed alongside pasted text. It is never fetched or used as identity.
export const UserProvidedUrlSchema = z.object({
  url: httpUrl,
  verification: z.literal("UNVERIFIED"),
}).strict();

export const PastedJobInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  companyName: z.string().trim().max(500).optional(),
  location: z.string().trim().max(500).optional(),
  employment_type: z.string().trim().max(200).optional(),
  description: z.string().max(200000).refine((value) => value.trim().length > 0, "Enter a job description."),
  userProvidedUrl: z.union([z.literal(""), z.string().trim().max(2000).pipe(httpUrl)]).optional(),
}).strict();

const providerIdentityForbidden = {
  providerId: z.never().optional(),
  sourceId: z.never().optional(),
  sourceJobId: z.never().optional(),
  sourceUrl: z.never().optional(),
  applyUrl: z.never().optional(),
  employerId: z.never().optional(),
  requisitionId: z.never().optional(),
  requisitionEvidence: z.never().optional(),
  requisitionEvidenceHistory: z.never().optional(),
  legacyRequisitionIds: z.never().optional(),
  urlHistory: z.never().optional(),
};

export const PastedJobSchema = jobFields.extend({
  sourceKind: z.literal("pasted"),
  companyName: z.string().trim().min(1).optional(),
  description: z.string().refine((value) => value.trim().length > 0),
  userProvidedUrl: UserProvidedUrlSchema.optional(),
  urlImport: z.never().optional(),
  ...providerIdentityForbidden,
});

export const URL_IMPORT_RAW_LIMIT_BYTES = 256 * 1024;
export const GREENHOUSE_BOARD_TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const optionalDate = z.string().datetime({ offset: true }).optional();

export const UrlImportFieldOriginSchema = z.enum(["retrieved", "edited", "user-provided"]);

export const UrlImportPayRangeSchema = z.object({
  title: z.string().optional(),
  currency: z.string().optional(),
  minCents: z.number().optional(),
  maxCents: z.number().optional(),
  blurb: z.string().optional(),
}).strict();

// Values exactly as the provider reported them at retrieval time; never edited.
export const UrlImportRetrievedSchema = z.object({
  title: z.string().trim().min(1),
  companyName: z.string().trim().min(1).optional(),
  location: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  requisitionId: z.string().trim().min(1).optional(),
  firstPublishedAt: optionalDate,
  updatedAt: optionalDate,
  applicationDeadline: optionalDate,
  payRanges: z.array(UrlImportPayRangeSchema).optional(),
}).strict();

export const UrlImportSchema = z.object({
  provider: z.literal("greenhouse-job-board"),
  boardToken: z.string().regex(GREENHOUSE_BOARD_TOKEN_PATTERN),
  postingId: z.string().regex(/^\d{1,20}$/),
  submittedUrl: httpsUrl,
  retrievalUrl: httpsUrl.refine(
    (value) => new URL(value).hostname === "boards-api.greenhouse.io",
    "Retrieval must use the Greenhouse public API host.",
  ),
  reportedPostingUrl: httpUrl,
  retrievedAt: z.string().datetime({ offset: true }),
  retrieved: UrlImportRetrievedSchema,
  raw: z.object({
    mediaType: z.string(),
    byteLength: z.number().int().nonnegative().max(URL_IMPORT_RAW_LIMIT_BYTES),
    body: z.string(),
  }).strict(),
  fieldOrigins: z.object({
    title: UrlImportFieldOriginSchema,
    companyName: UrlImportFieldOriginSchema.optional(),
    location: UrlImportFieldOriginSchema.optional(),
    description: UrlImportFieldOriginSchema,
  }).strict(),
}).strict();

export const UrlImportedJobSchema = jobFields.extend({
  sourceKind: z.literal("url"),
  id: z.string().regex(/^url:[0-9a-f-]{36}$/),
  companyName: z.string().trim().min(1).optional(),
  description: z.string().refine((value) => value.trim().length > 0),
  urlImport: UrlImportSchema,
  userProvidedUrl: z.never().optional(),
  ...providerIdentityForbidden,
});

export const UrlImportReviewSchema = z.object({
  previewId: z.string().uuid(),
  title: z.string().trim().min(1).max(500),
  companyName: z.string().trim().max(500).optional(),
  location: z.string().trim().max(500).optional(),
  description: z.string().max(200000).refine((value) => value.trim().length > 0, "Enter a job description."),
}).strict();

export const DiscoveryJobSchema = z.union([NormalizedJobSchema, PastedJobSchema, UrlImportedJobSchema]);

export type ConfiguredJobSource = z.infer<typeof ConfiguredJobSourceSchema>;
export type NormalizedJob = z.infer<typeof NormalizedJobSchema>;
export type PastedJobInput = z.infer<typeof PastedJobInputSchema>;
export type PastedJob = z.infer<typeof PastedJobSchema>;
export type UrlImport = z.infer<typeof UrlImportSchema>;
export type UrlImportRetrieved = z.infer<typeof UrlImportRetrievedSchema>;
export type UrlImportedJob = z.infer<typeof UrlImportedJobSchema>;
export type UrlImportReview = z.infer<typeof UrlImportReviewSchema>;
export type DiscoveryJob = z.infer<typeof DiscoveryJobSchema>;
export type JobStatus = z.infer<typeof JobStatusSchema>;
export type VerificationObservation = z.infer<typeof VerificationObservationSchema>;
export type JobVerificationEvent = z.infer<typeof JobVerificationEventSchema>;
export type EmployerAttestation = z.infer<typeof EmployerAttestationSchema>;
