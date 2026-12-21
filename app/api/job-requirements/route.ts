import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { JobRequirementInputSchema, JobRequirementUpdateSchema } from "@/lib/job-requirements/model";
import { JobRequirementError } from "@/lib/job-requirements/repository";
import { jobRequirementRepository } from "@/lib/job-requirements/runtime";
import { suggestRequirements } from "@/lib/job-requirements/suggestions";

function developmentOnly() {
  return process.env.NODE_ENV !== "development"
    ? NextResponse.json({ error: "Job requirements are available in local development only." }, { status: 501 })
    : undefined;
}

function invalid(error: ZodError) {
  const message = error.issues.map((issue) =>
    `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`).join("; ");
  return NextResponse.json({ error: message }, { status: 400 });
}

async function body(request: Request): Promise<{ value: unknown } | { response: NextResponse }> {
  try {
    return { value: await request.json() };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { response: NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }) };
    }
    throw error;
  }
}

function failure(error: unknown) {
  if (error instanceof JobRequirementError) {
    return NextResponse.json({ error: error.message, existingId: error.existingId }, { status: error.status });
  }
  throw error;
}

export async function GET(request: Request) {
  const blocked = developmentOnly();
  if (blocked) return blocked;
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ error: "jobId is required." }, { status: 400 });
  const job = await discoveryRuntime.repository.get(jobId);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  const requirements = await jobRequirementRepository.list(jobId);
  return NextResponse.json({ jobId, requirements, suggestions: suggestRequirements(job, requirements) });
}

export async function POST(request: Request) {
  const blocked = developmentOnly();
  if (blocked) return blocked;
  const parsedBody = await body(request);
  if ("response" in parsedBody) return parsedBody.response;
  const parsed = JobRequirementInputSchema.safeParse(parsedBody.value);
  if (!parsed.success) return invalid(parsed.error);
  const job = await discoveryRuntime.repository.get(parsed.data.jobId);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  try {
    return NextResponse.json(await jobRequirementRepository.create(parsed.data, job), { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  const blocked = developmentOnly();
  if (blocked) return blocked;
  const parsedBody = await body(request);
  if ("response" in parsedBody) return parsedBody.response;
  const parsed = JobRequirementUpdateSchema.safeParse(parsedBody.value);
  if (!parsed.success) return invalid(parsed.error);
  try {
    return NextResponse.json(await jobRequirementRepository.update(parsed.data));
  } catch (error) {
    return failure(error);
  }
}
