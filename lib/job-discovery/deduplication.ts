import type { DiscoveryJob } from "./model";

export type Opportunity = {
  id: string;
  sightings: DiscoveryJob[];
  matchReasons: string[];
  ambiguous: boolean;
};

function normalizedText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

export function jobDetailUrl(value: string): string | undefined {
  const url = new URL(value);
  const match = /\/(?:jobs?|positions?|openings?)\/([^/]+)\/?$/i.exec(url.pathname);
  const leverJob = /^(?:jobs|jobs\.eu)\.lever\.co$/i.test(url.hostname) &&
    /^\/[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(url.pathname);
  if ((!match || !/\d/.test(match[1]!)) && !leverJob) return undefined;
  return value;
}

function keys(job: DiscoveryJob): string[] {
  const evidence = job.requisitionEvidence;
  const result = evidence && job.employerId === evidence.employerId
    ? [`requisition:${JSON.stringify([evidence.employerId, evidence.namespace, evidence.value])}`]
    : [];
  for (const url of new Set([job.sourceUrl, job.applyUrl])) {
    const detailUrl = url ? jobDetailUrl(url) : undefined;
    if (detailUrl) result.push(`url:${JSON.stringify(detailUrl)}`);
  }
  return [...new Set(result)];
}

function compatible(a: DiscoveryJob, b: DiscoveryJob): boolean {
  const aReq = a.requisitionEvidence;
  const bReq = b.requisitionEvidence;
  const comparable = !aReq || !bReq || aReq.namespace === bReq.namespace;
  const aValue = aReq?.value ?? a.requisitionId;
  const bValue = bReq?.value ?? b.requisitionId;
  return Boolean(a.employerId && b.employerId && a.employerId === b.employerId) &&
    a.sourceId !== b.sourceId &&
    normalizedText(a.title) === normalizedText(b.title) &&
    (!a.location?.trim() || !b.location?.trim() || normalizedText(a.location) === normalizedText(b.location)) &&
    (!comparable || !aValue || !bValue || aValue === bValue);
}

export function groupOpportunities(jobs: DiscoveryJob[]): Opportunity[] {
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
          ? "Same employer, issuer namespace, and requisition ID"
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
  const groupsByJob = new Map<string, Opportunity>();
  for (const opportunity of opportunities) {
    for (const sighting of opportunity.sightings) groupsByJob.set(sighting.id, opportunity);
  }
  const byLegacyId = new Map<string, DiscoveryJob[]>();
  for (const job of ordered) {
    if (!job.requisitionId) continue;
    const candidates = byLegacyId.get(job.requisitionId) ?? [];
    candidates.push(job);
    byLegacyId.set(job.requisitionId, candidates);
  }
  for (const candidates of byLegacyId.values()) {
    for (const [index, a] of candidates.entries()) {
      for (const b of candidates.slice(index + 1)) {
        if (a.sourceId === b.sourceId || (a.requisitionEvidence && b.requisitionEvidence) ||
            (a.employerId && b.employerId && a.employerId !== b.employerId)) continue;
        const first = groupsByJob.get(a.id)!;
        const second = groupsByJob.get(b.id)!;
        if (first !== second) {
          first.ambiguous = true;
          second.ambiguous = true;
        }
      }
    }
  }
  return opportunities;
}
