import { NextResponse } from "next/server";
import { z } from "zod";
import { getApplicationProfileId } from "@/lib/application-history/profile";
import { ApplicationInputError } from "@/lib/application-history/repository";
import { applicationRepository } from "@/lib/application-history/runtime";
import { ApplicationStatusSchema, ResumeSnapshotLinkSchema } from "@/lib/application-history/model";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { loadConfiguredSources } from "@/lib/job-discovery/sources";

const occurredAt = z.string().datetime({ offset: true }).optional();
const eventValue = z.discriminatedUnion("type", [
  z.object({ type: z.literal("STARTED"), occurredAt }).strict(),
  z.object({ type: z.literal("SUBMITTED"), occurredAt }).strict(),
  z.object({ type: z.literal("STATUS_RECORDED"), status: ApplicationStatusSchema, occurredAt }).strict(),
]);
const requestSchema = z.union([
  z.object({
    action: z.literal("create"), jobId: z.string().min(1), type: z.enum(["STARTED", "SUBMITTED"]),
    occurredAt, resumeSnapshot: ResumeSnapshotLinkSchema.optional(),
  }).strict(),
  z.object({ action: z.literal("event"), applicationId: z.string().uuid(), event: z.union([
    eventValue,
    z.object({ type: z.literal("CORRECTION"), referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000), replacement: eventValue }).strict(),
    z.object({ type: z.literal("RETRACTION"), referencesEventId: z.string().uuid(), reason: z.string().trim().min(1).max(2000) }).strict(),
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
  try {
    if (parsed.data.action === "create") {
      const job = await discoveryRuntime.repository.get(parsed.data.jobId);
      if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
      const [states, sources] = await Promise.all([discoveryRuntime.repository.sourceStates(), loadConfiguredSources()]);
      const boardId = states.find((source) => source.sourceId === job.sourceId && source.providerId === job.providerId)?.boardId ??
        sources.find((source) => source.id === job.sourceId && source.providerId === job.providerId)?.boardId;
      const application = await applicationRepository.create(profileId, job, boardId, parsed.data.type, parsed.data.occurredAt, parsed.data.resumeSnapshot);
      return NextResponse.json(application, { status: 201 });
    }
    return NextResponse.json(await applicationRepository.append(profileId, parsed.data.applicationId, parsed.data.event));
  } catch (error) {
    if (error instanceof ApplicationInputError || error instanceof z.ZodError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
