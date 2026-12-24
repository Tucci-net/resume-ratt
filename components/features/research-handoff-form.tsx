"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { ReviewedOpportunitySchema } from "@/lib/research-handoff/model";
import type { ResearchOpportunity, ReviewedOpportunity } from "@/lib/research-handoff/model";
import type { HandoffPreview, PreviewOpportunity, SaveResult } from "@/lib/research-handoff/service";

const field = "mt-1 block w-full rounded-md border border-neutral-300 bg-transparent p-2 dark:border-neutral-700";
const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

type FieldKey = keyof ReviewedOpportunity;
const FIELDS: Array<{ key: FieldKey; label: string; multiline?: boolean }> = [
  { key: "title", label: "Job title (required)" },
  { key: "companyName", label: "Employer" },
  { key: "location", label: "Location" },
  { key: "postingUrl", label: "Posting URL (unverified; not fetched)" },
  { key: "employmentType", label: "Employment type" },
  { key: "description", label: "Description saved with the job", multiline: true },
  { key: "nextAction", label: "Next action" },
  { key: "followUpDate", label: "Follow-up date (YYYY-MM-DD)" },
];

type Draft = { decision: string; inboxStatus: "new" | "saved"; values: Record<FieldKey, string> };
type OkPreview = Extract<PreviewOpportunity, { ok: true }>;

function draftFor(item: OkPreview): Draft {
  const values = Object.fromEntries(FIELDS.map(({ key }) => [key, item.proposed[key] ?? ""])) as Record<FieldKey, string>;
  const { action, jobId } = item.defaultAction;
  return { decision: action === "attach" && jobId ? `attach:${jobId}` : action, inboxStatus: "new", values };
}

function reviewedValues(values: Record<FieldKey, string>) {
  return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => value.trim() ? [[key, value.trim()]] : []));
}

async function post<T>(body: object): Promise<T> {
  const response = await fetch("/api/research-handoff", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message = z.object({ error: z.string() }).safeParse(payload);
    throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
  }
  return payload as T;
}

export function ResearchHandoffForm({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<HandoffPreview | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [result, setResult] = useState<SaveResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function reset(clearText: boolean) {
    setPreview(null);
    setDrafts({});
    setResult(null);
    setError("");
    if (clearText) setText("");
  }

  async function parse() {
    setBusy(true);
    setError("");
    try {
      const next = await post<HandoffPreview>({ action: "preview", text });
      setPreview(next);
      setDrafts(Object.fromEntries(next.opportunities.flatMap((item) => item.ok ? [[item.index, draftFor(item)]] : [])));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not parse the research.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!preview) return;
    const decisions: object[] = [];
    for (const [index, draft] of Object.entries(drafts)) {
      const position = Number(index);
      if (draft.decision === "skip") { decisions.push({ index: position, action: "skip" }); continue; }
      const reviewed = ReviewedOpportunitySchema.safeParse(reviewedValues(draft.values));
      if (!reviewed.success) {
        setError(`Opportunity ${position + 1}: ${reviewed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
        return;
      }
      decisions.push(draft.decision === "create"
        ? { index: position, action: "create", reviewed: reviewed.data, inboxStatus: draft.inboxStatus }
        : { index: position, action: "attach", jobId: draft.decision.slice("attach:".length), reviewed: reviewed.data });
    }
    if (!decisions.length) { setError("Nothing to save."); return; }
    setBusy(true);
    setError("");
    try {
      const saved = await post<SaveResult>({ action: "save", text, decisions });
      setResult(saved);
      setPreview(null);
      setDrafts({});
      if (saved.saved.length) onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the research.");
    } finally {
      setBusy(false);
    }
  }

  const update = (index: number, change: Partial<Draft>) => setDrafts((current) => ({ ...current, [index]: { ...current[index]!, ...change } }));

  return <details className="my-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
    <summary className="cursor-pointer font-medium">Import research handoff</summary>
    <p className="mt-2 text-sm">Paste research from Copilot or another assistant. The <code>resume-ratt.research-handoff</code> version 1 JSON format (see <code>docs/research-handoff.md</code>) is parsed field by field; any other text is kept as-is for manual review. Nothing is saved until you review and choose Save.</p>
    {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    {result ? <section aria-label="Research handoff result" className="mt-3 space-y-2 text-sm">
      <p role="status">{result.saved.length ? `Saved ${result.saved.length} opportunit${result.saved.length === 1 ? "y" : "ies"}.` : "Nothing was saved."}{result.skipped.length ? ` Skipped ${result.skipped.length}.` : ""} No applications were created or submitted.</p>
      <ul className="space-y-2">{result.saved.map((item) => <li key={item.index}>
        {item.disposition === "created" ? "Created job" : "Attached research to existing job"}: {item.title} ·{" "}
        <Link className="underline" href={`/resume?jobId=${encodeURIComponent(item.jobId)}`}>Tailor {item.title}</Link>
      </li>)}</ul>
      <button type="button" className={button} onClick={() => reset(true)}>Import another handoff</button>
    </section> : preview ? <section aria-label="Research handoff preview" className="mt-4 space-y-4 text-sm">
      <p role="note" className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Assistant-generated research. It is not verified employer evidence. Review and correct every field before saving; unknown values stay blank.</p>
      <p>Format: {preview.format === "structured" ? "Structured handoff (version 1)" : "Unstructured text (manual review)"}{preview.generatedBy ? ` · Generated by: ${preview.generatedBy}` : ""}{preview.generatedAt ? ` · Generated: ${preview.generatedAt}` : ""}</p>
      {preview.proseReason && <p>{preview.proseReason}</p>}
      {preview.previousHandoffs.length > 0 && <p className="text-amber-800 dark:text-amber-300">This exact text was saved before ({preview.previousHandoffs.map((item) => item.receivedAt).join(", ")}). Previously imported opportunities default to Skip.</p>}
      {preview.opportunities.map((item) => item.ok
        ? <OpportunityReview key={item.index} item={item} draft={drafts[item.index]!} onChange={(change) => update(item.index, change)} />
        : <section key={item.index} aria-label={`Research opportunity ${item.index + 1}`} className="rounded border border-red-300 p-3">
          <p className="font-medium">Opportunity {item.index + 1} could not be read and will not be saved.</p>
          <ul className="list-disc pl-5">{item.errors.map((message) => <li key={message}>{message}</li>)}</ul>
        </section>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save reviewed research"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => reset(false)}>Cancel</button>
      </div>
    </section> : <form className="mt-4 space-y-3 text-sm" onSubmit={(event) => { event.preventDefault(); void parse(); }}>
      <label className="block">Research output<textarea className={field} rows={10} value={text} onChange={(event) => setText(event.target.value)} /></label>
      <button className={button} type="submit" disabled={busy || !text.trim()}>{busy ? "Parsing…" : "Parse and preview"}</button>
    </form>}
  </details>;
}

function List({ label, values }: { label: string; values?: string[] }) {
  return values?.length ? <div><p className="font-medium">{label}</p><ul className="list-disc pl-5">{values.map((value, index) => <li key={index}>{value}</li>)}</ul></div> : null;
}

function ResearchDetails({ research }: { research: ResearchOpportunity }) {
  return <details className="rounded border border-neutral-200 p-2 dark:border-neutral-700">
    <summary>Research as reported (assistant-generated; read-only)</summary>
    <div className="mt-2 space-y-2">
      <p>Employer: {research.employer ?? "Unknown"} · Source: {research.source ?? "Unknown"} · Researched: {research.retrievedAt ?? "Unknown"}</p>
      <p>Location: {research.location ?? "Unknown"} · Worksite: {research.worksite ?? "Unknown"}</p>
      <p>Compensation (as reported; not verified): {research.compensation ?? "Unknown"} · Employment type: {research.employmentType ?? "Unknown"}</p>
      <List label="Required qualifications (research-reported)" values={research.requiredQualifications} />
      <List label="Preferred qualifications (research-reported)" values={research.preferredQualifications} />
      {!!research.sourceReferences?.length && <div><p className="font-medium">Source references</p><ul className="list-disc pl-5">{research.sourceReferences.map((reference, index) => <li key={index} className="break-all">
        {reference.label ?? "Reference"}{reference.url ? <> · <a className="underline" href={reference.url} target="_blank" rel="noopener noreferrer">{reference.url}</a></> : ""}{reference.retrievedAt ? ` · ${reference.retrievedAt}` : ""}{reference.note ? ` · ${reference.note}` : ""}
      </li>)}</ul></div>}
      <List label="Observations" values={research.observations} />
      <List label="Qualification concerns" values={research.concerns} />
      {(research.recommendation || research.rationale) && <p>Assistant recommendation: {research.recommendation ?? "None"}{research.rationale ? ` — ${research.rationale}` : ""}</p>}
      {!!research.applicationHistory?.length && <List label="Application history reported by research" values={research.applicationHistory.map((item) => [item.applicationId, item.status, item.date, item.note].filter(Boolean).join(" · "))} />}
    </div>
  </details>;
}

function OpportunityReview({ item, draft, onChange }: { item: OkPreview; draft: Draft; onChange: (change: Partial<Draft>) => void }) {
  const number = item.index + 1;
  const targets = [...item.match.exactJobs, ...item.match.possibleJobs.filter((job) => !item.match.exactJobs.some((exact) => exact.jobId === job.jobId))];
  const previousTarget = item.defaultAction.jobId && !targets.some((job) => job.jobId === item.defaultAction.jobId) ? item.defaultAction.jobId : undefined;
  return <section aria-label={`Research opportunity ${number}`} className="space-y-3 rounded border border-neutral-200 p-3 dark:border-neutral-700">
    <h3 className="font-semibold">Opportunity {number}: {item.proposed.title || "Untitled"}{item.proposed.companyName ? ` · ${item.proposed.companyName}` : ""}</h3>
    {item.research && <ResearchDetails research={item.research} />}
    {item.ignoredFields.length > 0 && <p>Ignored unknown fields: {item.ignoredFields.join(", ")}</p>}
    <div aria-label={`Matches for opportunity ${number}`} className="space-y-1">
      {item.match.previousImports.map((previous) => <p key={`${previous.handoffId}-${previous.jobId}`}>Previously imported on {previous.receivedAt} ({previous.disposition}) · Job ID: {previous.jobId}</p>)}
      {item.match.exactJobs.map((job) => <p key={job.jobId}>Existing job: {job.title}{job.companyName ? ` · ${job.companyName}` : ""} · {job.reason} · Status: {job.status}</p>)}
      {item.match.possibleJobs.map((job) => <p key={job.jobId} className="text-amber-800 dark:text-amber-300">Possible duplicate: {job.title}{job.companyName ? ` · ${job.companyName}` : ""} · {job.reason}</p>)}
      {item.match.applications.map((application) => <p key={application.applicationId} className="font-medium">
        {application.relation === "EXACT" ? `Already applied: ${application.status}` : `Possible earlier application: ${application.status}`} · {application.reason} · Application {application.applicationId}
      </p>)}
      {!item.match.exactJobs.length && !item.match.possibleJobs.length && !item.match.applications.length && !item.match.previousImports.length && <p>No existing job or application matches.</p>}
      <p>{item.defaultAction.reason}</p>
    </div>
    <label className="block">Decision for opportunity {number}<select className={field} value={draft.decision} onChange={(event) => onChange({ decision: event.target.value })}>
      <option value="create">Create new job</option>
      {targets.map((job) => <option key={job.jobId} value={`attach:${job.jobId}`}>Attach research to existing job: {job.title} ({job.jobId})</option>)}
      {previousTarget && <option value={`attach:${previousTarget}`}>Attach research again to {previousTarget}</option>}
      <option value="skip">Skip</option>
    </select></label>
    {draft.decision !== "skip" && <fieldset className="space-y-2">
      <legend className="font-medium">Reviewed values{draft.decision.startsWith("attach:") ? " (stored with the research; the existing job is not changed)" : ""}</legend>
      {FIELDS.map(({ key, label, multiline }) => <label key={key} className="block">{label}{multiline
        ? <textarea className={field} rows={6} value={draft.values[key]} onChange={(event) => onChange({ values: { ...draft.values, [key]: event.target.value } })} />
        : <input className={field} value={draft.values[key]} onChange={(event) => onChange({ values: { ...draft.values, [key]: event.target.value } })} />}</label>)}
      {draft.decision === "create" && <label className="block">Inbox status<select className={field} value={draft.inboxStatus} onChange={(event) => onChange({ inboxStatus: event.target.value === "saved" ? "saved" : "new" })}>
        <option value="new">New (awaiting review)</option><option value="saved">Saved (selected to pursue)</option>
      </select></label>}
    </fieldset>}
  </section>;
}
