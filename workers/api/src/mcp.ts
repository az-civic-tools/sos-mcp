import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  advancedSearch,
  committeeReports,
  committeeTransactions,
  listByType,
  lookupEntity,
  reportAmendments,
  reportSearch,
  vrkaSearch,
} from "./queries";
import { DISCLAIMER, type Env } from "./types";

const ENTITY_TYPES = [
  "Candidate",
  "PAC",
  "Party",
  "Organization",
  "IE",
  "BallotMeasure",
] as const;

function buildServer(env: Env): McpServer {
  const server = new McpServer({
    name: "Arizona Campaign Finance (SOS)",
    version: "0.1.0",
  });

  server.registerTool(
    "sos_lookup",
    {
      description:
        "Find a candidate, PAC, party, organization, or other entity by name in the AZ SOS campaign finance portal. " +
        "Returns matching entities with their EntityID and type. " +
        "Query must be at least 6 characters (upstream restriction).",
      inputSchema: { query: z.string().min(6) },
    },
    async ({ query }) => {
      const results = await lookupEntity(env, query);
      if (results.length === 0) {
        return {
          content: [{ type: "text", text: `No matches for "${query}".` }],
        };
      }
      const lines = results.map(
        (r) => `[${r.type}] ${r.display_name} — entity_id=${r.id}`
      );
      return {
        content: [
          {
            type: "text",
            text:
              `Found ${results.length} entities for "${query}":\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_list_by_type",
    {
      description:
        "Browse all entities of a given type in the AZ SOS portal for a given election cycle. " +
        "Useful for surveying every PAC, candidate, party, organization, IE, or ballot measure committee.",
      inputSchema: {
        type: z.enum(ENTITY_TYPES),
        cycle: z.number().int().optional(),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ type, cycle, start, length }) => {
      const data = await listByType(env, type, cycle ?? 2026, start ?? 0, length ?? 50);
      if (data.rows.length === 0) {
        return {
          content: [
            { type: "text", text: `No ${type}s found in cycle ${cycle ?? 2026}.` },
          ],
        };
      }
      const lines = data.rows.map(
        (r) =>
          `${r.entity_id.toString().padStart(7, " ")}  ${r.display_name} — ${r.committee_name ?? ""}` +
          (r.income > 0 ? ` (income $${r.income.toLocaleString()})` : "")
      );
      return {
        content: [
          {
            type: "text",
            text:
              `${type}s in cycle ${cycle ?? 2026} (showing ${data.rows.length} of ${data.total}):\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_committee_transactions",
    {
      description:
        "Get all transactions for a single committee/candidate by EntityID. " +
        "Returns income, expenses, and IE rows depending on the detail page. " +
        "If you don't know the EntityID, use sos_lookup first.",
      inputSchema: {
        entity_id: z.number().int(),
        type: z.enum(ENTITY_TYPES).optional(),
        cycle: z.number().int().optional(),
        page: z.number().int().min(1).max(99).optional(),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ entity_id, type, cycle, page, start, length }) => {
      const data = await committeeTransactions(
        env,
        entity_id,
        cycle ?? 2026,
        page,
        start ?? 0,
        length ?? 50,
        type ?? "Candidate"
      );
      if (data.rows.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No transactions for entity_id=${entity_id} in cycle ${cycle ?? 2026}.`,
            },
          ],
        };
      }
      const lines = data.rows.map((r) => formatTx(r));
      return {
        content: [
          {
            type: "text",
            text:
              `Transactions for entity_id=${entity_id} (showing ${data.rows.length} of ${data.total}):\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_search_transactions",
    {
      description:
        "Full-featured AdvancedSearch wrapper. Search transactions across the whole AZ SOS database " +
        "by donor name, vendor, employer, occupation, city, state, ZIP, amount range, and committee filters. " +
        "category defaults to Income (use 'Expenditures' for expenses, 'IndependentExpenditures' for IE).",
      inputSchema: {
        category: z
          .enum(["Income", "Expenditures", "IndependentExpenditures", "BallotMeasures"])
          .optional(),
        cycle: z.number().int().optional(),
        position: z.enum(["Support", "Opposition"]).optional(),
        donor_name: z.string().optional(),
        vendor_name: z.string().optional(),
        employer: z.string().optional(),
        occupation: z.string().optional(),
        city: z.string().optional(),
        state: z.string().optional(),
        filer_name: z.string().optional(),
        filer_id: z.number().int().optional(),
        filer_type_id: z.number().int().min(1).max(8).optional(),
        low_amount: z.number().int().optional(),
        high_amount: z.number().int().optional(),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async (input) => {
      const data = await advancedSearch(env, {
        ...input,
        cycle: input.cycle ?? 2026,
        category: input.category ?? "Income",
        position: input.position ?? "Support",
        length: input.length ?? 50,
      });
      if (data.rows.length === 0) {
        return {
          content: [{ type: "text", text: `No matching transactions.` }],
        };
      }
      const lines = data.rows.map((r) => formatTx(r));
      return {
        content: [
          {
            type: "text",
            text:
              `Found ${data.total} transactions, showing ${data.rows.length}:\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_vrka_search",
    {
      description:
        "List Prop 211 Voter's Right To Know Act (VRKA) filings for committees that " +
        "crossed the $50K campaign-media-spending threshold. Scraped live from the AZ SOS " +
        "VRKA index (azsos.gov); returns each filing's filer name, report type " +
        "(Initial/Supplemental/Amended), filing date, and a direct PDF URL. Filter by cycle " +
        "(2-year window) and/or filer_name substring. To see the donors/spending inside a " +
        "filing, fetch its pdf_url.",
      inputSchema: {
        cycle: z.number().int().optional(),
        filer_name: z.string().optional(),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async (input) => {
      const data = await vrkaSearch(env, { ...input, cycle: input.cycle ?? 2026 });
      if (data.rows.length === 0) {
        return {
          content: [{ type: "text", text: `No VRKA filings match.` }],
        };
      }
      const lines = data.rows.map((r) => {
        const filed = r.filed_date ?? "?";
        const type = r.report_type ? `[${r.report_type}]` : "";
        return `${filed}  ${r.filer_name} ${type}\n    ${r.pdf_url}`;
      });
      const staleNote = data.stale
        ? `\n\n⚠ Live azsos.gov source is temporarily unavailable; showing last-known-good data as of ${data.as_of ?? "an earlier fetch"}.`
        : "";
      return {
        content: [
          {
            type: "text",
            text:
              `Found ${data.total} VRKA filings, showing ${data.rows.length}:\n\n` +
              lines.join("\n") +
              staleNote +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_committee_reports",
    {
      description:
        "List filed campaign-finance reports for a committee by FilerId. " +
        "Returns each report's name (e.g. '2026 - May Pre-Election'), reporting " +
        "period, filing date, status (e.g. 'On Time', 'N Day(s) Late'), and a " +
        "direct PDF URL. Use sos_lookup first if you don't know the FilerId.",
      inputSchema: {
        filer_id: z.number().int(),
        cycle: z.number().int().optional(),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ filer_id, cycle, start, length }) => {
      const data = await committeeReports(
        env,
        filer_id,
        cycle ?? 2026,
        start ?? 0,
        length ?? 50
      );
      if (data.rows.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No reports for filer_id=${filer_id} in cycle ${cycle ?? 2026}.`,
            },
          ],
        };
      }
      const lines = data.rows.map(formatReport);
      return {
        content: [
          {
            type: "text",
            text:
              `Reports for filer_id=${filer_id} (${data.rows.length} of ${data.total}):\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_report_search",
    {
      description:
        "Global campaign-finance report search across ALL committees in a date " +
        "window. Useful for surveys like 'every PAC's May Pre-Election filing' or " +
        "'every late filing this quarter'. Returns each report's filer, name, " +
        "period, filing date, status, and direct PDF URL. Filter by filer type " +
        "(candidate/pac/party/officeholder) and/or filer name substring.",
      inputSchema: {
        start_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")
          .describe("Inclusive lower bound on filing date (YYYY-MM-DD). Required."),
        end_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")
          .describe("Inclusive upper bound on filing date (YYYY-MM-DD). Required."),
        cycle: z
          .number()
          .int()
          .optional()
          .describe("Election cycle year (e.g. 2024, 2026). Defaults to 2026."),
        filer_type: z
          .enum(["candidate", "pac", "party", "officeholder"])
          .optional()
          .describe("Filter to a single filer category. Maps to upstream FilerTypeId."),
        filer_name: z
          .string()
          .optional()
          .describe("Substring match against committee/candidate filer name."),
        start: z.number().int().min(0).optional(),
        length: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ start_date, end_date, cycle, filer_type, filer_name, start, length }) => {
      const data = await reportSearch(env, {
        startDate: start_date,
        endDate: end_date,
        cycle: cycle ?? 2026,
        filer_type_id: filer_type ? FILER_TYPE_IDS[filer_type] : undefined,
        filer_name,
        start: start ?? 0,
        length: length ?? 100,
      });
      if (data.rows.length === 0) {
        return {
          content: [
            {
              type: "text",
              text:
                `No reports filed between ${start_date} and ${end_date}` +
                (filer_type ? ` (filer_type=${filer_type})` : "") +
                (filer_name ? ` matching "${filer_name}"` : "") +
                `.`,
            },
          ],
        };
      }
      const filterDesc =
        (filer_type ? ` filer_type=${filer_type}` : "") +
        (filer_name ? ` filer_name~"${filer_name}"` : "");
      const lines = data.rows.map(formatReportWithFiler);
      return {
        content: [
          {
            type: "text",
            text:
              `Reports filed ${start_date} to ${end_date}${filterDesc} ` +
              `(${data.rows.length} of ${data.total}):\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "sos_report_amendments",
    {
      description:
        "Get the prior versions in the amendment chain for a campaign-finance " +
        "report. Wraps GetAmendedReports. Returns earlier filings (original + " +
        "intermediate amendments), oldest first. The queried report is NOT " +
        "included — it's the 'current' version. An empty result means either " +
        "an original report that has never been amended OR the first filing " +
        "in a chain. To get a `committee_report_id`, use sos_committee_reports " +
        "or sos_report_search and inspect the `committee_report_id` field; " +
        "rows with non-null `last_amended_date` are guaranteed to return at " +
        "least one prior version here.",
      inputSchema: {
        committee_report_id: z
          .number()
          .int()
          .describe("CommitteeReportId from sos_committee_reports/sos_report_search."),
      },
    },
    async ({ committee_report_id }) => {
      const data = await reportAmendments(env, committee_report_id);
      if (data.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No prior versions for committee_report_id=${committee_report_id} — either an original never amended, or the first filing in a chain.`,
            },
          ],
        };
      }
      const lines = data.map(formatAmendedReport);
      return {
        content: [
          {
            type: "text",
            text:
              `Prior versions of committee_report_id=${committee_report_id} ` +
              `(${data.length} prior version${data.length === 1 ? "" : "s"}, oldest first):\n\n` +
              lines.join("\n") +
              `\n\n${DISCLAIMER}`,
          },
        ],
      };
    }
  );

  return server;
}

const FILER_TYPE_IDS = {
  candidate: 1,
  pac: 2,
  party: 3,
  officeholder: 4,
} as const;

function formatAmendedReport(r: {
  committee_report_id: number;
  report_name: string;
  date_filed: string | null;
  cycle_name: string;
  pdf_url: string;
}): string {
  const filed = r.date_filed ? r.date_filed.slice(0, 10) : "?";
  return (
    `${filed}  ${r.report_name} (cycle ${r.cycle_name})  committee_report_id=${r.committee_report_id}\n` +
    `              ${r.pdf_url || "(no PDF URL)"}`
  );
}

function formatReport(r: {
  report_name: string;
  reporting_period: string;
  filing_date: string | null;
  status: string;
  pdf_url: string;
}): string {
  const filed = r.filing_date ? r.filing_date.slice(0, 10) : "?";
  const status = r.status ? `  [${r.status}]` : "";
  const period = r.reporting_period ? ` (period ${r.reporting_period})` : "";
  return (
    `${filed}  ${r.report_name}${period}${status}\n` +
    `              ${r.pdf_url || "(no PDF URL)"}`
  );
}

function formatReportWithFiler(r: {
  filer_id: number;
  filer_name: string;
  report_name: string;
  reporting_period: string;
  filing_date: string | null;
  status: string;
  pdf_url: string;
}): string {
  const filed = r.filing_date ? r.filing_date.slice(0, 10) : "?";
  const status = r.status ? `  [${r.status}]` : "";
  const period = r.reporting_period ? ` (period ${r.reporting_period})` : "";
  return (
    `${filed}  ${r.filer_name} (filer_id=${r.filer_id})\n` +
    `              ${r.report_name}${period}${status}\n` +
    `              ${r.pdf_url || "(no PDF URL)"}`
  );
}

function formatTx(t: {
  date: string | null;
  amount: number;
  type: string;
  committee: { name: string };
  counterparty: {
    name: string;
    employer?: string;
    occupation?: string;
    city?: string;
    state?: string;
  };
  position?: "Supported" | "Opposed" | null;
}): string {
  const date = t.date ? t.date.slice(0, 10) : "?";
  const amt = `$${t.amount.toLocaleString()}`;
  const where = [t.counterparty.city, t.counterparty.state].filter(Boolean).join(", ");
  const meta = [
    t.counterparty.employer,
    t.counterparty.occupation,
    where,
    t.position ? `[${t.position}]` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    `${date}  ${amt.padStart(12)}  ${t.committee.name} ← ${t.counterparty.name || "?"}\n` +
    `              ${t.type}${meta ? ` — ${meta}` : ""}`
  );
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
  const server = buildServer(env);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
