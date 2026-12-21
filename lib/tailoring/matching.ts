import { hasPhrase } from "../job-discovery/matching";
import type { DiscoveryJob } from "../job-discovery/model";
import type { CareerLibraryItem } from "../resume/model";

export type EvidenceOverlap = {
  source: "tag" | "skill";
  value: string;
  jobField: "title" | "description";
};

export type TermOverlap = Omit<EvidenceOverlap, "jobField">;

/** Career Library tags and skills that appear as whole phrases in the given text. */
export function findTermOverlap(text: string, item: CareerLibraryItem): TermOverlap[] {
  return (["tag", "skill"] as const).flatMap((source) =>
    (source === "tag" ? item.tags : item.skills)
      .filter((value) => hasPhrase(text, value))
      .map((value) => ({ source, value })));
}

export function findEvidenceOverlap(
  job: DiscoveryJob,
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
