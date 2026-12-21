import { NextResponse } from "next/server";
import { z } from "zod";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { loadConfiguredSources } from "@/lib/job-discovery/sources";
import {
  e2eFixtureFetch,
  findImportRelations,
  retrieveGreenhousePosting,
  UrlImportError,
  urlImportErrorStatus,
  urlImportPreviews,
} from "@/lib/job-discovery/url-import";

const requestSchema = z.object({ url: z.string().trim().min(1).max(2000) }).strict();

// Retrieves and holds a preview only; nothing is written to the job store here.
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
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) return NextResponse.json({ error: "Enter a posting URL." }, { status: 400 });
  try {
    const preview = await retrieveGreenhousePosting(parsed.data.url, e2eFixtureFetch());
    const [jobs, states, sources] = await Promise.all([
      discoveryRuntime.repository.list(),
      discoveryRuntime.repository.sourceStates(),
      loadConfiguredSources().catch(() => []),
    ]);
    const boards = [
      ...states.map(({ sourceId, providerId, boardId }) => ({ sourceId, providerId, boardId })),
      ...sources.map((source) => ({ sourceId: source.id, providerId: source.providerId, boardId: source.boardId })),
    ];
    const relations = findImportRelations(preview, jobs, boards);
    const { raw, ...evidence } = preview;
    const body = {
      preview: { ...evidence, raw: { mediaType: raw.mediaType, byteLength: raw.byteLength } },
      existingImportId: relations.existingImportId,
      providerOverlaps: relations.providerOverlaps,
    };
    if (relations.existingImportId) return NextResponse.json(body);
    return NextResponse.json({ ...body, ...urlImportPreviews.create(preview) });
  } catch (error) {
    if (error instanceof UrlImportError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: urlImportErrorStatus(error) });
    }
    throw error;
  }
}
