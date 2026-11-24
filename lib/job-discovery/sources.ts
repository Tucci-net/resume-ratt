import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";
import { ConfiguredJobSourceSchema } from "./model";

const catalogSchema = z.object({
  schemaVersion: z.literal(1),
  sources: z.array(ConfiguredJobSourceSchema),
}).superRefine((catalog, context) => {
  const ids = new Set<string>();
  for (const [index, source] of catalog.sources.entries()) {
    if (ids.has(source.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sources", index, "id"],
        message: `Duplicate source ID: ${source.id}`,
      });
    }
    ids.add(source.id);
  }
});

export async function loadConfiguredSources(
  filePath = process.env.JOB_DISCOVERY_SOURCES_FILE ??
    path.join(process.cwd(), "data", "job-sources.yaml"),
) {
  const text = await readFile(filePath, "utf8");
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length) {
    throw new Error(`Invalid job source YAML: ${document.errors.map((error) => error.message).join(" ")}`);
  }
  return catalogSchema.parse(document.toJS({ maxAliasCount: 0 })).sources;
}
