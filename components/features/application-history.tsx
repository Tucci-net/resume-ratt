"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { activeEvents, applicationState, effectiveEvent, linkedResumeSnapshot, pendingFollowUps } from "@/lib/application-history/model";
import type { Application, ApplicationContextInput, ApplicationStatus, EventValue } from "@/lib/application-history/model";
import type { DiscoveryJob } from "@/lib/job-discovery/model";

export type SnapshotOption = { id: string; label: string; targetApplicationId: string };
export type ClassificationOptions = {
  roleFamilies: Array<{ id: string; label: string }>;
  tags: Array<{ entityType: "skill" | "responsibility" | "industry" | "tag"; id: string; label: string }>;
};
type Confirmations = { confirmSubmitted?: true; confirmOccurredAt?: true };
export type ApplicationMutation =
  | ({ action: "create"; jobId: string; type: "STARTED" | "SUBMITTED"; occurredAt?: string; resumeSnapshot?: { id: string; label: string; store: "BROWSER_LOCAL" }; applicationContext: ApplicationContextInput } & Confirmations)
  | ({ action: "event"; applicationId: string; event: EventValue | { type: "CORRECTION"; referencesEventId: string; reason: string; replacement: EventValue } | { type: "RETRACTION"; referencesEventId: string; reason: string } | { type: "RESUME_SNAPSHOT_LINKED"; snapshot: { id: string; label: string; store: "BROWSER_LOCAL" } } | { type: "FOLLOW_UP_PLANNED"; dueAt: string; note?: string } | { type: "FOLLOW_UP_DONE"; occurredAt?: string; followUpEventId?: string; note?: string } } & Confirmations);

const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const statuses: ApplicationStatus[] = ["ACKNOWLEDGED", "INTERVIEWING", "REJECTED", "WITHDRAWN", "OFFER", "ACCEPTED", "DECLINED"];
type EventChoice = "STARTED" | "SUBMITTED" | ApplicationStatus;

function valueFor(choice: EventChoice, occurredAt: string): EventValue {
  const date = occurredAt ? new Date(occurredAt).toISOString() : undefined;
  return choice === "STARTED" || choice === "SUBMITTED"
    ? { type: choice, occurredAt: date }
    : { type: "STATUS_RECORDED", status: choice, occurredAt: date };
}

/** Explicit submission confirmations; SUBMITTED is never inferred from import, tailoring, or export. */
export function SubmissionConfirmation({ submitted, occurredAt, confirmed, timeConfirmed, onConfirmed, onTimeConfirmed }: {
  submitted: boolean; occurredAt: string; confirmed: boolean; timeConfirmed: boolean;
  onConfirmed: (value: boolean) => void; onTimeConfirmed: (value: boolean) => void;
}) {
  if (!submitted) return null;
  return <div className="basis-full space-y-1">
    <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={(event) => onConfirmed(event.target.checked)} />
      <span>I confirm I actually submitted this application to the employer.</span></label>
    {occurredAt
      ? <label className="flex items-start gap-2"><input type="checkbox" checked={timeConfirmed} onChange={(event) => onTimeConfirmed(event.target.checked)} />
        <span>I confirm the submission date and time entered above ({new Date(occurredAt).toLocaleString()}).</span></label>
      : <p className="text-neutral-600 dark:text-neutral-400">No submission time entered; it will be stored as unknown (the record time is kept separately).</p>}
  </div>;
}

function submissionReady(submitted: boolean, occurredAt: string, confirmed: boolean, timeConfirmed: boolean) {
  return !submitted || (confirmed && (!occurredAt || timeConfirmed));
}

function confirmationsFor(submitted: boolean, occurredAt: string): Confirmations {
  return submitted ? { confirmSubmitted: true, ...(occurredAt ? { confirmOccurredAt: true } : {}) } : {};
}

export function RecordApplication({ job, snapshots, snapshotsLoaded, snapshotError, classificationOptions, onMutation }: {
  job: DiscoveryJob; snapshots: SnapshotOption[]; snapshotsLoaded: boolean; snapshotError: string; classificationOptions?: ClassificationOptions;
  onMutation: (mutation: ApplicationMutation) => Promise<void>;
}) {
  const jobId = job.id;
  const [type, setType] = useState<"STARTED" | "SUBMITTED">("STARTED");
  const [occurredAt, setOccurredAt] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [timeConfirmed, setTimeConfirmed] = useState(false);
  const [snapshotId, setSnapshotId] = useState("");
  const [roleFamilyId, setRoleFamilyId] = useState("");
  const [careerLane, setCareerLane] = useState("");
  const [applicationTier, setApplicationTier] = useState("");
  const [seniority, setSeniority] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [referral, setReferral] = useState<"YES" | "NO" | "UNKNOWN">("UNKNOWN");
  const [applicationChannel, setApplicationChannel] = useState<"EMPLOYER_SITE" | "JOB_BOARD" | "RECRUITER" | "OTHER" | "UNKNOWN">("UNKNOWN");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const autoSelectedSnapshotForJob = useRef<string | null>(null);

  useEffect(() => {
    if (!snapshotsLoaded || autoSelectedSnapshotForJob.current === jobId) return;
    autoSelectedSnapshotForJob.current = jobId;
    const matchingSnapshot = snapshots.find((snapshot) => snapshot.targetApplicationId === jobId);
    if (matchingSnapshot) setSnapshotId(matchingSnapshot.id);
  }, [jobId, snapshots, snapshotsLoaded]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const snapshot = snapshots.find((item) => item.id === snapshotId);
      if (snapshotId && !snapshot) throw new Error("The selected résumé snapshot is unavailable.");
      if (!submissionReady(type === "SUBMITTED", occurredAt, confirmed, timeConfirmed)) throw new Error("Confirm the submission before recording it.");
      await onMutation({
        action: "create", jobId, type, occurredAt: occurredAt ? new Date(occurredAt).toISOString() : undefined,
        ...confirmationsFor(type === "SUBMITTED", occurredAt),
        resumeSnapshot: snapshot ? { ...snapshot, store: "BROWSER_LOCAL" } : undefined,
        applicationContext: {
          classification: {
            roleFamilyId: roleFamilyId || undefined,
            careerLane: careerLane ? careerLane as "direct" | "bridge" | "legacy" | "detour" : undefined,
            applicationTier: applicationTier ? applicationTier as "primary" | "secondary" | "reach" | "safety" : undefined,
            seniority: seniority ? seniority as "intern" | "entry" | "junior" | "mid" | "senior" | "staff" | "principal" | "lead" : undefined,
            tags: (classificationOptions?.tags ?? []).filter((tag) => selectedTags.includes(`${tag.entityType}:${tag.id}`))
              .map(({ entityType, id }) => ({ entityType, id })),
          },
          referral,
          applicationChannel,
        },
      });
      setOccurredAt("");
      setConfirmed(false);
      setTimeConfirmed(false);
      setSnapshotId("");
      setRoleFamilyId("");
      setCareerLane("");
      setApplicationTier("");
      setSeniority("");
      setSelectedTags([]);
      setReferral("UNKNOWN");
      setApplicationChannel("UNKNOWN");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to record the application.");
    } finally { setBusy(false); }
  }
  return <details className="mt-3 text-sm">
    <summary>Record application attempt</summary>
    <section aria-label="Application details to record" className="mt-3 rounded border border-neutral-200 p-3 dark:border-neutral-700">
      <h3 className="font-medium">Review opening details</h3>
      <p className="mt-1">{job.title}</p>
      <p>{job.companyName ?? "Employer not provided"}{job.location ? ` · ${job.location}` : ""}</p>
      {job.sourceKind === "pasted"
        ? <p className="mt-1">Pasted job · ID: <code>{job.id}</code></p>
        : job.sourceKind === "url"
          ? <p className="mt-1 break-all">Imported from Greenhouse URL · ID: <code>{job.id}</code> · Retrieved: {job.urlImport.retrievedAt}</p>
          : <p className="mt-1">Source: {job.sourceId} · Posting: {job.sourceJobId}</p>}
      {(job.sourceKind === "pasted" || job.sourceKind === "url") && <details className="mt-2">
        <summary>{job.sourceKind === "url" ? "Reviewed job description" : "Original job description"}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{job.description}</p>
      </details>}
    </section>
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => void submit(event)}>
      <label>Application event{" "}<select className={button} value={type} onChange={(event) => { setType(event.target.value as "STARTED" | "SUBMITTED"); setConfirmed(false); setTimeConfirmed(false); }}>
        <option value="STARTED">Started</option><option value="SUBMITTED">Submitted</option>
      </select></label>
      <label>When it happened (optional){" "}<input className={button} type="datetime-local" value={occurredAt} onChange={(event) => { setOccurredAt(event.target.value); setTimeConfirmed(false); }} /></label>
      <label>Résumé snapshot (optional){" "}<select className={button} value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)} disabled={Boolean(snapshotError)}>
        <option value="">None selected</option>{snapshots.map((snapshot) => <option value={snapshot.id} key={snapshot.id}>{snapshot.label}</option>)}
      </select></label>
      <label>Role family{" "}<select className={button} aria-label="Application role family" value={roleFamilyId} onChange={(event) => setRoleFamilyId(event.target.value)}>
        <option value="">Unknown / not classified</option>{(classificationOptions?.roleFamilies ?? []).map((family) => <option value={family.id} key={family.id}>{family.label}</option>)}
      </select></label>
      <label>Career lane{" "}<select className={button} aria-label="Application career lane" value={careerLane} onChange={(event) => setCareerLane(event.target.value)}>
        <option value="">Unknown / not classified</option><option value="direct">Direct</option><option value="bridge">Bridge</option><option value="legacy">Legacy</option><option value="detour">Detour</option>
      </select></label>
      <label>Application tier{" "}<select className={button} aria-label="Application tier" value={applicationTier} onChange={(event) => setApplicationTier(event.target.value)}>
        <option value="">Unknown / not classified</option><option value="primary">Primary</option><option value="secondary">Secondary</option><option value="reach">Reach</option><option value="safety">Safety</option>
      </select></label>
      <label>Seniority{" "}<select className={button} aria-label="Application seniority" value={seniority} onChange={(event) => setSeniority(event.target.value)}>
        <option value="">Unknown / not classified</option>{["intern", "entry", "junior", "mid", "senior", "staff", "principal", "lead"].map((item) => <option value={item} key={item}>{item}</option>)}
      </select></label>
      <label>Referral{" "}<select className={button} aria-label="Referral status" value={referral} onChange={(event) => setReferral(event.target.value as "YES" | "NO" | "UNKNOWN")}>
        <option value="UNKNOWN">Unknown</option><option value="YES">Yes</option><option value="NO">No</option>
      </select></label>
      <label>Application channel{" "}<select className={button} aria-label="Application channel" value={applicationChannel} onChange={(event) => setApplicationChannel(event.target.value as typeof applicationChannel)}>
        <option value="UNKNOWN">Unknown</option><option value="EMPLOYER_SITE">Employer site</option><option value="JOB_BOARD">Job board</option><option value="RECRUITER">Recruiter</option><option value="OTHER">Other</option>
      </select></label>
      {Boolean(classificationOptions?.tags.length) && <details className="basis-full">
        <summary>Descriptive tags (optional, overlapping)</summary>
        <div className="mt-2 flex flex-wrap gap-3">{classificationOptions?.tags.map((tag) => {
          const key = `${tag.entityType}:${tag.id}`;
          return <label key={key} className="flex items-center gap-1">
            <input type="checkbox" checked={selectedTags.includes(key)} onChange={(event) => setSelectedTags((current) =>
              event.target.checked ? [...current, key] : current.filter((value) => value !== key),
            )} />
            {tag.label} <span className="text-neutral-500">({tag.entityType})</span>
          </label>;
        })}</div>
      </details>}
      <SubmissionConfirmation submitted={type === "SUBMITTED"} occurredAt={occurredAt} confirmed={confirmed} timeConfirmed={timeConfirmed} onConfirmed={setConfirmed} onTimeConfirmed={setTimeConfirmed} />
      <button className={button} disabled={busy || !submissionReady(type === "SUBMITTED", occurredAt, confirmed, timeConfirmed)}>Record attempt</button>
    </form>
    <p>Classification is manually selected; blank fields remain unknown. Recording does not submit anything to the employer; choose Submitted only after you have actually applied. Classification and assessment are captured as an immutable snapshot.</p>
    {snapshotError && <p role="alert">Résumé snapshots unavailable: {snapshotError}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

export function ApplicationHistory({ applications, snapshots, snapshotError, onMutation, uncertainApplicationIds = [], emptyMessage }: {
  applications: Application[]; snapshots: SnapshotOption[]; snapshotError: string;
  onMutation: (mutation: ApplicationMutation) => Promise<void>;
  uncertainApplicationIds?: string[];
  emptyMessage?: string;
}) {
  if (!applications.length) return <p>{emptyMessage ?? "No application attempts recorded for this profile."}</p>;
  return <div className="space-y-4">{applications.map((application) => {
    const state = applicationState(application);
    const active = activeEvents(application);
    const snapshot = linkedResumeSnapshot(application);
    return <article key={application.id} className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
      <h2 className="text-lg font-semibold">{application.opening.title}</h2>
      <p>{application.opening.employerName ?? "Employer not provided"} · {application.opening.location ?? "Location unknown"}</p>
      {uncertainApplicationIds.includes(application.id) && <p>Included because filter metadata is unknown; review this result.</p>}
      <p>Application: {application.id} · Status: {state.status}</p>
      {application.opening.sourceKind === "pasted"
        ? <p>Source: Pasted by you · Job ID: {application.opening.jobId}</p>
        : application.opening.sourceKind === "url"
          ? <p className="break-all">Source: Imported from Greenhouse URL · Job ID: {application.opening.jobId}</p>
          : <p className="break-all">Source: {application.opening.sourceId} · Posting: {application.opening.sourceJobId}{application.opening.requisitionId ? ` · Requisition: ${application.opening.requisitionId}` : ""}</p>}
      {application.opening.sourceUrl && <p className="break-all"><a className="underline" href={application.opening.sourceUrl} target="_blank" rel="noopener noreferrer">{application.opening.sourceUrl}</a></p>}
      {application.opening.userProvidedUrl && <p className="break-all">Posting URL you entered (unverified): {application.opening.userProvidedUrl.url}</p>}
      {application.opening.urlImport && <details className="mt-2"><summary>Import provenance (retrieved {application.opening.urlImport.retrievedAt})</summary>
        <p className="break-all">Submitted URL: {application.opening.urlImport.submittedUrl}</p>
        <p className="break-all">Retrieved from: {application.opening.urlImport.retrievalUrl}</p>
        <p className="break-all">Reported posting URL: <a className="underline" href={application.opening.urlImport.reportedPostingUrl} target="_blank" rel="noopener noreferrer">{application.opening.urlImport.reportedPostingUrl}</a></p>
        <p>Greenhouse board: {application.opening.urlImport.boardToken} · Posting ID: {application.opening.urlImport.postingId}</p>
      </details>}
      {(application.opening.sourceKind === "pasted" || application.opening.sourceKind === "url") && <details className="mt-2"><summary>Application-time job description</summary><p className="mt-2 whitespace-pre-wrap break-words">{application.opening.description}</p></details>}
      {snapshot && <p>Résumé snapshot: {snapshot.label} ({snapshot.id}) · {snapshotError ? "resolution unavailable" : snapshots.some((item) => item.id === snapshot.id) ? "available in this browser" : "unresolved in this browser"}</p>}
      {application.applicationContext ? <ApplicationContextSummary context={application.applicationContext} /> : <p>Application-time classification and assessment not captured.</p>}
      <FollowUps application={application} onMutation={onMutation} />
      <details className="mt-2"><summary>Event history ({application.events.length})</summary>
        <ul>{application.events.map((event) => {
          const value = effectiveEvent(event);
          const isActive = active.some((item) => item.id === event.id);
          const statusEvent = !["RETRACTION", "RESUME_SNAPSHOT_LINKED", "FOLLOW_UP_PLANNED", "FOLLOW_UP_DONE"].includes(event.type);
          return <li className="mt-2 border-t border-neutral-200 pt-2 dark:border-neutral-700" key={event.id}>
            <p>{event.type}{value?.type === "STATUS_RECORDED" ? ` · ${value.status}` : value && event.type === "CORRECTION" ? ` · ${value.type}` : ""}{event.type === "RESUME_SNAPSHOT_LINKED" ? ` · ${event.snapshot.label} (${event.snapshot.id})` : ""}{event.type === "FOLLOW_UP_PLANNED" ? ` · Due: ${event.dueAt}` : ""}{(event.type === "FOLLOW_UP_PLANNED" || event.type === "FOLLOW_UP_DONE") && event.note ? ` · ${event.note}` : ""} · Recorded: {event.recordedAt}{event.type === "FOLLOW_UP_PLANNED" ? "" : ` · Occurred: ${(event.type === "FOLLOW_UP_DONE" ? event.occurredAt : value?.occurredAt) ?? "unknown"}`}</p>
            {(event.type === "CORRECTION" || event.type === "RETRACTION") && <p>References: {event.referencesEventId} · {event.reason}</p>}
            {!isActive && statusEvent && <p>Corrected or retracted</p>}
            {isActive && <EventForm applicationId={application.id} onMutation={onMutation} targetEventId={event.id} />}
          </li>;
        })}</ul>
      </details>
      <EventForm applicationId={application.id} onMutation={onMutation} />
    </article>;
  })}</div>;
}

function ApplicationContextSummary({ context }: { context: NonNullable<Application["applicationContext"]> }) {
  const { classification, assessmentSnapshot } = context;
  const assessment = assessmentSnapshot.assessment;
  const signals = [
    ["Compensation", assessment.constraints.compensation.state],
    ["Attainability", assessment.attainability.state],
    ["Trajectory", assessment.trajectory.state],
    ["Employer affinity", assessment.employerAffinity.state],
    ["Lifestyle / access", assessment.lifestyleAccess.state],
  ];
  return <details className="mt-2">
    <summary>Application-time context · {classification.roleFamilyLabel ?? "Role family unknown"}</summary>
    <p>Career lane: {classification.careerLane ?? "Unknown"} · Tier: {classification.applicationTier ?? "Unknown"} · Seniority: {classification.seniority ?? "Unknown"}</p>
    <p>Referral: {context.referral} · Application channel: {context.applicationChannel}</p>
    <p>Tags: {classification.tags.length ? classification.tags.map((tag) => tag.label).join(", ") : "None recorded"}</p>
    <p>Assessment captured {context.capturedAt} · Search profile v{assessmentSnapshot.searchProfileVersion} · Taxonomy {assessmentSnapshot.taxonomyVersion}</p>
    <ul>{signals.map(([label, state]) => <li key={label}>{label}: {state}</li>)}</ul>
  </details>;
}

function FollowUps({ application, onMutation }: { application: Application; onMutation: (mutation: ApplicationMutation) => Promise<void> }) {
  const [dueAt, setDueAt] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = pendingFollowUps(application, new Date());
  async function run(event: Extract<ApplicationMutation, { action: "event" }>["event"]) {
    setError("");
    setBusy(true);
    try {
      await onMutation({ action: "event", applicationId: application.id, event });
      setDueAt("");
      setNote("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to record the follow-up.");
    } finally { setBusy(false); }
  }
  return <section aria-label={`Follow-ups for ${application.id}`} className="mt-2">
    {pending.length > 0 && <ul>{pending.map((item) => <li key={item.eventId} className="flex flex-wrap items-center gap-2">
      <span>{item.due ? "Follow-up due" : "Follow-up planned"}: {new Date(item.dueAt).toLocaleString()}{item.note ? ` · ${item.note}` : ""}</span>
      <button type="button" className={button} disabled={busy} onClick={() => void run({ type: "FOLLOW_UP_DONE", followUpEventId: item.eventId, occurredAt: new Date().toISOString() })}>Mark follow-up done</button>
    </li>)}</ul>}
    <details className="mt-1"><summary>Plan a follow-up</summary>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (dueAt) void run({ type: "FOLLOW_UP_PLANNED", dueAt: new Date(dueAt).toISOString(), ...(note.trim() ? { note: note.trim() } : {}) });
      }}>
        <label>Follow up on{" "}<input className={button} type="datetime-local" required value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        <label>Note (optional){" "}<input className={button} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <button className={button} disabled={busy || !dueAt}>Save follow-up</button>
      </form>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function EventForm({ applicationId, targetEventId, onMutation }: {
  applicationId: string; targetEventId?: string; onMutation: (mutation: ApplicationMutation) => Promise<void>;
}) {
  const [choice, setChoice] = useState<EventChoice | "">("");
  const [occurredAt, setOccurredAt] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [timeConfirmed, setTimeConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitted = choice === "SUBMITTED";
  async function save(retract: boolean) {
    setError("");
    setBusy(true);
    try {
      if (!retract && !choice) throw new Error("Choose an event to record.");
      if (!retract && !submissionReady(submitted, occurredAt, confirmed, timeConfirmed)) throw new Error("Confirm the submission before recording it.");
      const event: Extract<ApplicationMutation, { action: "event" }>["event"] = targetEventId
        ? retract || !choice
          ? { type: "RETRACTION", referencesEventId: targetEventId, reason }
          : { type: "CORRECTION", referencesEventId: targetEventId, reason, replacement: valueFor(choice, occurredAt) }
        : valueFor(choice as EventChoice, occurredAt);
      await onMutation({ action: "event", applicationId, event, ...(retract ? {} : confirmationsFor(submitted, occurredAt)) });
      setReason("");
      setOccurredAt("");
      setConfirmed(false);
      setTimeConfirmed(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to record the event.");
    } finally { setBusy(false); }
  }
  return <details className="mt-2">
    <summary>{targetEventId ? "Correct or retract event" : "Record application status"}</summary>
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <label>{targetEventId ? "Correction" : "New event"}{" "}<select className={button} value={choice} onChange={(event) => { setChoice(event.target.value as EventChoice | ""); setConfirmed(false); setTimeConfirmed(false); }}>
        <option value="">Choose…</option>
        <option value="STARTED">Started</option><option value="SUBMITTED">Submitted</option>
        <optgroup label="Employer response / outcome">{statuses.map((status) => <option key={status} value={status}>{status}</option>)}</optgroup>
      </select></label>
      <label>When it happened (optional){" "}<input className={button} type="datetime-local" value={occurredAt} onChange={(event) => { setOccurredAt(event.target.value); setTimeConfirmed(false); }} /></label>
      {targetEventId && <label>Reason{" "}<input className={button} required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <SubmissionConfirmation submitted={submitted} occurredAt={occurredAt} confirmed={confirmed} timeConfirmed={timeConfirmed} onConfirmed={setConfirmed} onTimeConfirmed={setTimeConfirmed} />
      <button className={button} disabled={busy || !choice || !submissionReady(submitted, occurredAt, confirmed, timeConfirmed)}>{targetEventId ? "Save correction" : "Save event"}</button>
      {targetEventId && <button className={button} type="button" disabled={busy || !reason.trim()} onClick={() => void save(true)}>Retract event</button>}
    </form>
    {error && <p role="alert">{error}</p>}
  </details>;
}
