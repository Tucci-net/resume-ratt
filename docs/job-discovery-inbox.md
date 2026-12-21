# Job Discovery inbox

The inbox filters and pages stored results in the browser. Refreshing a provider
is a separate operation and still uses that provider's own pagination. Select
**All jobs** to search across review statuses; the other tabs retain their
existing meanings. Filters stay selected when changing pages or tabs.

Search checks title, employer, and description. Source, location, role family,
review status, application status, and compensation can be combined. By default,
results that cannot be checked because metadata is missing remain visible and
are labeled as uncertain matches. Uncheck **Include unknown metadata when
filtering** to exclude them. Unknown family and compensation also have explicit
filter options. Work arrangement is not inferred from missing information.

Role-family filters use taxonomy title and alias matches; an application's
recorded role family takes precedence for that attempt. These are navigation
signals, not a change to the Career Profile or a claim about qualifications.
For job opportunities, application-status filters use only exact identity
matches and the effective application event state. Probable matches remain
unknown. The Applied tab continues to show individual application attempts,
including history without a current job; missing job metadata remains unknown.

The default sort preserves existing review order. In job-result views, Newest
uses publication date when available, otherwise discovery date. In Applied,
Newest uses the latest effective application event's occurrence date when
recorded, otherwise its recorded date; if no effective event remains, it falls
back to attempt creation time. Opening publication dates do not determine
application-attempt order. Closing soon orders upcoming closing dates first,
then past dates, then unknown dates. Pull uses the user's assigned value;
relevance uses the existing classification. Ties preserve the original order.
Page size changes only the stored inbox view and does not limit provider
fetches.

## Provider retrieval

The **Planned provider searches** panel shows what the next refresh will send
and which Search Preferences are not sent as provider filters. The panel is a
plan, not a record of the last successful refresh. Greenhouse and Lever still
retrieve their configured public boards without preference-based filtering.

To opt a USAJOBS source in, add `expandPreferredLocations: true` at the source
level in the active source YAML. Keep the existing `id` and `search.locationName`.
Discovery appends US cities and regions explicitly listed in
`locationRules.preferredLocations` in Search Preferences to the configured
location list. The canonical Career Profile is not a fallback for provider
expansion. Opt-in does not restrict a search that has no configured location.

Control federal occupational scope explicitly with
`search.jobCategoryCode` (a quoted, semicolon-separated list such as `"2210;1550"`).
Role families do not imply federal series. Configured agency, keyword, series,
and page size still apply; approved title or skill terms are not automatically
converted to restrictive keywords. Discovery does not discard returned records
for missing location or weak keyword overlap. Existing inbox tabs and review
rules still determine what is shown. USAJOBS sightings keep their original
identity scheme and retain the effective search and official payload.

## Manual intake

Pasted jobs and Greenhouse URL imports are local records, not provider
sightings. The **Source or provider** filter offers **Pasted jobs** and
**Imported from URL**; provider and source filters exclude both. URL imports
show their submitted, retrieval, and reported posting URLs, retrieval time,
field origins, and any reported pay ranges under **Import provenance**. Their
freshness is labeled as a point-in-time snapshot. Neither kind is grouped with
provider sightings, and source refreshes never update or close them. See the
README for the URL-import contract.

## Refresh safeguards

- **Closing dates.** When a stored `closingDate` has passed, the job asks for a
  recheck before applying. Its status is not changed. A manual "open" check
  recorded after the closing date keeps the job current.
- **Malformed records.** A provider record that fails validation is set aside
  and listed under the source as skipped, with its ID and failing field names
  only. Its stored copy is kept and is not marked closed. A record without a
  usable provider ID still fails the whole refresh.
- **Empty boards.** If Greenhouse or Lever returns zero jobs while tracked jobs
  from that source are still open, the refresh is recorded as failed. Nothing
  is marked closed. USAJOBS searches never mark absent jobs closed.
- **Blank fields.** Whitespace-only locations are treated as unknown, not as a
  location. Lever pay currency is trimmed and upper-cased.

## Job requirements

The **Job requirements** panel under the selected job (on the résumé page)
holds only requirements you have confirmed or dismissed. These decisions are
stored in `job-requirements.json`, next to `jobs.json`, so refreshes cannot
change them.

- **USAJOBS suggestions.** Qualification summary, requirements, and education
  text is offered as suggestions, split only on line breaks, list items, and
  bullets. Confirming one keeps the verbatim source excerpt and its
  observation time. You can still edit the wording.
- **Other sources.** Greenhouse, Lever, pasted, and URL-import jobs have no
  suggestions; add requirements in your own words.
- **Evidence candidates.** Each confirmed requirement lists Career Library
  items whose tags or skills appear in its wording. Each candidate shows the
  item ID, canonical revision, claim status, and linked Evidence Record IDs.
- **Match labels.** A requirement is labeled *linked evidence*, *claim only*,
  or *unknown*. Unknown means no term overlap; it does not mean you lack the
  qualification.
- **No scores or writes.** No scores are computed, and Career Library records
  are never modified.
