#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/dosclaw-luat-agent-kit`.
 *
 * Commands:
 *   validate          Validate SOUL.md, AGENTS.md, config/*.json, templates/*.md, and 22-MCP parity
 *   harness           Run offline ephemeral loopback Direct Agent Chat API end-to-end self-test
 *   render-broadcast  Render release announcement previews for Telegram, Discord, Zalo, Facebook
 *   send              Send a Direct Agent Chat API message (supports --dry-run & --allow-loopback-for-test)
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  SAMPLE_RELEASE_CHANGELOG,
  buildReleaseAnnouncementPrompt,
  extractChangelogSectionIfStructured,
  runOfflineLoopbackSelfTest,
  sendDirectAgentMessage,
  validateBlueprintKit,
} from "./agent-chat-harness.mjs";
import {
  SUPPORTED_CHANNELS,
  formatMultiChannelBroadcast,
  validateChannelName,
} from "./channels.mjs";
import {
  DEFAULT_AGENT_API_ORIGIN,
  DEFAULT_MODE,
  DEFAULT_SESSION_USER,
  DEFAULT_TIMEOUT_MS,
  KIT_VERSION,
  KitValidationError,
  redactSecrets,
  redactValueDeep,
  validateIsoDate,
  validateMode,
  validateReleaseTag,
} from "./security.mjs";

const CLI_DEFAULT_MODE = DEFAULT_MODE;

export function derivePromptIdempotencyKey(prompt) {
  const hash = createHash("sha256").update(String(prompt ?? ""), "utf8").digest("hex").slice(0, 16);
  return `dos-luat-prompt-${hash}`;
}

function canonicalizeChannels(rawChannels) {
  const selectedSet = new Set(rawChannels.map((ch) => validateChannelName(ch)));
  const ordered = SUPPORTED_CHANNELS.filter((ch) => selectedSet.has(ch));
  if (ordered.length === 0) {
    throw new KitValidationError("--channels must specify at least one supported channel");
  }
  return ordered;
}

export function deriveReleaseIdempotencyKey({ tag, mode, channels, prompt }) {
  const canonicalChannels = canonicalizeChannels(channels).join(",");
  const hash = createHash("sha256")
    .update(`${tag}|${mode}|${canonicalChannels}|${String(prompt ?? "")}`, "utf8")
    .digest("hex")
    .slice(0, 12);
  return `dos-luat-kit-${tag}-${mode}-${hash}`;
}

export function getUsageText() {
  return [
    "Usage: node src/cli.mjs <command> [options]",
    "",
    "Commands:",
    "  validate              Validate blueprint files, 22-MCP tool guardrails, URL allowlists, and #545 parity",
    "  harness               Run offline ephemeral loopback Direct Agent Chat API self-test",
    "  render-broadcast      Render Telegram/Discord/Zalo/Facebook release broadcasts offline",
    "  send                  Invoke POST /v1/agent/:id/sessions + /messages (supports --dry-run)",
    "",
    "Common Options:",
    `  --tag <vX.Y.Z>                Release tag (default: v${KIT_VERSION})`,
    "  --release-date <YYYY-MM-DD>   Optional ISO release date (omitted on live send unless set)",
    `  --mode <auto|draft>           Broadcast mode (default: DOSCLAW_ANNOUNCE_MODE or ${CLI_DEFAULT_MODE})`,
    "  --channels <csv>              Comma-separated channels (telegram,discord,zalo,facebook)",
    "  --changelog-file <path>       Markdown file containing release highlights (required for live release send)",
    "  --prompt <text>               Explicit ad-hoc prompt for 'send' (derives hash Idempotency-Key unless set)",
    "  --idempotency-key <key>       Explicit Idempotency-Key for 'send' command",
    `  --user <id>                   Session user identifier (default: ${DEFAULT_SESSION_USER})`,
    "  --dry-run                     Print redacted request payloads; make zero HTTP calls",
    `  --base-url <origin>           API origin (default: ${DEFAULT_AGENT_API_ORIGIN})`,
    "  --allow-loopback-for-test     Permit http/https loopback --base-url for offline tests only",
    `  --timeout-ms <ms>             Per-request timeout (default: ${DEFAULT_TIMEOUT_MS})`,
    "  -h, --help                    Show this help message",
  ].join("\n");
}

export function parseCliArgs(argv, env = process.env) {
  const envModeRaw = typeof env.DOSCLAW_ANNOUNCE_MODE === "string" ? env.DOSCLAW_ANNOUNCE_MODE.trim() : "";
  const args = {
    command: "",
    tag: env.RELEASE_TAG || `v${KIT_VERSION}`,
    releaseDate: null,
    mode: envModeRaw || CLI_DEFAULT_MODE,
    channels: [...SUPPORTED_CHANNELS],
    changelogFile: null,
    prompt: null,
    idempotencyKey: null,
    user: DEFAULT_SESSION_USER,
    dryRun: false,
    baseUrl: env.DOSCLAW_BASE_URL || DEFAULT_AGENT_API_ORIGIN,
    allowLoopbackForTest: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
  };

  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new KitValidationError(`Missing value for flag ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    if (arg === "-h" || arg === "--help") {
      args.help = true;
    } else if (arg === "--tag") {
      args.tag = nextValue();
    } else if (arg.startsWith("--tag=")) {
      args.tag = arg.slice("--tag=".length);
    } else if (arg === "--release-date") {
      args.releaseDate = nextValue();
    } else if (arg.startsWith("--release-date=")) {
      args.releaseDate = arg.slice("--release-date=".length);
    } else if (arg === "--mode") {
      const val = nextValue();
      if (val.trim().length === 0) {
        throw new KitValidationError("--mode cannot be blank (expected auto or draft)");
      }
      args.mode = val.trim();
    } else if (arg.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length);
      if (val.trim().length === 0) {
        throw new KitValidationError("--mode cannot be blank (expected auto or draft)");
      }
      args.mode = val.trim();
    } else if (arg === "--channels") {
      args.channels = nextValue()
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--channels=")) {
      args.channels = arg
        .slice("--channels=".length)
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
    } else if (arg === "--changelog-file") {
      args.changelogFile = nextValue();
    } else if (arg.startsWith("--changelog-file=")) {
      args.changelogFile = arg.slice("--changelog-file=".length);
    } else if (arg === "--prompt") {
      args.prompt = nextValue();
    } else if (arg.startsWith("--prompt=")) {
      args.prompt = arg.slice("--prompt=".length);
    } else if (arg === "--idempotency-key") {
      args.idempotencyKey = nextValue();
    } else if (arg.startsWith("--idempotency-key=")) {
      args.idempotencyKey = arg.slice("--idempotency-key=".length);
    } else if (arg === "--user") {
      args.user = nextValue();
    } else if (arg.startsWith("--user=")) {
      args.user = arg.slice("--user=".length);
    } else if (arg === "--base-url") {
      args.baseUrl = nextValue();
    } else if (arg.startsWith("--base-url=")) {
      args.baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--timeout-ms") {
      args.timeoutMs = nextValue();
    } else if (arg.startsWith("--timeout-ms=")) {
      args.timeoutMs = arg.slice("--timeout-ms=".length);
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--allow-loopback-for-test") {
      args.allowLoopbackForTest = true;
    } else if (arg.startsWith("-")) {
      throw new KitValidationError(`Unknown argument: ${redactSecrets(arg)}`);
    } else {
      positional.push(arg);
    }
  }

  args.command = positional[0] || "";
  return args;
}

export async function runCli(
  argv = process.argv.slice(2),
  {
    env = process.env,
    cwd = process.cwd(),
    stdout = process.stdout,
    stderr = process.stderr,
    fetchImpl = globalThis.fetch,
  } = {}
) {
  const activeSecrets = [env?.DOSCLAW_LUAT_API_KEY, env?.DOS_API_KEY].filter(Boolean);
  try {
    const parsed = parseCliArgs(argv, env);
    if (parsed.help || !parsed.command) {
      stdout.write(`${getUsageText()}\n`);
      return 0;
    }

    let result;
    if (parsed.command === "validate") {
      result = validateBlueprintKit();
      stdout.write(`${JSON.stringify(redactValueDeep(result, activeSecrets), null, 2)}\n`);
      return result.ok ? 0 : 1;
    }

    if (parsed.command === "harness") {
      result = await runOfflineLoopbackSelfTest();
      stdout.write(`${JSON.stringify(redactValueDeep(result, activeSecrets), null, 2)}\n`);
      return result.ok ? 0 : 1;
    }

    if (parsed.command === "render-broadcast") {
      const validatedChannels = canonicalizeChannels(parsed.channels);
      const mode = validateMode(parsed.mode);
      let releaseDate = parsed.releaseDate
        ? validateIsoDate(parsed.releaseDate, "releaseDate")
        : null;
      let changelogBody = SAMPLE_RELEASE_CHANGELOG;
      if (parsed.changelogFile) {
        const rawChangelog = readFileSync(resolve(cwd, parsed.changelogFile), "utf8");
        const extracted = extractChangelogSectionIfStructured(rawChangelog, parsed.tag);
        changelogBody = extracted.body;
        if (!releaseDate && extracted.releaseDate) {
          releaseDate = extracted.releaseDate;
        }
      }
      result = formatMultiChannelBroadcast({
        channels: validatedChannels,
        tag: parsed.tag,
        releaseDate,
        changelogBody,
        mode,
        extraSecrets: activeSecrets,
      });
      stdout.write(`${JSON.stringify(redactValueDeep(result, activeSecrets), null, 2)}\n`);
      return 0;
    }

    if (parsed.command === "send") {
      if (!parsed.dryRun && !parsed.prompt && !parsed.changelogFile) {
        throw new KitValidationError(
          "Live 'send' requires explicit --changelog-file <path> or --prompt <text> (refusing to broadcast sample changelog; pass --dry-run to inspect sample payloads)"
        );
      }

      const validatedChannels = canonicalizeChannels(parsed.channels);

      let prompt;
      let resolvedIdempotencyKey;
      if (parsed.prompt !== null) {
        prompt = parsed.prompt;
        resolvedIdempotencyKey =
          parsed.idempotencyKey || derivePromptIdempotencyKey(parsed.prompt);
      } else {
        const { tag } = validateReleaseTag(parsed.tag);
        const mode = validateMode(parsed.mode);
        let releaseDate = parsed.releaseDate
          ? validateIsoDate(parsed.releaseDate, "releaseDate")
          : null;
        let changelogBody = SAMPLE_RELEASE_CHANGELOG;
        if (parsed.changelogFile) {
          const rawChangelog = readFileSync(resolve(cwd, parsed.changelogFile), "utf8");
          const extracted = extractChangelogSectionIfStructured(rawChangelog, tag);
          changelogBody = extracted.body;
          if (!releaseDate && extracted.releaseDate) {
            releaseDate = extracted.releaseDate;
          }
        }
        prompt = buildReleaseAnnouncementPrompt({
          tag,
          releaseDate,
          changelogBody,
          mode,
          channels: validatedChannels,
        });
        resolvedIdempotencyKey =
          parsed.idempotencyKey ||
          deriveReleaseIdempotencyKey({
            tag,
            mode,
            channels: validatedChannels,
            prompt,
          });
      }

      result = await sendDirectAgentMessage({
        prompt,
        idempotencyKey: resolvedIdempotencyKey,
        user: parsed.user,
        dryRun: parsed.dryRun,
        baseUrl: parsed.baseUrl,
        allowLoopbackForTest: parsed.allowLoopbackForTest,
        timeoutMs: parsed.timeoutMs,
        agentId: env.DOSCLAW_LUAT_AGENT_ID,
        apiKey: env.DOSCLAW_LUAT_API_KEY,
        fetchImpl,
      });
      stdout.write(`${JSON.stringify(redactValueDeep(result, activeSecrets), null, 2)}\n`);
      return 0;
    }

    throw new KitValidationError(
      `Unknown command "${redactSecrets(parsed.command)}": expected validate, harness, render-broadcast, or send`
    );
  } catch (err) {
    const message = redactSecrets(err?.message ?? String(err), activeSecrets);
    stderr.write(`Error: ${message}\n`);
    return typeof err?.exitCode === "number" ? err.exitCode : 1;
  }
}

function resolveEntryUrl(argv1) {
  if (!argv1) return "";
  try {
    return pathToFileURL(realpathSync(argv1)).href;
  } catch {
    return pathToFileURL(resolve(argv1)).href;
  }
}

const isMain = resolveEntryUrl(process.argv[1]) === import.meta.url;

if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
