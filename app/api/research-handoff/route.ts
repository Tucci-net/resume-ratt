import { NextResponse } from "next/server";
import { z } from "zod";
import { ZodError } from "zod";
import { ResearchHandoffError } from "@/lib/research-handoff/service";
import { researchHandoffRepository, researchHandoffService } from "@/lib/research-handoff/runtime";

const RequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), text: z.string() }).strict(),
  z.object({ action: z.literal("save"), text: z.string(), decisions: z.array(z.unknown()).min(1).max(50) }).strict(),
]);

function unavailable() {
  return NextResponse.json({ error: "Research handoff is available in local development only." }, { status: 501 });
}

function failure(error: unknown) {
  if (error instanceof ResearchHandoffError) return NextResponse.json({ error: error.message, ...error.details }, { status: error.status });
  if (error instanceof ZodError) return NextResponse.json({ error: error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, { status: 400 });
  throw error;
}

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId?.trim()) return NextResponse.json({ error: "A job ID is required." }, { status: 400 });
  return NextResponse.json({ jobId, entries: await researchHandoffRepository.listForJob(jobId) });
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) return failure(parsed.error);
  try {
    if (parsed.data.action === "preview") return NextResponse.json(await researchHandoffService.preview(parsed.data.text));
    return NextResponse.json(await researchHandoffService.save(parsed.data.text, parsed.data.decisions));
  } catch (error) {
    return failure(error);
  }
}
