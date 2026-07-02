# VRKA and Prop 211

The Voter's Right To Know Act (VRKA), passed by AZ voters as Prop 211 in 2022, requires committees that spend $50K+ on AZ campaigns within a calendar year to disclose the original source of every contributor of $5K+ that ultimately funded those expenditures. The intent: pierce the dark-money veil between donors and ads.

A.R.S. § 16-971 through § 16-979 codify the rules. Implementation lives in the Arizona Citizens Clean Elections Commission's regulations (R2-20-801 et seq.).

## What `sos_vrka_search` returns

`sos_vrka_search` scrapes the AZ SOS VRKA index page and returns **filing records**, not transaction-level disclosures. Each row is:

| Field | Type | Notes |
|-------|------|-------|
| `filer_name` | string | Committee/person that filed |
| `report_type` | string | `Initial` \| `Supplemental` \| `Amended` \| `Excel` |
| `filed_date` | string | As shown on the SOS page, e.g. `24 Jun 2026` |
| `pdf_url` | string | Direct link to the filing PDF |
| `cycle_year` | int | Calendar year of the filing (from its file path) |

So a query for `cycle=2026` returns "every VRKA filing in this cycle's 2-year window, newest-first". It does **not** return the original-source contributor data inside each filing. Narrow with `filer_name` (case-insensitive substring).

> **Source note:** SeeTheMoney's `VRKASearch` endpoint is a dead stub that returns a frozen ~11-row July-2024 list regardless of input, so the tool scrapes the authoritative SOS page (`azsos.gov/elections/campaign-finance/vrka-reporting`) instead. Because there's no committee EntityID on that page, results carry no `committee_id`/`report_id` — cross-reference to the underlying committee by name.

## How to get the contributor data

### 1. Fetch the filing PDF (primary)

Every row includes a ready-to-use `pdf_url`. Download it directly — the VRKA PDF lists the original-source contributors ($5K+) and the campaign-media spending, in a structured format. No path-discovery dance is needed anymore.

### 2. Cross-reference the underlying committee's IE transactions

For structured (non-PDF) data, the spending inside a VRKA filing usually corresponds to IE-category transactions on the underlying committee. Look the committee up by `filer_name`, then:

```
sos_search_transactions(
  category="IndependentExpenditures",
  filer_id=<EntityID from sos_lookup>,
  cycle=...
)
```

This won't be a perfect 1:1 match (VRKA reports include original-source pass-through donors that aren't on the underlying transaction record), but it's the closest structured data.

### 3. Local archive

For Alex's own committees of interest, local copies of VRKA filings live in `~/Documents/development/az-campaign-finance/vrka_filings/` (currently AZFRG only). Worth expanding.

### 3. Local archive

For Alex's own committees of interest, local copies of VRKA filings live in `~/Documents/development/az-campaign-finance/vrka_filings/` (currently AZFRG only). Worth expanding.

## Why VRKA matters

Prop 211 was designed to expose money laundering through 501(c)(4)s and shell PACs. Before VRKA, a committee could receive a $1M contribution from "Americans for Freedom Inc." with no way to trace where that money actually came from. After VRKA, that committee must disclose every original $5K+ source that contributed to the funding.

The CEC handles enforcement. Common failure modes:

- **Late filings.** VRKA is due within 5 business days of crossing the $50K threshold (or for IEs, before the IE).
- **Missing original-source disclosures.** Reports list quarterly contributors but omit the chain back to the actual donor.
- **No filing at all.** Some committees that have crossed the threshold simply never file.
- **Partial filings.** Reports that disclose some but not all $5K+ contributors.

The az-campaign-finance project tracks specific compliance failures. See:
- `vrka_filings/INDEX.md`
- `worker-vrka-watch/` — Worker that polls every 3 hours and emails on new filings
- `cec_filings/` — Outbound complaints to the CEC

## Known VRKA filers (2026 cycle)

As of the most recent check:

- Our Voice Our Vote Arizona PAC
- Solutions for Arizona
- Arizona for Abortion Access
- Roberts (committee name)
- Arizona Taxpayers for a Secure Border
- Organize Arizona!
- Open Society Action Fund
- AZ LD25 Democrats
- Residents for Accountability
- Responsible Leadership for AZ
- Chispa AZ PAC

11 total. Run `sos_vrka_search(cycle=2026)` for the live list.

## Known *should-be-filing-but-isn't* committees

Several committees have crossed the $50K threshold but haven't filed VRKA reports. See `~/Documents/development/az-campaign-finance/research/sos_committees/vrka_gap_analysis_2026-04-23.md` for the working list.

These gaps are the basis for several pending CEC complaints — see [Disclosure Watchdog](https://github.com/az-civic-tools/disclosure-watchdog) and the AZ Campaign Finance project.

## How to report a missing filing

If you find a committee that should have filed VRKA but didn't:

1. Verify the committee's IE spending crossed $50K in the calendar year (use `sos_committee_transactions` filtered to IE)
2. Verify no VRKA filing exists (use `sos_vrka_search(filer_name="...")`)
3. File a complaint with the AZ CEC under R2-20-808

Templates and prior complaints live in the [az-campaign-finance project](https://github.com/Logvin/az-campaign-finance/tree/main/complaints).
