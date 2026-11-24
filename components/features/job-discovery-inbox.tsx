"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { ConfiguredJobSourceSchema, NormalizedJobSchema } from "@/lib/job-discovery/model";
import type { JobStatus } from "@/lib/job-discovery/model";

const responseSchema = z.object({
  sources: z.array(ConfiguredJobSourceSchema),
  states: z.array(z.object({
    sourceId: z.string(),
    lastAttemptAt: z.string(),
    lastSuccessfulAt: z.string().optional(),
    error: z.string().optional(),
  })),
  jobs: z.array(z.object({
    job: NormalizedJobSchema,
    match: z.object({
      classification: z.enum(["STRONG", "REVIEW", "STRETCH", "SKIP"]),
      reasons: z.array(z.string()),
      gaps: z.array(z.string()),
      dismissReason: z.string().optional(),
    }),
  })),
});
type Inbox = z.infer<typeof responseSchema>;
type Tab = "new" | "saved" | "dismissed" | "possibly-closed";
const tabs: Tab[] = ["new", "saved", "dismissed", "possibly-closed"];
const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

export function JobDiscoveryInbox() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [tab, setTab] = useState<Tab>("new");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const request = useCallback(async (method: "GET" | "POST" | "PATCH", body?: object) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/job-discovery", {
        method,
        ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(payload);
        throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
      }
      setInbox(responseSchema.parse(payload));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Job discovery request failed.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void request("GET"); }, [request]);
  const enabled = inbox?.sources.filter((source) => source.enabled) ?? [];
  const successfulDates = (inbox?.states ?? []).map((state) => state.lastSuccessfulAt).filter((value): value is string => Boolean(value)).sort();
  const failed = enabled.filter((source) => inbox?.states.find((state) => state.sourceId === source.id)?.error);
  const healthy = enabled.filter((source) => {
    const state = inbox?.states.find((item) => item.sourceId === source.id);
    return state?.lastSuccessfulAt && !state.error;
  });
  const jobs = (inbox?.jobs ?? []).filter(({ job, match }) => {
    if (tab === "possibly-closed") return job.status === "possibly-closed";
    if (tab === "dismissed") return job.status === "dismissed" || (job.status !== "possibly-closed" && match.classification === "SKIP");
    if (match.classification === "SKIP") return false;
    return tab === "new" ? job.status === "new" || job.status === "reviewing" : job.status === "saved";
  });

  function setStatus(id: string, status: JobStatus) {
    void request("PATCH", { id, status });
  }

  return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-6 dark:border-neutral-800">
      <div>
        <p className="text-sm font-medium text-blue-600 dark:text-blue-400">Search Intelligence</p>
        <h1 className="mt-2 text-3xl font-semibold">Job Discovery</h1>
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">Local inbox for explicitly configured public job boards.</p>
      </div>
      <button type="button" className={button} disabled={busy || !enabled.length} onClick={() => void request("POST")}>
        {busy ? "Working…" : "Refresh Jobs"}
      </button>
    </header>
    {error && <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
    <div className="my-6 rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
      <p>Last successful source refresh: {successfulDates.length ? new Date(successfulDates[successfulDates.length - 1]!).toLocaleString() : "Never"}</p>
      <p className="mt-1">{enabled.length} enabled · {healthy.length} healthy · {failed.length} failed · {enabled.length - healthy.length - failed.length} not yet scanned</p>
      {!enabled.length && <p className="mt-2">No enabled sources. Add employer boards to <code>data/job-sources.yaml</code> to begin.</p>}
      {failed.map((source) => <p role="alert" className="mt-2 text-red-700 dark:text-red-300" key={source.id}>
        {source.companyName}: {inbox?.states.find((state) => state.sourceId === source.id)?.error}
      </p>)}
    </div>
    <nav aria-label="Job status" className="mb-5 flex flex-wrap gap-2">
      {tabs.map((item) => <button key={item} type="button" className={button} aria-pressed={tab === item} onClick={() => setTab(item)}>
        {item === "possibly-closed" ? "Possibly Closed" : item[0]?.toUpperCase() + item.slice(1)}
      </button>)}
    </nav>
    <div className="space-y-4">
      {jobs.length === 0 && <p className="text-sm text-neutral-500">{inbox ? "No jobs in this view." : "Loading jobs…"}</p>}
      {jobs.map(({ job, match }) => <article key={job.id} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="flex flex-wrap justify-between gap-3">
          <div><h2 className="text-lg font-semibold">{job.title}</h2><p>{job.companyName}{job.location ? ` · ${job.location}` : ""}</p></div>
          <span className="text-sm font-medium">Match: {match.classification}</span>
        </div>
        {match.dismissReason && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">Suppressed: {match.dismissReason}</p>}
        {match.reasons.length > 0 && <div className="mt-3 text-sm"><p className="font-medium">Why surfaced</p><ul>{match.reasons.map((reason) => <li key={reason}>✓ {reason}</li>)}</ul></div>}
        {match.gaps.length > 0 && <div className="mt-3 text-sm text-neutral-600 dark:text-neutral-400"><p className="font-medium">Review</p><ul>{match.gaps.map((gap) => <li key={gap}>△ {gap}</li>)}</ul></div>}
        <div className="mt-4 flex flex-wrap gap-2">
          <a className={button} href={job.sourceUrl} target="_blank" rel="noopener noreferrer">Open</a>
          {job.status !== "possibly-closed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "saved")}>Save</button>}
          {job.status !== "possibly-closed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "dismissed")}>Dismiss</button>}
          {job.status === "dismissed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "new")}>Restore</button>}
        </div>
      </article>)}
    </div>
  </main>;
}
