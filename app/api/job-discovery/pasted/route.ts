import { NextResponse } from "next/server";
import { PastedJobInputSchema } from "@/lib/job-discovery/model";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Job discovery is available in local development only." }, { status: 501 });
  }
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    throw error;
  }
  const parsed = PastedJobInputSchema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) =>
      `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
    ).join("; ");
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const job = await discoveryRuntime.repository.createPasted(parsed.data);
  return NextResponse.json(job, { status: 201 });
}
