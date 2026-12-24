"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { applicationState, ApplicationSchema, linkedResumeSnapshot } from "@/lib/application-history/model";
import type { Application } from "@/lib/application-history/model";
import type { ResumeSnapshot } from "@/lib/resume/model";

const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const applicationListSchema = z.object({ applications: z.array(ApplicationSchema) });

export function SnapshotApplicationHandoff({ jobId, snapshot }: {
  jobId: string;
  snapshot: ResumeSnapshot;
}) {
  const [applications, setApplications] = useState<Application[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [attemptType, setAttemptType] = useState<"STARTED" | "SUBMITTED">("STARTED");
  const [occurredAt, setOccurredAt] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [timeConfirmed, setTimeConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [attemptCreated, setAttemptCreated] = useState(false);
  const busyRef = useRef(false);
  const exactJobApplications = applications.filter((application) => application.opening.jobId === jobId);
  const selectedApplication = exactJobApplications.find((application) => application.id === selectedId);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/applications", { cache: "no-store" })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message = z.object({ error: z.string() }).safeParse(payload);
          throw new Error(message.success ? message.data.error : `Application history lookup failed (${response.status}).`);
        }
        return applicationListSchema.parse(payload).applications;
      })
      .then((items) => {
        if (cancelled) return;
        const matching = items.filter((application) => application.opening.jobId === jobId);
        setApplications(items);
        setSelectedId(matching[0]?.id ?? "");
        setLoaded(true);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setError(failure instanceof Error ? failure.message : "Application history could not be loaded.");
        setLoaded(true);
      });
    return () => { cancelled = true; };
  }, [jobId]);

  async function mutate(body: Record<string, unknown>, success: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = z.object({ error: z.string() }).safeParse(payload);
        throw new Error(message.success ? message.data.error : `Application update failed (${response.status}).`);
      }
      const application = ApplicationSchema.parse(payload);
      setApplications((current) => [
        application,
        ...current.filter((item) => item.id !== application.id),
      ]);
      setSelectedId(application.id);
      setConfirmed(false);
      setTimeConfirmed(false);
      setOccurredAt("");
      if (body.action === "create") setAttemptCreated(true);
      setNotice(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Application history could not be updated.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const snapshotLink = {
    id: snapshot.id,
    label: `${snapshot.draftName} · ${new Date(snapshot.submittedAt).toLocaleString()}`,
    store: "BROWSER_LOCAL" as const,
  };
  const alreadyLinked = selectedApplication &&
    linkedResumeSnapshot(selectedApplication)?.id === snapshot.id;
  const selectedStatus = selectedApplication ? applicationState(selectedApplication).status : undefined;

  return <section aria-label="Application history handoff" className="mt-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
    <h3 className="font-semibold">Application History handoff</h3>
    <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
      A resume snapshot is not evidence that an application was submitted. Record an application event only when it reflects what happened.
    </p>
    {!loaded && <p role="status" className="mt-2 text-sm">Loading application attempts…</p>}
    {loaded && exactJobApplications.length > 0 && <>
      <label className="mt-3 block text-sm font-medium">
        Existing attempt
        <select aria-label="Existing application attempt" className={`${button} mt-1 block w-full max-w-xl`}
          value={selectedId} onChange={(event) => {
            setSelectedId(event.target.value);
            setConfirmed(false);
            setOccurredAt("");
          }}>
          {exactJobApplications.map((application) => (
            <option key={application.id} value={application.id}>
              {application.opening.title} · {applicationState(application).status} · {application.id}
            </option>
          ))}
        </select>
      </label>
      <p className="mt-2 text-sm">Current status: {selectedStatus}</p>
      <button type="button" className={`${button} mt-2`} disabled={busy || !selectedApplication || alreadyLinked}
        onClick={() => selectedApplication && void mutate({
          action: "event", applicationId: selectedApplication.id,
          event: { type: "RESUME_SNAPSHOT_LINKED", snapshot: snapshotLink },
        }, "Snapshot linked to the selected application attempt.")}>
        {alreadyLinked ? "Snapshot already linked" : "Link snapshot to this attempt"}
      </button>
      {selectedApplication && selectedStatus !== "SUBMITTED" && <>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          <span>I confirm this application was submitted to the employer.</span>
        </label>
        <label className="mt-2 block text-sm">
          When it was submitted (optional)
          <input aria-label="Submission occurrence date" className={`${button} ml-2`} type="datetime-local"
            value={occurredAt} onChange={(event) => { setOccurredAt(event.target.value); setTimeConfirmed(false); }} />
        </label>
        {occurredAt && <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={timeConfirmed} onChange={(event) => setTimeConfirmed(event.target.checked)} />
          <span>I confirm the submission date and time entered above.</span>
        </label>}
        <button type="button" className={`${button} mt-2`} disabled={busy || !confirmed || (Boolean(occurredAt) && !timeConfirmed)}
          onClick={() => void mutate({
            action: "event", applicationId: selectedApplication.id,
            confirmSubmitted: true, ...(occurredAt ? { confirmOccurredAt: true } : {}),
            event: { type: "SUBMITTED", ...(occurredAt ? { occurredAt: new Date(occurredAt).toISOString() } : {}) },
          }, "SUBMITTED event recorded for the selected attempt.")}>
          Record SUBMITTED event
        </button>
      </>}
    </>}
    {loaded && <div className="mt-4 border-t border-neutral-200 pt-4 dark:border-neutral-700">
      <h4 className="font-medium">{exactJobApplications.length ? "Create another application attempt" : "Create an application attempt"}</h4>
      <label className="mt-2 block text-sm">
        Initial event
        <select aria-label="Initial application event" className={`${button} ml-2`} value={attemptType}
          onChange={(event) => {
            setAttemptType(event.target.value as "STARTED" | "SUBMITTED");
            setConfirmed(false);
            setTimeConfirmed(false);
            setOccurredAt("");
          }}>
          <option value="STARTED">STARTED</option>
          <option value="SUBMITTED">SUBMITTED</option>
        </select>
      </label>
      {attemptType === "SUBMITTED" && <label className="mt-2 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>I confirm this new application attempt was submitted to the employer.</span>
      </label>}
      <label className="mt-2 block text-sm">
        When it happened (optional)
        <input aria-label="New attempt occurrence date" className={`${button} ml-2`} type="datetime-local"
          value={occurredAt} onChange={(event) => { setOccurredAt(event.target.value); setTimeConfirmed(false); }} />
      </label>
      {attemptType === "SUBMITTED" && occurredAt && <label className="mt-2 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={timeConfirmed} onChange={(event) => setTimeConfirmed(event.target.checked)} />
        <span>I confirm the submission date and time entered above.</span>
      </label>}
      <button type="button" className={`${button} mt-2`}
        disabled={busy || attemptCreated || (attemptType === "SUBMITTED" && (!confirmed || (Boolean(occurredAt) && !timeConfirmed)))}
        onClick={() => void mutate({
          action: "create", jobId, type: attemptType,
          ...(attemptType === "SUBMITTED" ? { confirmSubmitted: true, ...(occurredAt ? { confirmOccurredAt: true } : {}) } : {}),
          ...(occurredAt ? { occurredAt: new Date(occurredAt).toISOString() } : {}),
          resumeSnapshot: snapshotLink,
        }, `${attemptType} application attempt created and linked to this snapshot.`)}>
        {attemptCreated ? "Attempt created" : `Create ${attemptType} attempt`}
      </button>
      {attemptCreated && <button type="button" className={`${button} ml-2 mt-2`}
        onClick={() => setAttemptCreated(false)}>Create another attempt</button>}
    </div>}
    {notice && <p role="status" aria-live="polite" className="mt-3 text-sm text-green-700 dark:text-green-400">{notice}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
  </section>;
}
