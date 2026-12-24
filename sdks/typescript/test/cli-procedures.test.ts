import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runCli, type CliIo } from "../src/cli.js";

function createTestIo(
  overrides: Partial<CliIo> = {}
): {
  io: CliIo;
  stdout: string[];
  stderr: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIo = {
    env: {},
    stdout: (line: string) => stdout.push(line),
    stderr: (line: string) => stderr.push(line),
    ...overrides,
  };
  return { io, stdout, stderr };
}

describe("dos-law-check procedures CLI", () => {
  it("prints procedures help on --help and bare invocation", async () => {
    const h1 = createTestIo();
    assert.equal(await runCli(["procedures", "--help"], h1.io), 0);
    assert.match(h1.stdout.join("\n"), /dos-law-check procedures/);
    assert.match(h1.stdout.join("\n"), /--validate-code/);

    const h2 = createTestIo();
    assert.equal(await runCli(["procedures"], h2.io), 0);
    assert.match(h2.stdout.join("\n"), /dos-law-check procedures/);
  });

  it("validates procedure codes and slugs offline with --validate-code", async () => {
    const okPlain = createTestIo();
    assert.equal(
      await runCli(["procedures", "--validate-code", "2.002043"], okPlain.io),
      0
    );
    assert.equal(okPlain.stdout.join("\n"), "2.002043");

    const okJson = createTestIo();
    assert.equal(
      await runCli(
        [
          "procedures",
          "--validate-code",
          "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
          "--json",
        ],
        okJson.io
      ),
      0
    );
    const parsedOk = JSON.parse(okJson.stdout.join("\n")) as Record<
      string,
      unknown
    >;
    assert.equal(parsedOk["valid"], true);
    assert.equal(
      parsedOk["normalized"],
      "2-002043-dang-ky-thanh-lap-cong-ty-co-phan"
    );

    const badPlain = createTestIo();
    assert.equal(
      await runCli(["procedures", "--validate-code", "../etc/passwd"], badPlain.io),
      1
    );
    assert.match(badPlain.stderr.join("\n"), /invalid procedure code/i);

    const badJson = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "--validate-code", "2..002043", "--json"],
        badJson.io
      ),
      1
    );
    const parsedBad = JSON.parse(badJson.stdout.join("\n")) as Record<
      string,
      unknown
    >;
    assert.equal(parsedBad["valid"], false);
    assert.equal(parsedBad["normalized"], null);
    assert.equal(typeof parsedBad["reason"], "string");
  });

  it("rejects combining --validate-code with a subcommand", async () => {
    const t = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "search", "--validate-code", "2.002043"],
        t.io
      ),
      1
    );
    assert.match(t.stderr.join("\n"), /cannot be combined/);
  });

  it("supports procedures search --mock with filters and JSON output", async () => {
    const plain = createTestIo();
    assert.equal(
      await runCli(["procedures", "search", "công ty", "--mock"], plain.io),
      0
    );
    const plainOut = plain.stdout.join("\n");
    assert.match(plainOut, /2\.002043/);
    assert.match(plainOut, /\[DRIFT ALERT\]/);

    const filtered = createTestIo();
    assert.equal(
      await runCli(
        [
          "procedures",
          "search",
          "--level",
          "ministry",
          "--agency-code",
          "G16",
          "--full-process",
          "--page",
          "1",
          "--page-size",
          "10",
          "--mock",
          "--json",
        ],
        filtered.io
      ),
      0
    );
    const parsed = JSON.parse(filtered.stdout.join("\n")) as {
      items: Array<{ procedure_code: string; is_ministry: boolean }>;
      pagination: { page: number; page_size: number; total_items: number };
      filters: { level: string; agency_code: string; full_process: boolean };
    };
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0]!.procedure_code, "1.004602");
    assert.equal(parsed.items[0]!.is_ministry, true);
    assert.equal(parsed.pagination.page_size, 10);
    assert.equal(parsed.filters.level, "ministry");
    assert.equal(parsed.filters.agency_code, "G16");
    assert.equal(parsed.filters.full_process, true);
  });

  it("validates search flags pre-HTTP (including --page-size <= 50 and --level)", async () => {
    const badSize = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "search", "--page-size", "51", "--mock"],
        badSize.io
      ),
      1
    );
    assert.match(badSize.stderr.join("\n"), /--page-size must be an integer between 1 and 50/);

    const badLevel = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "search", "--level", "district", "--mock"],
        badLevel.io
      ),
      1
    );
    assert.match(badLevel.stderr.join("\n"), /--level must be one of ministry, province, ward/);

    const bothQueries = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "search", "foo", "--query", "bar", "--mock"],
        bothQueries.io
      ),
      1
    );
    assert.match(bothQueries.stderr.join("\n"), /not both/);
  });

  it("supports procedures detail --mock in plain and JSON modes", async () => {
    const plain = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "detail", "2.002043", "--as-of", "2026-12-23", "--mock"],
        plain.io
      ),
      0
    );
    const out = plain.stdout.join("\n");
    assert.match(out, /Procedure: 2\.002043/);
    assert.match(out, /DRIFT: amended/);
    assert.match(out, /https:\/\/dichvucong\.gov\.vn\//);

    const bySlugJson = createTestIo();
    assert.equal(
      await runCli(
        [
          "procedures",
          "detail",
          "1-001193-dang-ky-khai-sinh",
          "--mock",
          "--json",
        ],
        bySlugJson.io
      ),
      0
    );
    const detail = JSON.parse(bySlugJson.stdout.join("\n")) as {
      procedure_code: string;
      slug: string;
      is_ward: boolean;
    };
    assert.equal(detail.procedure_code, "1.001193");
    assert.equal(detail.is_ward, true);

    const invalidCode = createTestIo();
    assert.equal(
      await runCli(["procedures", "detail", "../bad", "--mock"], invalidCode.io),
      1
    );
    assert.match(invalidCode.stderr.join("\n"), /invalid procedure code/i);

    const invalidDate = createTestIo();
    assert.equal(
      await runCli(
        ["procedures", "detail", "2.002043", "--as-of", "2026-02-30", "--mock"],
        invalidDate.io
      ),
      1
    );
    assert.match(invalidDate.stderr.join("\n"), /YYYY-MM-DD/);
  });

  it("calls live REST endpoints, enforces --base-url, and redacts API keys on errors", async () => {
    const badBase = createTestIo({ env: { DOS_API_KEY: "dos_sk_secret_123456" } });
    assert.equal(
      await runCli(
        [
          "procedures",
          "search",
          "--base-url",
          "http://evil.example.com/v1/law",
        ],
        badBase.io
      ),
      1
    );
    assert.match(badBase.stderr.join("\n"), /--base-url must use https:\/\//);

    const secretKey = "dos_sk_super_secret_proc_key_999";
    let capturedUrl = "";
    const liveOk = createTestIo({
      env: { DOS_API_KEY: secretKey },
      fetch: async (input) => {
        capturedUrl = String(input);
        return new Response(
          JSON.stringify({
            items: [],
            pagination: { page: 1, page_size: 5, total_items: 0, total_pages: 0 },
            filters: {
              q: "khai sinh",
              level: "ward",
              agency_code: null,
              category: null,
              full_process: null,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });
    assert.equal(
      await runCli(
        [
          "procedures",
          "search",
          "khai sinh",
          "--level",
          "ward",
          "--page-size",
          "5",
          "--base-url",
          "http://127.0.0.1:4010/v1/law",
          "--json",
        ],
        liveOk.io
      ),
      0
    );
    const parsedUrl = new URL(capturedUrl);
    assert.equal(parsedUrl.pathname, "/v1/law/procedures");
    assert.equal(parsedUrl.searchParams.get("q"), "khai sinh");
    assert.equal(parsedUrl.searchParams.get("level"), "ward");
    assert.equal(parsedUrl.searchParams.get("page_size"), "5");

    // Verify secret redaction when server echoes the API key in error message
    const leakTest = createTestIo({
      env: { DOS_API_KEY: secretKey },
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              type: "authentication_error",
              code: "UNAUTHORIZED",
              message: `Rejected key ${secretKey} in Authorization: Bearer ${secretKey}`,
              request_id: "req_leak_check",
            },
          }),
          { status: 401, headers: { "content-type": "application/json" } }
        ),
    });
    assert.equal(
      await runCli(
        [
          "procedures",
          "detail",
          "2.002043",
          "--base-url",
          "http://127.0.0.1:4010/v1/law",
        ],
        leakTest.io
      ),
      1
    );
    const errText = leakTest.stderr.join("\n");
    assert.equal(errText.includes(secretKey), false);
    assert.match(errText, /\[REDACTED\]/);
  });
});
