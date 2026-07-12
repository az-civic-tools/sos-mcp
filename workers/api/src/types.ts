export interface Env {
  CACHE: KVNamespace;
  USER_AGENT: string;
  SITE_NAME: string;
  CACHE_TTL_SECONDS: string;
  // Bearer token for the off-Cloudflare VRKA ingest endpoint. Set as a Worker
  // secret (never committed). When unset, POST /api/sos/vrka/ingest is disabled.
  VRKA_INGEST_TOKEN?: string;
}

export const DISCLAIMER =
  "Source: seethemoney.az.gov. Proxy not authoritative. Verify directly against the official portal before relying on this data for legal, regulatory, or compliance purposes.";

export type CategoryType =
  | "Income"
  | "Expenditures"
  | "IndependentExpenditures"
  | "BallotMeasures"
  | "Reports";

export type Position = "Support" | "Opposition" | "";

export type FilerType = "Candidate" | "PAC" | "Party" | "Officeholder";

export type EntityKind =
  | "Candidate"
  | "PAC"
  | "Party"
  | "Organization"
  | "IE"
  | "BallotMeasure"
  | "Individual"
  | "Vendor";

export interface NormalizedTransaction {
  date: string | null; // ISO 8601
  amount: number;
  type: string; // human-readable category
  committee: { id: number; name: string };
  counterparty: {
    name: string;
    first_name?: string;
    last_name?: string;
    employer?: string;
    occupation?: string;
    city?: string;
    state?: string;
    zip?: string;
  };
  position?: "Supported" | "Opposed" | null;
  memo?: string | null;
  source_endpoint: string;
  raw?: Record<string, unknown>;
}

export interface NormalizedEntity {
  id: number;
  type: EntityKind;
  type_id: number;
  display_name: string;
}

export interface VRKAFiling {
  filer_name: string;
  report_type: string | null; // Initial | Supplemental | Amended | Excel
  filed_date: string | null; // as shown on the SOS page, e.g. "24 Jun 2026"
  pdf_url: string;
  cycle_year: number | null; // from the /vrka/{YYYY}/ file path
}

export interface CommitteeRow {
  entity_id: number;
  display_name: string;
  committee_name: string | null;
  office: string | null;
  party: string | null;
  income: number;
  expense: number;
  ie_support: number;
  ie_opposition: number;
  cash_balance: number;
  type: string;
}

/**
 * Cleaned campaign-finance report row. Produced by `committeeReports` and
 * `reportSearch`. Both feed the same shape so callers can render either
 * uniformly. `pdf_url` is fully resolved against seethemoney.az.gov.
 */
export interface NormalizedReport {
  filer_id: number;
  filer_name: string;
  report_name: string; // e.g. "2026 - May Pre-Election"
  reporting_period: string; // e.g. "2026-04-01 - 2026-05-02" (raw)
  reporting_period_start: string | null; // YYYY-MM-DD parsed from above
  reporting_period_end: string | null;
  filing_date: string | null; // ISO 8601, parsed from OriginalFilingDate
  last_amended_date: string | null; // ISO 8601, null if never amended
  status: string; // "On Time", "1 Day(s) Late", etc.
  cycle_year: number;
  committee_report_id: number;
  pdf_url: string; // fully-qualified
  raw?: Record<string, unknown>;
}

/**
 * One prior version of an amended report. Returned by `reportAmendments`.
 * The queried report is NOT in its own response — only earlier versions.
 *
 * Note: the upstream `ReportFileURL` here is already fully qualified (unlike
 * the relative `ReportFileUrl` returned by `ReportSearch`), so no PDF URL
 * construction is needed.
 */
export interface AmendedReportEntry {
  committee_report_id: number;
  report_name: string; // e.g. "Period Report - May Pre-Election"
  due_date: string | null; // ISO 8601
  date_filed: string | null; // ISO 8601, with millisecond precision upstream
  pdf_url: string; // fully-qualified upstream
  cycle_name: string; // e.g. "2026"
  is_filed: boolean;
  is_processed: boolean;
  raw?: Record<string, unknown>;
}
