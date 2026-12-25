import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  SAMPLE_RELEASE_CHANGELOG,
  buildReleaseAnnouncementPrompt,
  createMockDirectAgentChatServer,
  extractChangelogSectionIfStructured,
  runOfflineLoopbackSelfTest,
  sendDirectAgentMessage,
  validateBlueprintKit,
} from "../src/agent-chat-harness.mjs";
import { runCli } from "../src/cli.mjs";
import { BILINGUAL_DISCLAIMER, KIT_VERSION } from "../src/security.mjs";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440567";
const VALID_API_KEY = "dos_ag_test_secret_987654321";

function createMemoryStream() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
    },
    toString() {
      return chunks.join("");
    },
  };
}

describe("Direct Agent Chat API offline loopback harness", () => {
  it("supports zero-HTTP dry-run with full secret redaction", async () => {
    const prompt = buildReleaseAnnouncementPrompt({
      tag: `v${KIT_VERSION}`,
      releaseDate: "2026-12-24",
      changelogBody: SAMPLE_RELEASE_CHANGELOG,
      mode: "draft",
    });

    const result = await sendDirectAgentMessage({
      prompt,
      idempotencyKey: `dos-luat-release-v${KIT_VERSION}`,
      dryRun: true,
      agentId: VALID_UUID,
      apiKey: VALID_API_KEY,
    });

    assert.equal(result.status, "dry-run");
    assert.equal(result.baseUrl, "https://api.dos.ai");
    assert.equal(
      result.requests.createSession.url,
      `https://api.dos.ai/v1/agent/${VALID_UUID}/sessions`
    );
    assert.equal(
      result.requests.sendMessage.headers["Idempotency-Key"],
      `dos-luat-release-v${KIT_VERSION}`
    );
    assert.equal(result.requests.sendMessage.body.stream, false);
    assert.equal(result.requests.sendMessage.body.type, "user.message");

    const serialized = JSON.stringify(result);
    assert.ok(!serialized.includes(VALID_API_KEY));
    assert.ok(serialized.includes("dos_ag_[REDACTED]"));
    assert.ok(serialized.includes("ses_[REDACTED]"));
  });

  it("executes full session + message round-trips on loopback server (draft, replay, auto, legal Q&A)", async () => {
    const report = await runOfflineLoopbackSelfTest();
    assert.equal(report.ok, true);
    assert.equal(report.checks.dryRunStatus, "dry-run");
    assert.deepEqual(report.checks.draftChannels, ["telegram", "discord", "zalo", "facebook"]);
    assert.equal(report.checks.idempotentReplay, true);
    assert.deepEqual(report.checks.autoPublishedChannels, [
      "telegram",
      "discord",
      "zalo",
      "facebook",
    ]);
    assert.equal(report.checks.legalQaDecision, "HOLD_FOR_LEGAL_REVIEW");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
  });

  it("blocks redirects, mismatched agent_id, oversized responses, and redacts secrets on HTTP 500", async () => {
    // 1. Redirect blocked fail-closed
    const redirectMock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
      faultMode: "redirect",
    });
    try {
      await assert.rejects(
        () =>
          sendDirectAgentMessage({
            prompt: "hello",
            idempotencyKey: "redir-test",
            baseUrl: redirectMock.baseUrl,
            allowLoopbackForTest: true,
            agentId: VALID_UUID,
            apiKey: VALID_API_KEY,
          }),
        /create-session/
      );
    } finally {
      await redirectMock.close();
    }

    // 2. Mismatched agent_id in session response rejected
    const mismatchMock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
      faultMode: "mismatched_agent_id",
    });
    try {
      await assert.rejects(
        () =>
          sendDirectAgentMessage({
            prompt: "hello",
            idempotencyKey: "mismatch-test",
            baseUrl: mismatchMock.baseUrl,
            allowLoopbackForTest: true,
            agentId: VALID_UUID,
            apiKey: VALID_API_KEY,
          }),
        /agent_id mismatch/
      );
    } finally {
      await mismatchMock.close();
    }

    // 3. Oversized response rejected
    const bigMock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
      faultMode: "oversized_session",
    });
    try {
      await assert.rejects(
        () =>
          sendDirectAgentMessage({
            prompt: "hello",
            idempotencyKey: "big-test",
            baseUrl: bigMock.baseUrl,
            allowLoopbackForTest: true,
            agentId: VALID_UUID,
            apiKey: VALID_API_KEY,
          }),
        /exceeds maximum allowed size/
      );
    } finally {
      await bigMock.close();
    }

    // 4. HTTP 500 echoing dos_ag_* and ses_* is fully redacted
    const errMock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
      faultMode: "message_500_with_secret",
    });
    try {
      let caught = null;
      try {
        await sendDirectAgentMessage({
          prompt: "hello",
          idempotencyKey: "err-redact-test",
          baseUrl: errMock.baseUrl,
          allowLoopbackForTest: true,
          agentId: VALID_UUID,
          apiKey: VALID_API_KEY,
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught);
      assert.match(caught.message, /HTTP 500/);
      assert.ok(!caught.message.includes(VALID_API_KEY));
      assert.ok(!caught.message.includes("ses_mock_"));
      assert.ok(!caught.message.includes("whsec_leaked_500_value"));
      assert.ok(!caught.message.includes("opaque_500_key"));
      assert.ok(caught.message.includes("[REDACTED]"));
    } finally {
      await errMock.close();
    }

    // 5. HTTP 200 containing escaped quotes around a Bearer token preserves valid parsed JSON after redaction
    const escapedMock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
      faultMode: "message_200_escaped_secret",
    });
    try {
      const res = await sendDirectAgentMessage({
        prompt: "delivery check",
        idempotencyKey: "escaped-secret-test",
        baseUrl: escapedMock.baseUrl,
        allowLoopbackForTest: true,
        agentId: VALID_UUID,
        apiKey: VALID_API_KEY,
      });
      assert.equal(res.status, "sent");
      assert.equal(res.responseType, "assistant.message");
      assert.ok(res.assistantResponse && typeof res.assistantResponse === "object");
      assert.ok(!JSON.stringify(res.assistantResponse).includes(VALID_API_KEY));
      assert.ok(!JSON.stringify(res.assistantResponse).includes("ses_mock_"));
      assert.ok(res.assistantResponse.note.includes("[REDACTED]"));
    } finally {
      await escapedMock.close();
    }
  });

  it("enforces CLI live-send safety, default draft mode, distinct prompt Idempotency-Keys, and --channels scoping", async () => {
    // Live send without --changelog-file or --prompt must exit 2
    const errOut = createMemoryStream();
    const liveMissingCode = await runCli(["send", "--tag", "v0.48.0"], {
      env: {
        DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
        DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
      },
      stdout: createMemoryStream(),
      stderr: errOut,
    });
    assert.equal(liveMissingCode, 2);
    assert.match(errOut.toString(), /requires explicit --changelog-file/);

    // Dry-run defaults to draft mode and scopes prompt to requested --channels
    const scopedOut = createMemoryStream();
    const scopedCode = await runCli(
      ["send", "--tag", "v0.48.0", "--channels", "telegram", "--dry-run"],
      {
        env: {
          DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
          DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
        },
        stdout: scopedOut,
        stderr: createMemoryStream(),
      }
    );
    assert.equal(scopedCode, 0);
    const scopedParsed = JSON.parse(scopedOut.toString());
    const scopedPromptText = scopedParsed.requests.sendMessage.body.content[0].text;
    assert.match(scopedPromptText, /CHẾ ĐỘ THỰC THI: DRAFT/);
    assert.match(scopedPromptText, /KÊNH MỤC TIÊU: telegram/);
    assert.doesNotMatch(scopedPromptText, /2026-12-24/);

    // Two distinct --prompt invocations derive distinct Idempotency-Keys and never collide with release key
    const p1Out = createMemoryStream();
    const p2Out = createMemoryStream();
    assert.equal(
      await runCli(["send", "--prompt", "Kiểm tra Nghị định 168/2025/NĐ-CP", "--dry-run"], {
        env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
        stdout: p1Out,
        stderr: createMemoryStream(),
      }),
      0
    );
    assert.equal(
      await runCli(["send", "--prompt", "Tra cứu TTHC 1.001193", "--dry-run"], {
        env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
        stdout: p2Out,
        stderr: createMemoryStream(),
      }),
      0
    );
    const key1 = JSON.parse(p1Out.toString()).idempotencyKey;
    const key2 = JSON.parse(p2Out.toString()).idempotencyKey;
    assert.match(key1, /^dos-luat-prompt-[0-9a-f]{16}$/);
    assert.match(key2, /^dos-luat-prompt-[0-9a-f]{16}$/);
    assert.notEqual(key1, key2);

    // Loopback live send: draft followed by auto for the SAME tag using default keys must NOT replay draft
    const mock = await createMockDirectAgentChatServer({
      expectedAgentId: VALID_UUID,
      expectedApiKey: VALID_API_KEY,
    });
    try {
      const draftOut = createMemoryStream();
      const draftCode = await runCli(
        [
          "send",
          "--tag",
          `v${KIT_VERSION}`,
          "--mode",
          "draft",
          "--channels",
          "telegram",
          "--changelog-file",
          "README.md",
          "--base-url",
          mock.baseUrl,
          "--allow-loopback-for-test",
        ],
        {
          env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
          cwd: new URL("..", import.meta.url).pathname,
          stdout: draftOut,
          stderr: createMemoryStream(),
        }
      );
      assert.equal(draftCode, 0);
      const draftResult = JSON.parse(draftOut.toString());
      assert.equal(draftResult.assistantResponse.mode, "draft");
      assert.deepEqual(draftResult.assistantResponse.published_channels, []);

      const chOut = createMemoryStream();
      const chCode = await runCli(
        [
          "send",
          "--tag",
          `v${KIT_VERSION}`,
          "--mode",
          "auto",
          "--channels",
          "telegram",
          "--changelog-file",
          "README.md",
          "--base-url",
          mock.baseUrl,
          "--allow-loopback-for-test",
        ],
        {
          env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
          cwd: new URL("..", import.meta.url).pathname,
          stdout: chOut,
          stderr: createMemoryStream(),
        }
      );
      assert.equal(chCode, 0);
      const chResult = JSON.parse(chOut.toString());
      assert.equal(chResult.assistantResponse.mode, "auto");
      assert.equal(chResult.assistantResponse.idempotent_replay, false);
      assert.notEqual(chResult.idempotencyKey, draftResult.idempotencyKey);
      assert.deepEqual(chResult.assistantResponse.published_channels, ["telegram"]);
    } finally {
      await mock.close();
    }

    // Blank --mode "" or --mode= fails closed (exit 2); whitespace env safely falls back to draft
    for (const badModeArgv of [
      ["send", "--tag", "v0.48.0", "--mode", "", "--dry-run"],
      ["send", "--tag", "v0.48.0", "--mode=", "--dry-run"],
    ]) {
      const code = await runCli(badModeArgv, {
        env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
        stdout: createMemoryStream(),
        stderr: createMemoryStream(),
      });
      assert.equal(code, 2);
    }
    const wsEnvOut = createMemoryStream();
    assert.equal(
      await runCli(["send", "--tag", "v0.48.0", "--dry-run"], {
        env: {
          DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
          DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
          DOSCLAW_ANNOUNCE_MODE: "   ",
        },
        stdout: wsEnvOut,
        stderr: createMemoryStream(),
      }),
      0
    );
    assert.match(
      JSON.parse(wsEnvOut.toString()).requests.sendMessage.body.content[0].text,
      /CHẾ ĐỘ THỰC THI: DRAFT/
    );

    // Order invariance: --channels discord,telegram produces identical Idempotency-Key & prompt as telegram,discord
    const orderAOut = createMemoryStream();
    const orderBOut = createMemoryStream();
    assert.equal(
      await runCli(["send", "--tag", "v0.48.0", "--channels", "telegram,discord", "--dry-run"], {
        env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
        stdout: orderAOut,
        stderr: createMemoryStream(),
      }),
      0
    );
    assert.equal(
      await runCli(["send", "--tag", "v0.48.0", "--channels", "discord,telegram,discord", "--dry-run"], {
        env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
        stdout: orderBOut,
        stderr: createMemoryStream(),
      }),
      0
    );
    assert.equal(
      JSON.parse(orderAOut.toString()).idempotencyKey,
      JSON.parse(orderBOut.toString()).idempotencyKey
    );

    // Structured CHANGELOG extraction supports dated bracketed headings, [Unreleased], and unbracketed v-prefixed headings
    const keepAChangelog = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "- Pending item",
      "",
      "## [0.48.0] - 2026-12-24",
      "- Added DOS Claw kit",
      "",
      "## [0.42.0] - 2026-12-01",
      "- Older bracketed item",
    ].join("\n");
    const extractedKeep = extractChangelogSectionIfStructured(keepAChangelog, "v0.48.0");
    assert.equal(extractedKeep.releaseDate, "2026-12-24");
    assert.ok(extractedKeep.body.includes("Added DOS Claw kit"));
    assert.ok(!extractedKeep.body.includes("Older bracketed item"));
    assert.ok(!extractedKeep.body.includes("Pending item"));

    const datedBracketedOnly = [
      "# Changelog",
      "",
      "## [0.48.0] - 2026-12-24",
      "- Added DOS Claw kit",
      "",
      "## [0.42.0] - 2026-12-01",
      "- Older bracketed item",
    ].join("\n");
    const extractedDatedOnly = extractChangelogSectionIfStructured(datedBracketedOnly, "v0.48.0");
    assert.ok(extractedDatedOnly.body.includes("Added DOS Claw kit"));
    assert.ok(!extractedDatedOnly.body.includes("Older bracketed item"));
    assert.throws(
      () => extractChangelogSectionIfStructured(datedBracketedOnly, "v0.99.0"),
      /Could not find section/
    );

    const unbracketed = [
      "# Changelog",
      "",
      "## v0.48.0 - 2026-12-24",
      "- Added DOS Claw kit",
      "",
      "## v0.42.0 - 2026-12-01",
      "- Older unbracketed item",
    ].join("\n");
    const extractedUnbracketed = extractChangelogSectionIfStructured(unbracketed, "v0.42.0");
    assert.equal(extractedUnbracketed.releaseDate, "2026-12-01");
    assert.ok(extractedUnbracketed.body.includes("Older unbracketed item"));
    assert.ok(!extractedUnbracketed.body.includes("Added DOS Claw kit"));

    // Deep JSON redaction preserves valid JSON when prompt contains Authorization: "Basic ..."
    const quotedAuthOut = createMemoryStream();
    assert.equal(
      await runCli(
        ["send", "--prompt", 'Header Authorization: "Basic secret_tok_999" check', "--dry-run"],
        {
          env: { DOSCLAW_LUAT_AGENT_ID: VALID_UUID, DOSCLAW_LUAT_API_KEY: VALID_API_KEY },
          stdout: quotedAuthOut,
          stderr: createMemoryStream(),
        }
      ),
      0
    );
    const parsedQuoted = JSON.parse(quotedAuthOut.toString());
    assert.ok(!JSON.stringify(parsedQuoted).includes("secret_tok_999"));
    assert.ok(
      parsedQuoted.requests.sendMessage.body.content[0].text.includes("[REDACTED]")
    );
  });

  it("runs CLI commands (validate, harness, render-broadcast, send --dry-run) cleanly offline", async () => {
    const kitCheck = validateBlueprintKit();
    assert.equal(kitCheck.ok, true, `Blueprint validation failed: ${kitCheck.errors.join("; ")}`);
    assert.equal(kitCheck.toolCount, 22);

    for (const argv of [
      ["validate"],
      ["harness"],
      ["render-broadcast", "--tag", `v${KIT_VERSION}`, "--mode", "draft"],
      ["send", "--tag", `v${KIT_VERSION}`, "--mode", "draft", "--dry-run"],
    ]) {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(argv, {
        env: {
          DOSCLAW_LUAT_AGENT_ID: VALID_UUID,
          DOSCLAW_LUAT_API_KEY: VALID_API_KEY,
        },
        stdout,
        stderr,
      });
      assert.equal(code, 0, `CLI ${argv.join(" ")} failed: ${stderr.toString()}`);
      assert.ok(!stdout.toString().includes(VALID_API_KEY));
      assert.ok(!stderr.toString().includes(VALID_API_KEY));
      const parsed = JSON.parse(stdout.toString());
      assert.ok(parsed && typeof parsed === "object");
    }
  });
});
