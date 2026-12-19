import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawApiError,
  DosLawClient,
  REGULATORY_IMPACT_BASES,
  isConsolidatedLegalDocRef,
  type AssessRegulatoryImpactResponse,
  type OperativeAmendingAct,
} from "../../sdks/typescript/dist/index.js";

const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
const MOCK_DEMO_API_KEY = "dos_sk_mock_demo";

export function buildMockImpactResponse(
  targetUri = "vn/nd/2020/123-nd-cp/art-10/cl-2",
  dateA = "2025-01-01",
  dateB = "2026-07-01"
): AssessRegulatoryImpactResponse {
  return {
    target_uri: targetUri,
    date_a: dateA,
    date_b: dateB,
    impact_level: "high",
    impact_basis: "mapped_obligations",
    added_obligations: [
      {
        rule_id: "01950000-0000-7000-8000-000000000411",
        rule_code: "EINVOICE_POS_SYNC_2025",
        domain: "e-invoices",
        title: "Hóa đơn điện tử khởi tạo từ máy tính tiền",
        due_date: "2026-07-20",
        status: "human_approved",
        source_version_ids: ["01950000-0000-7000-8000-000000000002"],
        details_jsonb: { legal_basis: "70/2025/NĐ-CP" },
      },
    ],
    modified_obligations: [],
    removed_obligations: [],
    affected_rule_codes: ["EINVOICE_POS_SYNC_2025"],
    action_items: [
      "Cập nhật quy trình phát hành hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu với cơ quan thuế.",
    ],
    transition_notes: [
      "Nghị định 70/2025/NĐ-CP có hiệu lực từ 2025-06-01; rà soát chuyển tiếp cho kỳ tuân thủ 2026.",
    ],
    diff_summary: {
      node_uri: targetUri,
      version_a_id: "01950000-0000-7000-8000-000000000001",
      version_b_id: "01950000-0000-7000-8000-000000000002",
      changed: true,
      added_hunks: 1,
      deleted_hunks: 0,
      replaced_hunks: 0,
      amending_doc_number: "70/2025/NĐ-CP",
      amending_doc_uri: "vn/nd/2025/70-nd-cp",
      amendment_effective_date: "2025-06-01",
      operative_amending_acts: [
        {
          doc_uri: "vn/nd/2025/70-nd-cp",
          doc_number: "70/2025/NĐ-CP",
          effective_date: "2025-06-01",
          relation_type: "amends",
          affected_node_uris: [targetUri],
        },
      ],
      consolidated_source_doc_number: "01/VBHN-BTC",
      consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
      consolidated_source_effective_date: "2025-06-15",
    },
    source_version_ids: [
      "01950000-0000-7000-8000-000000000001",
      "01950000-0000-7000-8000-000000000002",
    ],
    human_review_required: true,
    warnings: [],
  };
}

export interface SeparatedAmendingProvenance {
  operativeActs: OperativeAmendingAct[];
  consolidatedRefs: Array<{
    doc_uri: string | null;
    doc_number: string | null;
    effective_date: string | null;
  }>;
}

export function separateOperativeFromConsolidated(
  result: AssessRegulatoryImpactResponse
): SeparatedAmendingProvenance {
  const operativeActs: OperativeAmendingAct[] = [];
  const consolidatedRefs: SeparatedAmendingProvenance["consolidatedRefs"] = [];
  const seenConsolidated = new Set<string>();

  const pushConsolidated = (
    docUri: string | null | undefined,
    docNumber: string | null | undefined,
    effectiveDate: string | null | undefined
  ): void => {
    const uri = docUri ?? null;
    const num = docNumber ?? null;
    if (!uri && !num) return;
    const key = `${uri ?? ""}|${num ?? ""}`;
    if (seenConsolidated.has(key)) return;
    seenConsolidated.add(key);
    consolidatedRefs.push({
      doc_uri: uri,
      doc_number: num,
      effective_date: effectiveDate ?? null,
    });
  };

  for (const act of result.diff_summary.operative_amending_acts ?? []) {
    if (isConsolidatedLegalDocRef(act.doc_uri, act.doc_number)) {
      // Fail closed: never present a VBHN as an operative amending act.
      pushConsolidated(act.doc_uri, act.doc_number, act.effective_date);
    } else {
      operativeActs.push(act);
    }
  }

  if (
    result.diff_summary.consolidated_source_doc_uri ||
    result.diff_summary.consolidated_source_doc_number
  ) {
    pushConsolidated(
      result.diff_summary.consolidated_source_doc_uri,
      result.diff_summary.consolidated_source_doc_number,
      result.diff_summary.consolidated_source_effective_date
    );
  }

  return { operativeActs, consolidatedRefs };
}

export function formatRegulatoryImpactMarkdown(
  result: AssessRegulatoryImpactResponse
): string {
  const basis = result.impact_basis ?? "unknown";
  const basisRecognized = REGULATORY_IMPACT_BASES.includes(
    basis as (typeof REGULATORY_IMPACT_BASES)[number]
  );
  const { operativeActs, consolidatedRefs } = separateOperativeFromConsolidated(result);

  const lines: string[] = [
    "# Vietnamese Regulatory Impact Assessment Report",
    "",
    `- **Target URI:** \`${result.target_uri}\``,
    `- **Comparison Window:** \`${result.date_a}\` -> \`${result.date_b}\``,
    `- **Impact Basis:** \`${basis}\`${basisRecognized ? "" : " (unrecognized)"}`,
    `- **Impact Level:** \`${result.impact_level}\``,
    `- **Human Review Required:** \`${String(result.human_review_required)}\``,
  ];

  if (basis === "unmapped_text_change") {
    lines.push(
      "",
      "> **[FAIL-CLOSED] Unmapped Statutory Text Change:** Statutory text changed between `date_a` and `date_b`, but zero `human_approved` compliance obligation rules are mapped to this target yet. Do NOT treat this change as `low` or no-impact — escalate for qualified Vietnamese legal/compliance review."
    );
  } else if (!basisRecognized) {
    lines.push(
      "",
      `> **[FAIL-CLOSED] Unrecognized or Missing \`impact_basis\` (\`${basis}\`):** Do NOT rely on \`impact_level\` (\`${result.impact_level}\`) without verifying statutory diffs (\`diff_summary.changed=${String(result.diff_summary.changed)}\`) and escalating for qualified Vietnamese legal/compliance review.`
    );
  }

  lines.push("", "## Operative Amending Acts");
  if (operativeActs.length === 0) {
    lines.push("- None reported.");
  } else {
    for (const act of operativeActs) {
      const affected = act.affected_node_uris?.length
        ? ` | affected: ${act.affected_node_uris.join(", ")}`
        : "";
      lines.push(
        `- **${act.doc_number ?? act.doc_uri}** (\`${act.doc_uri}\`, relation: \`${act.relation_type}\`, effective: \`${act.effective_date ?? "unknown"}\`)${affected}`
      );
    }
  }

  lines.push("", "## Consolidated Reference Text (VBHN — Non-Operative Reference Only)");
  if (consolidatedRefs.length === 0) {
    lines.push("- None.");
  } else {
    for (const ref of consolidatedRefs) {
      const isVbhn = isConsolidatedLegalDocRef(ref.doc_uri, ref.doc_number);
      lines.push(
        `- **${ref.doc_number ?? ref.doc_uri}** (\`${ref.doc_uri ?? "n/a"}\`, effective: \`${ref.effective_date ?? "unknown"}\`, isConsolidatedLegalDocRef=\`${String(isVbhn)}\`) — administrative consolidation reference only; NEVER cite as an operative amending act.`
      );
    }
  }

  lines.push("", "## Compliance Obligation Deltas");
  lines.push(
    `- Added: ${result.added_obligations.length} | Modified: ${result.modified_obligations.length} | Removed: ${result.removed_obligations.length}`
  );
  for (const obl of result.added_obligations) {
    lines.push(
      `  - [ADDED] \`${obl.rule_code}\` (${obl.domain}, status: \`${obl.status}\`, due: \`${obl.due_date ?? "n/a"}\`): ${obl.title}`
    );
  }
  for (const delta of result.modified_obligations) {
    lines.push(
      `  - [MODIFIED] \`${delta.rule_code}\` (changed fields: ${delta.changed_fields.join(", ")})`
    );
  }
  for (const obl of result.removed_obligations) {
    lines.push(`  - [REMOVED] \`${obl.rule_code}\` (${obl.domain}): ${obl.title}`);
  }

  if (result.action_items.length > 0) {
    lines.push("", "## Action Items");
    for (const item of result.action_items) {
      lines.push(`- ${item}`);
    }
  }

  if (result.transition_notes.length > 0) {
    lines.push("", "## Transition Notes");
    for (const note of result.transition_notes) {
      lines.push(`- ${note}`);
    }
  }

  lines.push("", "## Immutable Provenance");
  lines.push(
    `- \`version_a_id\`: \`${result.diff_summary.version_a_id ?? "null"}\``
  );
  lines.push(
    `- \`version_b_id\`: \`${result.diff_summary.version_b_id ?? "null"}\``
  );
  lines.push(
    `- \`source_version_ids\`: ${result.source_version_ids.map((id) => `\`${id}\``).join(", ") || "none"}`
  );
  lines.push(
    `- Diff hunks: changed=\`${String(result.diff_summary.changed)}\` (+${result.diff_summary.added_hunks} / -${result.diff_summary.deleted_hunks} / ~${result.diff_summary.replaced_hunks})`
  );

  if (result.warnings.length > 0) {
    lines.push("", "## Warnings");
    for (const warning of result.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines.join("\n");
}

function startMockImpactServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      try {
        if (req.method === "POST" && req.url === "/v1/law/compliance/impact") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
            node_uri?: string;
            doc_uri?: string;
            date_a?: string;
            date_b?: string;
          };
          const payload = buildMockImpactResponse(
            body.node_uri ?? body.doc_uri ?? "vn/nd/2020/123-nd-cp/art-10/cl-2",
            body.date_a ?? "2025-01-01",
            body.date_b ?? "2026-07-01"
          );
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
          return;
        }
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: `Unhandled mock route: ${req.method} ${req.url}` },
          })
        );
      } catch (err: unknown) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : String(err),
            },
          })
        );
      }
    });
    server.on("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rejectServer(new Error("Failed to bind mock loopback server"));
        return;
      }
      resolveServer({
        baseUrl: `http://127.0.0.1:${addr.port}/v1/law`,
        close: () =>
          new Promise((done) => {
            server.closeIdleConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

export async function runRegulatoryImpactReport(options: {
  mock?: boolean;
  json?: boolean;
  nodeUri?: string;
  dateA?: string;
  dateB?: string;
}): Promise<AssessRegulatoryImpactResponse> {
  const useMock = options.mock ?? false;
  const nodeUri =
    options.nodeUri ?? process.env.DOS_NODE_URI ?? "vn/nd/2020/123-nd-cp/art-10/cl-2";
  const dateA = options.dateA ?? process.env.DOS_DATE_A ?? "2025-01-01";
  const dateB = options.dateB ?? process.env.DOS_DATE_B ?? "2026-07-01";

  let mockServer: { baseUrl: string; close: () => Promise<void> } | null = null;
  try {
    let apiKey: string;
    let baseUrl: string;

    if (useMock) {
      mockServer = await startMockImpactServer();
      apiKey = MOCK_DEMO_API_KEY;
      baseUrl = mockServer.baseUrl;
    } else {
      const envKey = process.env.DOS_API_KEY;
      if (!envKey) {
        throw new Error(
          "Set DOS_API_KEY (dos_sk_...) for live mode, or pass --mock for offline loopback mode."
        );
      }
      apiKey = envKey;
      baseUrl = process.env.DOS_LAW_BASE_URL ?? DEFAULT_DOS_LAW_BASE_URL;
    }

    const client = new DosLawClient({ apiKey, baseUrl });
    const result = await client.assessRegulatoryImpact({
      node_uri: nodeUri,
      date_a: dateA,
      date_b: dateB,
      entity_profile: {
        entity_type: "sme",
        tax_method: "deduction",
      },
      domains: ["tax", "e-invoices"],
    });

    if (options.json) {
      const separated = separateOperativeFromConsolidated(result);
      console.log(
        JSON.stringify(
          {
            mode: useMock ? "mock" : "live",
            target_uri: result.target_uri,
            date_a: result.date_a,
            date_b: result.date_b,
            impact_basis: result.impact_basis ?? null,
            impact_level: result.impact_level,
            human_review_required: result.human_review_required,
            operative_amending_acts: separated.operativeActs,
            consolidated_references: separated.consolidatedRefs,
            added_obligations_count: result.added_obligations.length,
            modified_obligations_count: result.modified_obligations.length,
            removed_obligations_count: result.removed_obligations.length,
            source_version_ids: result.source_version_ids,
          },
          null,
          2
        )
      );
    } else {
      console.log(formatRegulatoryImpactMarkdown(result));
    }

    return result;
  } finally {
    if (mockServer) {
      await mockServer.close();
    }
  }
}

function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(resolve(process.argv[1])) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  const args = new Set(process.argv.slice(2));
  const useMock = args.has("--mock") || process.env.DOS_MOCK === "1";
  const outputJson = args.has("--json");

  runRegulatoryImpactReport({ mock: useMock, json: outputJson }).catch((err: unknown) => {
    if (err instanceof DosLawApiError) {
      console.error(
        `DOS Legal API error [${err.status} ${err.code}] (request_id=${err.requestId ?? "n/a"}): ${err.message}`
      );
      process.exit(1);
    }
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
