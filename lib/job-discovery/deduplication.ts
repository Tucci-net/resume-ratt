import type { NormalizedJob } from "./model";

export type Opportunity = {
  id: string;
  sightings: NormalizedJob[];
  matchReasons: string[];
  ambiguous: boolean;
};

function normalizedText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function jobDetailUrl(value: string): string | undefined {
  const url = new URL(value);
  const match = /\/(?:jobs?|positions?|openings?)\/([^/]+)\/?$/i.exec(url.pathname);
  const leverJob = /^(?:jobs|jobs\.eu)\.lever\.co$/i.test(url.hostname) &&
    /^\/[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(url.pathname);
  if ((!match || !/\d/.test(match[1]!)) && !leverJob) return undefined;
  return url.href;
}

function keys(job: NormalizedJob): string[] {
  const employer = normalizedText(job.companyName);
  const result = job.requisitionId
    ? [`requisition:${JSON.stringify([employer, job.requisitionId])}`]
    : [];
  for (const url of new Set([job.sourceUrl, job.applyUrl])) {
    const detailUrl = jobDetailUrl(url);
    if (detailUrl) result.push(`url:${JSON.stringify([employer, detailUrl])}`);
  }
  return [...new Set(result)];
}

function compatible(a: NormalizedJob, b: NormalizedJob): boolean {
  return a.sourceId !== b.sourceId &&
    normalizedText(a.title) === normalizedText(b.title) &&
    (!a.location?.trim() || !b.location?.trim() || normalizedText(a.location) === normalizedText(b.location)) &&
    (!a.requisitionId || !b.requisitionId || a.requisitionId === b.requisitionId);
}

export function groupOpportunities(jobs: NormalizedJob[]): Opportunity[] {
  const ordered = [...jobs].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const jobKeys = ordered.map((job) => keys(job));
  const byKey = new Map<string, number[]>();
  for (const [index, identifiers] of jobKeys.entries()) {
    for (const key of identifiers) {
      const indices = byKey.get(key) ?? [];
      indices.push(index);
      byKey.set(key, indices);
    }
  }

  const visited = new Set<number>();
  const visitedKeys = new Set<string>();
  const opportunities: Opportunity[] = [];
  for (let start = 0; start < ordered.length; start++) {
    if (visited.has(start)) continue;
    const pending = [start];
    const component: number[] = [];
    visited.add(start);
    while (pending.length) {
      const index = pending.pop()!;
      component.push(index);
      for (const key of jobKeys[index]!) {
        if (visitedKeys.has(key)) continue;
        visitedKeys.add(key);
        for (const next of byKey.get(key)!) {
          if (!visited.has(next)) {
            visited.add(next);
            pending.push(next);
          }
        }
      }
    }
    component.sort((a, b) => a - b);
    const sharedKeys = jobKeys[component[0]!]!.filter((key) =>
      component.every((index) => jobKeys[index]!.includes(key)),
    );
    const safe = sharedKeys.length > 0 && component.every((index, position) =>
      component.slice(position + 1).every((other) => compatible(ordered[index]!, ordered[other]!)),
    );
    if (component.length > 1 && safe) {
      opportunities.push({
        id: ordered[component[0]!]!.id,
        sightings: component.map((index) => ordered[index]!),
        matchReasons: [...new Set(sharedKeys.map((key) => key.startsWith("requisition:")
          ? "Same employer and requisition ID"
          : "Same employer and job-detail URL"))],
        ambiguous: false,
      });
    } else {
      for (const index of component) {
        opportunities.push({
          id: ordered[index]!.id,
          sightings: [ordered[index]!],
          matchReasons: [],
          ambiguous: component.length > 1,
        });
      }
    }
  }
  return opportunities;
}
