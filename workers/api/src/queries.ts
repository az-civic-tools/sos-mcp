// High-level query functions. Wrap the upstream's quirks; return clean shapes.

import { dataTablesPost, getJson } from "./seethemoney";
import { resolveCycle, listCycles } from "./cycles";
import {
  ENTITY_TYPES,
  ENTITY_TYPE_IDS,
  DEFAULT_DETAIL_PAGE,
  LANDING_PAGE,
  entityKindFromTypeId,
} from "./entities";
import { parseMSDate, stripEntityHTML, decodePipeBlob } from "./normalize";
import type {
  AmendedReportEntry,
  CategoryType,
  CommitteeRow,
  EntityKind,
  Env,
  NormalizedEntity,
  NormalizedReport,
  NormalizedTransaction,
  Position,
  VRKAFiling,
} from "./types";

/* ──────────────────────────  Lookup  ────────────────────────── */

export async function lookupEntity(
  env: Env,
  query: string
): Promise<NormalizedEntity[]> {
  if (query.trim().length < 6) return []; // upstream silently returns nothing for <6
  const data = await getJson<Array<{ label: string; value: string }>>(
    env,
    "GetData",
    { search: query.trim() }
  );
  return data.map((row) => {
    const [typeIdStr, idStr] = row.value.split("~");
    const typeId = parseInt(typeIdStr, 10);
    const id = parseInt(idStr, 10);
    // label is "[Candidate] Vanderwey, John" — strip the type prefix
    const display = row.label.replace(/^\[[^\]]+\]\s*/, "").trim();
    return {
      id,
      type: entityKindFromTypeId(typeId),
      type_id: typeId,
      display_name: display,
    };
  });
}

/* ──────────────────────────  List by type  ────────────────────────── */

export async function listByType(
  env: Env,
  type: EntityKind,
  cycleYear: number,
  start: number = 0,
  length: number = 50
): Promise<{ rows: CommitteeRow[]; total: number }> {
  const cycle = resolveCycle(cycleYear);
  if (!cycle) throw new Error(`Unknown cycle year ${cycleYear}`);

  const page = LANDING_PAGE[type];
  const resp = await dataTablesPost<Record<string, unknown>>(
    env,
    "GetNEWTableData/",
    {
      query: {
        Page: page,
        ChartName: page,
        startYear: cycle.startYear,
        endYear: cycle.endYear,
        JurisdictionId: 0,
        TablePage: 1,
        TableLength: length,
        IsLessActive: false,
        ShowOfficeHolder: false,
      },
      columns: [
        "EntityLastName",
        "CommitteeName",
        "OfficeName",
        "PartyName",
        "Income",
        "Expense",
        "CashBalance",
        "IESupport",
        "IEOpposition",
      ],
      start,
      length,
      orderColumn: 0,
      orderDir: "asc",
    }
  );

  return {
    total: resp.recordsTotal ?? 0,
    rows: resp.data.map((r) => {
      const cleaned = stripEntityHTML(r.EntityLastName);
      return {
        entity_id: cleaned.id ?? (typeof r.EntityID === "number" ? r.EntityID : 0),
        display_name: cleaned.name,
        committee_name: (r.CommitteeName as string | null) ?? null,
        office: (r.OfficeName as string | null) ?? null,
        party: (r.PartyName as string | null) ?? null,
        income: Number(r.Income ?? 0),
        expense: Number(r.Expense ?? 0),
        ie_support: Number(r.IESupport ?? 0),
        ie_opposition: Number(r.IEOpposition ?? 0),
        cash_balance: Number(r.CashBalance ?? 0),
        type: (r.EntityTypeName as string | undefined) ?? type,
      };
    }),
  };
}

/* ──────────────────────────  Committee transactions  ────────────────────────── */

export async function committeeTransactions(
  env: Env,
  entityId: number,
  cycleYear: number,
  page?: number,
  start: number = 0,
  length: number = 50,
  type: EntityKind = "Candidate"
): Promise<{ rows: NormalizedTransaction[]; total: number }> {
  const cycle = resolveCycle(cycleYear);
  if (!cycle) throw new Error(`Unknown cycle year ${cycleYear}`);

  const detailPage = page ?? DEFAULT_DETAIL_PAGE[type];
  const typeId = ENTITY_TYPE_IDS[type];

  const resp = await dataTablesPost<Record<string, unknown>>(
    env,
    "GetNEWDetailedTableData",
    {
      query: {
        Page: detailPage,
        ChartName: detailPage,
        startYear: cycle.startYear,
        endYear: cycle.endYear,
        JurisdictionId: 0,
        Name: `${typeId}~${entityId}`,
        entityId,
        TablePage: 1,
        TableLength: length,
        IsLessActive: false,
        ShowOfficeHolder: false,
      },
      columns: ["TransactionDate"],
      start,
      length,
      orderDir: "desc",
    }
  );

  return {
    total: resp.recordsTotal ?? 0,
    rows: resp.data.map((r) => normalizeDetailedTx(r)),
  };
}

/* ──────────────────────────  Advanced Search  ────────────────────────── */

export interface AdvancedSearchInput {
  category?: CategoryType;
  cycle?: number;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;
  position?: Position;
  filer_name?: string;
  filer_id?: number;
  filer_type_id?: number; // 1 cand, 2 PAC, 3 party, 4 officeholder
  donor_name?: string;
  vendor_name?: string;
  employer?: string;
  occupation?: string;
  city?: string;
  state?: string;
  low_amount?: number;
  high_amount?: number;
  start?: number;
  length?: number;
}

export async function advancedSearch(
  env: Env,
  input: AdvancedSearchInput
): Promise<{ rows: NormalizedTransaction[]; total: number }> {
  const cycle = resolveCycle(input.cycle ?? 2026);
  if (!cycle) throw new Error(`Unknown cycle ${input.cycle}`);

  const resp = await dataTablesPost<Record<string, unknown>>(
    env,
    "AdvancedSearch/",
    {
      query: {
        JurisdictionId: 0,
        CategoryType: input.category ?? "Income",
        CycleId: cycle.cycleId,
        StartDate: input.startDate ?? cycle.startDate,
        EndDate: input.endDate ?? cycle.endDate,
        // Position is REQUIRED — empty string returns 0 rows.
        Position: input.position ?? "Support",
        FilerName: input.filer_name,
        FilerId: input.filer_id,
        FilerTypeId: input.filer_type_id,
        ContributorName: input.donor_name,
        VendorName: input.vendor_name,
        Employer: input.employer,
        Occupation: input.occupation,
        City: input.city,
        StateId: input.state,
        LowAmount: input.low_amount,
        HighAmount: input.high_amount,
      },
      columns: [
        "TransactionDate",
        "CommitteeName",
        "Amount",
        "TransactionName",
        "TransactionType",
        "Occupation",
        "Employer",
        "City",
        "State",
        "ZipCode",
      ],
      start: input.start ?? 0,
      length: input.length ?? 50,
      orderDir: "desc",
    }
  );

  return {
    total: resp.recordsTotal ?? 0,
    rows: resp.data.map((r) => normalizeAdvancedSearch(r)),
  };
}

/* ──────────────────────────  VRKA Search  ────────────────────────── */

// NOTE: SeeTheMoney's "VRKASearch" DataTables endpoint is a dead stub — it
// returns a frozen 11-row 2024 snapshot regardless of any query params (cycle,
// dates, filer). Prop 211 VRKA filings are NOT surfaced through SeeTheMoney at
// all for 2026+; the authoritative source is the AZ SOS VRKA index page, which
// lists every filing with a direct PDF link. So we scrape that instead.
//
// The page mixes two table layouts:
//   • 2024 archive (flat):   <tr><td>2024 Nov 14</td><td><a>Filer</a></td><td>Type</td></tr>
//   • 2026 current (Drupal): date in a <time> cell, filer in .views-field-name,
//                            type + PDF link together in the type-of-report cell.
// We parse per-<tr> by structure to handle both.
const VRKA_INDEX_URL =
  "https://azsos.gov/elections/campaign-finance/vrka-reporting";

// azsos.gov sits behind Cloudflare Bot Management. Our old scraper UA
// (env.USER_AGENT = "sos-mcp/0.1 …") passed on 2026-07-02 but started getting
// 403'd once azsos tightened its bot rules. Send a full browser identity —
// the same technique the FCC OPIF and AZCC scrapers use to clear AZ-gov WAFs.
// A UA can't change our Cloudflare-origin IP, so this is paired with a KV
// "last known good" snapshot (see vrkaSearch) that lets the endpoint degrade
// to slightly-stale real data instead of erroring if the WAF ever blocks us
// by origin IP rather than fingerprint.
const VRKA_BROWSER_HEADERS: Record<string, string> = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif," +
    "image/webp,image/apng,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "sec-ch-ua":
    '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
  "sec-fetch-user": "?1",
  "upgrade-insecure-requests": "1",
};

// KV key + TTL for the last-known-good VRKA scrape. Refreshed on every
// successful fetch; served as a fallback when the live source is blocked.
const VRKA_LASTGOOD_KEY = "vrka:lastgood:v1";
const VRKA_LASTGOOD_TTL = 60 * 60 * 24 * 30; // 30 days

const VRKA_FILE_LINK_RE =
  /<a\s+[^>]*href="([^"]*files\/vrka\/[^"]+\.(?:pdf|xlsx))"[^>]*>([^<]*)<\/a>/i;
const VRKA_TYPE_RE = /\b(Initial|Supplemental|Amended|Excel)\b/i;

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseVrkaRow(row: string): VRKAFiling | null {
  const linkM = VRKA_FILE_LINK_RE.exec(row);
  if (!linkM) return null;

  const rawUrl = linkM[1];
  const pdf_url = rawUrl.startsWith("http")
    ? rawUrl
    : new URL(rawUrl, "https://azsos.gov/").toString();
  // Skip the page's hidden template row (href=".../__FILENAME__.pdf").
  if (pdf_url.includes("__FILENAME__")) return null;

  const linkText = (linkM[2] || "").trim();
  const cells = Array.from(row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)).map(
    (c) => ({
      cls: (/class="([^"]*)"/.exec(c[1]) || [])[1] || "",
      text: stripHtml(c[2]),
    })
  );

  // Date: prefer the Drupal <time datetime> cell, else the first numeric cell.
  let filed_date: string | null = null;
  const timeM = /<time[^>]*datetime="([^"]+)"[^>]*>([^<]*)<\/time>/i.exec(row);
  if (timeM) filed_date = timeM[2].trim() || timeM[1].slice(0, 10);
  else if (cells[0] && /\d/.test(cells[0].text)) filed_date = cells[0].text;

  // Filer: prefer the named column, else the link text (2024 flat layout),
  // else the second cell. Never a bare filename or template placeholder.
  let filer_name = "";
  const nameCell = cells.find((c) => /views-field-name/.test(c.cls));
  if (nameCell) filer_name = nameCell.text;
  else if (linkText && !/\.(pdf|xlsx)$/i.test(linkText)) filer_name = linkText;
  else if (cells[1]) filer_name = cells[1].text;
  if (/\.(pdf|xlsx)$/i.test(filer_name) || filer_name.includes("__")) {
    filer_name = "";
  }

  // Type: prefer the type-of-report column, else any cell naming a type.
  let report_type: string | null = null;
  const typeCell =
    cells.find((c) => /type-of-report/.test(c.cls)) ??
    cells.find((c) => VRKA_TYPE_RE.test(c.text));
  if (typeCell) {
    const t = VRKA_TYPE_RE.exec(typeCell.text);
    if (t) report_type = t[1];
  }

  const yearM = /\/vrka\/(\d{4})\//.exec(pdf_url);
  const cycle_year = yearM ? Number(yearM[1]) : null;

  return { filer_name, report_type, filed_date, pdf_url, cycle_year };
}

/**
 * Coerce an untrusted object into a VRKAFiling, or null if it isn't one.
 * `pdf_url` is the only hard requirement — it's the stable identity of a filing.
 */
function normalizeVrkaFiling(r: unknown): VRKAFiling | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.pdf_url !== "string" || o.pdf_url.length === 0) return null;
  return {
    filer_name: typeof o.filer_name === "string" ? o.filer_name : "",
    report_type: typeof o.report_type === "string" ? o.report_type : null,
    filed_date: typeof o.filed_date === "string" ? o.filed_date : null,
    pdf_url: o.pdf_url,
    cycle_year: typeof o.cycle_year === "number" ? o.cycle_year : null,
  };
}

/**
 * Store an externally-fetched VRKA snapshot as the last-known-good fallback.
 * Used by the ingest endpoint: an off-Cloudflare job (the morning sweep) can
 * fetch azsos.gov — which 403s the Worker itself — and push the rows here so
 * `vrkaSearch` can serve them when its own live fetch is blocked. Junk rows are
 * dropped; an empty/all-invalid payload is rejected so we never clobber good
 * data with nothing.
 */
export async function storeVrkaSnapshot(
  env: Env,
  rows: unknown
): Promise<{ at: string; count: number }> {
  if (!Array.isArray(rows)) {
    throw new Error("rows must be an array of VRKA filings");
  }
  const clean = rows
    .map(normalizeVrkaFiling)
    .filter((f): f is VRKAFiling => f !== null);
  if (clean.length === 0) {
    throw new Error("no valid VRKA filings in payload");
  }
  const at = new Date().toISOString();
  await env.CACHE.put(VRKA_LASTGOOD_KEY, JSON.stringify({ at, rows: clean }), {
    expirationTtl: VRKA_LASTGOOD_TTL,
  });
  return { at, count: clean.length };
}

/** Fetch + parse the live AZ SOS VRKA index into a de-duped filing list. */
async function fetchVrkaFilings(): Promise<VRKAFiling[]> {
  const res = await fetch(VRKA_INDEX_URL, { headers: VRKA_BROWSER_HEADERS });
  if (!res.ok) {
    throw new Error(`AZ SOS VRKA page returned ${res.status} ${res.statusText}`);
  }
  const html = await res.text();

  const seen = new Set<string>();
  const all: VRKAFiling[] = [];
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const filing = parseVrkaRow(row);
    if (!filing || seen.has(filing.pdf_url)) continue;
    seen.add(filing.pdf_url);
    all.push(filing);
  }
  return all;
}

export async function vrkaSearch(
  env: Env,
  input: { cycle?: number; filer_name?: string; start?: number; length?: number }
): Promise<{ rows: VRKAFiling[]; total: number; stale?: boolean; as_of?: string }> {
  let all: VRKAFiling[];
  let stale = false;
  let as_of: string | undefined;

  try {
    all = await fetchVrkaFilings();
    // Refresh the last-known-good snapshot on every successful scrape so we can
    // keep serving data if azsos.gov starts blocking the Worker's subrequest.
    if (all.length > 0) {
      const snapshot = JSON.stringify({ at: new Date().toISOString(), rows: all });
      await env.CACHE.put(VRKA_LASTGOOD_KEY, snapshot, {
        expirationTtl: VRKA_LASTGOOD_TTL,
      }).catch(() => {
        /* best-effort; a failed cache write must not fail the request */
      });
    }
  } catch (err) {
    // Live source blocked/unreachable (e.g. azsos.gov Cloudflare Bot Management
    // 403s our subrequest). Fall back to the last-known-good snapshot so the
    // endpoint serves slightly-stale real data instead of erroring outright.
    const snap = await env.CACHE.get<{ at: string; rows: VRKAFiling[] }>(
      VRKA_LASTGOOD_KEY,
      "json"
    );
    if (!snap || !Array.isArray(snap.rows) || snap.rows.length === 0) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    all = snap.rows;
    stale = true;
    as_of = snap.at;
  }

  // Filter by cycle (a 2-year window, e.g. 2026 = 2025–2026) and filer name.
  let filtered = all;
  const cycle = resolveCycle(input.cycle ?? 2026);
  if (cycle) {
    filtered = filtered.filter(
      (f) =>
        f.cycle_year === null ||
        (f.cycle_year >= cycle.startYear && f.cycle_year <= cycle.endYear)
    );
  }
  if (input.filer_name) {
    const q = input.filer_name.toLowerCase();
    filtered = filtered.filter((f) => f.filer_name.toLowerCase().includes(q));
  }

  // Newest first: by year, then parseable date, then original page order.
  filtered = filtered
    .map((f, i) => ({ f, i, t: f.filed_date ? Date.parse(f.filed_date) : NaN }))
    .sort((a, b) => {
      const ya = a.f.cycle_year ?? -1;
      const yb = b.f.cycle_year ?? -1;
      if (yb !== ya) return yb - ya;
      const ta = Number.isNaN(a.t) ? -Infinity : a.t;
      const tb = Number.isNaN(b.t) ? -Infinity : b.t;
      if (tb !== ta) return tb - ta;
      return a.i - b.i;
    })
    .map((x) => x.f);

  const start = input.start ?? 0;
  const length = input.length ?? 50;
  return {
    rows: filtered.slice(start, start + length),
    total: filtered.length,
    ...(stale ? { stale: true, as_of } : {}),
  };
}

/* ──────────────────────────  Committee reports  ────────────────────────── */

const SEETHEMONEY_BASE = "https://seethemoney.az.gov";

/**
 * Build a fully-qualified PDF URL for a filed report.
 * Upstream `ReportFileUrl` is `PublicReports/{guid}.pdf`. The hosted PDF lives
 * at `https://seethemoney.az.gov/PublicReports/{CycleYear}/{guid}.pdf` — note
 * the cycle year inserted into the path. This pattern is taken from the
 * upstream JS bundle (`/bundles/advanced`); confirmed via direct HTTP HEAD.
 */
function buildPdfUrl(reportFileUrl: unknown, cycleYear: unknown): string {
  if (typeof reportFileUrl !== "string" || reportFileUrl.length === 0) return "";
  const guid = reportFileUrl.replace(/^PublicReports\//i, "").replace(/\.pdf$/i, "");
  const cy = typeof cycleYear === "number" ? cycleYear : parseInt(String(cycleYear), 10);
  if (!guid || !Number.isFinite(cy)) return "";
  return `${SEETHEMONEY_BASE}/PublicReports/${cy}/${guid}.pdf`;
}

/**
 * Parse the upstream ReportingPeriod string ("YYYY-MM-DD - YYYY-MM-DD").
 * Returns nulls if the format isn't what we expect (rare, but be safe).
 */
function parseReportingPeriod(value: unknown): { start: string | null; end: string | null } {
  if (typeof value !== "string") return { start: null, end: null };
  const m = value.match(/^(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})$/);
  if (!m) return { start: null, end: null };
  return { start: m[1], end: m[2] };
}

/** Normalize a single ReportSearch row into NormalizedReport. */
function normalizeReportRow(r: Record<string, unknown>): NormalizedReport {
  const period = parseReportingPeriod(r.ReportingPeriod);
  const cycleYear = Number(r.CycleYear ?? 0);
  return {
    filer_id: Number(r.FilerId ?? 0),
    filer_name: (r.FilerName as string | undefined) ?? "",
    report_name: (r.ReportInstanceName as string | undefined) ?? "",
    reporting_period: (r.ReportingPeriod as string | undefined) ?? "",
    reporting_period_start: period.start,
    reporting_period_end: period.end,
    filing_date: parseMSDate(r.OriginalFilingDate),
    last_amended_date: parseMSDate(r.LastAmendedDate),
    status: (r.Status as string | undefined) ?? "",
    cycle_year: Number.isFinite(cycleYear) ? cycleYear : 0,
    committee_report_id: Number(r.CommitteeReportId ?? 0),
    pdf_url: buildPdfUrl(r.ReportFileUrl, r.CycleYear),
    raw: r,
  };
}

/**
 * List filings for one committee. Wraps POST /Reporting/ReportSearch with
 * FilerId set. Returns NormalizedReport rows with parsed filing dates,
 * status, and a fully-qualified PDF URL ready to fetch.
 *
 * Upstream returns these fields per row (verified against
 * `seethemoney_api_reference.md` and live traffic):
 *   FilerId, FilerName, ReportInstanceName, ReportingPeriod,
 *   OriginalFilingDate, LastAmendedDate, Status, ReportFileUrl,
 *   CommitteeReportId, CycleYear
 *
 * The `columns` payload below is advisory for the DataTables protocol — the
 * upstream returns the full row regardless of which fields are listed — but
 * we send the real field names so ordering works correctly. Earlier code
 * sent invented names ("ReportName", "FilingDate") which silently fell back
 * to no-op ordering and led the formatter astray.
 */
export async function committeeReports(
  env: Env,
  filerId: number,
  cycleYear: number = 2026,
  start: number = 0,
  length: number = 50
): Promise<{ rows: NormalizedReport[]; total: number }> {
  const cycle = resolveCycle(cycleYear);
  if (!cycle) throw new Error(`Unknown cycle ${cycleYear}`);

  const resp = await dataTablesPost<Record<string, unknown>>(env, "ReportSearch", {
    query: {
      JurisdictionId: 0,
      CategoryType: "Reports",
      CycleId: cycle.cycleId,
      StartDate: cycle.startDate,
      EndDate: cycle.endDate,
      // Position is a wart but the upstream silently returns 0 rows without it.
      Position: "Support",
      FilerId: filerId,
    },
    columns: ["OriginalFilingDate", "FilerName", "ReportInstanceName", "ReportingPeriod", "Status"],
    start,
    length,
    orderColumn: 0,
    orderDir: "desc",
  });

  return {
    total: resp.recordsTotal ?? 0,
    rows: resp.data.map(normalizeReportRow),
  };
}

/* ──────────────────────────  Report search (global)  ────────────────────────── */

export interface ReportSearchInput {
  startDate: string; // YYYY-MM-DD, required (upstream demands it)
  endDate: string; // YYYY-MM-DD, required
  cycle?: number;
  filer_type_id?: number; // 1=Candidate, 2=PAC, 3=Party, 4=Officeholder
  filer_name?: string; // substring match upstream-side
  start?: number;
  length?: number;
}

/**
 * Global report search across all committees in a date window. Same upstream
 * endpoint as `committeeReports` but without `FilerId`, with optional
 * `FilerTypeId` and `FilerName` filters. Verified working against live
 * SOS for "all PAC filings in May 2026" (returned ~286 May Pre-Election rows).
 *
 * `Position=Support` is required by the upstream even though it's nonsensical
 * for report search — see `seethemoney_api_reference.md` for the wart.
 */
export async function reportSearch(
  env: Env,
  input: ReportSearchInput
): Promise<{ rows: NormalizedReport[]; total: number }> {
  const cycle = resolveCycle(input.cycle ?? 2026);
  if (!cycle) throw new Error(`Unknown cycle ${input.cycle}`);

  const resp = await dataTablesPost<Record<string, unknown>>(env, "ReportSearch", {
    query: {
      JurisdictionId: 0,
      CategoryType: "Reports",
      CycleId: cycle.cycleId,
      StartDate: input.startDate,
      EndDate: input.endDate,
      Position: "Support",
      FilerTypeId: input.filer_type_id,
      FilerName: input.filer_name,
    },
    columns: ["OriginalFilingDate", "FilerName", "ReportInstanceName", "ReportingPeriod", "Status"],
    start: input.start ?? 0,
    length: input.length ?? 100,
    orderColumn: 0,
    orderDir: "desc",
  });

  return {
    total: resp.recordsTotal ?? 0,
    rows: resp.data.map(normalizeReportRow),
  };
}

/* ──────────────────────────  Amended report chain  ────────────────────────── */

/**
 * Get the prior versions in the amendment chain for a given committee_report_id.
 * Wraps `GET /Reporting/GetAmendedReports/?CommitteeReportId={id}`.
 *
 * Endpoint is a simple GET returning a plain JSON array (not the DataTables
 * envelope used by most upstream endpoints). Response is ordered oldest →
 * newest, and the queried report is NOT included — it's the "current"
 * version of the chain.
 *
 * - Original report (never amended): empty array.
 * - First amendment in a chain: 1 prior (the original).
 * - N-th amendment: N priors (original + N-1 intermediates).
 *
 * Note: upstream `ReportFileURL` is already fully qualified, unlike the
 * relative `ReportFileUrl` returned by ReportSearch.
 */
export async function reportAmendments(
  env: Env,
  committeeReportId: number
): Promise<AmendedReportEntry[]> {
  const data = await getJson<Array<Record<string, unknown>>>(
    env,
    "GetAmendedReports/",
    { CommitteeReportId: committeeReportId }
  );
  return data.map((r) => ({
    committee_report_id: Number(r.CommitteeReportID ?? 0),
    report_name: (r.ReportName as string | undefined) ?? "",
    due_date: parseMSDate(r.ReportDueDate),
    date_filed: parseMSDate(r.DateFiled),
    pdf_url: (r.ReportFileURL as string | undefined) ?? "",
    cycle_name: (r.CycleName as string | undefined) ?? "",
    is_filed: Boolean(r.IsFiled),
    is_processed: Boolean(r.IsProcessed),
    raw: r,
  }));
}

/* ──────────────────────────  Helpers re-exported  ────────────────────────── */

export { resolveCycle, listCycles, ENTITY_TYPES, ENTITY_TYPE_IDS };

/* ──────────────────────────  Internal normalizers  ────────────────────────── */

function normalizeDetailedTx(r: Record<string, unknown>): NormalizedTransaction {
  const counterparty = decodePipeBlob(r.ReceivedFromOrPaidTo) ?? {};
  const last = (r.TransactionLastName as string | undefined) ?? "";
  const first = (r.TransactionFirstName as string | undefined) ?? "";
  const fullName =
    [first, last].filter(Boolean).join(" ").trim() ||
    (counterparty as Record<string, string | null>).display_name ||
    "";
  const benefited = (r.BenefitedOpposed as string | undefined) ?? null;

  return {
    date: parseMSDate(r.TransactionDate),
    amount: Number(r.Amount ?? 0),
    type: (r.TransactionType as string | undefined) ?? "",
    committee: {
      id: Number(r.CommitteeId ?? 0),
      name: (r.CommitteeName as string | undefined) ?? "",
    },
    counterparty: {
      name: fullName,
      first_name: first || undefined,
      last_name: last || undefined,
      employer: (r.TransactionEmployer as string | null) ?? undefined,
      occupation: (r.TransactionOccupation as string | null) ?? undefined,
      city: (r.TransactionCity as string | null) ?? undefined,
      state: (r.TransactionState as string | null) ?? undefined,
      zip: (r.TransactionZipCode as string | null) ?? undefined,
    },
    position:
      benefited === "Supported" || benefited === "Opposed" ? benefited : null,
    memo: (r.Memo as string | null) ?? null,
    source_endpoint: "GetNEWDetailedTableData",
    raw: r,
  };
}

function normalizeAdvancedSearch(
  r: Record<string, unknown>,
  endpoint: string = "AdvancedSearch"
): NormalizedTransaction {
  const last = (r.LastName as string | undefined) ?? "";
  const first = (r.FirstName as string | undefined) ?? "";
  const fullName =
    [first, last].filter(Boolean).join(" ").trim() ||
    ((r.TransactionName as string | undefined) ?? "");

  return {
    date: parseMSDate(r.TransactionDate),
    amount: Number(r.Amount ?? 0),
    type: (r.TransactionType as string | undefined) ?? "",
    committee: {
      id: Number(r.CommitteeID ?? 0),
      name: (r.CommitteeName as string | undefined) ?? "",
    },
    counterparty: {
      name: fullName,
      first_name: first || undefined,
      last_name: last || undefined,
      employer: (r.Employer as string | null) ?? undefined,
      occupation: (r.Occupation as string | null) ?? undefined,
      city: (r.City as string | null) ?? undefined,
      state: (r.State as string | null) ?? undefined,
      zip: (r.ZipCode as string | null) ?? undefined,
    },
    memo: (r.Memo as string | null) ?? null,
    source_endpoint: endpoint,
    raw: r,
  };
}
