import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupOpportunities } from "../lib/job-discovery/deduplication";
import { DiscoveryJobSchema, PastedJobInputSchema } from "../lib/job-discovery/model";
import { JsonJobRepository } from "../lib/job-discovery/repository";
import { assessJobFreshness } from "../lib/job-discovery/verification";
import type { ConfiguredJobSource, NormalizedJob } from "../lib/job-discovery/model";

const source: ConfiguredJobSource = {
  id: "sample", companyName: "Example", providerId: "greenhouse",
  boardId: "sample", careersUrl: "https://example.com/careers",
  enabled: true, priority: "normal", tags: [],
};
const timestamp = "2026-01-02T00:00:00.000Z";
const providerJob: NormalizedJob = {
  id: "sample:1", companyName: "Example", title: "Engineer",
  providerId: "greenhouse", sourceId: "sample", sourceJobId: "1",
  sourceUrl: "https://example.com/jobs/1", applyUrl: "https://example.com/jobs/1",
  discoveredAt: timestamp, lastSeenAt: timestamp, status: "new",
};

describe("pasted jobs", () => {
  it("requires a title and nonblank description and rejects invented source fields", () => {
    expect(PastedJobInputSchema.safeParse({ title: " ", description: "Text" }).success).toBe(false);
    expect(PastedJobInputSchema.safeParse({ title: "Engineer", description: " \n " }).success).toBe(false);
    expect(PastedJobInputSchema.safeParse({ title: "Engineer", description: "Text", providerId: "lever" }).success).toBe(false);
  });

  it("persists original text and unknown metadata without changing existing jobs", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "resume-ratt-paste-"));
    const file = path.join(directory, "jobs.json");
    try {
      const repo = new JsonJobRepository(file);
      await repo.successfulRefresh(source, [providerJob], timestamp);
      const before = await repo.get(providerJob.id);
      const description = "  Original first line\n\nSecond line  \n";
      const pasted = await repo.createPasted({ title: " Engineer ", description });
      expect(pasted).toMatchObject({ title: "Engineer", description, sourceKind: "pasted" });
      expect(pasted.id).toMatch(/^pasted:[0-9a-f-]{36}$/);
      for (const key of ["companyName", "providerId", "sourceId", "sourceJobId", "sourceUrl", "applyUrl", "requisitionId"]) {
        expect(pasted).not.toHaveProperty(key);
      }
      const reloaded = new JsonJobRepository(file);
      expect(await reloaded.get(pasted.id)).toEqual(pasted);
      expect(await reloaded.get(providerJob.id)).toEqual(before);
      expect(pasted).not.toHaveProperty("userProvidedUrl");
      const linked = await reloaded.createPasted({ title: "Engineer", description: "Linked", userProvidedUrl: " https://example.com/careers/42 " });
      expect(linked.userProvidedUrl).toEqual({ url: "https://example.com/careers/42", verification: "UNVERIFIED" });
      expect(linked).not.toHaveProperty("sourceUrl");
      expect(groupOpportunities([{ ...providerJob, sourceUrl: "https://example.com/careers/42" }, linked])).toHaveLength(2);
      expect(PastedJobInputSchema.safeParse({ title: "Engineer", description: "Text", userProvidedUrl: "javascript:alert(1)" }).success).toBe(false);
      expect(PastedJobInputSchema.safeParse({ title: "Engineer", description: "Text", userProvidedUrl: "" }).success).toBe(true);
      const withMetadata = await reloaded.createPasted({
        title: "Engineer", companyName: " Example ", location: " Portland, OR ", description: "Second description",
      });
      expect(withMetadata).toMatchObject({ companyName: "Example", location: "Portland, OR" });
      expect(withMetadata.id).not.toBe(pasted.id);
      expect(assessJobFreshness(pasted, new Date(pasted.discoveredAt))).toEqual({ source: "UNKNOWN", review: "RECHECK" });
      expect(groupOpportunities([providerJob, pasted])).toHaveLength(2);
      expect(DiscoveryJobSchema.safeParse({ ...pasted, providerId: "lever" }).success).toBe(false);
      await reloaded.successfulRefresh(source, [], "2026-01-03T00:00:00Z");
      expect(await reloaded.get(pasted.id)).toEqual(pasted);
      await expect(reloaded.successfulRefresh(source, [{ ...providerJob, id: pasted.id }], timestamp)).rejects.toThrow("conflicts");
      expect(await reloaded.get(pasted.id)).toEqual(pasted);
      const disk = JSON.parse(await readFile(file, "utf8")) as { jobs: Array<{ id: string; description?: string }> };
      expect(disk.jobs.find((job) => job.id === pasted.id)?.description).toBe(description);
    } finally {
      await unlink(file);
      await rmdir(directory);
    }
  });
});
