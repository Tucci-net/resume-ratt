import { createHash, randomUUID } from "node:crypto";
import type { Application } from "../application-history/model";
import type { DiscoveryJob, JobStatus, PastedJob, PastedJobInput } from "../job-discovery/model";
import { editedFields, RESEARCH_HANDOFF_MAX_BYTES, ReviewedOpportunitySchema, reviewedFromResearch, SaveDecisionSchema } from "./model";
import type {
  OpportunityMatch, ResearchHandoffRecord, ResearchOpportunity, ReviewedOpportunity, SaveDecision, SavedResearchOpportunity,
} from "./model";
import { matchOpportunity, opportunityFingerprint } from "./matching";
import { parseResearchHandoff } from "./parse";

export class ResearchHandoffError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 413, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

export type ResearchHandoffDependencies = {
  jobs: {
    list(): Promise<DiscoveryJob[]>;
    get(id: string): Promise<DiscoveryJob | null>;
    createPasted(input: PastedJobInput): Promise<PastedJob>;
    setStatus(id: string, status: JobStatus): Promise<void>;
  };
  applications(): Promise<Application[]>;
  handoffs: { list(): Promise<ResearchHandoffRecord[]>; append(record: ResearchHandoffRecord): Promise<void> };
  now?: () => Date;
};

export type DefaultAction = { action: "create" | "attach" | "skip"; jobId?: string; reason: string };

export type PreviewOpportunity =
  | {
      index: number; ok: true; research?: ResearchOpportunity; ignoredFields: string[];
      proposed: Omit<ReviewedOpportunity, "title"> & { title: string };
      fingerprint: string; match: OpportunityMatch; defaultAction: DefaultAction;
    }
  | { index: number; ok: false; errors: string[] };

export type HandoffPreview = {
  format: "structured" | "prose";
  contentHash: string;
  proseReason?: string;
  generatedAt?: string;
  generatedBy?: string;
  previousHandoffs: Array<{ id: string; receivedAt: string }>;
  opportunities: PreviewOpportunity[];
};

export type SaveResult = {
  saved: Array<{ index: number; jobId: string; disposition: "created" | "attached"; title: string }>;
  skipped: number[];
  handoffId?: string;
};

type Prepared = { index: number; research?: ResearchOpportunity; fingerprint: string; ignoredFields: string[] };
type Snapshot = { jobs: DiscoveryJob[]; applications: Application[]; handoffs: ResearchHandoffRecord[] };

const EMPTY_MATCH: OpportunityMatch = { exactJobs: [], possibleJobs: [], applications: [], previousImports: [] };

function contentHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function checkSize(text: string) {
  if (!text.trim()) throw new ResearchHandoffError("Paste the research output first.", 400);
  if (Buffer.byteLength(text, "utf8") > RESEARCH_HANDOFF_MAX_BYTES) throw new ResearchHandoffError("Research handoff is larger than 1 MiB.", 413);
}

function applicationIds(research?: ResearchOpportunity): string[] {
  return research?.applicationHistory?.flatMap((item) => item.applicationId ?? []) ?? [];
}

function defaultAction(match: OpportunityMatch, hasResearch: boolean): DefaultAction {
  const previous = match.previousImports[match.previousImports.length - 1];
  if (previous) return { action: "skip", jobId: previous.jobId, reason: "Already imported from an earlier handoff; skipped unless you choose otherwise." };
  const exact = match.exactJobs[0];
  if (exact) return { action: "attach", jobId: exact.jobId, reason: `Matches an existing job (${exact.reason}); research will be attached without changing it.` };
  if (match.possibleJobs.length || match.applications.length) return { action: "skip", reason: "Possible duplicate found; choose whether to create a new job or attach to an existing one." };
  if (!hasResearch) return { action: "skip", reason: "Unstructured text; review the fields, then choose to create or attach." };
  return { action: "create", reason: "No existing job or application matches." };
}

/**
 * Preview and save for pasted research handoffs. Research is stored separately from jobs; a save
 * creates pasted jobs or attaches research to existing jobs, and never creates applications or sightings.
 */
export class ResearchHandoffService {
  private lock: Promise<void> = Promise.resolve();

  constructor(private readonly deps: ResearchHandoffDependencies) {}

  async preview(text: string): Promise<HandoffPreview> {
    checkSize(text);
    const snapshot = await this.snapshot();
    const parsed = parseResearchHandoff(text);
    const hash = contentHash(text);
    const previousHandoffs = snapshot.handoffs.filter((handoff) => handoff.contentHash === hash)
      .map(({ id, receivedAt }) => ({ id, receivedAt }));
    if (parsed.kind === "prose") {
      const proposed = { title: "", description: text.trim() };
      return {
        format: "prose", contentHash: hash, proseReason: parsed.reason, previousHandoffs,
        opportunities: [{
          index: 0, ok: true, ignoredFields: [], proposed, fingerprint: hash, match: EMPTY_MATCH,
          defaultAction: defaultAction(EMPTY_MATCH, false),
        }],
      };
    }
    return {
      format: "structured", contentHash: hash, previousHandoffs,
      ...(parsed.generatedAt ? { generatedAt: parsed.generatedAt } : {}),
      ...(parsed.generatedBy ? { generatedBy: parsed.generatedBy } : {}),
      opportunities: parsed.opportunities.map((item) => {
        if (!item.ok) return item;
        const proposed = reviewedFromResearch(item.research);
        const fingerprint = opportunityFingerprint(proposed);
        const match = matchOpportunity({ ...proposed, applicationIds: applicationIds(item.research) }, snapshot.jobs, snapshot.applications, snapshot.handoffs, fingerprint);
        return { index: item.index, ok: true, research: item.research, ignoredFields: item.ignoredFields, proposed, fingerprint, match, defaultAction: defaultAction(match, true) };
      }),
    };
  }

  async save(text: string, rawDecisions: unknown[]): Promise<SaveResult> {
    checkSize(text);
    const decisions = rawDecisions.map((decision) => {
      const parsed = SaveDecisionSchema.safeParse(decision);
      if (!parsed.success) throw new ResearchHandoffError(`Invalid decision: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`, 400);
      return parsed.data;
    });
    const operation = this.lock.then(() => this.saveLocked(text, decisions));
    this.lock = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async saveLocked(text: string, decisions: SaveDecision[]): Promise<SaveResult> {
    const parsed = parseResearchHandoff(text);
    const hash = contentHash(text);
    const prepared = new Map<number, Prepared>();
    if (parsed.kind === "prose") prepared.set(0, { index: 0, fingerprint: hash, ignoredFields: [] });
    else for (const item of parsed.opportunities) {
      if (item.ok) prepared.set(item.index, { index: item.index, research: item.research, ignoredFields: item.ignoredFields, fingerprint: opportunityFingerprint(reviewedFromResearch(item.research)) });
    }
    const seen = new Set<number>();
    for (const decision of decisions) {
      if (seen.has(decision.index)) throw new ResearchHandoffError(`Opportunity ${decision.index + 1} has more than one decision.`, 400);
      seen.add(decision.index);
      if (!prepared.has(decision.index)) throw new ResearchHandoffError(`Opportunity ${decision.index + 1} is not a valid opportunity in this handoff.`, 400);
      if (decision.action !== "skip") ReviewedOpportunitySchema.parse(decision.reviewed);
    }
    const active = decisions.filter((decision): decision is Exclude<SaveDecision, { action: "skip" }> => decision.action !== "skip");
    const skipped = decisions.filter((decision) => decision.action === "skip").map((decision) => decision.index);
    if (!active.length) return { saved: [], skipped };

    // Validate everything before the first write so a rejected save leaves no partial data.
    const snapshot = await this.snapshot();
    const plannedUrls = new Map<string, number>();
    for (const decision of active) {
      const item = prepared.get(decision.index)!;
      if (decision.action === "attach") {
        if (!snapshot.jobs.some((job) => job.id === decision.jobId)) throw new ResearchHandoffError(`Job "${decision.jobId}" was not found.`, 404);
        continue;
      }
      if (decision.action === "create" && !decision.reviewed.description?.trim()) {
        throw new ResearchHandoffError(`Opportunity ${decision.index + 1} needs a description before a job can be created.`, 400);
      }
      const match = matchOpportunity({ ...decision.reviewed, applicationIds: applicationIds(item.research) }, snapshot.jobs, snapshot.applications, snapshot.handoffs, item.fingerprint);
      const exact = match.exactJobs[0];
      if (exact) {
        throw new ResearchHandoffError(`Opportunity ${decision.index + 1} matches existing job "${exact.title}" (${exact.reason}). Attach the research instead of creating a duplicate.`, 409, { index: decision.index, existingJobId: exact.jobId });
      }
      const key = decision.reviewed.postingUrl ? opportunityFingerprint({ title: "", postingUrl: decision.reviewed.postingUrl }) : undefined;
      if (key && plannedUrls.has(key)) throw new ResearchHandoffError(`Opportunities ${plannedUrls.get(key)! + 1} and ${decision.index + 1} share a posting URL; create only one.`, 409);
      if (key) plannedUrls.set(key, decision.index);
    }

    const now = (this.deps.now ?? (() => new Date()))().toISOString();
    const saved: SavedResearchOpportunity[] = [];
    const result: SaveResult["saved"] = [];
    for (const decision of active) {
      const item = prepared.get(decision.index)!;
      const reviewed = decision.reviewed;
      let jobId: string;
      if (decision.action === "create") {
        const job = await this.deps.jobs.createPasted({
          title: reviewed.title,
          ...(reviewed.companyName ? { companyName: reviewed.companyName } : {}),
          ...(reviewed.location ? { location: reviewed.location } : {}),
          ...(reviewed.employmentType ? { employment_type: reviewed.employmentType } : {}),
          description: reviewed.description!,
          ...(reviewed.postingUrl ? { userProvidedUrl: reviewed.postingUrl } : {}),
        });
        if (decision.inboxStatus === "saved") await this.deps.jobs.setStatus(job.id, "saved");
        jobId = job.id;
      } else {
        jobId = decision.jobId;
      }
      saved.push({
        index: item.index, fingerprint: item.fingerprint,
        ...(item.research ? { research: item.research } : {}),
        reviewed, editedFields: editedFields(item.research, reviewed),
        disposition: decision.action === "create" ? "created" : "attached", jobId, savedAt: now,
      });
      result.push({ index: item.index, jobId, disposition: decision.action === "create" ? "created" : "attached", title: reviewed.title });
    }
    const handoffId = randomUUID();
    await this.deps.handoffs.append({
      id: handoffId, receivedAt: now, contentHash: hash, format: parsed.kind, originalText: text,
      ...(parsed.kind === "structured" && parsed.generatedAt ? { generatedAt: parsed.generatedAt } : {}),
      ...(parsed.kind === "structured" && parsed.generatedBy ? { generatedBy: parsed.generatedBy } : {}),
      opportunities: saved,
    });
    return { saved: result, skipped, handoffId };
  }

  private async snapshot(): Promise<Snapshot> {
    const [jobs, applications, handoffs] = await Promise.all([this.deps.jobs.list(), this.deps.applications(), this.deps.handoffs.list()]);
    return { jobs, applications, handoffs };
  }
}
