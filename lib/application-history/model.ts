import { z } from "zod";
import { AssessmentSchema } from "../job-discovery/assessment";
import { ConfiguredJobSourceSchema, RequisitionEvidenceSchema, UrlImportSchema, UserProvidedUrlSchema } from "../job-discovery/model";

const date = z.string().datetime({ offset: true });
export const ApplicationStatusSchema = z.enum([
  "ACKNOWLEDGED", "INTERVIEWING", "REJECTED", "WITHDRAWN", "OFFER", "ACCEPTED", "DECLINED",
]);
export const ResumeSnapshotLinkSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(300),
  store: z.literal("BROWSER_LOCAL"),
});
const EventValueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("STARTED"), occurredAt: date.optional() }),
  z.object({ type: z.literal("SUBMITTED"), occurredAt: date.optional() }),
  z.object({ type: z.literal("STATUS_RECORDED"), status: ApplicationStatusSchema, occurredAt: date.optional() }),
]);
export const ApplicationEventSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string().uuid(), type: z.literal("STARTED"), recordedAt: date, occurredAt: date.optional() }),
  z.object({ id: z.string().uuid(), type: z.literal("SUBMITTED"), recordedAt: date, occurredAt: date.optional() }),
  z.object({ id: z.string().uuid(), type: z.literal("STATUS_RECORDED"), recordedAt: date, occurredAt: date.optional(), status: ApplicationStatusSchema }),
  z.object({ id: z.string().uuid(), type: z.literal("CORRECTION"), recordedAt: date, referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000), replacement: EventValueSchema }),
  z.object({ id: z.string().uuid(), type: z.literal("RETRACTION"), recordedAt: date, referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000) }),
  z.object({ id: z.string().uuid(), type: z.literal("RESUME_SNAPSHOT_LINKED"), recordedAt: date, snapshot: ResumeSnapshotLinkSchema }),
  // Follow-up reminders are user-entered notes; they never change the derived application status.
  z.object({ id: z.string().uuid(), type: z.literal("FOLLOW_UP_PLANNED"), recordedAt: date, dueAt: date, note: z.string().trim().min(1).max(2000).optional() }),
  z.object({ id: z.string().uuid(), type: z.literal("FOLLOW_UP_DONE"), recordedAt: date, occurredAt: date.optional(), followUpEventId: z.string().uuid().optional(), note: z.string().trim().min(1).max(2000).optional() }),
]);
const NON_STATUS_EVENT_TYPES = ["RETRACTION", "RESUME_SNAPSHOT_LINKED", "FOLLOW_UP_PLANNED", "FOLLOW_UP_DONE"];
const openingSnapshotFields = z.object({
  sourceKind: z.enum(["provider", "pasted", "url"]).optional(),
  employerId: z.string().optional(),
  employerName: z.string().trim().min(1).optional(),
  title: z.string().min(1),
  location: z.string().optional(),
  jobId: z.string().min(1),
  description: z.string().optional(),
  providerId: ConfiguredJobSourceSchema.shape.providerId.optional(),
  sourceId: z.string().min(1).optional(),
  boardId: z.string().optional(),
  sourceJobId: z.string().min(1).optional(),
  sourceUrl: z.string().url().optional(),
  applyUrl: z.string().url().optional(),
  urlHistory: z.array(z.object({ sourceUrl: z.string().url(), applyUrl: z.string().url(), observedAt: date })).optional(),
  requisitionId: z.string().optional(),
  legacyRequisitionIds: z.array(z.string()).optional(),
  requisitionEvidence: RequisitionEvidenceSchema.optional(),
  requisitionEvidenceHistory: z.array(RequisitionEvidenceSchema).optional(),
  discoveredAt: date,
  lastSeenAt: date,
  firstPublishedAt: date.optional(),
  appearanceTrackingSince: date.optional(),
  missingSince: date.optional(),
  reappearanceHistory: z.array(z.object({ missingAt: date.optional(), reappearedAt: date })).optional(),
  appearanceCoverageGaps: z.array(z.object({ startedAt: date, recoveredAt: date.optional() })).optional(),
  urlImport: UrlImportSchema.optional(),
  userProvidedUrl: UserProvidedUrlSchema.optional(),
}).superRefine((opening, context) => {
  if (opening.sourceKind === "pasted" || opening.sourceKind === "url") {
    const label = opening.sourceKind === "pasted" ? "Pasted" : "URL-imported";
    if (!opening.description?.trim()) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["description"], message: `${label} application snapshots require the application-time description.` });
    }
    if (opening.sourceKind === "url" && !opening.urlImport) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["urlImport"], message: "URL-imported openings require retrieval provenance." });
    }
    for (const field of [
      "employerId", "providerId", "sourceId", "boardId", "sourceJobId", "sourceUrl", "applyUrl",
      "urlHistory", "requisitionId", "legacyRequisitionIds", "requisitionEvidence", "requisitionEvidenceHistory",
      opening.sourceKind === "pasted" ? "urlImport" : "userProvidedUrl",
    ] as const) {
      if (opening[field] !== undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${label} openings cannot contain provider identity.` });
      }
    }
    return;
  }
  for (const field of ["urlImport", "userProvidedUrl"] as const) {
    if (opening[field] !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: "Provider-backed openings cannot contain local import fields." });
    }
  }
  const requiredProviderFields = [
    "employerName", "providerId", "sourceId", "sourceJobId", "sourceUrl", "applyUrl",
  ] as const;
  for (const field of requiredProviderFields) {
    if (!opening[field]) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: "Provider-backed openings require this identity field." });
    }
  }
});
export const OpeningSnapshotSchema = openingSnapshotFields;
export const ApplicationTagEntityTypeSchema = z.enum([
  "skill", "responsibility", "industry", "tag",
]);
export const ApplicationTagInputSchema = z.object({
  entityType: ApplicationTagEntityTypeSchema,
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
});
export const ApplicationClassificationInputSchema = z.object({
  roleFamilyId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).optional(),
  careerLane: z.enum(["direct", "bridge", "legacy", "detour"]).optional(),
  applicationTier: z.enum(["primary", "secondary", "reach", "safety"]).optional(),
  seniority: z.enum(["intern", "entry", "junior", "mid", "senior", "staff", "principal", "lead"]).optional(),
  tags: z.array(ApplicationTagInputSchema).default([]),
});
export const ApplicationContextInputSchema = z.object({
  classification: ApplicationClassificationInputSchema,
  referral: z.enum(["YES", "NO", "UNKNOWN"]),
  applicationChannel: z.enum(["EMPLOYER_SITE", "JOB_BOARD", "RECRUITER", "OTHER", "UNKNOWN"]),
});
export const ApplicationTagSchema = ApplicationTagInputSchema.extend({
  label: z.string().trim().min(1),
});
export const ApplicationContextSchema = z.object({
  capturedAt: date,
  classification: ApplicationClassificationInputSchema.extend({
    roleFamilyLabel: z.string().trim().min(1).optional(),
    tags: z.array(ApplicationTagSchema),
  }).superRefine((classification, context) => {
    if (Boolean(classification.roleFamilyId) !== Boolean(classification.roleFamilyLabel)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["roleFamilyLabel"], message: "A role-family label must accompany its ID." });
    }
    const seen = new Set<string>();
    for (const [index, tag] of classification.tags.entries()) {
      const key = `${tag.entityType}:${tag.id}`;
      if (seen.has(key)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["tags", index], message: "Duplicate application tag." });
      seen.add(key);
    }
  }),
  referral: z.enum(["YES", "NO", "UNKNOWN"]),
  applicationChannel: z.enum(["EMPLOYER_SITE", "JOB_BOARD", "RECRUITER", "OTHER", "UNKNOWN"]),
  assessmentSnapshot: z.object({
    searchProfileVersion: z.number().int().positive(),
    taxonomyVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    assessment: AssessmentSchema,
  }),
});
export const ApplicationSchema = z.object({
  id: z.string().uuid(),
  profileId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  createdAt: date,
  createdBy: z.literal("USER"),
  opening: OpeningSnapshotSchema,
  resumeSnapshot: ResumeSnapshotLinkSchema.optional(),
  applicationContext: ApplicationContextSchema.optional(),
  events: z.array(ApplicationEventSchema).min(1),
}).superRefine((application, context) => {
  const seen = new Set<string>();
  const superseded = new Set<string>();
  for (const [index, event] of application.events.entries()) {
    if (seen.has(event.id)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["events", index], message: "Duplicate event ID." });
    }
    if (event.type === "CORRECTION" || event.type === "RETRACTION") {
      if (!seen.has(event.referencesEventId) || superseded.has(event.referencesEventId) ||
          NON_STATUS_EVENT_TYPES.includes(
            application.events.find((item) => item.id === event.referencesEventId)?.type ?? "",
          )) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["events", index], message: "Invalid or superseded event reference." });
      }
      superseded.add(event.referencesEventId);
    }
    if (event.type === "FOLLOW_UP_DONE" && event.followUpEventId &&
        application.events.find((item) => item.id === event.followUpEventId && seen.has(item.id))?.type !== "FOLLOW_UP_PLANNED") {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["events", index], message: "Follow-up completion must reference an earlier planned follow-up." });
    }
    seen.add(event.id);
  }
  if (application.events[0]?.type !== "STARTED" && application.events[0]?.type !== "SUBMITTED") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["events", 0], message: "An application must begin with STARTED or SUBMITTED." });
  }
});
export const ApplicationStoreSchema = z.object({
  schemaVersion: z.literal(1),
  profileId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  applications: z.array(ApplicationSchema),
}).superRefine((store, context) => {
  const ids = new Set<string>();
  for (const app of store.applications) {
    if (app.profileId !== store.profileId || ids.has(app.id)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid application profile or duplicate ID." });
    }
    ids.add(app.id);
  }
});
export const ApplicationRelationSchema = z.enum([
  "EXACT", "PROBABLE", "SAME_EMPLOYER_DIFFERENT_ROLE", "NO_KNOWN_APPLICATION", "INSUFFICIENT_EVIDENCE",
]);
export const ApplicationReviewSchema = z.object({
  relation: ApplicationRelationSchema,
  reasons: z.array(z.string()),
  applicationIds: z.array(z.string().uuid()),
  visibility: z.enum(["NORMAL", "SUPPRESSED", "POSSIBLE_REPOST", "COVERAGE_UNKNOWN"]),
});

export type Application = z.infer<typeof ApplicationSchema>;
export type ApplicationEvent = z.infer<typeof ApplicationEventSchema>;
export type EventValue = z.infer<typeof EventValueSchema>;
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;
export type ApplicationReview = z.infer<typeof ApplicationReviewSchema>;
export type ApplicationContextInput = z.infer<typeof ApplicationContextInputSchema>;
export type ApplicationContext = z.infer<typeof ApplicationContextSchema>;

export function activeEvents(application: Application): ApplicationEvent[] {
  const superseded = new Set(application.events.flatMap((event) =>
    event.type === "CORRECTION" || event.type === "RETRACTION" ? [event.referencesEventId] : [],
  ));
  return application.events.filter((event) =>
    !NON_STATUS_EVENT_TYPES.includes(event.type) && !superseded.has(event.id),
  );
}

export function effectiveEvent(event: ApplicationEvent): EventValue | null {
  if (event.type === "RETRACTION" || event.type === "RESUME_SNAPSHOT_LINKED" ||
      event.type === "FOLLOW_UP_PLANNED" || event.type === "FOLLOW_UP_DONE") return null;
  if (event.type === "CORRECTION") return event.replacement;
  if (event.type === "STATUS_RECORDED") return { type: event.type, status: event.status, occurredAt: event.occurredAt };
  return { type: event.type, occurredAt: event.occurredAt };
}

export function linkedResumeSnapshot(application: Application): Application["resumeSnapshot"] {
  const links = application.events.filter((event) => event.type === "RESUME_SNAPSHOT_LINKED");
  return links[links.length - 1]?.snapshot ?? application.resumeSnapshot;
}

export function applicationState(application: Application) {
  const events = activeEvents(application);
  let status: "UNKNOWN" | "STARTED" | "SUBMITTED" | ApplicationStatus = "UNKNOWN";
  const submissions: Array<{ recordedAt: string; occurredAt?: string }> = [];
  for (const event of events) {
    const value = effectiveEvent(event);
    if (!value) continue;
    if (value.type === "SUBMITTED") {
      status = "SUBMITTED";
      submissions.push({ recordedAt: event.recordedAt, occurredAt: value.occurredAt });
    } else if (value.type === "STARTED") {
      status = "STARTED";
    } else {
      status = value.status;
    }
  }
  return { status, submissions };
}

export type PendingFollowUp = { eventId: string; dueAt: string; note?: string; due: boolean };

/** Planned follow-ups not yet marked done; `due` compares the planned time with `now`. */
export function pendingFollowUps(application: Application, now: Date): PendingFollowUp[] {
  const done = new Set(application.events.flatMap((event) =>
    event.type === "FOLLOW_UP_DONE" && event.followUpEventId ? [event.followUpEventId] : []));
  return application.events.flatMap((event) => event.type === "FOLLOW_UP_PLANNED" && !done.has(event.id)
    ? [{ eventId: event.id, dueAt: event.dueAt, ...(event.note ? { note: event.note } : {}), due: Date.parse(event.dueAt) <= now.getTime() }]
    : []).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}
