"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import type { DiscoveryJob } from "@/lib/job-discovery/model";
import { matchRequirementsToEvidence } from "@/lib/job-requirements/evidence-matching";
import type { RequirementEvidenceState } from "@/lib/job-requirements/evidence-matching";
import {
  JobRequirementSchema,
  REQUIREMENT_FIELD_LABELS,
  RequirementKindSchema,
  RequirementSourceFieldSchema,
} from "@/lib/job-requirements/model";
import type { JobRequirement, RequirementKind, RequirementSuggestion } from "@/lib/job-requirements/model";
import type { CareerLibraryItem, EvidenceRecord } from "@/lib/resume/model";
import { ResearchOpportunitySchema } from "@/lib/research-handoff/model";

const responseSchema = z.object({
  requirements: z.array(JobRequirementSchema),
  suggestions: z.array(z.object({ field: RequirementSourceFieldSchema, excerpt: z.string(), observedAt: z.string() })),
});
const errorSchema = z.object({ error: z.string() });
const researchResponseSchema = z.object({
  entries: z.array(z.object({
    handoffId: z.string(),
    receivedAt: z.string(),
    generatedBy: z.string().optional(),
    opportunity: z.object({ research: ResearchOpportunitySchema.optional() }).passthrough(),
  }).passthrough()),
});
type ResearchEntry = z.infer<typeof researchResponseSchema>["entries"][number];
const KINDS = RequirementKindSchema.options;
const STATE_LABELS: Record<RequirementEvidenceState, string> = {
  "evidence-linked": "Career Library candidate with linked evidence",
  "claim-only": "Career Library candidate without active linked evidence",
  unknown: "Unknown: no Career Library tag or skill overlaps this requirement",
};
const SELECT_CLASS = "rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900";
const BUTTON_CLASS = "rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

async function send(method: "POST" | "PATCH", body: unknown) {
  const response = await fetch("/api/job-requirements", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = errorSchema.safeParse(await response.json().catch(() => ({})));
    throw new Error(payload.success ? payload.data.error : `Request failed (${response.status}).`);
  }
}

function SuggestionRow({ suggestion, busy, onDecide }: {
  suggestion: RequirementSuggestion;
  busy: boolean;
  onDecide: (suggestion: RequirementSuggestion, text: string, kind: RequirementKind, status: "confirmed" | "rejected") => void;
}) {
  const [text, setText] = useState(suggestion.excerpt);
  const [kind, setKind] = useState<RequirementKind>("unspecified");
  return (
    <li className="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
      <p className="text-xs text-neutral-500">{REQUIREMENT_FIELD_LABELS[suggestion.field]} · observed {suggestion.observedAt}</p>
      <blockquote className="mt-1 border-l-2 border-neutral-300 pl-2 text-xs">{suggestion.excerpt}</blockquote>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          aria-label="Requirement wording"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
        />
        <select aria-label="Requirement kind" value={kind} onChange={(event) => setKind(event.target.value as RequirementKind)} className={SELECT_CLASS}>
          {KINDS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <button type="button" disabled={busy || !text.trim()} onClick={() => onDecide(suggestion, text, kind, "confirmed")} className={BUTTON_CLASS}>
          Confirm requirement
        </button>
        <button type="button" disabled={busy} onClick={() => onDecide(suggestion, suggestion.excerpt, kind, "rejected")} className={BUTTON_CLASS}>
          Not a requirement
        </button>
      </div>
    </li>
  );
}

export function JobRequirementsPanel({ job, items, evidenceRecords }: {
  job: DiscoveryJob;
  items: CareerLibraryItem[];
  evidenceRecords: EvidenceRecord[];
}) {
  const [requirements, setRequirements] = useState<JobRequirement[]>([]);
  const [suggestions, setSuggestions] = useState<RequirementSuggestion[]>([]);
  const [research, setResearch] = useState<ResearchEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [newText, setNewText] = useState("");
  const [newKind, setNewKind] = useState<RequirementKind>("required");

  const load = useCallback(async () => {
    const response = await fetch(`/api/job-requirements?jobId=${encodeURIComponent(job.id)}`, { cache: "no-store" });
    const payload: unknown = await response.json();
    if (!response.ok) {
      const message = errorSchema.safeParse(payload);
      throw new Error(message.success ? message.data.error : `Requirements could not be loaded (${response.status}).`);
    }
    const parsed = responseSchema.parse(payload);
    setRequirements(parsed.requirements);
    setSuggestions(parsed.suggestions);
    setLoaded(true);
  }, [job.id]);

  useEffect(() => {
    load().catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Requirements could not be loaded."));
  }, [load]);

  useEffect(() => {
    let active = true;
    fetch(`/api/research-handoff?jobId=${encodeURIComponent(job.id)}`, { cache: "no-store" })
      .then(async (response) => response.ok ? researchResponseSchema.parse(await response.json()).entries : [])
      .then((entries) => { if (active) setResearch(entries); })
      .catch(() => { if (active) setResearch([]); });
    return () => { active = false; };
  }, [job.id]);

  const reviewedTexts = new Set(requirements.map((requirement) => requirement.text.trim().toLowerCase()));
  const researchQualifications = [...new Map(research.flatMap((entry) => [
    ...(entry.opportunity.research?.requiredQualifications ?? []).map((text) => ({ text, kind: "required" as const, entry })),
    ...(entry.opportunity.research?.preferredQualifications ?? []).map((text) => ({ text, kind: "preferred" as const, entry })),
  ]).filter((item) => !reviewedTexts.has(item.text.trim().toLowerCase())).map((item) => [`${item.kind}:${item.text}`, item])).values()];
  const concerns = [...new Set(research.flatMap((entry) => entry.opportunity.research?.concerns ?? []))];

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The requirement could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const confirmed = requirements.filter((requirement) => requirement.status === "confirmed");
  const rejected = requirements.filter((requirement) => requirement.status === "rejected");
  const matches = useMemo(
    () => new Map(matchRequirementsToEvidence(requirements, items, evidenceRecords).map((match) => [match.requirementId, match])),
    [requirements, items, evidenceRecords],
  );

  return (
    <section aria-label="Job requirements" className="mt-3 border-t border-blue-200 pt-3 dark:border-blue-900">
      <p className="font-medium">Requirements you have reviewed</p>
      <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
        Nothing is treated as a requirement until you confirm it. Evidence links below are term-overlap candidates for your review,
        not a qualification verdict, and Career Library records are not changed.
      </p>
      {error && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">{error}</p>}
      {!loaded && !error && <p role="status" className="mt-2 text-xs">Loading requirements…</p>}

      {suggestions.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium">Source text to review ({suggestions.length})</p>
          <ul className="mt-1 space-y-2">
            {suggestions.map((suggestion) => (
              <SuggestionRow
                key={`${suggestion.field}:${suggestion.excerpt}`}
                suggestion={suggestion}
                busy={busy}
                onDecide={(item, text, kind, status) => void run(() => send("POST", {
                  jobId: job.id, text, kind, status, origin: { type: "source-field", field: item.field, excerpt: item.excerpt },
                }))}
              />
            ))}
          </ul>
        </div>
      )}

      {loaded && (researchQualifications.length > 0 || concerns.length > 0) && (
        <div className="mt-3" aria-label="Research-reported qualifications">
          <p className="text-xs font-medium">Research-reported qualifications (assistant-generated; unverified) ({researchQualifications.length})</p>
          <p className="text-xs text-neutral-500">From {research.length} research handoff entr{research.length === 1 ? "y" : "ies"}{research[0]?.generatedBy ? ` by ${research[0].generatedBy}` : ""}. Confirm only what the employer posting actually requires.</p>
          <ul className="mt-1 space-y-1">
            {researchQualifications.map((item) => (
              <li key={`${item.kind}:${item.text}`} className="flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 p-2 text-xs dark:border-neutral-800">
                <span className="flex-1">{item.text} <span className="text-neutral-500">({item.kind}, research received {item.entry.receivedAt})</span></span>
                <button type="button" disabled={busy} className={BUTTON_CLASS}
                  onClick={() => void run(() => send("POST", { jobId: job.id, text: item.text, kind: item.kind, status: "confirmed", origin: { type: "user" } }))}>
                  Confirm as requirement
                </button>
              </li>
            ))}
          </ul>
          {concerns.length > 0 && <div className="mt-2 text-xs"><p className="font-medium">Qualification concerns noted by research</p><ul className="list-disc pl-5">{concerns.map((concern) => <li key={concern}>{concern}</li>)}</ul></div>}
        </div>
      )}

      {loaded && (
        <ul className="mt-3 space-y-2">
          {confirmed.length === 0 && <li className="text-xs text-neutral-600 dark:text-neutral-300">No confirmed requirements yet.</li>}
          {confirmed.map((requirement) => {
            const match = matches.get(requirement.id);
            return (
              <li key={requirement.id} className="rounded-md border border-neutral-200 p-2 text-xs dark:border-neutral-800">
                <p className="font-medium">{requirement.text} <span className="font-normal text-neutral-500">({requirement.kind})</span></p>
                <p className="mt-1 text-neutral-500">
                  {requirement.origin.type === "user"
                    ? "Added by you"
                    : `From ${REQUIREMENT_FIELD_LABELS[requirement.origin.field]} (observed ${requirement.origin.observedAt}): “${requirement.origin.excerpt}”`}
                </p>
                {match && <p className="mt-1" role="status">{STATE_LABELS[match.state]}</p>}
                {match && match.candidates.length > 0 && (
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {match.candidates.map((candidate) => (
                      <li key={candidate.itemId}>
                        “{candidate.canonicalText}” · claim status {candidate.itemVerificationStatus}
                        {candidate.restricted ? " · restricted" : ""}
                        {" · "}matched {candidate.matchedTerms.map((term) => `${term.source} “${term.value}”`).join(", ")}
                        <span className="block text-neutral-500">
                          Item <code>{candidate.itemId}</code>{candidate.canonicalRevisionId ? <> revision <code>{candidate.canonicalRevisionId}</code></> : null}
                        </span>
                        {candidate.evidence.length === 0 ? (
                          <span className="block">No linked Evidence Records.</span>
                        ) : candidate.evidence.map((link) => (
                          <span key={link.evidenceId} className="block">
                            Evidence <code>{link.evidenceId}</code>: {link.missing ? "missing record" : `${link.label} · ${link.verificationStatus}${link.archived ? " · archived" : ""}`}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => send("PATCH", { id: requirement.id, status: "rejected" }))}
                  className={`mt-2 ${BUTTON_CLASS}`}
                >
                  Remove from requirements
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {loaded && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const text = newText;
            void run(async () => {
              await send("POST", { jobId: job.id, text, kind: newKind, status: "confirmed", origin: { type: "user" } });
              setNewText("");
            });
          }}
        >
          <input
            aria-label="New requirement"
            placeholder="Add a requirement in your own words"
            value={newText}
            onChange={(event) => setNewText(event.target.value)}
            className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
          />
          <select aria-label="New requirement kind" value={newKind} onChange={(event) => setNewKind(event.target.value as RequirementKind)} className={SELECT_CLASS}>
            {KINDS.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <button type="submit" disabled={busy || !newText.trim()} className={BUTTON_CLASS}>Add requirement</button>
        </form>
      )}

      {rejected.length > 0 && (
        <details className="mt-3 text-xs">
          <summary>Not treated as requirements ({rejected.length})</summary>
          <ul className="mt-1 space-y-1">
            {rejected.map((requirement) => (
              <li key={requirement.id} className="flex flex-wrap items-center gap-2">
                <span>{requirement.text}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => send("PATCH", { id: requirement.id, status: "confirmed" }))}
                  className={BUTTON_CLASS}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
