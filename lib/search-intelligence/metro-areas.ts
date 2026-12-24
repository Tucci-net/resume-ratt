export type PlaceReference = { city: string; region: string; countryCode?: string };

// Public commuting-area data used when a user has not listed nearby locations explicitly.
// Add a metro area here, or set `locationRules.nearbyLocations` in search preferences.
export const METRO_AREAS: ReadonlyArray<{ anchor: PlaceReference; nearby: PlaceReference[] }> = [
  {
    anchor: { city: "Portland", region: "OR" },
    nearby: [
      ...["Hillsboro", "Beaverton", "Gresham", "Tigard", "Lake Oswego", "Tualatin", "Milwaukie", "Oregon City", "West Linn"]
        .map((city) => ({ city, region: "OR" })),
      ...["Vancouver", "Camas", "Washougal"].map((city) => ({ city, region: "WA" })),
    ],
  },
];

const US_STATES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado",
  ct: "connecticut", de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky",
  la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota",
  ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire",
  nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota",
  oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina",
  sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia",
  wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
};

function canonicalRegion(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z ]+/g, " ").trim().replace(/\s+/g, " ");
  return US_STATES[normalized] ?? normalized;
}

export function regionsMatch(left: string, right: string): boolean {
  return canonicalRegion(left) === canonicalRegion(right);
}

function citiesMatch(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function defaultNearbyLocations(preferred: ReadonlyArray<PlaceReference>): PlaceReference[] {
  return METRO_AREAS
    .filter(({ anchor }) => preferred.some((place) => citiesMatch(place.city, anchor.city) && regionsMatch(place.region, anchor.region)))
    .flatMap(({ nearby }) => nearby);
}

export function isNearbyPlace(city: string, region: string, nearby: ReadonlyArray<PlaceReference>): boolean {
  return nearby.some((place) => citiesMatch(place.city, city) && regionsMatch(place.region, region));
}
