type EventLike = { type: string; occurredAt?: string; replacement?: { type: string; occurredAt?: string } };
export type SubmissionRequest =
  | { action: "create"; type: "STARTED" | "SUBMITTED"; occurredAt?: string; confirmSubmitted?: true; confirmOccurredAt?: true }
  | { action: "event"; event: EventLike; confirmSubmitted?: true; confirmOccurredAt?: true };

/**
 * Returns an error message when a request would record SUBMITTED without explicit confirmations.
 * Importing, tailoring, or saving a job never implies submission; a user-entered historical time
 * must also be confirmed separately.
 */
export function submissionConfirmationError(request: SubmissionRequest): string | undefined {
  let submitted: { occurredAt?: string } | undefined;
  if (request.action === "create") {
    if (request.type === "SUBMITTED") submitted = { occurredAt: request.occurredAt };
  } else if (request.event.type === "SUBMITTED") {
    submitted = request.event;
  } else if (request.event.type === "CORRECTION" && request.event.replacement?.type === "SUBMITTED") {
    submitted = request.event.replacement;
  }
  if (!submitted) return undefined;
  if (!request.confirmSubmitted) return "Confirm that the application was actually submitted to the employer before recording SUBMITTED.";
  if (submitted.occurredAt && !request.confirmOccurredAt) return "Confirm the submission date and time you entered before recording it.";
  return undefined;
}
