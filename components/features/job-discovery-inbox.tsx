"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { ConfiguredJobSourceSchema, DiscoveryJobSchema } from "@/lib/job-discovery/model";
import { AssessmentSchema } from "@/lib/job-discovery/assessment";
import type { Assessment } from "@/lib/job-discovery/assessment";
import { activeVerificationEvents, EmployerVerificationSchema, JobFreshnessSchema } from "@/lib/job-discovery/verification";
import type { DiscoveryJob, JobStatus } from "@/lib/job-discovery/model";
import { RecordVerificationModal } from "./record-verification-modal";
import type { VerificationSubmission } from "./record-verification-modal";
import { VerificationStatus } from "./verification-status";
import { ApplicationReviewSchema, ApplicationSchema, ApplicationTagEntityTypeSchema } from "@/lib/application-history/model";
import { parseResumeDraftStore, RESUME_DRAFT_STORAGE_KEY } from "@/lib/resume/persistence";
import { ApplicationHistory, RecordApplication } from "./application-history";
import type { ApplicationMutation, SnapshotOption } from "./application-history";
import { PastedJobForm } from "./pasted-job-form";

const sightingSchema = z.object({
    job: DiscoveryJobSchema,
    match: z.object({
      classification: z.enum(["STRONG", "REVIEW", "STRETCH", "SKIP"]),
      technical_fit: z.enum(["STRONG", "REVIEW", "STRETCH"]),
      seniority_fit: z.string(),
      location_fit: z.enum(["PREFERRED", "NEARBY", "REMOTE_REVIEW", "NONLOCAL_REVIEW", "UNKNOWN"]),
      compensation_fit: z.string(),
      employment_type: z.string().nullable(),
      verified_open: z.enum(["MANUALLY_VERIFIED_OPEN", "OPEN_CHECK_STALE", "CHECK_IN_FUTURE", "MANUALLY_VERIFIED_CLOSED", "COULD_NOT_VERIFY", "NOT_VERIFIED"]),
      employer_verification: EmployerVerificationSchema,
      freshness: JobFreshnessSchema,
      reasons: z.array(z.string()),
      gaps: z.array(z.string()),
      dismissReason: z.string().optional(),
    }),
});
const responseSchema = z.object({
  sources: z.array(ConfiguredJobSourceSchema),
  states: z.array(z.object({
    sourceId: z.string(),
    lastAttemptAt: z.string(),
    lastSuccessfulAt: z.string().optional(),
    error: z.string().optional(),
  })),
  opportunities: z.array(z.object({
    id: z.string(),
    matchReasons: z.array(z.string()),
    ambiguous: z.boolean(),
    assessment: AssessmentSchema.optional(),
    applicationReview: ApplicationReviewSchema.optional(),
    sightings: z.array(sightingSchema).min(1),
  })),
  applications: z.array(ApplicationSchema).optional(),
  applicationHistoryError: z.string().optional(),
  applicationOptions: z.object({
    roleFamilies: z.array(z.object({ id: z.string(), label: z.string() })),
    tags: z.array(z.object({
      entityType: ApplicationTagEntityTypeSchema,
      id: z.string(),
      label: z.string(),
    })),
  }).optional(),
});
type Inbox = z.infer<typeof responseSchema>;
type Tab = "new" | "saved" | "dismissed" | "possibly-closed" | "applied";
const tabs: Tab[] = ["new", "saved", "dismissed", "possibly-closed", "applied"];
const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

export function JobDiscoveryInbox() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [tab, setTab] = useState<Tab>("new");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showApplied, setShowApplied] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotOption[]>([]);
  const [snapshotError, setSnapshotError] = useState("");
  const [snapshotsLoaded, setSnapshotsLoaded] = useState(false);
  const [verificationModal, setVerificationModal] = useState<{ job: DiscoveryJob; correctsEventId?: string } | null>(null);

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
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(RESUME_DRAFT_STORAGE_KEY);
      if (raw !== null) {
        setSnapshots(parseResumeDraftStore(raw).store.snapshots.map((snapshot) => ({
          id: snapshot.id,
          label: `${snapshot.draftName} · ${snapshot.submittedAt}`,
          targetApplicationId: snapshot.targetApplicationId,
        })));
      }
    } catch (failure) {
      setSnapshotError(failure instanceof Error ? failure.message : "Could not read browser-local snapshots.");
    } finally {
      setSnapshotsLoaded(true);
    }
  }, []);
  const enabled = inbox?.sources.filter((source) => source.enabled) ?? [];
  const successfulDates = (inbox?.states ?? []).map((state) => state.lastSuccessfulAt).filter((value): value is string => Boolean(value)).sort();
  const failed = enabled.filter((source) => inbox?.states.find((state) => state.sourceId === source.id)?.error);
  const healthy = enabled.filter((source) => {
    const state = inbox?.states.find((item) => item.sourceId === source.id);
    return state?.lastSuccessfulAt && !state.error;
  });
  const opportunities = (inbox?.opportunities ?? []).filter(({ sightings, applicationReview }) => {
    if (tab === "applied") return false;
    if (tab === "new" && !showApplied && applicationReview?.visibility === "SUPPRESSED") return false;
    return sightings.some(({ job, match }) => {
    if (tab === "possibly-closed") return job.status === "possibly-closed";
    if (tab === "dismissed") return job.status === "dismissed" || (job.status !== "possibly-closed" && match.classification === "SKIP");
    if (match.classification === "SKIP") return false;
    return tab === "new" ? job.status === "new" || job.status === "reviewing" : job.status === "saved";
    });
  });

  async function mutateApplication(mutation: ApplicationMutation) {
    const response = await fetch("/api/applications", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(mutation), cache: "no-store",
    });
    const payload: unknown = await response.json();
    if (!response.ok) {
      const message = z.object({ error: z.string() }).safeParse(payload);
      throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
    }
    ApplicationSchema.parse(payload);
    await request("GET");
  }

  function setStatus(id: string, status: JobStatus) {
    void request("PATCH", { id, status });
  }

  async function handleRecordVerification(submission: VerificationSubmission) {
    if (!verificationModal) return;
    setError("");
    try {
      const response = await fetch("/api/job-discovery", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jobId: verificationModal.job.id,
          ...submission,
        }),
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(payload);
        throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
      }
      DiscoveryJobSchema.parse(payload);
      await request("GET");
      setVerificationModal(null);
    } catch (err) {
      throw err instanceof Error ? err : new Error("Failed to record verification.");
    }
  }

  async function retractVerification(jobId: string, retractEventId: string, reason: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/job-discovery", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId, retractEventId, reason }), cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(payload);
        throw new Error(message.success ? message.data.error : `Request failed (${response.status}).`);
      }
      DiscoveryJobSchema.parse(payload);
      await request("GET");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to retract verification.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-6 dark:border-neutral-800">
      <div>
        <p className="text-sm font-medium text-blue-600 dark:text-blue-400">Search Intelligence</p>
        <h1 className="mt-2 text-3xl font-semibold">Job Discovery</h1>
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">Local inbox for pasted jobs and explicitly configured public job boards.</p>
      </div>
      <button type="button" className={button} disabled={busy || !enabled.length} onClick={() => void request("POST")}>
        {busy ? "Working…" : "Refresh Jobs"}
      </button>
    </header>
    {error && <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
    {inbox?.applicationHistoryError && <p role="alert" className="mt-4 text-sm">{inbox.applicationHistoryError}</p>}
    <PastedJobForm onSaved={() => { setTab("new"); void request("GET"); }} />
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
    {tab === "new" && <label className="mb-4 block text-sm"><input type="checkbox" checked={showApplied} onChange={(event) => setShowApplied(event.target.checked)} /> Show previously applied opportunities</label>}
    {tab === "applied" && (inbox?.applicationHistoryError ? <p>{inbox.applicationHistoryError}</p> : <ApplicationHistory applications={inbox?.applications ?? []} snapshots={snapshots} snapshotError={snapshotError} onMutation={mutateApplication} />)}
    {tab !== "applied" &&
    <div className="space-y-4">
      {opportunities.length === 0 && <p className="text-sm text-neutral-500">{inbox ? "No jobs in this view." : "Loading jobs…"}</p>}
      {opportunities.map((opportunity) => <article key={opportunity.id} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-lg font-semibold">{opportunity.sightings[0]!.job.title}</h2>
        <p>{opportunity.sightings[0]!.job.companyName ?? "Employer not provided"}</p>
        {opportunity.ambiguous && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">Possible duplicate has conflicting or ambiguous evidence; not grouped.</p>}
        {opportunity.applicationReview && opportunity.applicationReview.relation !== "NO_KNOWN_APPLICATION" && <div className="mt-2 text-sm">
          <p>Application history: {opportunity.applicationReview.relation}{opportunity.applicationReview.visibility === "POSSIBLE_REPOST" ? " · POSSIBLE REPOST / REVIEW" : opportunity.applicationReview.visibility === "COVERAGE_UNKNOWN" ? " · Reappearance coverage unknown; review" : opportunity.applicationReview.visibility === "SUPPRESSED" ? " · Previously applied" : ""}</p>
          {opportunity.applicationReview.reasons.map((reason) => <p key={reason}>{reason}</p>)}
          {opportunity.applicationReview.applicationIds.map((id) => {
            const application = inbox?.applications?.find((item) => item.id === id);
            return application ? <p key={id}>Candidate: {application.opening.employerName} · {application.opening.title}{application.opening.location ? ` · ${application.opening.location}` : ""} · {id}</p> : null;
          })}
          {opportunity.applicationReview.applicationIds.length > 0 && <button className={button} type="button" onClick={() => setTab("applied")}>Review application history</button>}
        </div>}
        {opportunity.sightings.length > 1 && <p className="mt-2 text-sm">Grouped {opportunity.sightings.length} sightings: {opportunity.matchReasons.join("; ")}. Status and Pull remain per sighting.</p>}
        {opportunity.assessment ? <AssessmentSummary assessment={opportunity.assessment} /> : <p className="mt-2 text-sm">Assessment unavailable; legacy results are shown below.</p>}
        {opportunity.sightings.length > 1 && opportunity.sightings.some(({ match }) => match.freshness.review === "CONFLICT") && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">At least one sighting has closure evidence; review all sources before applying.</p>}
        {opportunity.sightings.map(({ job, match }) => <section key={job.id} aria-label={job.sourceKind === "pasted" ? `Pasted job ${job.id}` : `Sighting ${job.sourceId}: ${job.sourceJobId}`} className="mt-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <p className="break-all text-sm font-medium">{job.sourceKind === "pasted" ? `Source: Pasted by you · Job ID: ${job.id}` : `Source: ${job.sourceId} (${job.providerId}) · Job ID: ${job.sourceJobId}`} · Status: {job.status}</p>
        {job.employerId && <p className="text-sm">Employer ID: {job.employerId}</p>}
        {job.requisitionId && <p className="text-sm">Requisition ID: {job.requisitionId}{job.requisitionEvidence ? ` · Issuer: ${job.requisitionEvidence.namespace} · Field: ${job.requisitionEvidence.sourceField} · Observed: ${job.requisitionEvidence.observedAt}` : " (unscoped historical evidence)"}</p>}
        {job.requisitionEvidence && <p className="text-sm break-all">Raw requisition: {job.requisitionEvidence.rawValue} · <a className="underline" href={job.requisitionEvidence.sourceUrl} target="_blank" rel="noopener noreferrer">Source</a></p>}
        {job.legacyRequisitionIds?.map((value) => <p className="text-sm" key={value}>Historical unscoped requisition: {value}</p>)}
        {job.requisitionEvidenceHistory?.map((evidence, index) => <p className="text-sm break-all" key={`${evidence.observedAt}-${index}`}>Historical requisition: {evidence.rawValue} · Employer: {evidence.employerId} · Issuer: {evidence.namespace} · Observed: {evidence.observedAt} · <a className="underline" href={evidence.sourceUrl} target="_blank" rel="noopener noreferrer">Source</a></p>)}
        {job.urlHistory?.map((entry, index) => <p className="text-sm break-all" key={`${entry.observedAt}-${index}`}>Previous URLs ({entry.observedAt}): <a className="underline" href={entry.sourceUrl} target="_blank" rel="noopener noreferrer">{entry.sourceUrl}</a> · <a className="underline" href={entry.applyUrl} target="_blank" rel="noopener noreferrer">{entry.applyUrl}</a></p>)}
        <p className="text-sm">Title: {job.title}{job.location ? ` · ${job.location}` : ""}</p>
        <p className="text-sm">Discovered: {job.discoveredAt}{job.firstPublishedAt ? ` · Published: ${job.firstPublishedAt}` : ""}{job.updatedAt ? ` · Updated: ${job.updatedAt}` : ""}</p>
        <p className="text-sm font-medium">Legacy classification: {match.classification} · Technical fit: {match.technical_fit}</p>
        {match.dismissReason && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">Suppressed: {match.dismissReason}</p>}
        <div className="mt-3 space-y-1 text-sm">
          <p>Seniority fit: {match.seniority_fit}</p>
          <p>Location fit: {({
            PREFERRED: "Preferred location",
            NEARBY: "Nearby Portland area",
            REMOTE_REVIEW: "Remote eligibility needs review",
            NONLOCAL_REVIEW: "Nonlocal; not suitable if relocation is required. Review remote eligibility.",
            UNKNOWN: "Unknown; needs review",
          })[match.location_fit]}</p>
          <p>Compensation fit: {match.compensation_fit}</p>
          <p>Employment type: {match.employment_type ?? "Unknown"}</p>
        </div>
        {match.reasons.length > 0 && <div className="mt-3 text-sm"><p className="font-medium">Why surfaced</p><ul>{match.reasons.map((reason) => <li key={reason}>✓ {reason}</li>)}</ul></div>}
        {match.gaps.length > 0 && <div className="mt-3 text-sm text-neutral-600 dark:text-neutral-400"><p className="font-medium">Review</p><ul>{match.gaps.map((gap) => <li key={gap}>△ {gap}</li>)}</ul></div>}
        <VerificationStatus job={job} manual={match.verified_open} freshness={match.freshness} employer={match.employer_verification} />
        {job.verificationHistory && job.verificationHistory.length > 0 && <details className="mt-2 text-sm">
          <summary>Verification history ({job.verificationHistory.length})</summary>
          <ul>{job.verificationHistory.map((event) => <li key={event.id} className="mt-1 break-all">
            {event.recordedAt} · {event.kind ?? "observation"} · {event.observation} · <a className="underline" href={event.checkedUrl} target="_blank" rel="noopener noreferrer">{event.checkedUrl}</a>{event.userNotes ? ` · ${event.userNotes}` : ""}
            {event.referencesEventId && <p>References observation: {event.referencesEventId}</p>}
            {event.employerAttestation ? <p>Employer: {event.employerAttestation.employerId} · User attested authority and same opening{event.employerAttestation.openingExplicitlyOpen ? " and explicitly open" : ""}</p> : event.kind !== "retraction" && <p>Source authority unknown</p>}
            {activeVerificationEvents(job).some((item) => item.id === event.id) && <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => setVerificationModal({ job, correctsEventId: event.id })}>Correct observation</button>
              <RetractionEditor disabled={busy} onRetract={(reason) => retractVerification(job.id, event.id, reason)} />
            </div>}
          </li>)}</ul>
        </details>}
        <PullEditor job={job} busy={busy} onSave={(pull, pull_reason) => void request("PATCH", { id: job.id, pull, pull_reason })} />
        {!inbox?.applicationHistoryError && <RecordApplication job={job} snapshots={snapshots} snapshotsLoaded={snapshotsLoaded} snapshotError={snapshotError} classificationOptions={inbox?.applicationOptions} onMutation={mutateApplication} />}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link className={button} href={`/resume?jobId=${encodeURIComponent(job.id)}`}>Tailor this job</Link>
          {job.sourceUrl && <a className={button} href={job.sourceUrl} target="_blank" rel="noopener noreferrer">Open</a>}
          {job.applyUrl && job.applyUrl !== job.sourceUrl && <a className={button} href={job.applyUrl} target="_blank" rel="noopener noreferrer">Application link</a>}
          <button className={button} type="button" disabled={busy} onClick={() => setVerificationModal({ job })}>Record verification</button>
          {job.status !== "possibly-closed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "saved")}>Save</button>}
          {job.status !== "possibly-closed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "dismissed")}>Dismiss</button>}
          {job.status === "dismissed" && <button className={button} type="button" disabled={busy} onClick={() => setStatus(job.id, "new")}>Restore</button>}
        </div>
        </section>)}
      </article>)}
    </div>}
    {verificationModal && <RecordVerificationModal key={`${verificationModal.job.id}-${verificationModal.correctsEventId ?? "new"}`} job={verificationModal.job} correctsEventId={verificationModal.correctsEventId} isOpen onClose={() => setVerificationModal(null)} onSubmit={handleRecordVerification} />}
  </main>;
}

function AssessmentSummary({ assessment }: { assessment: Assessment }) {
  const results = [
    ["Compensation constraint", assessment.constraints.compensation],
    ["Attainability", assessment.attainability],
    ["Title signal", assessment.attainability.signals.title],
    ["Role-family signal", assessment.attainability.signals.roleFamily],
    ["Skill signal", assessment.attainability.signals.skills],
    ["Seniority signal", assessment.attainability.signals.seniority],
    ["Location signal", assessment.attainability.signals.location],
    ["Trajectory", assessment.trajectory],
    ["Employer affinity", assessment.employerAffinity],
    ["Lifestyle / access", assessment.lifestyleAccess],
  ] as const;
  return <details className="mt-3 rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-700">
    <summary>Read-time assessment · Compensation: {assessment.constraints.compensation.state} · Attainability: {assessment.attainability.state}</summary>
    <p className="mt-2">Legacy fit and ordering remain in use below. Signals do not establish qualifications.</p>
    <dl>{results.map(([label, result]) => <div key={label} className="mt-2">
      <dt className="font-medium">{label}: {result.state}</dt>
      {result.reasons.map((reason) => <dd key={reason}>{reason}</dd>)}
      {result.evidence.map((item, index) => <dd key={`${item.kind}-${item.id}-${index}`} className="break-all text-xs">
        {item.kind}: {item.id} · {item.detail}{item.url && <> · <a className="underline" href={item.url} target="_blank" rel="noopener noreferrer">Source</a></>}
      </dd>)}
    </div>)}</dl>
  </details>;
}

function RetractionEditor({ disabled, onRetract }: { disabled: boolean; onRetract: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  return <form className="flex flex-wrap gap-2" onSubmit={(event) => {
    event.preventDefault();
    void onRetract(reason.trim());
  }}>
    <label>Retraction reason{" "}<input className="rounded border border-neutral-300 bg-transparent p-2 dark:border-neutral-700" required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <button className={button} type="submit" disabled={disabled || !reason.trim()}>Retract observation</button>
  </form>;
}

function PullEditor({ job, busy, onSave }: {
  job: DiscoveryJob;
  busy: boolean;
  onSave: (pull: number | null, reason: string | null) => void;
}) {
  const [pull, setPull] = useState(job.pull === undefined ? "" : String(job.pull));
  const [reason, setReason] = useState(job.pull_reason ?? "");
  return <form className="mt-4 space-y-2 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-800" onSubmit={(event) => {
    event.preventDefault();
    onSave(pull === "" ? null : Number(pull), reason.trim() || null);
  }}>
    <p className="font-medium">Your Pull (only you assign this)</p>
    <div className="flex flex-wrap gap-3">
      <label>Pull{" "}
        <select className="rounded border border-neutral-300 bg-transparent p-2 dark:border-neutral-700" value={pull} onChange={(event) => setPull(event.target.value)}>
          <option value="">Not rated</option>
          <option value="0">0 — Paycheck only</option>
          <option value="1">1 — Seems fine</option>
          <option value="2">2 — Interesting</option>
          <option value="3">3 — I&apos;d be proud to work on this</option>
          <option value="4">4 — I actively want this</option>
          <option value="5">5 — Fuck yes, let me help</option>
        </select>
      </label>
      <label>Pull reason (optional){" "}
        <input className="rounded border border-neutral-300 bg-transparent p-2 dark:border-neutral-700" maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <button className={button} type="submit" disabled={busy}>Save Pull</button>
    </div>
  </form>;
}
