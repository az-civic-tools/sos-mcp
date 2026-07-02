# MCP Tools

Reference for all 9 tools exposed by the SOS MCP server. Every response includes a disclaimer footer pointing to seethemoney.az.gov as the authoritative source.

## sos_lookup

Find an entity (candidate, donor, PAC, party, etc.) by name.

| Input | Type | Notes |
|-------|------|-------|
| `query` | string, ≥6 chars | Upstream silently returns nothing for shorter queries |

**Returns:** matching entities with `entity_id`, `type`, `display_name`.

**Example:**
```
sos_lookup(query="vanderwey")
→
[Candidate] Vanderwey, John — entity_id=12345
[Individual] Nicholas Vanderwey 5901 E... — entity_id=2986992
[Individual] Michael Vanderwey 5901 E... — entity_id=2983454
...
```

---

## sos_get_committee / sos_committee_transactions

Pull all transactions for a committee or candidate by EntityID.

| Input | Type | Default |
|-------|------|---------|
| `entity_id` | int | required |
| `type` | "Candidate" \| "PAC" \| "Party" \| "Organization" \| "IE" \| "BallotMeasure" | "Candidate" |
| `cycle` | int (e.g. 2026) | 2026 |
| `page` | int 1–99 | type default (Candidate=24, PAC=36, Party=42, etc.) |
| `start` | int | 0 |
| `length` | int 1–200 | 50 |

The `page` parameter selects which transaction slice to return. Page numbers are entity-type-specific:

| Type | Detail page range |
|------|-------------------|
| Candidate | 20–24 |
| PAC | 30–36 |
| Party | 40–42 |
| Organization | 50–54 |
| IE | 60–62 |
| Ballot Measure | 70–72 |

The default for each type is the "everything" page (24, 36, 42, etc.). See [Cycles and Entity Types](Cycles-and-Entity-Types) for the full Page enum.

**Returns:** normalized transactions with date (ISO), amount, type, committee, counterparty (name, employer, occupation, location), position (Supported/Opposed for IE), memo, and a `raw` field with the full upstream row.

---

## sos_search_transactions

The big one. Wrapper around `AdvancedSearch` with all filters exposed.

| Input | Type | Default |
|-------|------|---------|
| `category` | "Income" \| "Expenditures" \| "IndependentExpenditures" \| "BallotMeasures" | "Income" |
| `cycle` | int | 2026 |
| `position` | "Support" \| "Opposition" | "Support" |
| `donor_name` | string (partial) | — |
| `vendor_name` | string (partial) | — |
| `employer` | string (partial) | — |
| `occupation` | string (partial) | — |
| `city` | string | — |
| `state` | string (2-letter) | — |
| `filer_name` | string (partial) | — |
| `filer_id` | int | — |
| `filer_type_id` | int 1–8 (1 cand, 2 PAC, 3 party, 4 officeholder) | — |
| `low_amount` | int | — |
| `high_amount` | int | — |
| `start` | int | 0 |
| `length` | int 1–200 | 50 |

**Common patterns:**

- *Every donation by a person:* `donor_name="Vanderwey"`
- *Every payment to a vendor:* `vendor_name="Sandpiper", category="Expenditures"`
- *IE opposition spending from PACs:* `category="IndependentExpenditures", filer_type_id=2, position="Opposition"`
- *High-dollar contributions:* `low_amount=10000`
- *Donors at a specific employer:* `employer="Grand View Dairy"`

**Note:** the upstream sorts by transaction date desc by default. To find largest amounts, fetch a wide page (`length=200`) and sort client-side, or use `low_amount` to filter.

---

## sos_list_by_type

Browse every entity of a given type for a cycle.

| Input | Type | Default |
|-------|------|---------|
| `type` | "Candidate" \| "PAC" \| "Party" \| "Organization" \| "IE" \| "BallotMeasure" | required |
| `cycle` | int | 2026 |
| `start` | int | 0 |
| `length` | int 1–200 | 50 |

**Returns:** each row has entity_id, display_name, committee_name, office, party, income, expense, IE support/opposition, cash balance.

Useful for surveying the field: "what PACs exist", "every candidate for State Rep", etc.

---

## sos_vrka_search

Prop 211 Voter's Right To Know Act filings.

| Input | Type | Default |
|-------|------|---------|
| `cycle` | int | 2026 |
| `filer_name` | string (case-insensitive substring) | — |
| `start` | int | 0 |
| `length` | int 1–200 | 50 |

**Source:** scraped live from the AZ SOS VRKA index page (`azsos.gov/elections/campaign-finance/vrka-reporting`), NOT SeeTheMoney — see the note below. Filings in the cycle's 2-year window are returned newest-first; narrow with `filer_name`.

**IMPORTANT — this returns FILINGS, not transactions.** Each row is:
- `filer_name` — committee/person that filed
- `report_type` — `Initial` | `Supplemental` | `Amended` | `Excel`
- `filed_date` — as shown on the SOS page, e.g. `24 Jun 2026`
- `pdf_url` — direct link to the filing PDF
- `cycle_year` — calendar year of the filing (from its file path)

To see the original-source contributors / campaign-media spending inside a filing, **fetch its `pdf_url`**. There is no `committee_id` in the result, so cross-reference to the underlying committee by name.

> **Why not SeeTheMoney?** The upstream `VRKASearch` DataTables endpoint is a dead stub — it returns a frozen ~11-row July-2024 snapshot regardless of cycle, dates, or filer. Prop 211 filings aren't surfaced through SeeTheMoney for 2026+, so the tool scrapes the authoritative SOS page. See [SeeTheMoney API Quirks](SeeTheMoney-API-Quirks) and [VRKA and Prop 211](VRKA-and-Prop-211).

---

## sos_committee_reports

List the campaign-finance reports a single committee has filed.

| Input | Type | Default |
|-------|------|---------|
| `filer_id` | int | required |
| `cycle` | int | 2026 |
| `start` | int | 0 |
| `length` | int 1–200 | 50 |

**Returns:** for each filed report:
- `filer_id`, `filer_name`
- `report_name` — e.g. "2026 - May Pre-Election", "2025 - August Post-Election (Q3)"
- `reporting_period` — raw "YYYY-MM-DD - YYYY-MM-DD"
- `reporting_period_start`, `reporting_period_end` — parsed
- `filing_date` — ISO 8601, parsed from `OriginalFilingDate`
- `last_amended_date` — ISO 8601, or null if never amended
- `status` — "On Time", "1 Day(s) Late", etc.
- `cycle_year`, `committee_report_id`
- `pdf_url` — fully-qualified `https://seethemoney.az.gov/PublicReports/{cycle}/{guid}.pdf`
- `raw` — original upstream row

Useful for verifying compliance ("did this PAC file all its required quarterly reports") or pulling raw filing metadata.

---

## sos_report_search

Global filing search across all committees in a date window — answers "what was filed this month?" type questions without iterating per-filer.

| Input | Type | Default |
|-------|------|---------|
| `start_date` | string YYYY-MM-DD | required |
| `end_date` | string YYYY-MM-DD | required |
| `cycle` | int | 2026 |
| `filer_type` | "candidate" \| "pac" \| "party" \| "officeholder" | — |
| `filer_name` | string (substring match upstream) | — |
| `start` | int | 0 |
| `length` | int 1–200 | 100 |

**Returns:** same `NormalizedReport` shape as `sos_committee_reports`.

**Common patterns:**

- *Every PAC's May Pre-Election filing:*
  `start_date=2026-05-01, end_date=2026-05-31, filer_type=pac` → ~286 rows
- *Every late-filed quarterly this cycle:*
  `start_date=2026-01-15, end_date=2026-01-31` then filter `status` client-side for "Late"
- *All filings by a specific filer-name substring across the cycle:*
  `start_date=2025-01-01, end_date=2026-12-31, filer_name="victory"`

**Notes:**

- Upstream requires `Position=Support` even though it's nonsensical for report search; the wrapper hardcodes it.
- Date filter applies to *filing* date, not reporting-period date.

---

## sos_report_amendments

Get the prior versions in the amendment chain for a campaign-finance report. Wraps the `GetAmendedReports` endpoint, which returns earlier filings (original + intermediate amendments) for a given `CommitteeReportId`, oldest first.

| Input | Type | Default |
|-------|------|---------|
| `committee_report_id` | int | required |

**Returns:** an array of prior versions, each with:
- `committee_report_id`, `report_name` (e.g. "Period Report - May Pre-Election")
- `due_date`, `date_filed` (ISO 8601, parsed from MS-JSON)
- `pdf_url` — fully-qualified (already absolute upstream, unlike ReportSearch)
- `cycle_name` (e.g. "2026")
- `is_filed`, `is_processed`
- `raw`

**Chain semantics (important):**

- The queried report is **NOT** included in its own response.
- Querying an **original** that has never been amended returns an empty array.
- Querying the **first amendment** in a chain returns 1 prior (the original).
- Querying the **N-th amendment** returns N prior versions (original + N-1 intermediates).
- Rows from `sos_committee_reports` or `sos_report_search` with non-null `last_amended_date` are guaranteed to return at least one prior version here.

**Common patterns:**

- *Build the full version history of a report:* call `sos_report_amendments(committee_report_id=X)` and prepend the result to your row for X — you get the complete oldest-to-newest chain.
- *Detect rapid-fire amendments:* multiple `date_filed` timestamps clustered within minutes/hours suggests the filer was patching obvious errors immediately after the initial filing.
- *Audit defensive housekeeping:* query an amendment chain and compare each prior PDF against the original to see exactly what changed.

---

## Common patterns across all tools

- **Cycle defaulting:** all tools default to cycle 2026. Pass `cycle=2024` etc. for historical data.
- **Pagination:** `start` is 0-based offset, `length` is page size. Tool responses include `total` so you know when to stop.
- **Caching:** GET-shaped responses are cached in KV for 30 minutes. Pass `nocache=1` to the REST equivalents to bypass.
- **Disclaimer:** every response carries the "not authoritative" footer. Don't strip it.
- **Raw data:** detail responses include a `raw` field with the original SeeTheMoney row for power users.
