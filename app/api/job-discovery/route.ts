import { NextResponse } from "next/server";
import { z } from "zod";
import { getDefaultCareerProfileId } from "@/config/career-profile";
import { loadSearchStrategy } from "@/lib/search-intelligence/service";
import { matchJob } from "@/lib/job-discovery/matching";
import { JobStatusSchema, NormalizedJobSchema, VerificationObservationSchema } from "@/lib/job-discovery/model";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { loadConfiguredSources } from "@/lib/job-discovery/sources";

function unavailable() {
  return NextResponse.json(
    { error: "Job discovery is available in local development only." },
    { status: 501 },
  );
}

export async function GET() {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const profileId = getDefaultCareerProfileId();
  if (!profileId) return NextResponse.json({ error: "No career profile selected." }, { status: 400 });
  const [sources, jobs, states, strategy] = await Promise.all([
    loadConfiguredSources(),
    discoveryRuntime.repository.list(),
    discoveryRuntime.repository.sourceStates(),
    loadSearchStrategy(profileId),
  ]);
  return NextResponse.json({
    sources,
    states,
    jobs: jobs.map((job) => ({ job, match: matchJob(job, strategy.searchProfile) })),
  });
}

export async function POST() {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const sources = await loadConfiguredSources();
  try {
    await discoveryRuntime.service.refresh(sources);
  } catch (error) {
    if (error instanceof Error && error.message === "A job refresh is already running.") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
  return GET();
}

const statusRequestSchema = z.object({
  id: z.string().min(1),
  status: JobStatusSchema.exclude(["possibly-closed"]),
});

const recordVerificationSchema = z.object({
  jobId: z.string().min(1),
  observation: VerificationObservationSchema,
  checkedUrl: z.string().url(),
  userNotes: z.string().optional(),
});

export async function PATCH(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }
  const result = statusRequestSchema.safeParse(value);
  if (!result.success) {
    return NextResponse.json({ error: "Invalid job status request." }, { status: 400 });
  }
  if (!await discoveryRuntime.repository.get(result.data.id)) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  await discoveryRuntime.repository.setStatus(result.data.id, result.data.status);
  return GET();
}

export async function PUT(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }
  const result = recordVerificationSchema.safeParse(value);
  if (!result.success) {
    const errors = result.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
    return NextResponse.json({ error: errors || "Invalid verification request." }, { status: 400 });
  }
  try {
    const updated = await discoveryRuntime.service.recordVerification(
      result.data.jobId,
      result.data.observation,
      result.data.checkedUrl,
      result.data.userNotes,
    );
    return NextResponse.json(NormalizedJobSchema.parse(updated));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to record verification.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
