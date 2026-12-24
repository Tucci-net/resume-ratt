import { NextResponse } from "next/server";
import { z } from "zod";
import { getApplicationProfileId } from "@/lib/application-history/profile";
import { ApplicationInputError } from "@/lib/application-history/repository";
import { ApplicationContextInputError, createApplicationContext } from "@/lib/application-history/context";
import { applicationRepository } from "@/lib/application-history/runtime";
import { ApplicationContextInputSchema, ApplicationStatusSchema, ResumeSnapshotLinkSchema } from "@/lib/application-history/model";
import { submissionConfirmationError } from "@/lib/application-history/confirmation";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { loadConfiguredSources } from "@/lib/job-discovery/sources";
import { assessOpportunity } from "@/lib/job-discovery/assessment";
import { groupOpportunities } from "@/lib/job-discovery/deduplication";
import { loadSearchStrategy } from "@/lib/search-intelligence/service";
import { YamlRoleTaxonomyRepository } from "@/lib/taxonomy/repository";

const occurredAt = z.string().datetime({ offset: true }).optional();
const eventValue = z.discriminatedUnion("type", [
  z.object({ type: z.literal("STARTED"), occurredAt }).strict(),
  z.object({ type: z.literal("SUBMITTED"), occurredAt }).strict(),
  z.object({ type: z.literal("STATUS_RECORDED"), status: ApplicationStatusSchema, occurredAt }).strict(),
]);
const confirmations = {
  // Explicit user confirmations; importing or tailoring a job never implies submission.
  confirmSubmitted: z.literal(true).optional(),
  confirmOccurredAt: z.literal(true).optional(),
};
const note = z.string().trim().min(1).max(2000).optional();
const requestSchema = z.union([
  z.object({
    action: z.literal("create"), jobId: z.string().min(1), type: z.enum(["STARTED", "SUBMITTED"]),
    occurredAt, resumeSnapshot: ResumeSnapshotLinkSchema.optional(),
    applicationContext: ApplicationContextInputSchema.optional(),
    ...confirmations,
  }).strict(),
  z.object({ action: z.literal("event"), applicationId: z.string().uuid(), ...confirmations, event: z.union([
    eventValue,
    z.object({ type: z.literal("CORRECTION"), referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000), replacement: eventValue }).strict(),
    z.object({ type: z.literal("RETRACTION"), referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000) }).strict(),
    z.object({ type: z.literal("RESUME_SNAPSHOT_LINKED"), snapshot: ResumeSnapshotLinkSchema }).strict(),
    z.object({ type: z.literal("FOLLOW_UP_PLANNED"), dueAt: z.string().datetime({ offset: true }), note }).strict(),
    z.object({ type: z.literal("FOLLOW_UP_DONE"), occurredAt, followUpEventId: z.string().uuid().optional(), note }).strict(),
  ]) }).strict(),
]);

export async function GET() {
  if (process.env.NODE_ENV !== "development") return NextResponse.json({ error: "Application history is available in local development only." }, { status: 501 });
  const profileId = getApplicationProfileId();
  if (!profileId) return NextResponse.json({ error: "No career profile selected." }, { status: 400 });
  return NextResponse.json({ schemaVersion: 1, profileId, applications: await applicationRepository.list(profileId) });
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") return NextResponse.json({ error: "Application history is available in local development only." }, { status: 501 });
  const profileId = getApplicationProfileId();
  if (!profileId) return NextResponse.json({ error: "No career profile selected." }, { status: 400 });
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    throw error;
  }
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) return NextResponse.json({ error: "Invalid application request." }, { status: 400 });
  const unconfirmed = submissionConfirmationError(parsed.data);
  if (unconfirmed) return NextResponse.json({ error: unconfirmed }, { status: 400 });
  try {
    if (parsed.data.action === "create") {
      const job = await discoveryRuntime.repository.get(parsed.data.jobId);
      if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
      let boardId: string | undefined;
      if (!job.sourceKind || job.sourceKind === "provider") {
        const [states, sources] = await Promise.all([discoveryRuntime.repository.sourceStates(), loadConfiguredSources()]);
        boardId = states.find((source) => source.sourceId === job.sourceId && source.providerId === job.providerId)?.boardId ??
          sources.find((source) => source.id === job.sourceId && source.providerId === job.providerId)?.boardId;
      }
      let applicationContext;
      if (parsed.data.applicationContext) {
        const [jobs, strategy, taxonomy] = await Promise.all([
          discoveryRuntime.repository.list(),
          loadSearchStrategy(profileId),
          new YamlRoleTaxonomyRepository().load(),
        ]);
        const opportunity = groupOpportunities(jobs).find((item) =>
          item.sightings.some((sighting) => sighting.id === job.id),
        );
        const assessment = assessOpportunity(opportunity?.sightings ?? [job], strategy.searchProfile);
        applicationContext = createApplicationContext(
          parsed.data.applicationContext,
          taxonomy,
          strategy.searchProfile,
          assessment,
          new Date().toISOString(),
        );
      }
      const application = await applicationRepository.create(
        profileId, job, boardId, parsed.data.type, parsed.data.occurredAt,
        parsed.data.resumeSnapshot, applicationContext,
      );
      return NextResponse.json(application, { status: 201 });
    }
    return NextResponse.json(await applicationRepository.append(profileId, parsed.data.applicationId, parsed.data.event));
  } catch (error) {
    if (error instanceof ApplicationInputError || error instanceof ApplicationContextInputError || error instanceof z.ZodError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
