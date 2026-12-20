import type { SearchPreferences } from "../search-preferences/model";
import type { ConfiguredJobSource } from "./model";

type ProviderCriteria = Pick<SearchPreferences,
  "terms" | "roleFamilyDecisions" | "desiredResponsibilities" | "negativeKeywords" |
  "preferredIndustries" | "excludedIndustries" | "seniorityPreferences" | "locationRules" |
  "compensationRules" | "workArrangement" | "workAuthorization" | "sourcePreferences"
>;

export function planProviderQueries(sources: ConfiguredJobSource[], preferences: ProviderCriteria) {
  const { preferredLocations, excludedLocations, willingToRelocate } = preferences.locationRules;
  const terms = preferences.terms.filter(({ status }) =>
    status === "approved" || status === "seed" || status === "rejected",
  );
  const reviewOnly = [
    ...(terms.some(({ type }) => type !== "negative") || preferences.desiredResponsibilities.length
      ? ["Title, skill, responsibility, and industry terms"] : []),
    ...(preferences.roleFamilyDecisions.length ? ["Role-family decisions (not federal occupational series)"] : []),
    ...(preferences.negativeKeywords.length || terms.some(({ type }) => type === "negative") ? ["Negative keywords"] : []),
    ...(preferences.preferredIndustries.length || preferences.excludedIndustries.length ? ["Industry preferences"] : []),
    ...(preferences.seniorityPreferences.length ? ["Seniority"] : []),
    ...(excludedLocations.length || willingToRelocate !== undefined ? ["Location exclusions and relocation rules"] : []),
    ...(Object.values(preferences.compensationRules).some((value) => value !== undefined) ? ["Compensation"] : []),
    ...(preferences.workArrangement.preferredModes.length ? ["Work arrangement"] : []),
    ...(preferences.workAuthorization.countries.length || preferences.workAuthorization.requiresSponsorship !== null ||
      preferences.workAuthorization.notes ? ["Work authorization"] : []),
  ];

  return sources.filter(({ enabled }) => enabled).map((source) => {
    let retrieval = source;
    const addedLocations: string[] = [];
    const unapplied = [...reviewOnly];
    if (preferences.sourcePreferences.some(({ providerId }) => providerId === source.providerId)) {
      unapplied.push("Provider enablement preference (source YAML controls refresh)");
    }

    if (source.providerId !== "usajobs") {
      if (preferredLocations.length || source.expandPreferredLocations) {
        unapplied.push("Preferred locations (not supported for board refresh)");
      }
    } else if (source.expandPreferredLocations) {
      const base = source.search?.locationName;
      if (!base) {
        unapplied.push("Preferred locations (expansion requires a configured LocationName)");
      } else {
        const key = (city: string) => city.trim().toLowerCase().replace(/\s*,\s*/g, ",").replace(/\s+/g, " ");
        const seen = new Set(base.split(";").map(key));
        let skipped = false;
        for (const { city, region, countryCode } of preferredLocations) {
          if ((countryCode && countryCode !== "US") || /[,;]/.test(city + region)) {
            skipped = true;
            continue;
          }
          const location = `${city}, ${region}`;
          if (seen.has(key(location))) continue;
          seen.add(key(location));
          addedLocations.push(location);
        }
        if (skipped) unapplied.push("Some preferred locations (require a US city and region without delimiters)");
        if (addedLocations.length) {
          retrieval = { ...source, search: { ...source.search, locationName: [base, ...addedLocations].join(";") } };
        }
      }
    } else if (preferredLocations.length) {
      unapplied.push("Preferred locations (expansion is not enabled for this source)");
    }

    return {
      retrieval,
      summary: {
        sourceId: source.id,
        search: source.providerId === "usajobs" ? retrieval.search : undefined,
        addedLocations,
        unapplied,
      },
    };
  });
}
