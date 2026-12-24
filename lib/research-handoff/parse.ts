import {
  RESEARCH_HANDOFF_FORMAT,
  RESEARCH_HANDOFF_VERSION,
  RESEARCH_OPPORTUNITY_FIELDS,
  ResearchHandoffEnvelopeSchema,
  ResearchOpportunitySchema,
} from "./model";
import type { ParsedHandoff, ParsedOpportunity } from "./model";

const FALLBACK = "The text was kept for manual review; nothing was inferred from it.";

/** Assistants often emit null or "" for unknown values; both stay unknown rather than failing validation. */
function dropEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => item !== null && item !== "").map(dropEmpty);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) =>
      item === null || item === "" || (Array.isArray(item) && item.length === 0) ? [] : [[key, dropEmpty(item)]]));
  }
  return value;
}

function jsonCandidates(text: string): unknown[] {
  const trimmed = text.trim();
  const candidates: unknown[] = [];
  const attempt = (source: string) => {
    try { candidates.push(JSON.parse(source)); } catch { /* not JSON */ }
  };
  if (trimmed.startsWith("{")) attempt(trimmed);
  for (const match of trimmed.matchAll(/```[a-zA-Z]*[^\S\n]*\n([\s\S]*?)```/g)) attempt(match[1]!.trim());
  return candidates;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parses a pasted research handoff. Only the documented, versioned JSON contract is interpreted
 * (whole text or a fenced block inside Markdown); anything else is returned as prose for manual review.
 */
export function parseResearchHandoff(text: string): ParsedHandoff {
  const candidates = jsonCandidates(text).filter(isRecord);
  const envelope = candidates.find((candidate) => candidate.format === RESEARCH_HANDOFF_FORMAT);
  if (!envelope) {
    return { kind: "prose", reason: `No "${RESEARCH_HANDOFF_FORMAT}" JSON block was found. ${FALLBACK}` };
  }
  if (envelope.version !== RESEARCH_HANDOFF_VERSION) {
    return { kind: "prose", reason: `Unsupported handoff version ${JSON.stringify(envelope.version)}; version ${RESEARCH_HANDOFF_VERSION} is supported. ${FALLBACK}` };
  }
  const parsed = ResearchHandoffEnvelopeSchema.safeParse(dropEmpty(envelope));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "handoff"}: ${issue.message}`).join("; ");
    return { kind: "prose", reason: `The handoff envelope is invalid (${issues}). ${FALLBACK}` };
  }
  const opportunities: ParsedOpportunity[] = parsed.data.opportunities.map((raw, index) => {
    const result = ResearchOpportunitySchema.safeParse(raw);
    if (!result.success) {
      return { index, ok: false, errors: result.error.issues.map((issue) => `${issue.path.join(".") || "opportunity"}: ${issue.message}`) };
    }
    const ignoredFields = isRecord(raw) ? Object.keys(raw).filter((key) => !RESEARCH_OPPORTUNITY_FIELDS.includes(key)) : [];
    return { index, ok: true, research: result.data, ignoredFields };
  });
  return {
    kind: "structured",
    ...(parsed.data.generatedAt ? { generatedAt: parsed.data.generatedAt } : {}),
    ...(parsed.data.generatedBy ? { generatedBy: parsed.data.generatedBy } : {}),
    opportunities,
  };
}
