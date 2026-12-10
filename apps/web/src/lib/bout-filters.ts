const filterNames = ['venueNumber', 'weightClass', 'school', 'birthYear', 'q', 'athleteId'] as const;
type FilterName = (typeof filterNames)[number];

export type BoutFilters = Partial<Record<FilterName, string>>;

export function readBoutFilters(params: URLSearchParams): BoutFilters {
  const filters: BoutFilters = {};
  for (const name of filterNames) {
    const value = params.get(name)?.trim();
    if (!value) continue;
    if (name === 'birthYear' && (!/^\d{4}$/.test(value) || Number(value) < 1900 || Number(value) > 2100)) continue;
    if (name === 'venueNumber' && (!/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > 2147483647)) continue;
    if (name === 'athleteId' && !/^[A-Za-z0-9_-]{1,128}$/.test(value)) continue;
    if (name !== 'athleteId' && Array.from(value).length > 100) continue;
    filters[name] = value;
  }
  return filters;
}

export function boutFilterParams(filters: BoutFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const name of filterNames) {
    const value = filters[name];
    if (value) params.set(name, value);
  }
  return params;
}

export function updateBoutFilterUrl(filters: BoutFilters) {
  const url = new URL(window.location.href);
  for (const name of filterNames) {
    const value = filters[name];
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  window.history.replaceState(window.history.state, '', url.href);
}
