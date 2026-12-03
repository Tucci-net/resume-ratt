"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import type { NormalizedJob, VerificationObservation } from "@/lib/job-discovery/model";

interface RecordVerificationModalProps {
  job: NormalizedJob;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (observation: VerificationObservation, checkedUrl: string, userNotes?: string) => Promise<void>;
}

const observations: { value: VerificationObservation; label: string }[] = [
  { value: "ACTIVE_APPLICATION_PATH", label: "Active application path found" },
  { value: "EXPLICITLY_CLOSED", label: "Posting is closed" },
  { value: "UNAVAILABLE_OR_NOT_FOUND", label: "URL not found or not accessible" },
  { value: "AMBIGUOUS", label: "Cannot determine status" },
];

export function RecordVerificationModal({ job, isOpen, onClose, onSubmit }: RecordVerificationModalProps) {
  const [observation, setObservation] = useState<VerificationObservation>("ACTIVE_APPLICATION_PATH");
  const [checkedUrl, setCheckedUrl] = useState("");
  const [userNotes, setUserNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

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

    setBusy(true);
    try {
      await onSubmit(observation, checkedUrl, userNotes.trim() || undefined);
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
      className="rounded-lg border border-neutral-200 p-6 shadow-lg backdrop:bg-black/50 dark:border-neutral-800 dark:bg-neutral-900"
      onClose={handleClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">{job.companyName}</h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{job.title}</p>
        </div>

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
