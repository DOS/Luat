import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  LINKS,
  MAX_CHANGELOG_CHARS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  SESSION_USER,
  announceRelease,
  buildAnnouncementPrompt,
  buildDefaultIdempotencyKey,
  extractChangelogSection,
  getUsageText,
  parseArgs,
  redactSecrets,
  validateAgentId,
  validateApiKey,
  validateBaseUrl,
  validateIdempotencyKey,
  validateMode,
  validateReleaseTag,
  validateTimeoutMs,
} from "../scripts/announce-dosclaw-release.mjs";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SCRIPT_PATH = join(REPO_ROOT, "scripts/announce-dosclaw-release.mjs");
const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_API_KEY = "dos_ag_test_secret_token_9f8e7d6c5b4a";
const VALID_SESSION_ID = "ses_test_session_token_1234567890";
const SHA40_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[a-f0-9]{40}$/;

async function withLoopbackServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  }
}

function readRequestBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function runCliAsync(args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      cwd: REPO_ROOT,
      env: options.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.once("error", rejectRun);
    child.once("close", (status) => {
      resolveRun({
        status,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

function extractJobBlock(workflowYaml, jobName) {
  const lines = workflowYaml.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.notEqual(startIdx, -1, `Expected job "${jobName}" in workflow`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^  [a-zA-Z0-9_-]+:$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join("\n");
}

describe("CHANGELOG extraction", () => {
  const repoChangelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");

  it("extracts exact ## [0.56.0] section from repo CHANGELOG.md cleanly", () => {
    const section = extractChangelogSection(repoChangelog, "v0.56.0");
    assert.equal(section.tag, "v0.56.0");
    assert.equal(section.version, "0.56.0");
    assert.equal(section.releaseDate, "2026-12-26");
    assert.equal(section.truncated, false);
    assert.match(section.body, /26th `MCP 2025-03-26` Tool \(`check_pit_bhxh_2026`\)/);
    assert.match(section.body, /Decree `253\/2026\/NĐ-CP` Art\. 50\(2\)/);
    assert.doesNotMatch(section.body, /## \[0\.55\.0\]/);
    assert.doesNotMatch(section.body, /25-Tool `MCP 2025-03-26` Parity/);
  });

  it("accepts version without leading v and handles CRLF line endings", () => {
    const crlfChangelog = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "## [1.2.3] - 2026-12-24",
      "",
      "### Added",
      "- Feature A",
      "- Feature B",
      "",
      "## [1.2.2] - 2026-12-01",
      "- Older item",
    ].join("\r\n");

    const section = extractChangelogSection(crlfChangelog, "1.2.3");
    assert.equal(section.tag, "v1.2.3");
    assert.equal(section.version, "1.2.3");
    assert.equal(section.releaseDate, "2026-12-24");
    assert.ok(section.body.includes("- Feature A"));
    assert.ok(section.body.includes("- Feature B"));
    assert.ok(!section.body.includes("Older item"));
  });

  it("fails when version section is missing or empty", () => {
    assert.throws(
      () => extractChangelogSection(repoChangelog, "v99.99.99"),
      /Could not find section "## \[99\.99\.99\]"/
    );
    const emptySection = "## [1.0.0] - 2026-12-24\n\n## [0.9.0] - 2026-12-01\n- Item\n";
    assert.throws(
      () => extractChangelogSection(emptySection, "v1.0.0"),
      /is empty/
    );
  });

  it("bounds oversized CHANGELOG sections cleanly with truncation notice", () => {
    const hugeLine = `- ${"A".repeat(400)}\n`;
    const hugeChangelog = `## [2.0.0] - 2026-12-24\n\n### Added\n${hugeLine.repeat(30)}`;
    const section = extractChangelogSection(hugeChangelog, "v2.0.0");
    assert.equal(section.truncated, true);
    assert.ok(
      section.body.length <= MAX_CHANGELOG_CHARS,
      `Expected truncated length <= ${MAX_CHANGELOG_CHARS}, got ${section.body.length}`
    );
    assert.match(section.body, /https:\/\/github\.com\/DOS\/Luat\/releases\/tag\/v2\.0\.0/);
  });
});

describe("Strict validation & HTTPS pinning", () => {
  it("enforces strict 36-char lowercase UUID for DOSCLAW_LUAT_AGENT_ID", () => {
    assert.equal(validateAgentId(VALID_UUID), VALID_UUID);
    assert.equal(validateAgentId(`  ${VALID_UUID}\n`), VALID_UUID);

    for (const bad of [
      "",
      "550E8400-E29B-41D4-A716-446655440000", // uppercase rejected
      "550e8400-e29b-41d4-a716-44665544000", // too short
      "550e8400e29b41d4a716446655440000", // missing hyphens
      "../admin/sessions",
      "550e8400-e29b-41d4-a716-44665544000g", // non-hex
      null,
    ]) {
      assert.throws(() => validateAgentId(bad), /strict 36-char lowercase UUID/);
    }
  });

  it("enforces strict dos_ag_ prefix and token hygiene for DOSCLAW_LUAT_API_KEY", () => {
    assert.equal(validateApiKey(VALID_API_KEY), VALID_API_KEY);
    assert.equal(validateApiKey(`  ${VALID_API_KEY}\n`), VALID_API_KEY);

    for (const bad of [
      "",
      "dos_sk_1234567890abcdef",
      "dos_ag_",
      "dos_ag_abc",
      "dos_ag_valid\r\nX-Injected: 1",
      "dos_ag_has space",
      "Bearer dos_ag_1234567890",
      undefined,
    ]) {
      assert.throws(() => validateApiKey(bad), /dos_ag_/);
    }
  });

  it("validates release tags and generates mode-scoped Idempotency-Key defaults + explicit overrides", () => {
    assert.deepEqual(validateReleaseTag("v0.56.0"), {
      tag: "v0.56.0",
      version: "0.56.0",
      idempotencyKey: "dos-luat-release-v0.56.0",
    });
    assert.deepEqual(validateReleaseTag("v0.56.0", "auto"), {
      tag: "v0.56.0",
      version: "0.56.0",
      idempotencyKey: "dos-luat-release-v0.56.0",
    });
    assert.deepEqual(validateReleaseTag("v0.56.0", "draft"), {
      tag: "v0.56.0",
      version: "0.56.0",
      idempotencyKey: "dos-luat-release-draft-v0.56.0",
    });
    assert.deepEqual(validateReleaseTag("0.56.0"), {
      tag: "v0.56.0",
      version: "0.56.0",
      idempotencyKey: "dos-luat-release-v0.56.0",
    });
    assert.deepEqual(validateReleaseTag("v1.0.0-rc.1"), {
      tag: "v1.0.0-rc.1",
      version: "1.0.0-rc.1",
      idempotencyKey: "dos-luat-release-v1.0.0-rc.1",
    });
    assert.equal(buildDefaultIdempotencyKey("v0.56.0", "auto"), "dos-luat-release-v0.56.0");
    assert.equal(buildDefaultIdempotencyKey("v0.56.0", "draft"), "dos-luat-release-draft-v0.56.0");
    assert.equal(
      buildDefaultIdempotencyKey("v0.56.0"),
      validateReleaseTag("v0.56.0", "auto").idempotencyKey
    );
    assert.equal(
      buildDefaultIdempotencyKey("v0.56.0", "draft"),
      validateReleaseTag("v0.56.0", "draft").idempotencyKey
    );

    // Disjoint namespace collision-freedom regression:
    // draft on v1.2.3 MUST NEVER collide with auto on prerelease v1.2.3-draft
    const draftStableKey = buildDefaultIdempotencyKey("v1.2.3", "draft");
    const autoPrereleaseDraftKey = buildDefaultIdempotencyKey("v1.2.3-draft", "auto");
    const draftPrereleaseDraftKey = buildDefaultIdempotencyKey("v1.2.3-draft", "draft");
    assert.equal(draftStableKey, "dos-luat-release-draft-v1.2.3");
    assert.equal(autoPrereleaseDraftKey, "dos-luat-release-v1.2.3-draft");
    assert.equal(draftPrereleaseDraftKey, "dos-luat-release-draft-v1.2.3-draft");
    assert.notEqual(draftStableKey, autoPrereleaseDraftKey);
    assert.notEqual(draftPrereleaseDraftKey, autoPrereleaseDraftKey);

    assert.equal(validateIdempotencyKey("custom_key-1.2"), "custom_key-1.2");

    for (const bad of ["", "../etc/passwd", "v0.56.0; rm -rf /", "latest", "v0.44"]) {
      assert.throws(() => validateReleaseTag(bad));
    }
    for (const badKey of [
      "",
      "   ",
      "has space",
      "bad\r\nX-Injected: 1",
      "../path",
      "a".repeat(129),
    ]) {
      assert.throws(() => validateIdempotencyKey(badKey), /Idempotency-Key/);
    }
  });

  it("validates announcement modes strictly", () => {
    assert.equal(validateMode("auto"), "auto");
    assert.equal(validateMode("draft"), "draft");
    assert.equal(validateMode(""), "auto");
    assert.equal(validateMode(undefined), "auto");
    assert.throws(() => validateMode("publish"), /Invalid mode/);
  });

  it("uses 300_000 ms default timeout and 600_000 ms max timeout for multi-channel synchronous turns", () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 300_000);
    assert.equal(MAX_TIMEOUT_MS, 600_000);
    assert.equal(parseArgs([]).timeoutMs, 300_000);
    assert.equal(validateTimeoutMs(undefined), 300_000);
    assert.equal(validateTimeoutMs(""), 300_000);
    assert.equal(validateTimeoutMs(300_000), 300_000);
    assert.equal(validateTimeoutMs(600_000), 600_000);
    assert.throws(() => validateTimeoutMs(MIN_TIMEOUT_MS - 1), /--timeout-ms/);
    assert.throws(() => validateTimeoutMs(MAX_TIMEOUT_MS + 1), /--timeout-ms/);
    assert.match(getUsageText(), /default:\s*300000/);
  });

  it("pins --base-url strictly to https://api.dos.ai unless --allow-loopback-for-test is set", () => {
    assert.equal(validateBaseUrl(DEFAULT_BASE_URL), "https://api.dos.ai");
    assert.equal(validateBaseUrl("https://api.dos.ai/"), "https://api.dos.ai");

    for (const rejected of [
      "http://api.dos.ai",
      "https://beta-api.dos.ai",
      "https://evil.example",
      "https://api.dos.ai:8443",
      "https://user:pass@api.dos.ai",
      "https://api.dos.ai/v1",
      "https://api.dos.ai?foo=bar",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
    ]) {
      assert.throws(
        () => validateBaseUrl(rejected, { allowLoopbackForTest: false }),
        `Expected ${rejected} to be rejected by default`
      );
    }

    assert.equal(
      validateBaseUrl("http://127.0.0.1:8787", { allowLoopbackForTest: true }),
      "http://127.0.0.1:8787"
    );
    assert.equal(
      validateBaseUrl("http://localhost:9000/", { allowLoopbackForTest: true }),
      "http://localhost:9000"
    );
    assert.throws(
      () => validateBaseUrl("https://evil.example", { allowLoopbackForTest: true }),
      /Refusing untrusted --base-url/
    );
  });

  it("builds distinct auto vs draft Vietnamese prompts with all 5 required links", () => {
    const baseInput = {
      tag: "v0.56.0",
      version: "0.56.0",
      releaseDate: "2026-12-24",
      changelogBody: "### Added\n- Feature X",
    };

    const autoPrompt = buildAnnouncementPrompt({ ...baseInput, mode: "auto" });
    const draftPrompt = buildAnnouncementPrompt({ ...baseInput, mode: "draft" });

    for (const prompt of [autoPrompt, draftPrompt]) {
      assert.ok(prompt.includes("https://github.com/DOS/Luat/releases/tag/v0.56.0"));
      assert.ok(prompt.includes(LINKS.npm));
      assert.ok(prompt.includes("@dos.ai/law"));
      assert.ok(prompt.includes(LINKS.pypi));
      assert.ok(prompt.includes("dos-law"));
      assert.ok(prompt.includes(LINKS.docsPortal));
      assert.ok(prompt.includes(LINKS.gitBook));
      assert.ok(prompt.includes("Feature X"));
    }

    assert.match(autoPrompt, /AUTO-PUBLISH/);
    assert.match(autoPrompt, /ĐĂNG TRỰC TIẾP/);
    assert.match(draftPrompt, /DRAFT/);
    assert.match(draftPrompt, /1-tap approval|duyệt 1 chạm/i);
    assert.match(draftPrompt, /KHÔNG đăng công khai/);
  });

  it("redacts dos_ag_ keys, session ids, bearer tokens, and encoded secrets", () => {
    const sample = `Authorization: Bearer ${VALID_API_KEY} session=${VALID_SESSION_ID} raw=${encodeURIComponent(VALID_API_KEY)} other=dos_ag_other_999999 _ses_another_123 passes_check`;
    const redacted = redactSecrets(sample, [VALID_API_KEY, VALID_SESSION_ID]);
    assert.ok(!redacted.includes(VALID_API_KEY));
    assert.ok(!redacted.includes(encodeURIComponent(VALID_API_KEY)));
    assert.ok(!redacted.includes(VALID_SESSION_ID));
    assert.ok(!redacted.includes("dos_ag_other_999999"));
    assert.ok(!redacted.includes("ses_another_123"));
    assert.ok(redacted.includes("passes_check"), "Should not corrupt unrelated words containing 'ses_'");
    assert.equal(
      redactSecrets(redacted, [VALID_API_KEY, VALID_SESSION_ID]),
      redacted,
      "redactSecrets must be idempotent"
    );
  });
});

describe("DOS Claw 2-step Direct Agent Chat loopback HTTP integration", () => {
  it("executes strict 2-step create-session + send-message flow with DisallowUnknownFields checks", async () => {
    const seenRequests = [];

    await withLoopbackServer(
      async (req, res) => {
        const rawBody = await readRequestBody(req);
        const parsedBody = JSON.parse(rawBody);
        seenRequests.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: parsedBody,
        });

        assert.equal(req.headers.authorization, `Bearer ${VALID_API_KEY}`);
        assert.equal(req.headers["content-type"], "application/json");
        assert.equal(req.headers.accept, "application/json");

        if (req.method === "POST" && req.url === `/v1/agent/${VALID_UUID}/sessions`) {
          // Enforce DisallowUnknownFields on server
          assert.deepEqual(Object.keys(parsedBody).sort(), ["user"]);
          assert.equal(parsedBody.user, SESSION_USER);
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              type: "session",
              id: VALID_SESSION_ID,
              agent_id: VALID_UUID,
            })
          );
          return;
        }

        if (
          req.method === "POST" &&
          req.url === `/v1/agent/${VALID_UUID}/sessions/${VALID_SESSION_ID}/messages`
        ) {
          assert.equal(req.headers["idempotency-key"], "dos-luat-release-v0.56.0");
          // Enforce DisallowUnknownFields on server
          assert.deepEqual(Object.keys(parsedBody).sort(), ["content", "stream", "type"]);
          assert.equal(parsedBody.type, "user.message");
          assert.equal(parsedBody.stream, false);
          assert.equal(Array.isArray(parsedBody.content), true);
          assert.equal(parsedBody.content.length, 1);
          assert.deepEqual(Object.keys(parsedBody.content[0]).sort(), ["text", "type"]);
          assert.equal(parsedBody.content[0].type, "text");
          assert.match(parsedBody.content[0].text, /AUTO-PUBLISH/);
          assert.match(parsedBody.content[0].text, /0\.56\.0/);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              type: "assistant.message",
              session_id: VALID_SESSION_ID,
              echoed_key: VALID_API_KEY,
            })
          );
          return;
        }

        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "not_found" }));
      },
      async (baseUrl) => {
        const result = await announceRelease({
          tag: "v0.56.0",
          mode: "auto",
          baseUrl,
          allowLoopbackForTest: true,
          agentId: VALID_UUID,
          apiKey: VALID_API_KEY,
          cwd: REPO_ROOT,
        });

        assert.equal(seenRequests.length, 2);
        assert.equal(result.status, "announced");
        assert.equal(result.tag, "v0.56.0");
        assert.equal(result.mode, "auto");
        assert.equal(result.idempotencyKey, "dos-luat-release-v0.56.0");
        assert.equal(result.sessionStatus, 201);
        assert.equal(result.messageStatus, 200);
        assert.equal(result.responseType, "assistant.message");

        const serialized = JSON.stringify(result);
        assert.ok(!serialized.includes(VALID_API_KEY));
        assert.ok(!serialized.includes(VALID_SESSION_ID));
      }
    );
  });

  it("supports draft mode end-to-end with disjoint draft-prefix Idempotency-Key and explicit override", async () => {
    let capturedPrompt = "";
    const capturedKeys = [];

    await withLoopbackServer(
      async (req, res) => {
        const parsedBody = JSON.parse(await readRequestBody(req));
        if (req.url === `/v1/agent/${VALID_UUID}/sessions`) {
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              type: "session",
              id: VALID_SESSION_ID,
              agent_id: VALID_UUID,
            })
          );
          return;
        }
        capturedKeys.push(req.headers["idempotency-key"]);
        capturedPrompt = parsedBody.content[0].text;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ type: "assistant.message" }));
      },
      async (baseUrl) => {
        const draftResult = await announceRelease({
          tag: "v0.56.0",
          mode: "draft",
          baseUrl,
          allowLoopbackForTest: true,
          agentId: VALID_UUID,
          apiKey: VALID_API_KEY,
          cwd: REPO_ROOT,
        });

        assert.equal(draftResult.status, "announced");
        assert.equal(draftResult.mode, "draft");
        assert.equal(draftResult.idempotencyKey, "dos-luat-release-draft-v0.56.0");
        assert.match(capturedPrompt, /DRAFT/);
        assert.match(capturedPrompt, /KHÔNG đăng công khai/);

        const overrideResult = await announceRelease({
          tag: "v0.56.0",
          mode: "draft",
          idempotencyKey: "manual-override-v0.56.0-run2",
          baseUrl,
          allowLoopbackForTest: true,
          agentId: VALID_UUID,
          apiKey: VALID_API_KEY,
          cwd: REPO_ROOT,
        });

        assert.equal(overrideResult.status, "announced");
        assert.equal(overrideResult.idempotencyKey, "manual-override-v0.56.0-run2");
        assert.deepEqual(capturedKeys, [
          "dos-luat-release-draft-v0.56.0",
          "manual-override-v0.56.0-run2",
        ]);
      }
    );
  });

  it("rejects HTTP 302 redirects so credentials are never leaked", async () => {
    let hitCount = 0;

    await withLoopbackServer(
      (req, res) => {
        hitCount += 1;
        res.writeHead(302, { Location: "https://evil.example/steal" });
        res.end();
      },
      async (baseUrl) => {
        await assert.rejects(
          () =>
            announceRelease({
              tag: "v0.56.0",
              baseUrl,
              allowLoopbackForTest: true,
              agentId: VALID_UUID,
              apiKey: VALID_API_KEY,
              cwd: REPO_ROOT,
            }),
          /DOS Claw create-session request failed/
        );
        assert.equal(hitCount, 1);
      }
    );
  });

  it("rejects invalid session_id or mismatched agent_id from create-session response", async () => {
    await withLoopbackServer(
      (_req, res) => {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ type: "session", id: "../evil", agent_id: VALID_UUID }));
      },
      async (baseUrl) => {
        await assert.rejects(
          () =>
            announceRelease({
              tag: "v0.56.0",
              baseUrl,
              allowLoopbackForTest: true,
              agentId: VALID_UUID,
              apiKey: VALID_API_KEY,
              cwd: REPO_ROOT,
            }),
          /missing valid session id/
        );
      }
    );

    await withLoopbackServer(
      (_req, res) => {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            type: "session",
            id: VALID_SESSION_ID,
            agent_id: "11111111-1111-1111-1111-111111111111",
          })
        );
      },
      async (baseUrl) => {
        await assert.rejects(
          () =>
            announceRelease({
              tag: "v0.56.0",
              baseUrl,
              allowLoopbackForTest: true,
              agentId: VALID_UUID,
              apiKey: VALID_API_KEY,
              cwd: REPO_ROOT,
            }),
          /agent_id mismatch/
        );
      }
    );
  });

  it("enforces bounded response reads and per-request timeouts", async () => {
    await withLoopbackServer(
      (_req, res) => {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end("x".repeat(600 * 1024));
      },
      async (baseUrl) => {
        await assert.rejects(
          () =>
            announceRelease({
              tag: "v0.56.0",
              baseUrl,
              allowLoopbackForTest: true,
              agentId: VALID_UUID,
              apiKey: VALID_API_KEY,
              cwd: REPO_ROOT,
            }),
          /exceeds maximum allowed size/
        );
      }
    );

    await withLoopbackServer(
      (_req, res) => {
        setTimeout(() => {
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ type: "session", id: VALID_SESSION_ID }));
        }, 400).unref();
      },
      async (baseUrl) => {
        await assert.rejects(
          () =>
            announceRelease({
              tag: "v0.56.0",
              baseUrl,
              allowLoopbackForTest: true,
              timeoutMs: 120,
              agentId: VALID_UUID,
              apiKey: VALID_API_KEY,
              cwd: REPO_ROOT,
            }),
          /DOS Claw create-session request failed/
        );
      }
    );
  });
});

describe("CLI behavior (--dry-run, --if-configured, secret redaction)", () => {
  it("--dry-run prints redacted payload and makes zero HTTP calls", async () => {
    let requests = 0;

    await withLoopbackServer(
      (_req, res) => {
        requests += 1;
        res.writeHead(500);
        res.end();
      },
      async (baseUrl) => {
        const res = spawnSync(
          process.execPath,
          [
            SCRIPT_PATH,
            "--tag",
            "v0.56.0",
            "--mode",
            "draft",
            "--dry-run",
            "--base-url",
            baseUrl,
            "--allow-loopback-for-test",
          ],
          {
            cwd: REPO_ROOT,
            encoding: "utf8",
            env: {
              ...process.env,
              DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
              DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
            },
          }
        );

        assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stderr}`);
        assert.equal(requests, 0, "--dry-run must make zero HTTP calls");
        assert.ok(!res.stdout.includes(VALID_API_KEY), "stdout must not leak API key");
        assert.ok(!res.stderr.includes(VALID_API_KEY), "stderr must not leak API key");

        const payload = JSON.parse(res.stdout);
        assert.equal(payload.status, "dry-run");
        assert.equal(payload.mode, "draft");
        assert.equal(payload.credentialsConfigured, true);
        assert.equal(
          payload.requests.createSession.headers.Authorization,
          "Bearer dos_ag_[REDACTED]"
        );
        assert.equal(payload.idempotencyKey, "dos-luat-release-draft-v0.56.0");
        assert.equal(
          payload.requests.sendMessage.headers["Idempotency-Key"],
          "dos-luat-release-draft-v0.56.0"
        );
        assert.equal(payload.requests.sendMessage.body.stream, false);
        assert.equal(payload.requests.sendMessage.body.type, "user.message");
      }
    );
  });

  it("supports mode-scoped Idempotency-Key defaults (auto vs draft) and --idempotency-key / DOSCLAW_IDEMPOTENCY_KEY overrides via CLI", () => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOSCLAW_IDEMPOTENCY_KEY;

    // auto default
    const autoRes = spawnSync(
      process.execPath,
      [SCRIPT_PATH, "--tag", "v0.56.0", "--mode", "auto", "--dry-run"],
      { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv }
    );
    assert.equal(autoRes.status, 0);
    const autoPayload = JSON.parse(autoRes.stdout);
    assert.equal(autoPayload.idempotencyKey, "dos-luat-release-v0.56.0");
    assert.equal(
      autoPayload.requests.sendMessage.headers["Idempotency-Key"],
      "dos-luat-release-v0.56.0"
    );

    // empty env var falls back cleanly to draft mode default
    const emptyEnvRes = spawnSync(
      process.execPath,
      [SCRIPT_PATH, "--tag", "v0.56.0", "--mode", "draft", "--dry-run"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...cleanEnv, DOSCLAW_IDEMPOTENCY_KEY: "" },
      }
    );
    assert.equal(emptyEnvRes.status, 0);
    assert.equal(
      JSON.parse(emptyEnvRes.stdout).requests.sendMessage.headers["Idempotency-Key"],
      "dos-luat-release-draft-v0.56.0"
    );

    // DOSCLAW_IDEMPOTENCY_KEY env override
    const envOverrideRes = spawnSync(
      process.execPath,
      [SCRIPT_PATH, "--tag", "v0.56.0", "--mode", "draft", "--dry-run"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...cleanEnv, DOSCLAW_IDEMPOTENCY_KEY: "env-custom-key-01" },
      }
    );
    assert.equal(envOverrideRes.status, 0);
    assert.equal(
      JSON.parse(envOverrideRes.stdout).requests.sendMessage.headers["Idempotency-Key"],
      "env-custom-key-01"
    );

    // --idempotency-key CLI flag takes precedence over DOSCLAW_IDEMPOTENCY_KEY
    const cliOverrideRes = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--tag",
        "v0.56.0",
        "--mode",
        "auto",
        "--idempotency-key",
        "cli-custom-key-02",
        "--dry-run",
      ],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...cleanEnv, DOSCLAW_IDEMPOTENCY_KEY: "env-custom-key-01" },
      }
    );
    assert.equal(cliOverrideRes.status, 0);
    assert.equal(
      JSON.parse(cliOverrideRes.stdout).requests.sendMessage.headers["Idempotency-Key"],
      "cli-custom-key-02"
    );

    // invalid --idempotency-key exits with code 2
    const invalidKeyRes = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--tag",
        "v0.56.0",
        "--idempotency-key",
        "bad key with spaces",
        "--dry-run",
      ],
      { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv }
    );
    assert.equal(invalidKeyRes.status, 2);
    assert.match(invalidKeyRes.stderr, /Idempotency-Key/);
  });

  it("--dry-run works without secrets configured and marks credentialsConfigured=false", () => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOSCLAW_LUAT_AGENT_ID;
    delete cleanEnv.DOSCLAW_LUAT_API_KEY;

    const res = spawnSync(
      process.execPath,
      [SCRIPT_PATH, "--tag", "v0.56.0", "--dry-run"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: cleanEnv,
      }
    );

    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stderr}`);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.status, "dry-run");
    assert.equal(payload.credentialsConfigured, false);
    assert.equal(payload.baseUrl, DEFAULT_BASE_URL);
  });

  it("--if-configured exits 0 with clear skip notice when credentials are missing", async () => {
    let requests = 0;
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOSCLAW_LUAT_AGENT_ID;
    delete cleanEnv.DOSCLAW_LUAT_API_KEY;

    await withLoopbackServer(
      (_req, res) => {
        requests += 1;
        res.writeHead(500);
        res.end();
      },
      async (baseUrl) => {
        const res = spawnSync(
          process.execPath,
          [
            SCRIPT_PATH,
            "--tag",
            "v0.56.0",
            "--if-configured",
            "--base-url",
            baseUrl,
            "--allow-loopback-for-test",
          ],
          {
            cwd: REPO_ROOT,
            encoding: "utf8",
            env: cleanEnv,
          }
        );

        assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stderr}`);
        assert.equal(requests, 0);
        const payload = JSON.parse(res.stdout);
        assert.equal(payload.status, "skipped");
        assert.match(payload.reason, /DOSCLAW_LUAT_AGENT_ID/);
        assert.match(payload.reason, /DOSCLAW_LUAT_API_KEY/);
      }
    );
  });

  it("redacts API key and session_id from stderr even when server echoes them in HTTP 500 error", async () => {
    await withLoopbackServer(
      (req, res) => {
        if (req.url === `/v1/agent/${VALID_UUID}/sessions`) {
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              type: "session",
              id: VALID_SESSION_ID,
              agent_id: VALID_UUID,
            })
          );
          return;
        }
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: `Upstream failed for key=${VALID_API_KEY} session=${VALID_SESSION_ID}`,
          })
        );
      },
      async (baseUrl) => {
        const res = await runCliAsync(
          [
            "--tag",
            "v0.56.0",
            "--base-url",
            baseUrl,
            "--allow-loopback-for-test",
            "--timeout-ms",
            "5000",
          ],
          {
            env: {
              ...process.env,
              DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
              DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
            },
          }
        );

        assert.equal(res.status, 1);
        assert.equal(res.stdout, "");
        assert.match(res.stderr, /HTTP 500/);
        assert.ok(!res.stderr.includes(VALID_API_KEY), "stderr leaked API key");
        assert.ok(!res.stderr.includes(VALID_SESSION_ID), "stderr leaked session_id");
        assert.ok(res.stderr.includes("[REDACTED]"));
      }
    );
  });

  it("--github-alerts turns a simulated 502 into an ::error:: annotation and job summary without leaking secrets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "announce-alert-"));
    const summaryPath = join(dir, "summary.md");
    try {
      await withLoopbackServer(
        (req, res) => {
          if (req.url === `/v1/agent/${VALID_UUID}/sessions`) {
            res.writeHead(201, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ id: VALID_SESSION_ID, agent_id: VALID_UUID }));
            return;
          }
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: { type: "agent_error", detail: `100% ${VALID_API_KEY} ${VALID_SESSION_ID}` },
            })
          );
        },
        async (baseUrl) => {
          const args = ["--base-url", baseUrl, "--allow-loopback-for-test", "--timeout-ms", "5000"];
          const env = {
            ...process.env,
            RELEASE_TAG: "v0.56.0",
            GITHUB_STEP_SUMMARY: summaryPath,
            DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
            DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
          };
          const res = await runCliAsync([...args, "--github-alerts"], { env });
          assert.equal(res.status, 1);
          assert.match(
            res.stdout,
            /^::error title=DOS Claw release announcement failed::v0\.56\.0: .*HTTP 502.*agent_error.*100%25.*\n$/
          );
          const summary = readFileSync(summaryPath, "utf8");
          assert.match(summary, /announcement failed: v0\.56\.0/);
          assert.match(summary, /^ {4}DOS Claw send-message failed with HTTP 502/m);
          assert.match(summary, /Check every channel before re-sending/);
          for (const text of [res.stdout, res.stderr, summary]) {
            assert.ok(!text.includes(VALID_API_KEY), "leaked API key");
            assert.ok(!text.includes(VALID_SESSION_ID), "leaked session_id");
          }

          // An unwritable summary must not change the outcome.
          const bad = await runCliAsync([...args, "--github-alerts"], {
            env: { ...env, GITHUB_STEP_SUMMARY: dir },
          });
          assert.equal(bad.status, 1);
          assert.match(bad.stdout, /^::error /);
          assert.match(bad.stderr, /HTTP 502[\s\S]*could not write job summary/);
        }
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects unknown CLI flags with exit code 2", () => {
    assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown argument/);
    const res = spawnSync(process.execPath, [SCRIPT_PATH, "--unknown-flag"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(res.status, 2);
  });
});

describe("GitHub Actions workflow contract & security for DOS Claw release announcements", () => {
  it("verifies opt-in announce-dosclaw job in .github/workflows/release.yml", () => {
    const raw = readFileSync(join(REPO_ROOT, ".github/workflows/release.yml"), "utf8");
    const block = extractJobBlock(raw, "announce-dosclaw");

    assert.match(block, /needs:\s*\[\s*github-release\s*,\s*publish-npm\s*,\s*publish-pypi\s*\]/);
    assert.match(
      block,
      /if:\s*always\(\)\s*&&\s*!cancelled\(\)\s*&&\s*needs\.github-release\.result == 'success'\s*&&\s*\(needs\.publish-npm\.result == 'success' \|\| needs\.publish-npm\.result == 'skipped'\)\s*&&\s*\(needs\.publish-pypi\.result == 'success' \|\| needs\.publish-pypi\.result == 'skipped'\)\s*&&\s*vars\.ENABLE_DOSCLAW_RELEASE_ANNOUNCE == 'true'/
    );
    assert.match(block, /continue-on-error:\s*true/);
    const timeoutMatch = block.match(/timeout-minutes:\s*(\d+)/);
    assert.ok(timeoutMatch, "announce-dosclaw job in release.yml must set timeout-minutes");
    assert.ok(
      Number(timeoutMatch[1]) >= 8,
      `Expected release.yml announce-dosclaw timeout-minutes >= 8 for 300s request, got ${timeoutMatch[1]}`
    );
    assert.match(block, /contents:\s*read/);
    assert.doesNotMatch(block, /contents:\s*write/);
    assert.doesNotMatch(block, /id-token:\s*write/);
    assert.match(block, /persist-credentials:\s*false/);
    assert.match(block, /DOSCLAW_LUAT_AGENT_ID:/);
    assert.match(block, /DOSCLAW_LUAT_API_KEY:\s*\$\{\{\s*secrets\.DOSCLAW_LUAT_API_KEY\s*\}\}/);
    assert.match(block, /DOSCLAW_ANNOUNCE_MODE:\s*\$\{\{\s*vars\.DOSCLAW_ANNOUNCE_MODE \|\| 'auto'\s*\}\}/);
    assert.match(block, /RELEASE_TAG:\s*\$\{\{\s*github\.ref_name\s*\}\}/);
    assert.match(block, /run:\s*node scripts\/announce-dosclaw-release\.mjs --if-configured --github-alerts/);
    assert.match(block, /issues:\s*write/);
    assert.doesNotMatch(block, /if:.*\bsecrets\./);
  });

  it("alert step opens one tracking issue per tag and comments on an existing one", () => {
    const raw = readFileSync(join(REPO_ROOT, ".github/workflows/release.yml"), "utf8");
    const step = extractJobBlock(raw, "announce-dosclaw")
      .split("      - name: Alert owner about failed announcement\n")[1];
    assert.ok(step, "alert step must exist");
    assert.match(step, /^        if: failure\(\)$/m);
    const script = step
      .split("        run: |\n")[1]
      .replace(/^ {10}/gm, "");
    assert.ok(!script.includes("${{"), "Never interpolate ${{ inside run:");

    const dir = mkdtempSync(join(tmpdir(), "announce-issue-"));
    try {
      const log = join(dir, "calls.log");
      writeFileSync(
        join(dir, "gh"),
        '#!/bin/sh\nif [ "$2" = list ]; then printf "%s" "$FAKE_EXISTING"; else printf "%s\\n" "$*" >> "$GH_LOG"; fi\n'
      );
      chmodSync(join(dir, "gh"), 0o755);
      for (const [existing, expected] of [
        ["", /^issue create --title DOS Claw release announcement failed: v0\.56\.0 --label line:law /],
        ["812", /^issue comment 812 /],
      ]) {
        writeFileSync(log, "");
        const res = spawnSync("bash", ["-c", script], {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            GH_LOG: log,
            FAKE_EXISTING: existing,
            RELEASE_TAG: "v0.56.0",
            RUN_URL: "https://github.com/DOS/Luat/actions/runs/1",
          },
        });
        assert.equal(res.status, 0, res.stderr);
        const calls = readFileSync(log, "utf8");
        assert.match(calls, expected);
        assert.match(calls, /^Run: https:\/\/github\.com\/DOS\/Luat\/actions\/runs\/1$/m);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verifies manual .github/workflows/announce-dosclaw-release.yml workflow", () => {
    const raw = readFileSync(
      join(REPO_ROOT, ".github/workflows/announce-dosclaw-release.yml"),
      "utf8"
    );
    const wf = parseSimpleYaml(raw);

    assert.deepEqual(wf.permissions, { contents: "read" });
    assert.deepEqual(Object.keys(wf.on ?? {}), ["workflow_dispatch"]);

    const inputs = wf.on?.workflow_dispatch?.inputs ?? {};
    assert.equal(inputs.tag?.required, true);
    assert.equal(inputs.tag?.type, "string");
    assert.equal(inputs.mode?.type, "choice");
    assert.equal(inputs.mode?.default, "auto");
    assert.deepEqual(inputs.mode?.options, ["auto", "draft"]);
    assert.equal(inputs.dry_run?.type, "boolean");
    assert.equal(inputs.dry_run?.default, true);

    const job = wf.jobs?.["announce-dosclaw"];
    assert.ok(job, "announce-dosclaw job must exist");
    assert.ok(
      Number(job["timeout-minutes"]) >= 8,
      `Expected announce-dosclaw-release.yml timeout-minutes >= 8 for 300s request, got ${job["timeout-minutes"]}`
    );
    assert.deepEqual(job.permissions, { contents: "read" });

    for (const step of job.steps ?? []) {
      if (step.uses !== undefined) {
        assert.match(String(step.uses), SHA40_RE);
        if (String(step.uses).startsWith("actions/checkout@")) {
          assert.equal(step.with?.["persist-credentials"], false);
        }
      }
      if (step.run !== undefined) {
        assert.ok(!String(step.run).includes("${{"), "Never interpolate ${{ inside run:");
      }
    }

    for (const [idx, line] of raw.split(/\r?\n/).entries()) {
      if (line.includes("${{")) {
        assert.match(
          line,
          /^\s*[A-Z][A-Z0-9_]*:\s*\$\{\{/,
          `announce-dosclaw-release.yml line ${idx + 1}: \${{ expression only allowed in env:`
        );
      }
    }
  });
});
