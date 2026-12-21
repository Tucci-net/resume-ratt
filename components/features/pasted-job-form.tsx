"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { PastedJobInputSchema, PastedJobSchema } from "@/lib/job-discovery/model";
import type { PastedJobInput } from "@/lib/job-discovery/model";

const field = "mt-1 block w-full rounded-md border border-neutral-300 bg-transparent p-2 dark:border-neutral-700";
const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

export function PastedJobForm({ onSaved }: { onSaved: () => void }) {
  const [title, setTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [userProvidedUrl, setUserProvidedUrl] = useState("");
  const [review, setReview] = useState<PastedJobInput | null>(null);
  const [savedId, setSavedId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!review || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/job-discovery/pasted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(review),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(payload);
        throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
      }
      const job = PastedJobSchema.parse(payload);
      setSavedId(job.id);
      setReview(null);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the pasted job.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="my-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
    <summary className="cursor-pointer font-medium">Paste a job description</summary>
    <p className="mt-2 text-sm">Enter what you know. Review the text before saving; no employer or source is inferred.</p>
    {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    {savedId ? <div className="mt-3 space-y-3 text-sm">
      <p role="status">Job saved. Excluded jobs may appear in Dismissed.</p>
      <Link className={button} href={`/resume?jobId=${encodeURIComponent(savedId)}`}>Tailor saved job</Link>
      <button type="button" className={`${button} ml-2`} onClick={() => {
        setSavedId("");
        setTitle("");
        setCompanyName("");
        setLocation("");
        setDescription("");
        setUserProvidedUrl("");
      }}>Paste another job</button>
    </div> : review ? <section aria-label="Review pasted job" className="mt-4 space-y-3 text-sm">
      <h2 className="font-semibold">Review before saving</h2>
      <p>Title: {review.title}</p>
      <p>Employer: {review.companyName || "Not provided"}</p>
      <p>Location: {review.location || "Not provided"}</p>
      <p className="break-all">Posting URL: {review.userProvidedUrl || "Not provided"}{review.userProvidedUrl ? " (unverified; not fetched)" : ""}</p>
      <p className="font-medium">Original job description</p>
      <p className="whitespace-pre-wrap break-words rounded border border-neutral-200 p-3 dark:border-neutral-700">{review.description}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save pasted job"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => setReview(null)}>Edit details</button>
      </div>
    </section> : <form className="mt-4 space-y-3 text-sm" onSubmit={(event) => {
      event.preventDefault();
      const parsed = PastedJobInputSchema.safeParse({ title, companyName, location, description, userProvidedUrl });
      if (!parsed.success) {
        setError(parsed.error.issues.some((issue) => issue.path[0] === "userProvidedUrl")
          ? "Enter a complete http(s) posting URL, or leave it blank."
          : "Enter a job title and a non-empty job description.");
        return;
      }
      setError("");
      setReview(parsed.data);
    }}>
      <label className="block">Job title (required)<input className={field} required maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block">Employer (optional)<input className={field} maxLength={500} value={companyName} onChange={(event) => setCompanyName(event.target.value)} /></label>
      <label className="block">Location (optional)<input className={field} maxLength={500} value={location} onChange={(event) => setLocation(event.target.value)} /></label>
      <label className="block">Job description (required)<textarea className={field} required maxLength={200000} rows={10} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="block">Posting URL (optional, unverified; not fetched)<input className={field} type="url" maxLength={2000} value={userProvidedUrl} onChange={(event) => setUserProvidedUrl(event.target.value)} /></label>
      <button className={button} type="submit">Review pasted job</button>
    </form>}
  </details>;
}
