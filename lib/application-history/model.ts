import { z } from "zod";
import { ConfiguredJobSourceSchema, RequisitionEvidenceSchema } from "../job-discovery/model";

const date = z.string().datetime({ offset: true });
export const ApplicationStatusSchema = z.enum([
  "ACKNOWLEDGED", "INTERVIEWING", "REJECTED", "WITHDRAWN", "OFFER", "ACCEPTED", "DECLINED",
]);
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
]);
export const OpeningSnapshotSchema = z.object({
  employerId: z.string().optional(),
  employerName: z.string().min(1),
  title: z.string().min(1),
  location: z.string().optional(),
  jobId: z.string().min(1),
  providerId: ConfiguredJobSourceSchema.shape.providerId,
  sourceId: z.string().min(1),
  boardId: z.string().optional(),
  sourceJobId: z.string().min(1),
  sourceUrl: z.string().url(),
  applyUrl: z.string().url(),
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
});
export const ResumeSnapshotLinkSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(300),
  store: z.literal("BROWSER_LOCAL"),
});
export const ApplicationSchema = z.object({
  id: z.string().uuid(),
  profileId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  createdAt: date,
  createdBy: z.literal("USER"),
  opening: OpeningSnapshotSchema,
  resumeSnapshot: ResumeSnapshotLinkSchema.optional(),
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
          application.events.find((item) => item.id === event.referencesEventId)?.type === "RETRACTION") {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["events", index], message: "Invalid or superseded event reference." });
      }
      superseded.add(event.referencesEventId);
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

export function activeEvents(application: Application): ApplicationEvent[] {
  const superseded = new Set(application.events.flatMap((event) =>
    event.type === "CORRECTION" || event.type === "RETRACTION" ? [event.referencesEventId] : [],
  ));
  return application.events.filter((event) => event.type !== "RETRACTION" && !superseded.has(event.id));
}

export function effectiveEvent(event: ApplicationEvent): EventValue | null {
  if (event.type === "RETRACTION") return null;
  if (event.type === "CORRECTION") return event.replacement;
  if (event.type === "STATUS_RECORDED") return { type: event.type, status: event.status, occurredAt: event.occurredAt };
  return { type: event.type, occurredAt: event.occurredAt };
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
