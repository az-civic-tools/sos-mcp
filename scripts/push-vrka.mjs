#!/usr/bin/env node
/**
 * push-vrka.mjs — off-Cloudflare VRKA refresher for the sos-api Worker.
 *
 * WHY THIS EXISTS
 * azsos.gov sits behind Cloudflare Bot Management and 403s any request that
 * originates from Cloudflare's own network — which is where the sos-api Worker
 * runs. So the Worker can never scrape azsos.gov itself. This script runs
 * OFF Cloudflare (your laptop, a GitHub Actions runner, any normal host),
 * fetches + parses the VRKA index, and POSTs the rows to the Worker's
 * authenticated ingest endpoint. The Worker stores them as its last-known-good
 * snapshot and serves them (flagged `stale`) whenever its own live fetch fails.
 *
 * USAGE
 *   VRKA_INGEST_TOKEN=xxxxx node scripts/push-vrka.mjs
 * On the maintainer's Mac the token also lives in Keychain:
 *   VRKA_INGEST_TOKEN=$(security find-generic-password -a "$USER" -s vrka-ingest-token -w) \
 *     node scripts/push-vrka.mjs
 *
 * ENV
 *   VRKA_INGEST_TOKEN   (required) bearer token; matches the Worker secret.
 *   VRKA_INGEST_URL     (optional) defaults to https://sos.cactus.watch/api/sos/vrka/ingest
 *
 * NOTE: the parse logic below mirrors parseVrkaRow() in
 * workers/api/src/queries.ts. Keep the two in sync if the azsos.gov page layout
 * changes. It's duplicated (not imported) so this script stays a zero-dependency,
 * no-build .mjs that runs cleanly in CI.
 */

const INGEST_URL =
  process.env.VRKA_INGEST_URL ??
  "https://sos.cactus.watch/api/sos/vrka/ingest";
const TOKEN = process.env.VRKA_INGEST_TOKEN;
const VRKA_INDEX_URL =
  "https://azsos.gov/elections/campaign-finance/vrka-reporting";

// A normal browser identity. This script runs off-Cloudflare so azsos.gov
// returns 200; the UA just needs to look like a real client.
const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif," +
    "image/webp,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
};

const VRKA_FILE_LINK_RE =
  /<a\s+[^>]*href="([^"]*files\/vrka\/[^"]+\.(?:pdf|xlsx))"[^>]*>([^<]*)<\/a>/i;
const VRKA_TYPE_RE = /\b(Initial|Supplemental|Amended|Excel)\b/i;

function stripHtml(s) {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseVrkaRow(row) {
  const linkM = VRKA_FILE_LINK_RE.exec(row);
  if (!linkM) return null;

  const rawUrl = linkM[1];
  const pdf_url = rawUrl.startsWith("http")
    ? rawUrl
    : new URL(rawUrl, "https://azsos.gov/").toString();
  if (pdf_url.includes("__FILENAME__")) return null;

  const linkText = (linkM[2] || "").trim();
  const cells = Array.from(row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)).map(
    (c) => ({
      cls: (/class="([^"]*)"/.exec(c[1]) || [])[1] || "",
      text: stripHtml(c[2]),
    })
  );

  let filed_date = null;
  const timeM = /<time[^>]*datetime="([^"]+)"[^>]*>([^<]*)<\/time>/i.exec(row);
  if (timeM) filed_date = timeM[2].trim() || timeM[1].slice(0, 10);
  else if (cells[0] && /\d/.test(cells[0].text)) filed_date = cells[0].text;

  let filer_name = "";
  const nameCell = cells.find((c) => /views-field-name/.test(c.cls));
  if (nameCell) filer_name = nameCell.text;
  else if (linkText && !/\.(pdf|xlsx)$/i.test(linkText)) filer_name = linkText;
  else if (cells[1]) filer_name = cells[1].text;
  if (/\.(pdf|xlsx)$/i.test(filer_name) || filer_name.includes("__")) {
    filer_name = "";
  }

  let report_type = null;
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

async function main() {
  if (!TOKEN) {
    console.error("ERROR: VRKA_INGEST_TOKEN is required.");
    process.exit(2);
  }

  const pageRes = await fetch(VRKA_INDEX_URL, { headers: BROWSER_HEADERS });
  if (!pageRes.ok) {
    console.error(
      `ERROR: azsos.gov returned ${pageRes.status} ${pageRes.statusText}. ` +
        `If this is a 403, you are likely running on a Cloudflare-egress host — ` +
        `run this off Cloudflare.`
    );
    process.exit(1);
  }
  const html = await pageRes.text();

  const seen = new Set();
  const rows = [];
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const filing = parseVrkaRow(row);
    if (!filing || seen.has(filing.pdf_url)) continue;
    seen.add(filing.pdf_url);
    rows.push(filing);
  }

  if (rows.length === 0) {
    console.error("ERROR: parsed 0 filings — page layout may have changed.");
    process.exit(1);
  }

  const ingestRes = await fetch(INGEST_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ rows }),
  });
  const out = await ingestRes.json().catch(() => ({}));
  if (!ingestRes.ok) {
    console.error(`ERROR: ingest returned ${ingestRes.status}`, out);
    process.exit(1);
  }
  console.log(
    `OK: pushed ${rows.length} filings; worker stored ${out.stored} at ${out.at}.`
  );
}

main().catch((err) => {
  console.error("ERROR:", err?.message ?? err);
  process.exit(1);
});
