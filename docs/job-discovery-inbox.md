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
