"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { UrlImportedJobSchema, UrlImportRetrievedSchema } from "@/lib/job-discovery/model";
import type { UrlImportRetrieved } from "@/lib/job-discovery/model";

const field = "mt-1 block w-full rounded-md border border-neutral-300 bg-transparent p-2 dark:border-neutral-700";
const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

const previewResponseSchema = z.object({
  previewId: z.string().optional(),
  expiresAt: z.string().optional(),
  existingImportId: z.string().optional(),
  providerOverlaps: z.array(z.object({ jobId: z.string(), title: z.string(), sourceId: z.string(), status: z.string(), reason: z.string() })),
  preview: z.object({
    boardToken: z.string(),
    postingId: z.string(),
    submittedUrl: z.string(),
    retrievalUrl: z.string(),
    reportedPostingUrl: z.string(),
    retrievedAt: z.string(),
    retrieved: UrlImportRetrievedSchema,
    raw: z.object({ mediaType: z.string(), byteLength: z.number() }),
  }),
});
type PreviewResponse = z.infer<typeof previewResponseSchema>;
const errorSchema = z.object({ error: z.string(), existingJobId: z.string().optional() });

function origin(value: string, retrieved: string | undefined, exact = false): string {
  if (!value.trim()) return "not provided";
  if (retrieved === undefined) return "entered by you";
  return (exact ? value : value.trim()) === retrieved ? "as retrieved" : "edited by you";
}

function payRange(range: NonNullable<UrlImportRetrieved["payRanges"]>[number]): string {
  const amount = (cents: number | undefined) => cents === undefined ? "?" : (cents / 100).toLocaleString("en-US");
  return `${range.title ? `${range.title}: ` : ""}${range.currency ?? "Currency not stated"} ${amount(range.minCents)}–${amount(range.maxCents)}${range.blurb ? ` · ${range.blurb}` : ""}`;
}

export function UrlImportForm({ onSaved }: { onSaved: () => void }) {
  const [url, setUrl] = useState("");
  const [result, setResult] = useState<PreviewResponse | null>(null);
  const [title, setTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [savedId, setSavedId] = useState("");
  const [existingId, setExistingId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function post(path: string, body: unknown) {
    const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const payload: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const failure = errorSchema.safeParse(payload);
      if (failure.success && failure.data.existingJobId) setExistingId(failure.data.existingJobId);
      throw new Error(failure.success ? failure.data.error : `Request failed (${response.status}).`);
    }
    return payload;
  }

  async function retrieve() {
    if (busy) return;
    setBusy(true);
    setError("");
    setExistingId("");
    try {
      const preview = previewResponseSchema.parse(await post("/api/job-discovery/url-import/preview", { url }));
      setResult(preview);
      setExistingId(preview.existingImportId ?? "");
      setTitle(preview.preview.retrieved.title);
      setCompanyName(preview.preview.retrieved.companyName ?? "");
      setLocation(preview.preview.retrieved.location ?? "");
      setDescription(preview.preview.retrieved.description ?? "");
    } catch (failure) {
      setResult(null);
      setError(failure instanceof Error ? failure.message : "Could not retrieve the posting.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!result?.previewId || busy) return;
    setBusy(true);
    setError("");
    try {
      const job = UrlImportedJobSchema.parse(await post("/api/job-discovery/url-import", {
        previewId: result.previewId, title, companyName, location, description,
      }));
      setSavedId(job.id);
      setResult(null);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the imported job.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setResult(null);
    setSavedId("");
    setExistingId("");
    setError("");
    setUrl("");
  }

  const retrieved = result?.preview.retrieved;
  return <details className="my-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
    <summary className="cursor-pointer font-medium">Import a Greenhouse posting URL</summary>
    <p className="mt-2 text-sm">Supported: <code>boards.greenhouse.io</code> and <code>job-boards.greenhouse.io</code> posting links. Retrieval uses Greenhouse&apos;s public job board API only. Nothing is saved until you review it.</p>
    {error && <div role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
      <p>{error}</p>
      <p className="mt-1">You can still use “Paste a job description” below.</p>
    </div>}
    {existingId && <p className="mt-3 text-sm">This posting was already imported. <Link className="underline" href={`/resume?jobId=${encodeURIComponent(existingId)}`}>Open existing record</Link></p>}
    {savedId ? <div className="mt-3 space-y-3 text-sm">
      <p role="status">Imported job saved. Excluded jobs may appear in Dismissed.</p>
      <Link className={button} href={`/resume?jobId=${encodeURIComponent(savedId)}`}>Tailor saved job</Link>
      <button type="button" className={`${button} ml-2`} onClick={reset}>Import another URL</button>
    </div> : result && retrieved ? <section aria-label="Review imported job" className="mt-4 space-y-3 text-sm">
      <h2 className="font-semibold">Review before saving</h2>
      <div className="rounded border border-neutral-200 p-3 dark:border-neutral-700">
        <p className="font-medium">Retrieved evidence (point-in-time; not editable)</p>
        <p className="break-all">Submitted URL: {result.preview.submittedUrl}</p>
        <p className="break-all">Retrieved from: {result.preview.retrievalUrl}</p>
        <p className="break-all">Reported posting URL: {result.preview.reportedPostingUrl}</p>
        <p>Retrieved at: {result.preview.retrievedAt}{result.expiresAt ? ` · Preview expires: ${result.expiresAt}` : ""}</p>
        <p>Greenhouse board: {result.preview.boardToken} · Posting ID: {result.preview.postingId}</p>
        <p>Reported employer: {retrieved.companyName ?? "Not reported"} · Location: {retrieved.location ?? "Not reported"}</p>
        <p>Requisition ID (as reported): {retrieved.requisitionId ?? "Not reported"}</p>
        <p>Published: {retrieved.firstPublishedAt ?? "Unknown"} · Updated: {retrieved.updatedAt ?? "Unknown"} · Deadline: {retrieved.applicationDeadline ?? "Unknown"}</p>
        <p>Published pay ranges: {retrieved.payRanges?.length ? "" : "None reported"}</p>
        {retrieved.payRanges?.map((range, index) => <p key={index}>{payRange(range)}</p>)}
        {!!retrieved.payRanges?.length && <p>Pay ranges are shown as reported and are not used as compensation.</p>}
        <p>Raw response retained: {result.preview.raw.byteLength.toLocaleString("en-US")} bytes ({result.preview.raw.mediaType})</p>
      </div>
      {result.providerOverlaps.map((overlap) => <p key={overlap.jobId} className="text-amber-700 dark:text-amber-300">
        Possible overlap (not merged): {overlap.title} · {overlap.sourceId} · {overlap.status} · {overlap.reason}
      </p>)}
      {result.previewId && <>
        <label className="block">Job title (required; {origin(title, retrieved.title)})<input className={field} required maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label className="block">Employer ({origin(companyName, retrieved.companyName)})<input className={field} maxLength={500} value={companyName} onChange={(event) => setCompanyName(event.target.value)} /></label>
        <label className="block">Location ({origin(location, retrieved.location)})<input className={field} maxLength={500} value={location} onChange={(event) => setLocation(event.target.value)} /></label>
        <label className="block">Job description (required; {origin(description, retrieved.description, true)})<textarea className={field} required maxLength={200000} rows={10} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      </>}
      <div className="flex flex-wrap gap-2">
        {result.previewId && <button type="button" className={button} disabled={busy || !title.trim() || !description.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save imported job"}</button>}
        <button type="button" className={button} disabled={busy} onClick={reset}>Cancel</button>
      </div>
    </section> : <form className="mt-4 space-y-3 text-sm" onSubmit={(event) => { event.preventDefault(); void retrieve(); }}>
      <label className="block">Greenhouse posting URL<input className={field} type="url" required maxLength={2000} value={url} onChange={(event) => setUrl(event.target.value)} /></label>
      <button className={button} type="submit" disabled={busy}>{busy ? "Retrieving…" : "Retrieve posting"}</button>
    </form>}
  </details>;
}
