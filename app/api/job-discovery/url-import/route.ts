import { NextResponse } from "next/server";
import { UrlImportReviewSchema } from "@/lib/job-discovery/model";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { buildUrlImportedJob, UrlImportError, urlImportErrorStatus, urlImportPreviews } from "@/lib/job-discovery/url-import";

// Saves a reviewed preview. Retrieved evidence comes from the server-held preview, never the request body.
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
  const parsed = UrlImportReviewSchema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) =>
      `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
    ).join("; ");
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const { previewId, ...review } = parsed.data;
  try {
    const preview = urlImportPreviews.get(previewId);
    const job = await discoveryRuntime.repository.createUrlImported(buildUrlImportedJob(preview, review));
    urlImportPreviews.discard(previewId);
    return NextResponse.json(job, { status: 201 });
  } catch (error) {
    if (error instanceof UrlImportError) {
      if (error.code === "DUPLICATE_IMPORT") urlImportPreviews.discard(previewId);
      return NextResponse.json(
        { error: error.message, code: error.code, existingJobId: error.existingJobId },
        { status: urlImportErrorStatus(error) },
      );
    }
    throw error;
  }
}
