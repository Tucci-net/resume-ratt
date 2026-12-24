# Research handoff format (version 1)

Resume Ratt accepts research from Copilot, Copilot Automations, or any other assistant through copy and paste. No direct integration or paid model API is involved. Open **Job Discovery → Import research handoff**, paste the output, then choose **Parse and preview**.

Nothing is saved until you review the preview and choose **Save reviewed research**. **Cancel** discards the preview without writing anything.

## Envelope

Paste either raw JSON or any text that contains a fenced ```` ```json ```` block with this envelope:

```json
{
  "format": "resume-ratt.research-handoff",
  "version": 1,
  "generatedAt": "2026-07-01T15:00:00Z",
  "generatedBy": "Copilot research automation",
  "opportunities": [
    {
      "employer": "Example Health",
      "title": "Platform Reliability Engineer",
      "postingUrl": "https://example.org/careers/123",
      "source": "Employer careers page",
      "retrievedAt": "2026-07-01",
      "location": "Portland, OR",
      "worksite": "Hybrid",
      "compensation": "$140,000–$165,000 (published range)",
      "employmentType": "Full-time",
      "requiredQualifications": ["5+ years operating production services"],
      "preferredQualifications": ["Kubernetes"],
      "sourceReferences": [{ "url": "https://example.org/careers/123", "label": "Posting", "retrievedAt": "2026-07-01" }],
      "observations": ["Team supports patient-facing scheduling."],
      "concerns": ["On-call rotation not described."],
      "recommendation": "Apply",
      "rationale": "Strong overlap with reliability work.",
      "nextAction": "Tailor résumé",
      "followUpDate": "2026-07-08",
      "applicationHistory": [{ "status": "Not applied" }]
    }
  ]
}
```

- `format` and `version` are required. Each handoff may contain between 1 and 50 opportunities, and the pasted text may be at most 1 MiB.
- `title` is the only required field for an opportunity. Every other field is optional.
- **Unknown values:** leave a field out, or set it to `null`, `""`, or `[]`. Each of these is treated as unknown. Resume Ratt never fills in missing values.
- Dates can be `YYYY-MM-DD` or ISO 8601 timestamps with an offset. URLs must use `http` or `https`.
- **Validation:** each opportunity is validated independently. An invalid opportunity is shown with its errors and is not saved, but the others in the same handoff can still be saved. Unrecognized fields are listed as ignored.

## What is saved

- **Original text.** The text you pasted is stored with its SHA-256 hash and receipt time in `research-handoffs.json`, kept separately from jobs. Your reviewed values, plus a list of the fields you edited, are stored next to it. The original text is never replaced by your edits.
- **Creating a job.** Choosing **Create** makes a *pasted* job.
  - The posting URL is stored as an **unverified, user-provided URL**. It is never fetched.
  - The job is never recorded as a provider sighting.
  - The description field is prefilled with a research summary labeled as assistant-generated. Edit or replace it before saving.
- **Attaching to a job.** Choosing **Attach** links the research to an existing job without changing that job or its source evidence.
- **No applications.** Research never creates, starts, or submits an application.
- **Where research appears.** Attached research is shown as *assistant-generated, unverified*:
  - on job cards;
  - in the requirements panel, where research-reported qualifications are added only when you choose **Confirm as requirement**;
  - in the Today view, where a research follow-up date that has passed is listed as due.

## Duplicate and continuity checks

Before saving, every opportunity is compared with existing records:

| Result | How it is detected | Default decision |
| --- | --- | --- |
| Previously imported | Same research-derived opportunity fingerprint in an earlier handoff | Skip |
| Existing job | Same normalized posting URL (ignoring `www`, fragments, tracking parameters, and a trailing slash), or the same Greenhouse posting ID | Attach |
| Possible duplicate | Same normalized title and employer, or the same title when the employer is unknown | Skip (never merged automatically) |
| Already applied / possible earlier application | An existing application for the matched job, or the same URL, title, and employer | Shown on the opportunity |

- Pasting the exact same text again shows **"This exact text was saved before"**, and every opportunity defaults to **Skip**.
- Creating a job that exactly matches an existing one is refused, with a 409 response.

## Prose fallback

Text with no valid version 1 envelope is still accepted for manual review. This includes Markdown, free prose, and unsupported versions. The preview explains why the text could not be parsed and prefills the full text as the job description. Nothing is extracted automatically and the default decision is **Skip**. To keep the text, enter a title and any other fields you know, then choose **Create new job**. In this version, prose cannot be attached to an existing job. Creating a job from prose whose URL matches an existing job is refused, because duplicate checks run when you save.
