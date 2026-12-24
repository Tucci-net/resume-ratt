import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ResearchHandoffRecordSchema } from "./model";
import type { JobResearchSummary, ResearchHandoffRecord, SavedResearchOpportunity } from "./model";

const storeSchema = z.object({
  schemaVersion: z.literal(1),
  handoffs: z.array(ResearchHandoffRecordSchema),
}).strict();
type Store = z.infer<typeof storeSchema>;

export type JobResearchEntry = {
  handoffId: string;
  receivedAt: string;
  format: ResearchHandoffRecord["format"];
  contentHash: string;
  generatedAt?: string;
  generatedBy?: string;
  originalText: string;
  opportunity: SavedResearchOpportunity;
};

/**
 * Append-only store for assistant research, kept apart from jobs.json so research never becomes
 * provider evidence and never rewrites a job's original source data.
 */
export class JsonResearchHandoffRepository {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async list(): Promise<ResearchHandoffRecord[]> {
    await this.queue;
    return (await this.read()).handoffs;
  }

  async listForJob(jobId: string): Promise<JobResearchEntry[]> {
    return (await this.list()).flatMap((handoff) => handoff.opportunities.filter((item) => item.jobId === jobId).map((opportunity) => ({
      handoffId: handoff.id,
      receivedAt: handoff.receivedAt,
      format: handoff.format,
      contentHash: handoff.contentHash,
      ...(handoff.generatedAt ? { generatedAt: handoff.generatedAt } : {}),
      ...(handoff.generatedBy ? { generatedBy: handoff.generatedBy } : {}),
      originalText: handoff.originalText,
      opportunity,
    })));
  }

  async summaries(): Promise<Record<string, JobResearchSummary>> {
    const result: Record<string, JobResearchSummary> = {};
    for (const handoff of await this.list()) {
      for (const item of handoff.opportunities) {
        const current = result[item.jobId];
        const newer = !current || handoff.receivedAt >= current.latestReceivedAt;
        result[item.jobId] = {
          count: (current?.count ?? 0) + 1,
          latestReceivedAt: newer ? handoff.receivedAt : current!.latestReceivedAt,
          ...(newer
            ? {
                ...(item.reviewed.nextAction ? { nextAction: item.reviewed.nextAction } : {}),
                ...(item.reviewed.followUpDate ? { followUpDate: item.reviewed.followUpDate } : {}),
                ...(item.research?.recommendation ? { recommendation: item.research.recommendation } : {}),
              }
            : {
                ...(current!.nextAction ? { nextAction: current!.nextAction } : {}),
                ...(current!.followUpDate ? { followUpDate: current!.followUpDate } : {}),
                ...(current!.recommendation ? { recommendation: current!.recommendation } : {}),
              }),
        };
      }
    }
    return result;
  }

  async append(record: ResearchHandoffRecord): Promise<void> {
    const parsed = ResearchHandoffRecordSchema.parse(record);
    await this.write((store) => {
      if (store.handoffs.some((handoff) => handoff.id === parsed.id)) throw new Error("Research handoff ID already exists.");
      store.handoffs.push(parsed);
    });
  }

  private async write(action: (store: Store) => void): Promise<void> {
    const operation = this.queue.then(async () => {
      const store = await this.read();
      action(store);
      const content = JSON.stringify(storeSchema.parse(store), null, 2) + "\n";
      await mkdir(path.dirname(this.filePath), { recursive: true });
      const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
      let exists = false;
      try {
        await writeFile(temporaryPath, content, { encoding: "utf8", flag: "wx" });
        exists = true;
        await rename(temporaryPath, this.filePath);
        exists = false;
      } finally {
        if (exists) await unlink(temporaryPath);
      }
    });
    this.queue = operation.catch(() => {});
    await operation;
  }

  private async read(): Promise<Store> {
    try {
      return storeSchema.parse(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
        return { schemaVersion: 1, handoffs: [] };
      }
      throw error;
    }
  }
}
