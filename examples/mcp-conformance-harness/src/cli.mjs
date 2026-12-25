#!/usr/bin/env node
/**
 * CLI entrypoint for DOS Legal Core 22-Tool MCP 2025-03-26 Conformance & Agent Guardrail Harness.
 *
 * Examples:
 *   node src/cli.mjs --offline
 *   node src/cli.mjs --offline --transport sse --format junit --out conformance-junit.xml
 *   DOS_API_KEY="dos_sk_..." node src/cli.mjs --endpoint https://api.dos.ai/mcp/law --format markdown
 *
 * Exit codes:
 *   0 — All conformance checks passed
 *   1 — Usage, configuration, or runtime error
 *   2 — One or more conformance checks failed
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runConformanceSuite } from "./harness.mjs";
import { startMockMcpServer } from "./mock-mcp-server.mjs";
import { formatReport } from "./reporters.mjs";
import {
  DEFAULT_MCP_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  HARNESS_VERSION,
  formatVietnamIsoDate,
  redactSecrets,
  resolveSafeWorkspacePath,
  validateIsoDate,
} from "./security.mjs";

const VALID_FORMATS = new Set(["markdown", "json", "junit"]);
const VALID_TRANSPORTS = new Set(["json", "sse", "auto"]);

export const HELP_TEXT = `DOS.AI Vietnamese Law — 22-Tool MCP 2025-03-26 Conformance & Agent Guardrail Harness v${HARNESS_VERSION}

Usage:
  dos-mcp-conformance [options]

Options:
  --offline                        Run against built-in ephemeral loopback mock MCP server (zero network)
  --endpoint <url>                 Target Streamable HTTP MCP endpoint (default: https://api.dos.ai/mcp/law)
  --allow-loopback                 Allow loopback http://127.0.0.1 / localhost / [::1] with --endpoint
  --allow-host <host>              Allowlist a custom public HTTPS MCP proxy host (repeatable)
  --transport <json|sse|auto>      Mock server response transport when using --offline (default: json)
  --format <markdown|json|junit>   Report output format (default: markdown)
  --out <path>                     Write report to file strictly inside --workspace (no symlinks/traversal)
  --workspace <dir>                Workspace root for --out path validation (default: current directory)
  --as-of <YYYY-MM-DD>             Point-in-time ISO legal date (default: today in Asia/Ho_Chi_Minh)
  --manifest <path>                Custom path to mcp/tools.json (defaults to repo mcp/tools.json or built-in)
  --timeout-ms <ms>                Per-request timeout in ms (500..60000, default: ${DEFAULT_TIMEOUT_MS})
  --probe-server-security-rejections Opt in to live negative subscribe_changes probes on non-loopback endpoints
  --skip-server-security-probes    Skip live negative tools/call probes (schema + client guardrails still run)
  -v, --version                    Print harness version
  -h, --help                       Show this help text

Environment Variables:
  DOS_MCP_ENDPOINT                 Default MCP endpoint URL when --endpoint is omitted
  DOS_API_KEY                      Optional Bearer API key for live MCP endpoint checks
  DOS_CONFORMANCE_AS_OF            Default ISO date when --as-of is omitted
`;

/**
 * Parses CLI arguments into validated options.
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 */
export function parseCliArgs(argv, env = process.env) {
  const opts = {
    help: false,
    version: false,
    offline: false,
    endpoint: env.DOS_MCP_ENDPOINT?.trim() || DEFAULT_MCP_ENDPOINT,
    allowLoopback: false,
    allowCustomHttpsHosts: [],
    transport: "json",
    format: "markdown",
    out: null,
    workspace: process.cwd(),
    asOfDate: env.DOS_CONFORMANCE_AS_OF?.trim() || formatVietnamIsoDate(),
    manifestPath: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    probeServerSecurityRejections: undefined,
    apiKey: env.DOS_API_KEY?.trim() || "",
  };

  const requireValue = (flag, idx) => {
    const val = argv[idx + 1];
    if (val === undefined || val.startsWith("-")) {
      throw new Error(`Missing value for option ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "-v":
      case "--version":
        opts.version = true;
        break;
      case "--offline":
        opts.offline = true;
        break;
      case "--allow-loopback":
        opts.allowLoopback = true;
        break;
      case "--probe-server-security-rejections":
        opts.probeServerSecurityRejections = true;
        break;
      case "--skip-server-security-probes":
        opts.probeServerSecurityRejections = false;
        break;
      case "--endpoint":
        opts.endpoint = requireValue(arg, i);
        i += 1;
        break;
      case "--allow-host": {
        const raw = requireValue(arg, i);
        i += 1;
        for (const host of raw.split(",").map((h) => h.trim()).filter(Boolean)) {
          opts.allowCustomHttpsHosts.push(host);
        }
        break;
      }
      case "--transport": {
        const val = requireValue(arg, i).toLowerCase();
        i += 1;
        if (!VALID_TRANSPORTS.has(val)) {
          throw new Error(`Invalid --transport "${val}" (expected json, sse, or auto)`);
        }
        opts.transport = val;
        break;
      }
      case "--format": {
        const val = requireValue(arg, i).toLowerCase();
        i += 1;
        if (!VALID_FORMATS.has(val)) {
          throw new Error(`Invalid --format "${val}" (expected markdown, json, or junit)`);
        }
        opts.format = val;
        break;
      }
      case "--out":
        opts.out = requireValue(arg, i);
        i += 1;
        break;
      case "--workspace":
        opts.workspace = requireValue(arg, i);
        i += 1;
        break;
      case "--as-of":
        opts.asOfDate = validateIsoDate(requireValue(arg, i), "--as-of");
        i += 1;
        break;
      case "--manifest":
        opts.manifestPath = requireValue(arg, i);
        i += 1;
        break;
      case "--timeout-ms": {
        const raw = Number(requireValue(arg, i));
        i += 1;
        if (!Number.isInteger(raw) || raw < 500 || raw > 60_000) {
          throw new Error("--timeout-ms must be an integer between 500 and 60000");
        }
        opts.timeoutMs = raw;
        break;
      }
      default:
        throw new Error(`Unknown CLI option: "${arg}". Run with --help for usage.`);
    }
  }

  // Validate default/env asOfDate
  opts.asOfDate = validateIsoDate(opts.asOfDate, "as_of_date");
  return opts;
}

/**
 * Executes the CLI programmatically or from process entrypoint.
 *
 * @param {string[]} argv
 * @param {{ env?: Record<string, string | undefined>, stdout?: (s: string) => void, stderr?: (s: string) => void }} [io]
 * @returns {Promise<{ exitCode: number, report?: object, output?: string }>}
 */
export async function runCli(
  argv = process.argv.slice(2),
  {
    env = process.env,
    stdout = (s) => process.stdout.write(s),
    stderr = (s) => process.stderr.write(s),
  } = {}
) {
  let opts;
  try {
    opts = parseCliArgs(argv, env);
  } catch (err) {
    stderr(`Error: ${redactSecrets(err instanceof Error ? err.message : String(err))}\n`);
    return { exitCode: 1 };
  }

  if (opts.help) {
    stdout(HELP_TEXT);
    return { exitCode: 0, output: HELP_TEXT };
  }
  if (opts.version) {
    const out = `${HARNESS_VERSION}\n`;
    stdout(out);
    return { exitCode: 0, output: out };
  }

  const extraSecrets = opts.apiKey ? [opts.apiKey] : [];
  let mockServer = null;

  try {
    let targetEndpoint = opts.endpoint;
    let allowLoopback = opts.allowLoopback;

    if (opts.offline) {
      mockServer = await startMockMcpServer({
        transportMode: opts.transport,
        manifestPath: opts.manifestPath,
      });
      targetEndpoint = mockServer.url;
      allowLoopback = true;
    }

    let safeOutPath = null;
    if (opts.out) {
      safeOutPath = resolveSafeWorkspacePath(opts.out, opts.workspace);
    }

    const report = await runConformanceSuite({
      endpoint: targetEndpoint,
      apiKey: opts.offline ? "" : opts.apiKey,
      asOfDate: opts.asOfDate,
      allowLoopback,
      allowCustomHttpsHosts: opts.allowCustomHttpsHosts,
      manifestPath: opts.manifestPath,
      probeServerSecurityRejections: opts.probeServerSecurityRejections,
      timeoutMs: opts.timeoutMs,
      mode: opts.offline ? "offline" : "live",
      transportMode: opts.offline ? opts.transport : "auto",
    });

    const rendered = formatReport(report, opts.format, extraSecrets);
    if (safeOutPath) {
      mkdirSync(dirname(safeOutPath), { recursive: true });
      writeFileSync(safeOutPath, rendered, "utf8");
    }
    stdout(rendered);

    return {
      exitCode: report.passed ? 0 : 2,
      report,
      output: rendered,
    };
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : String(err), extraSecrets);
    stderr(`Conformance harness error: ${message}\n`);
    return { exitCode: 1 };
  } finally {
    if (mockServer) {
      await mockServer.close().catch(() => {});
    }
  }
}

const isDirectEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();

if (isDirectEntry) {
  const { exitCode } = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
