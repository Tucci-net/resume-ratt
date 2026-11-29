import { hasPhrase } from "../job-discovery/matching";
import type { NormalizedJob } from "../job-discovery/model";
import type { CareerLibraryItem } from "../resume/model";

export type EvidenceOverlap = {
  source: "tag" | "skill";
  value: string;
  jobField: "title" | "description";
};

export function findEvidenceOverlap(
  job: NormalizedJob,
  item: CareerLibraryItem,
): EvidenceOverlap[] {
  const overlaps: EvidenceOverlap[] = [];

  for (const [source, values] of [
    ["tag", item.tags],
    ["skill", item.skills],
  ] as const) {
    for (const value of values) {
      if (hasPhrase(job.title, value)) {
        overlaps.push({ source, value, jobField: "title" });
      }
      if (job.description && hasPhrase(job.description, value)) {
        overlaps.push({ source, value, jobField: "description" });
      }
    }
  }

  return overlaps;
}
