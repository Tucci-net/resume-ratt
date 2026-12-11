"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { activeEvents, applicationState, effectiveEvent } from "@/lib/application-history/model";
import type { Application, ApplicationStatus, EventValue } from "@/lib/application-history/model";

export type SnapshotOption = { id: string; label: string };
export type ApplicationMutation =
  | { action: "create"; jobId: string; type: "STARTED" | "SUBMITTED"; occurredAt?: string; resumeSnapshot?: { id: string; label: string; store: "BROWSER_LOCAL" } }
  | { action: "event"; applicationId: string; event: EventValue | { type: "CORRECTION"; referencesEventId: string; reason: string; replacement: EventValue } | { type: "RETRACTION"; referencesEventId: string; reason: string } };

const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const statuses: ApplicationStatus[] = ["ACKNOWLEDGED", "INTERVIEWING", "REJECTED", "WITHDRAWN", "OFFER", "ACCEPTED", "DECLINED"];
type EventChoice = "STARTED" | "SUBMITTED" | ApplicationStatus;

function valueFor(choice: EventChoice, occurredAt: string): EventValue {
  const date = occurredAt ? new Date(occurredAt).toISOString() : undefined;
  return choice === "STARTED" || choice === "SUBMITTED"
    ? { type: choice, occurredAt: date }
    : { type: "STATUS_RECORDED", status: choice, occurredAt: date };
}

export function RecordApplication({ jobId, snapshots, snapshotError, onMutation }: {
  jobId: string; snapshots: SnapshotOption[]; snapshotError: string;
  onMutation: (mutation: ApplicationMutation) => Promise<void>;
}) {
  const [type, setType] = useState<"STARTED" | "SUBMITTED">("STARTED");
  const [occurredAt, setOccurredAt] = useState("");
  const [snapshotId, setSnapshotId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const snapshot = snapshots.find((item) => item.id === snapshotId);
      if (snapshotId && !snapshot) throw new Error("The selected résumé snapshot is unavailable.");
      await onMutation({
        action: "create", jobId, type, occurredAt: occurredAt ? new Date(occurredAt).toISOString() : undefined,
        resumeSnapshot: snapshot ? { ...snapshot, store: "BROWSER_LOCAL" } : undefined,
      });
      setOccurredAt("");
      setSnapshotId("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to record the application.");
    } finally { setBusy(false); }
  }
  return <details className="mt-3 text-sm">
    <summary>Record application attempt</summary>
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event)}>
      <label>Application event{" "}<select className={button} value={type} onChange={(event) => setType(event.target.value as "STARTED" | "SUBMITTED")}>
        <option value="STARTED">Started</option><option value="SUBMITTED">Submitted</option>
      </select></label>
      <label>When it happened (optional){" "}<input className={button} type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} /></label>
      <label>Résumé snapshot (optional){" "}<select className={button} value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)} disabled={Boolean(snapshotError)}>
        <option value="">None selected</option>{snapshots.map((snapshot) => <option value={snapshot.id} key={snapshot.id}>{snapshot.label}</option>)}
      </select></label>
      <button className={button} disabled={busy}>Record attempt</button>
    </form>
    <p>Recording confirms the selected source sighting; it does not submit an application.</p>
    {snapshotError && <p role="alert">Résumé snapshots unavailable: {snapshotError}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

export function ApplicationHistory({ applications, snapshots, snapshotError, onMutation }: {
  applications: Application[]; snapshots: SnapshotOption[]; snapshotError: string;
  onMutation: (mutation: ApplicationMutation) => Promise<void>;
}) {
  if (!applications.length) return <p>No application attempts recorded for this profile.</p>;
  return <div className="space-y-4">{applications.map((application) => {
    const state = applicationState(application);
    const active = activeEvents(application);
    const snapshot = application.resumeSnapshot;
    return <article key={application.id} className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
      <h2 className="text-lg font-semibold">{application.opening.title}</h2>
      <p>{application.opening.employerName}{application.opening.location ? ` · ${application.opening.location}` : ""}</p>
      <p>Application: {application.id} · Status: {state.status}</p>
      <p>Source: {application.opening.sourceId} · Posting: {application.opening.sourceJobId}{application.opening.requisitionId ? ` · Requisition: ${application.opening.requisitionId}` : ""}</p>
      <p className="break-all"><a className="underline" href={application.opening.sourceUrl} target="_blank" rel="noopener noreferrer">{application.opening.sourceUrl}</a></p>
      {snapshot && <p>Résumé snapshot: {snapshot.label} ({snapshot.id}) · {snapshotError ? "resolution unavailable" : snapshots.some((item) => item.id === snapshot.id) ? "available in this browser" : "unresolved in this browser"}</p>}
      <details className="mt-2"><summary>Event history ({application.events.length})</summary>
        <ul>{application.events.map((event) => {
          const value = effectiveEvent(event);
          const isActive = active.some((item) => item.id === event.id);
          return <li className="mt-2 border-t border-neutral-200 pt-2 dark:border-neutral-700" key={event.id}>
            <p>{event.type}{value?.type === "STATUS_RECORDED" ? ` · ${value.status}` : value && event.type === "CORRECTION" ? ` · ${value.type}` : ""} · Recorded: {event.recordedAt} · Occurred: {value?.occurredAt ?? "unknown"}</p>
            {(event.type === "CORRECTION" || event.type === "RETRACTION") && <p>References: {event.referencesEventId} · {event.reason}</p>}
            {!isActive && event.type !== "RETRACTION" && <p>Corrected or retracted</p>}
            {isActive && <EventForm applicationId={application.id} onMutation={onMutation} targetEventId={event.id} />}
          </li>;
        })}</ul>
      </details>
      <EventForm applicationId={application.id} onMutation={onMutation} />
    </article>;
  })}</div>;
}

function EventForm({ applicationId, targetEventId, onMutation }: {
  applicationId: string; targetEventId?: string; onMutation: (mutation: ApplicationMutation) => Promise<void>;
}) {
  const [choice, setChoice] = useState<EventChoice>("SUBMITTED");
  const [occurredAt, setOccurredAt] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(retract: boolean) {
    setError("");
    setBusy(true);
    try {
      const event: Extract<ApplicationMutation, { action: "event" }>["event"] = targetEventId
        ? retract
          ? { type: "RETRACTION", referencesEventId: targetEventId, reason }
          : { type: "CORRECTION", referencesEventId: targetEventId, reason, replacement: valueFor(choice, occurredAt) }
        : valueFor(choice, occurredAt);
      await onMutation({ action: "event", applicationId, event });
      setReason("");
      setOccurredAt("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to record the event.");
    } finally { setBusy(false); }
  }
  return <details className="mt-2">
    <summary>{targetEventId ? "Correct or retract event" : "Record application status"}</summary>
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <label>{targetEventId ? "Correction" : "New event"}{" "}<select className={button} value={choice} onChange={(event) => setChoice(event.target.value as EventChoice)}>
        <option value="STARTED">Started</option><option value="SUBMITTED">Submitted</option>
        {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
      </select></label>
      <label>When it happened (optional){" "}<input className={button} type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} /></label>
      {targetEventId && <label>Reason{" "}<input className={button} required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <button className={button} disabled={busy}>{targetEventId ? "Save correction" : "Save event"}</button>
      {targetEventId && <button className={button} type="button" disabled={busy || !reason.trim()} onClick={() => void save(true)}>Retract event</button>}
    </form>
    {error && <p role="alert">{error}</p>}
  </details>;
}
