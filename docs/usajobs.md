# USAJOBS discovery

The read-only adapter uses the [official USAJOBS Search API](https://developer.usajobs.gov/api-reference/get-api-search).
Obtain an API key from USAJOBS and set `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT`
(the email associated with the key) in the server environment. Do not commit credentials.

Add a source to the existing job-source YAML, for example:

```yaml
- id: federal-it-portland
  companyName: USAJOBS
  providerId: usajobs
  boardId: usajobs
  careersUrl: https://www.usajobs.gov/
  enabled: true
  priority: normal
  tags: [federal]
  search:
    jobCategoryCode: "2210"
    locationName: Portland, Oregon
```

`companyName` labels the source; each result uses the agency reported by USAJOBS.
`boardId` identifies the USAJOBS platform, not an agency board. A search may use
`keyword`, `locationName`, `organization` (an official organization code), and
`jobCategoryCode`; at least one is required. `resultsPerPage` is optional (1–500,
default 100). Do not assign `employerId` or `requisitionNamespace` to a search.
Each source ID scopes its jobs; changing or overlapping searches does not merge them.

The adapter retrieves up to 100 pages and rejects incomplete or inconsistent
pagination. Failed refreshes preserve prior jobs. Since search results are not a
complete agency board, a job disappearing from results is not treated as closed.
Verify the announcement directly. Results retain the search parameters, original API item, control
number, announcement number when supplied, official URLs, and available closing
date and salary. USAJOBS does not supply a currency in the documented response,
so salary currency remains unknown. No applications are submitted.
