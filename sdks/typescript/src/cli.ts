#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Readable } from "node:stream";
import {
  AUDIT_CITATIONS_HELP_TEXT,
  getAuditBooleanFlags,
  runAuditCitationsCommand,
} from "./citation-audit.js";
import {
  runCatalogCommand,
  runSearchCommand,
  type ParsedCliArgs,
} from "./cli-query.js";
import {
  HS_HELP_TEXT,
  getHsBooleanFlags,
  runHsCommand,
} from "./cli-hs.js";
import {
  PROCEDURES_HELP_TEXT,
  getProceduresBooleanFlags,
  runProceduresCommand,
} from "./cli-procedures.js";
import {
  PRECEDENTS_HELP_TEXT,
  TEMPLATES_HELP_TEXT,
  runPrecedentsCommand,
  runTemplatesCommand,
} from "./cli-templates.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import {
  getConnectorTemplate,
  isInitClient,
  mergeConnectorJson,
  SUPPORTED_INIT_CLIENTS,
} from "./connector-templates.js";
import { runDoctor } from "./doctor.js";
import { DosLawMcpClient } from "./mcp.js";
import {
  DEFAULT_API_KEY_ENV,
  DEFAULT_MCP_ENDPOINT,
  isAllowedEndpointUrl,
  redactSecrets,
  runMcpProxy,
} from "./mcp-proxy.js";
import {
  getMcpTestBooleanFlags,
  MCP_TEST_HELP_TEXT,
  runMcpTestCommand,
} from "./mcp-test.js";

export { isAllowedEndpointUrl };
import { parseCanonicalUri } from "./uri.js";
import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  signWebhookPayload,
  verifyWebhookSignature,
} from "./webhooks.js";

export interface CliIo {
  env: Record<string, string | undefined>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  stdin?: Readable;
  fetch?: typeof globalThis.fetch;
  nowSeconds?: () => number;
}

const HELP_TEXT = `dos-law-check — Thin developer CLI for api.dos.ai/v1/law (MCP 2025-03-26, Canonical URIs & HMAC Webhooks)

Usage:
  dos-law-check doctor [--base-url https://api.dos.ai/v1/law] [--mcp-endpoint https://api.dos.ai/mcp/law] [--portal-url https://beta.luat.app] [--check-portal] [--api-key-env DOS_API_KEY] [--secret-env DOS_LEGAL_WEBHOOK_SECRET] [--query "hóa đơn điện tử"]
  dos-law-check init --list [--format <text|json>]
  dos-law-check init <client> [--format <raw|text|json|toml|yaml>] [--write <path>] [--dry-run] [--force]
  dos-law-check audit-citations <file|-> [--offline | --extract-only] [--as-of <YYYY-MM-DD>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json] [--fail-on-invalid]
  dos-law-check catalog [query] [--q <text> | --query <text>] [--domain <key>] [--doc-type <type>] [--scope <central|provincial|all>] [--province <slug|name>] [--as-of <YYYY-MM-DD>] [--status <status>] [--issuer <text>] [--year <YYYY>] [--sort <sort>] [--page <n>] [--limit <n>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check search <query> [--query <text>] [--as-of <YYYY-MM-DD>] [--domain <key>] [--doc-type <type>] [--status <status>] [--issuer <text>] [--year <YYYY>] [--search-in <all|number|title|content>] [--scope <central|provincial|all>] [--province <slug|name>] [--min-tier <bronze|silver|gold>] [--limit <n>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check templates [query] [--query <text>] [--id <proc:...|app:...|curated:...>] [--docx <curated:slug> [--out <path>] [--force]] [--source-type <all|curated_contract|procedure|appendix>] [--status <all|valid|amended|expired>] [--domain <text>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--validate-id <id>] [--check-url <url>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check precedents [query] [--query <text>] [--slug <slug>] [--domain <domain>] [--status <active|superseded|revoked>] [--year <YYYY>] [--doc-uri <uri>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--validate-slug <slug>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs --normalize <raw_code> [--json]
  dos-law-check hs search [query] [--chapter <01-97>] [--level <2|4|6|8>] [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs detail <code> [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs calc <code> --cif <amount> [--currency <VND|USD>] [--exchange-rate <vnd>] [--regime <MFN|EVFTA|...>] [--vat <pct>] [--sct <pct>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check procedures --validate-code <code_or_slug> [--json]
  dos-law-check procedures search [query] [--level <ministry|province|ward>] [--agency-code <code>] [--category <text>] [--full-process] [--page <n>] [--page-size <1..50>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check procedures detail <code_or_slug> [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check rest-check [--base-url https://api.dos.ai/v1/law] [--api-key-env DOS_API_KEY] [--query "hóa đơn điện tử"]
  dos-law-check mcp-check [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY]
  dos-law-check mcp-test [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY] [--tool <name>] [--args <json>] [--all] [--mock] [--json] [--timeout-ms 15000]
  dos-law-check mcp-proxy [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY]
  dos-law-check uri-check <canonical-uri>
  dos-law-check webhook-sign --file <path> [--secret-env DOS_LEGAL_WEBHOOK_SECRET] [--timestamp <sec>] [--delivery-id <uuid>]
  dos-law-check webhook-verify --file <path> --timestamp <sec> --delivery-id <uuid> --signature <v1=...> [--secret-env DOS_LEGAL_WEBHOOK_SECRET] [--tolerance 300]
  dos-law-check webhook-send --url <https://...|http://127.0.0.1:...> [--file <path>] [--secret-env DOS_LEGAL_WEBHOOK_SECRET]
  dos-law-check --help

Init clients:
  ${SUPPORTED_INIT_CLIENTS.join(", ")}

Security:
  API keys and webhook signing secrets are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`;

function parseFlags(
  args: string[],
  booleanFlags: ReadonlySet<string> = new Set()
): ParsedCliArgs {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  const flagValues: Record<string, string[]> = {};
  const missingValueFlags = new Set<string>();
  const pushFlag = (key: string, value: string): void => {
    flags[key] = value;
    const list = flagValues[key] ?? [];
    list.push(value);
    flagValues[key] = list;
  };
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        pushFlag(token.slice(2, eqIdx), token.slice(eqIdx + 1));
      } else {
        const key = token.slice(2);
        if (booleanFlags.has(key)) {
          pushFlag(key, "true");
        } else {
          const next = args[i + 1];
          if (next === undefined || next.startsWith("--")) {
            pushFlag(key, "true");
            missingValueFlags.add(key);
          } else {
            pushFlag(key, next);
            i++;
          }
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags, flagValues, missingValueFlags };
}

function parseNonNegativeInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  if (
    argv[0] === "audit-citations" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(AUDIT_CITATIONS_HELP_TEXT);
    return 0;
  }
  if (
    argv[0] === "mcp-test" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(MCP_TEST_HELP_TEXT);
    return 0;
  }
  if (
    argv[0] === "templates" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(TEMPLATES_HELP_TEXT);
    return 0;
  }
  if (
    argv[0] === "precedents" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(PRECEDENTS_HELP_TEXT);
    return 0;
  }
  if (
    argv[0] === "hs" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(HS_HELP_TEXT);
    return 0;
  }
  if (
    argv[0] === "procedures" &&
    (argv.includes("--help") || argv.includes("-h"))
  ) {
    io.stdout(PROCEDURES_HELP_TEXT);
    return 0;
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    io.stdout(HELP_TEXT);
    return 0;
  }

  const [command, ...rest] = argv;
  const booleanFlags =
    command === "init"
      ? new Set(["force", "list", "dry-run"])
      : command === "doctor"
        ? new Set(["check-portal"])
        : command === "templates"
          ? new Set(["json", "force"])
          : command === "catalog" ||
              command === "search" ||
              command === "precedents"
            ? new Set(["json"])
          : command === "audit-citations"
            ? getAuditBooleanFlags()
            : command === "mcp-test"
              ? getMcpTestBooleanFlags()
              : command === "hs"
                ? getHsBooleanFlags()
                : command === "procedures"
                  ? getProceduresBooleanFlags()
                  : undefined;
  const parsedArgs = parseFlags(rest, booleanFlags);
  const { positional, flags, missingValueFlags } = parsedArgs;

  if (command === "audit-citations") {
    return runAuditCitationsCommand(parsedArgs, io);
  }

  if (command === "mcp-test") {
    return runMcpTestCommand(parsedArgs, io);
  }

  if (command === "catalog") {
    return runCatalogCommand(parsedArgs, io);
  }

  if (command === "search") {
    return runSearchCommand(parsedArgs, io);
  }

  if (command === "templates") {
    return runTemplatesCommand(parsedArgs, io);
  }

  if (command === "precedents") {
    return runPrecedentsCommand(parsedArgs, io);
  }

  if (command === "hs") {
    return runHsCommand(parsedArgs, io);
  }

  if (command === "procedures") {
    return runProceduresCommand(parsedArgs, io);
  }

  if (command === "doctor") {
    const allowedFlags = new Set([
      "base-url",
      "mcp-endpoint",
      "portal-url",
      "check-portal",
      "api-key-env",
      "secret-env",
      "query",
    ]);
    for (const key of Object.keys(flags)) {
      if (!allowedFlags.has(key)) {
        io.stderr(`Error: unknown option --${key} for doctor.`);
        return 1;
      }
    }
    if (positional.length > 0) {
      io.stderr(`Error: unexpected argument "${positional[0]}" for doctor.`);
      return 1;
    }
    for (const missing of missingValueFlags) {
      io.stderr(`Error: --${missing} requires a value.`);
      return 1;
    }
    const rawCheckPortal = flags["check-portal"];
    if (
      rawCheckPortal !== undefined &&
      rawCheckPortal !== "true" &&
      rawCheckPortal !== "false"
    ) {
      io.stderr(
        `Error: --check-portal does not accept a value ("${rawCheckPortal}").`
      );
      return 1;
    }
    return runDoctor(
      {
        ...(flags["base-url"] !== undefined ? { baseUrl: flags["base-url"] } : {}),
        ...(flags["mcp-endpoint"] !== undefined
          ? { mcpEndpoint: flags["mcp-endpoint"] }
          : {}),
        ...(flags["portal-url"] !== undefined ? { portalUrl: flags["portal-url"] } : {}),
        ...(rawCheckPortal === "true" ? { checkPortal: true } : {}),
        ...(flags["api-key-env"] !== undefined ? { apiKeyEnv: flags["api-key-env"] } : {}),
        ...(flags["secret-env"] !== undefined ? { secretEnv: flags["secret-env"] } : {}),
        ...(flags["query"] !== undefined ? { query: flags["query"] } : {}),
      },
      io
    );
  }

  if (command === "init") {
    const initEnvSecrets = [
      io.env["DOS_API_KEY"],
      io.env["DOS_LEGAL_WEBHOOK_SECRET"],
    ]
      .flatMap((v) => (v ? [v, v.trim()] : []))
      .filter((v, idx, arr) => v.length >= 6 && arr.indexOf(v) === idx)
      .sort((a, b) => b.length - a.length);

    const redactInitText = (text: string): string => {
      let out = text;
      for (const secret of initEnvSecrets) {
        out = out.split(secret).join("[REDACTED]");
      }
      out = out.replace(/dos_sk_[A-Za-z0-9_-]{8,}/g, "dos_sk_[REDACTED]");
      out = out.replace(/whsec_[A-Za-z0-9_-]{8,}/g, "whsec_[REDACTED]");
      out = out.replace(/Bearer\s+(?!\$\{|\{)[^\s"',;\\]+/gi, "Bearer [REDACTED]");
      return out;
    };

    const redactInitValue = (value: unknown): unknown => {
      if (typeof value === "string") {
        return redactInitText(value);
      }
      if (Array.isArray(value)) {
        return value.map((item) => redactInitValue(item));
      }
      if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          result[k] = redactInitValue(v);
        }
        return result;
      }
      return value;
    };

    const emitInitJson = (payload: Record<string, unknown>): void => {
      io.stdout(JSON.stringify(redactInitValue(payload), null, 2));
    };

    const emitInitErr = (line: string): void => {
      io.stderr(redactInitText(line));
    };

    const allowedInitFlags = new Set(["write", "force", "list", "dry-run", "format"]);
    for (const key of Object.keys(flags)) {
      if (!allowedInitFlags.has(key)) {
        emitInitErr(`Error: unknown option --${key} for init.`);
        return 1;
      }
    }
    for (const boolKey of ["force", "list", "dry-run"] as const) {
      const rawVal = flags[boolKey];
      if (rawVal !== undefined && rawVal !== "true" && rawVal !== "false") {
        emitInitErr(`Error: --${boolKey} does not accept a value ("${rawVal}").`);
        return 1;
      }
    }
    const force = flags["force"] === "true";
    const listMode = flags["list"] === "true";
    const dryRun = flags["dry-run"] === "true";

    if (missingValueFlags.has("format")) {
      emitInitErr("Error: init --format requires a value.");
      return 1;
    }
    const formatFlag = flags["format"];
    if (formatFlag !== undefined && formatFlag.trim().length === 0) {
      emitInitErr("Error: init --format requires a non-empty value.");
      return 1;
    }

    if (listMode) {
      if (positional.length > 0) {
        emitInitErr(`Error: --list cannot be combined with a <client> argument ("${positional[0]}").`);
        return 1;
      }
      if (flags["write"] !== undefined || force || dryRun) {
        emitInitErr("Error: --list cannot be combined with --write, --dry-run, or --force.");
        return 1;
      }
      const listFmt = formatFlag ?? "text";
      if (listFmt !== "text" && listFmt !== "json") {
        emitInitErr(`Error: --format for --list must be "text" or "json" (got "${listFmt}").`);
        return 1;
      }
      const entries = SUPPORTED_INIT_CLIENTS.map((c) => {
        const tmpl = getConnectorTemplate(c);
        return {
          client: tmpl.client,
          label: tmpl.label,
          format: tmpl.format,
          config_file: tmpl.configFileName,
          default_path: tmpl.defaultPath,
          supports_merge: tmpl.format === "json" && tmpl.mergeKind !== "none",
        };
      });
      if (listFmt === "json") {
        emitInitJson({
          ok: true,
          count: entries.length,
          clients: entries,
        });
      } else {
        io.stdout(
          entries
            .map((e) => `${e.client} (${e.format}) -> ${e.default_path}`)
            .join("\n")
        );
      }
      return 0;
    }

    const client = positional[0];
    if (!client) {
      emitInitErr(
        `Error: init requires a <client> argument (${SUPPORTED_INIT_CLIENTS.join(", ")}) or --list.`
      );
      return 1;
    }
    if (positional.length > 1) {
      emitInitErr(
        `Error: unexpected argument "${positional[1]}". Use --write <path> to write to a file.`
      );
      return 1;
    }
    if (!isInitClient(client)) {
      emitInitErr(
        `Error: unknown client "${client}". Supported clients: ${SUPPORTED_INIT_CLIENTS.join(", ")}.`
      );
      return 1;
    }

    const template = getConnectorTemplate(client);
    const hasWrite = flags["write"] !== undefined;

    if (formatFlag !== undefined) {
      const allowedFormats = new Set(["raw", "text", "json", "toml", "yaml"]);
      if (!allowedFormats.has(formatFlag)) {
        emitInitErr(
          `Error: unsupported --format "${formatFlag}". Supported values: raw, text, json, toml, yaml.`
        );
        return 1;
      }
      if (
        (formatFlag === "toml" || formatFlag === "yaml") &&
        formatFlag !== template.format
      ) {
        emitInitErr(
          `Error: client "${client}" uses format "${template.format}" (not "${formatFlag}"). Use --format raw or --format json.`
        );
        return 1;
      }
    }

    if (!hasWrite) {
      if (dryRun) {
        emitInitJson({
          ok: true,
          dry_run: true,
          client,
          format: template.format,
          action: "preview",
          path: template.defaultPath,
          content: template.content,
        });
        return 0;
      }
      if (formatFlag === "json") {
        emitInitJson({
          ok: true,
          client,
          label: template.label,
          format: template.format,
          config_file: template.configFileName,
          default_path: template.defaultPath,
          supports_merge: template.format === "json" && template.mergeKind !== "none",
          content: template.content,
        });
        return 0;
      }
      const output = template.content.endsWith("\n")
        ? template.content.slice(0, -1)
        : template.content;
      io.stdout(output);
      return 0;
    }

    const targetPath = flags["write"]!;
    if (missingValueFlags.has("write") || targetPath.trim().length === 0) {
      emitInitErr("Error: init --write requires a non-empty file path.");
      return 1;
    }

    const isNonMergeable = template.format !== "json" || template.mergeKind === "none";

    try {
      const alreadyExists = existsSync(targetPath);
      if (alreadyExists) {
        if (statSync(targetPath).isDirectory()) {
          emitInitErr(`Error: target path is a directory: ${targetPath}.`);
          return 1;
        }
        if (!force) {
          if (template.format === "toml") {
            emitInitErr(
              `Error: target file already exists: ${targetPath}. TOML config cannot be merged automatically; re-run with --force to overwrite.`
            );
          } else if (template.format === "yaml") {
            emitInitErr(
              `Error: target file already exists: ${targetPath}. YAML config cannot be merged automatically; re-run with --force to overwrite.`
            );
          } else {
            emitInitErr(
              `Error: target file already exists: ${targetPath}. Re-run with --force to merge the "dos-law" entry without removing existing servers.`
            );
          }
          return 1;
        }
        if (isNonMergeable) {
          if (dryRun) {
            emitInitJson({
              ok: true,
              dry_run: true,
              client,
              format: template.format,
              action: "would_overwrite",
              path: targetPath,
              content: template.content,
            });
            return 0;
          }
          writeFileSync(targetPath, template.content, "utf8");
          emitInitJson({
            ok: true,
            client,
            format: template.format,
            action: "overwritten",
            path: targetPath,
          });
          return 0;
        }
        const existingRaw = readFileSync(targetPath, "utf8");
        const merged = mergeConnectorJson(client, existingRaw);
        if (dryRun) {
          emitInitJson({
            ok: true,
            dry_run: true,
            client,
            format: template.format,
            action: "would_merge",
            path: targetPath,
            content: merged,
          });
          return 0;
        }
        writeFileSync(targetPath, merged, "utf8");
        emitInitJson({
          ok: true,
          client,
          format: template.format,
          action: "merged",
          path: targetPath,
        });
        return 0;
      }

      if (dryRun) {
        emitInitJson({
          ok: true,
          dry_run: true,
          client,
          format: template.format,
          action: "would_create",
          path: targetPath,
          content: template.content,
        });
        return 0;
      }

      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, template.content, "utf8");
      emitInitJson({
        ok: true,
        client,
        format: template.format,
        action: "created",
        path: targetPath,
      });
      return 0;
    } catch (err) {
      emitInitErr(
        `init failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "uri-check") {
    const uri = positional[0];
    if (!uri) {
      io.stderr("Error: uri-check requires a Canonical URI argument.");
      return 1;
    }
    const parsed = parseCanonicalUri(uri);
    if (!parsed) {
      io.stdout(JSON.stringify({ valid: false, raw: uri }, null, 2));
      return 1;
    }
    io.stdout(JSON.stringify({ valid: true, ...parsed }, null, 2));
    return 0;
  }

  if (command === "rest-check") {
    const rawBaseUrl = flags["base-url"] ?? DEFAULT_BASE_URL;
    if (!isAllowedEndpointUrl(rawBaseUrl)) {
      io.stderr(
        "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    const baseUrl = rawBaseUrl.replace(/\/+$/, "");
    const apiKeyEnv = flags["api-key-env"] ?? "DOS_API_KEY";
    const apiKey = io.env[apiKeyEnv];
    const query = flags["query"] ?? "hóa đơn điện tử";
    const fetchImpl = io.fetch ?? globalThis.fetch;

    let openApiSummary: {
      openapi?: string;
      title?: string;
      version?: string;
      pathCount: number;
    };
    try {
      const specResponse = await fetchImpl(`${baseUrl}/openapi.json`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!specResponse.ok) {
        io.stderr(
          `REST check failed: GET /openapi.json returned HTTP ${specResponse.status}.`
        );
        return 1;
      }
      const spec = (await specResponse.json()) as Record<string, unknown>;
      const info =
        spec["info"] && typeof spec["info"] === "object"
          ? (spec["info"] as Record<string, unknown>)
          : undefined;
      const paths =
        spec["paths"] && typeof spec["paths"] === "object"
          ? (spec["paths"] as Record<string, unknown>)
          : {};
      openApiSummary = {
        ...(typeof spec["openapi"] === "string" ? { openapi: spec["openapi"] } : {}),
        ...(typeof info?.["title"] === "string" ? { title: info["title"] } : {}),
        ...(typeof info?.["version"] === "string" ? { version: info["version"] } : {}),
        pathCount: Object.keys(paths).length,
      };
    } catch (err) {
      io.stderr(
        `REST check failed while fetching /openapi.json: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return 1;
    }

    if (!apiKey) {
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            baseUrl,
            openapi: openApiSummary,
            authenticatedSearch: `skipped (${apiKeyEnv} not set)`,
          },
          null,
          2
        )
      );
      return 0;
    }

    try {
      const client = new DosLawClient({
        apiKey,
        baseUrl,
        ...(io.fetch ? { fetch: io.fetch } : {}),
      });
      const pack = await client.searchLaws({ query, limit: 1 });
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            baseUrl,
            openapi: openApiSummary,
            authenticatedSearch: {
              ok: true,
              query,
              answerMode: pack.answer_mode,
              confidence: pack.confidence,
              evidenceCount: Array.isArray(pack.evidence) ? pack.evidence.length : 0,
            },
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      if (err instanceof DosLawApiError) {
        io.stdout(
          JSON.stringify(
            {
              ok: false,
              baseUrl,
              openapi: openApiSummary,
              authenticatedSearch: {
                ok: false,
                status: err.status,
                ...(err.code ? { code: err.code } : {}),
                ...(err.errorType ? { errorType: err.errorType } : {}),
                ...(err.retryAfterSeconds !== undefined
                  ? { retryAfterSeconds: err.retryAfterSeconds }
                  : {}),
                ...(err.requestId ? { requestId: err.requestId } : {}),
                message: err.message,
              },
            },
            null,
            2
          )
        );
        return 1;
      }
      io.stderr(
        `REST search check failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "mcp-check") {
    const apiKeyEnv = flags["api-key-env"] ?? "DOS_API_KEY";
    const apiKey = io.env[apiKeyEnv];
    if (!apiKey) {
      io.stderr(`Error: environment variable ${apiKeyEnv} is not set.`);
      return 1;
    }
    const endpoint = flags["endpoint"] ?? DEFAULT_MCP_ENDPOINT;
    if (!isAllowedEndpointUrl(endpoint)) {
      io.stderr(
        "Error: --endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    try {
      const client = new DosLawMcpClient({
        apiKey,
        endpoint,
        ...(io.fetch ? { fetch: io.fetch } : {}),
      });
      const init = await client.initialize();
      await client.ping();
      const listed = await client.listTools();
      const toolNames = listed.tools.map((t) => String(t["name"] ?? ""));
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            endpoint,
            protocolVersion: init["protocolVersion"],
            serverInfo: init["serverInfo"],
            toolCount: toolNames.length,
            tools: toolNames,
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      io.stderr(
        `MCP check failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "mcp-proxy") {
    for (const key of Object.keys(flags)) {
      if (key !== "endpoint" && key !== "api-key-env") {
        io.stderr(`Error: unknown option --${key} for mcp-proxy.`);
        return 1;
      }
    }
    if (positional.length > 0) {
      io.stderr(`Error: unexpected argument "${positional[0]}" for mcp-proxy.`);
      return 1;
    }
    if (
      missingValueFlags.has("api-key-env") ||
      (flags["api-key-env"] !== undefined &&
        flags["api-key-env"].trim().length === 0)
    ) {
      io.stderr(
        "Error: --api-key-env requires a non-empty environment variable name."
      );
      return 1;
    }
    if (missingValueFlags.has("endpoint")) {
      io.stderr("Error: --endpoint requires a URL.");
      return 1;
    }
    const apiKeyEnv = flags["api-key-env"] ?? DEFAULT_API_KEY_ENV;
    const apiKey = io.env[apiKeyEnv];
    if (!apiKey) {
      io.stderr(`Error: environment variable ${apiKeyEnv} is not set.`);
      return 1;
    }
    const endpoint = flags["endpoint"] ?? DEFAULT_MCP_ENDPOINT;
    if (!isAllowedEndpointUrl(endpoint)) {
      io.stderr(
        "Error: --endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    try {
      await runMcpProxy({
        apiKey,
        endpoint,
        input: io.stdin,
        stdout: io.stdout,
        stderr: io.stderr,
        fetch: io.fetch,
      });
      return 0;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      io.stderr(`MCP proxy failed: ${redactSecrets(msg, apiKey)}`);
      return 1;
    }
  }

  if (command === "webhook-sign") {
    const filePath = flags["file"];
    if (!filePath) {
      io.stderr("Error: webhook-sign requires --file <path>.");
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    try {
      const rawBody = readFileSync(filePath);
      let timestampSec: number | undefined;
      if (flags["timestamp"] !== undefined) {
        const parsedTs = parseNonNegativeInt(flags["timestamp"]);
        if (parsedTs === null) {
          io.stderr("Error: --timestamp must be a non-negative integer.");
          return 1;
        }
        timestampSec = parsedTs;
      } else if (io.nowSeconds) {
        timestampSec = io.nowSeconds();
      }
      const signed = signWebhookPayload({
        secret,
        rawBody,
        ...(timestampSec !== undefined ? { timestampSec } : {}),
        ...(flags["delivery-id"] ? { deliveryId: flags["delivery-id"] } : {}),
      });
      io.stdout(
        JSON.stringify(
          {
            timestampSec: signed.timestampSec,
            deliveryId: signed.deliveryId,
            headers: signed.headers,
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      io.stderr(
        `webhook-sign failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "webhook-verify") {
    const filePath = flags["file"];
    const timestamp = flags["timestamp"];
    const deliveryId = flags["delivery-id"];
    const signature = flags["signature"];
    if (!filePath || !timestamp || !deliveryId || !signature) {
      io.stderr(
        "Error: webhook-verify requires --file, --timestamp, --delivery-id, and --signature."
      );
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    let toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
    if (flags["tolerance"] !== undefined) {
      const parsedTolerance = parseNonNegativeInt(flags["tolerance"]);
      if (parsedTolerance === null) {
        io.stderr("Error: --tolerance must be a non-negative integer.");
        return 1;
      }
      toleranceSeconds = parsedTolerance;
    }

    try {
      const rawBody = readFileSync(filePath);
      const result = verifyWebhookSignature({
        secret,
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": timestamp,
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signature,
        },
        toleranceSeconds,
        ...(io.nowSeconds ? { nowSeconds: io.nowSeconds() } : {}),
      });
      io.stdout(JSON.stringify(result, null, 2));
      return result.valid ? 0 : 1;
    } catch (err) {
      io.stderr(
        `webhook-verify failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "webhook-send") {
    const url = flags["url"];
    if (!url) {
      io.stderr("Error: webhook-send requires --url <target-url>.");
      return 1;
    }
    if (!isAllowedEndpointUrl(url)) {
      io.stderr(
        "Error: --url must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    const fetchImpl = io.fetch ?? globalThis.fetch;
    try {
      const timestampSec = io.nowSeconds
        ? io.nowSeconds()
        : Math.floor(Date.now() / 1000);
      const deliveryId = flags["delivery-id"] ?? randomUUID();
      const rawBody = flags["file"]
        ? readFileSync(flags["file"])
        : Buffer.from(
            JSON.stringify({
              event_type: "legal.obligation.impacted",
              delivery_id: deliveryId,
              occurred_at: new Date(timestampSec * 1000).toISOString(),
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/ND-CP",
              domains: ["tax", "e-invoices"],
              effective_from: "2026-07-01",
              affected_entity_profiles: ["sme"],
              gold_verified: true,
            }),
            "utf8"
          );
      const signed = signWebhookPayload({
        secret,
        rawBody,
        timestampSec,
        deliveryId,
      });
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
        },
        body: new Uint8Array(rawBody),
        signal: AbortSignal.timeout(15_000),
      });
      const responseText = await response.text();
      io.stdout(
        JSON.stringify(
          {
            ok: response.ok,
            status: response.status,
            deliveryId: signed.deliveryId,
            body: responseText,
          },
          null,
          2
        )
      );
      return response.ok ? 0 : 1;
    } catch (err) {
      io.stderr(
        `webhook-send failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  io.stderr(`Unknown command: ${command}\n\n${HELP_TEXT}`);
  return 1;
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(resolve(entry))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runCli(process.argv.slice(2), {
    env: process.env,
    stdin: process.stdin,
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  }).then((code) => {
    process.exit(code);
  });
}
