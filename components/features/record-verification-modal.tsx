"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import type { EmployerAttestation, NormalizedJob, VerificationObservation } from "@/lib/job-discovery/model";

export type VerificationSubmission = {
  observation: VerificationObservation;
  checkedUrl: string;
  userNotes?: string;
  employerAttestation?: EmployerAttestation;
  correctsEventId?: string;
};

interface RecordVerificationModalProps {
  job: NormalizedJob;
  isOpen: boolean;
  onClose: () => void;
  correctsEventId?: string;
  onSubmit: (submission: VerificationSubmission) => Promise<void>;
}

const observations: { value: VerificationObservation; label: string }[] = [
  { value: "ACTIVE_APPLICATION_PATH", label: "Active application path found" },
  { value: "EXPLICITLY_CLOSED", label: "Source explicitly says the posting is closed or removed" },
  { value: "UNAVAILABLE_OR_NOT_FOUND", label: "URL not found or not accessible" },
  { value: "AMBIGUOUS", label: "Cannot determine status" },
];

export function RecordVerificationModal({ job, isOpen, onClose, onSubmit, correctsEventId }: RecordVerificationModalProps) {
  const [observation, setObservation] = useState<VerificationObservation>("ACTIVE_APPLICATION_PATH");
  const [checkedUrl, setCheckedUrl] = useState("");
  const [userNotes, setUserNotes] = useState("");
  const [authority, setAuthority] = useState(false);
  const [sameOpening, setSameOpening] = useState(false);
  const [explicitlyOpen, setExplicitlyOpen] = useState(false);
  const [employerId, setEmployerId] = useState(job.employerId ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (isOpen) {
      dialogRef.current?.showModal();
    } else {
      dialogRef.current?.close();
    }
  }, [isOpen]);

  function handleClose() {
    setError("");
    setCheckedUrl("");
    setUserNotes("");
    setObservation("ACTIVE_APPLICATION_PATH");
    setAuthority(false);
    setSameOpening(false);
    setExplicitlyOpen(false);
    setEmployerId(job.employerId ?? "");
    onClose();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");

    if (!checkedUrl.trim()) {
      setError("Please provide the URL you checked.");
      return;
    }

    try {
      new URL(checkedUrl);
    } catch {
      setError("Please provide a valid HTTPS URL.");
      return;
    }

    const protocol = new URL(checkedUrl).protocol;
    if (protocol !== "https:" && protocol !== "http:") {
      setError("URL must use HTTP or HTTPS.");
      return;
    }
    if (authority && (!sameOpening || !/^[a-z0-9][a-z0-9-]*$/.test(employerId) ||
        (observation === "ACTIVE_APPLICATION_PATH" && !explicitlyOpen))) {
      setError("Confirm the same opening, enter a valid employer ID, and explicitly confirm an open posting when applicable.");
      return;
    }

    setBusy(true);
    try {
      await onSubmit({
        observation, checkedUrl, userNotes: userNotes.trim() || undefined, correctsEventId,
        employerAttestation: authority ? {
          employerId, authorityAttested: true, sameOpeningConfirmed: true, method: "USER_ATTESTED",
          ...(observation === "ACTIVE_APPLICATION_PATH" ? { openingExplicitlyOpen: true as const } : {}),
        } : undefined,
      });
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record verification.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-lg border border-neutral-200 p-4 shadow-lg backdrop:bg-black/50 sm:p-6 dark:border-neutral-800 dark:bg-neutral-900"
      onClose={handleClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <h2 id={titleId} className="break-words text-xl font-semibold">{job.companyName}</h2>
          <p className="mt-1 break-words text-sm text-neutral-600 dark:text-neutral-400">{job.title}</p>
          {correctsEventId && <p className="mt-1 text-sm">Correcting observation {correctsEventId}; the original remains in history.</p>}
        </div>

        <fieldset className="space-y-2 text-sm">
          <legend className="font-medium">Employer-source attestation (optional)</legend>
          <label className="block"><input type="checkbox" checked={authority} onChange={(e) => setAuthority(e.target.checked)} /> I confirm this is an employer-authoritative source.</label>
          {authority && <>
            <label className="block">Stable employer ID{" "}<input className="rounded border border-neutral-300 bg-transparent p-2 dark:border-neutral-700" value={employerId} disabled={Boolean(job.employerId)} onChange={(e) => setEmployerId(e.target.value)} /></label>
            <label className="block"><input type="checkbox" checked={sameOpening} onChange={(e) => setSameOpening(e.target.checked)} /> I confirm this is the same opening.</label>
            {observation === "ACTIVE_APPLICATION_PATH" && <label className="block"><input type="checkbox" checked={explicitlyOpen} onChange={(e) => setExplicitlyOpen(e.target.checked)} /> I confirm the source explicitly reports this opening is open.</label>}
            <p>This records your attestation; it is not independently authenticated.</p>
          </>}
        </fieldset>

        <div>
          <label htmlFor="observation" className="block text-sm font-medium">
            What did you observe?
          </label>
          <select
            id="observation"
            value={observation}
            onChange={(e) => setObservation(e.target.value as VerificationObservation)}
            className="mt-2 block w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800"
          >
            {observations.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="url" className="block text-sm font-medium">
            URL you checked
          </label>
          <input
            id="url"
            type="url"
            value={checkedUrl}
            onChange={(e) => setCheckedUrl(e.target.value)}
            placeholder="https://example.com/careers/jobs/123"
            className="mt-2 block w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800"
            required
          />
        </div>

        <div>
          <label htmlFor="notes" className="block text-sm font-medium">
            Notes (optional)
          </label>
          <textarea
            id="notes"
            value={userNotes}
            onChange={(e) => setUserNotes(e.target.value)}
            placeholder="e.g., 'Checked on Dec 2. Posting appears active.'"
            rows={3}
            className="mt-2 block w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-4">
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="rounded-md border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
