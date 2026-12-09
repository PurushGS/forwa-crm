import { resolveTimeZone } from "../lib/tz";
import { parseFiltersParam, parseSort } from "../modules/records/filters";
import type { ListParams } from "../modules/records/service";
import { intParam } from "./handler";

/** Shared by list, export and MCP-adjacent routes so query semantics never drift. */
export function parseListParams(sp: URLSearchParams): ListParams {
  return {
    q: sp.get("q") ?? undefined,
    filters: parseFiltersParam(sp.get("filters")),
    sort: parseSort(sp.get("sort")),
    page: intParam(sp.get("page"), 1),
    pageSize: intParam(sp.get("pageSize"), 50),
    viewId: sp.get("viewId"),
    // Relative date filters (due_today, overdue) resolve "today" in this zone.
    tz: resolveTimeZone(sp.get("tz")),
  };
}
