import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import * as gitlabGate from "../workflows/gitlab-ci/scripts/gitlab-legal-gate.mjs";
import * as bitbucketGate from "../workflows/bitbucket-pipelines/scripts/bitbucket-legal-gate.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const GITLAB_DIR = join(REPO_ROOT, "workflows", "gitlab-ci");
const BITBUCKET_DIR = join(REPO_ROOT, "workflows", "bitbucket-pipelines");
const GITLAB_SCRIPT = join(GITLAB_DIR, "scripts", "gitlab-legal-gate.mjs");
const BITBUCKET_SCRIPT = join(BITBUCKET_DIR, "scripts", "bitbucket-legal-gate.mjs");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const HARDCODED_SECRET_RE =
  /\bdos_sk_(?!REPLACE_ME\b|test_|mock_|loopback_|example|placeholder)[A-Za-z0-9]{16,}\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const SECRET_ECHO_RE = /(?:set\s+-x|echo\b[^\n]*DOS_API_KEY|printf\b[^\n]*DOS_API_KEY|\bprintenv\b)/;

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function runNodeCli(scriptPath, args, { cwd = REPO_ROOT, env = {} } = {}) {
  const mergedEnv = { ...process.env, ...env };
  if (!("DOS_API_KEY" in env)) {
    delete mergedEnv.DOS_API_KEY;
  }
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd,
      env: mergedEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? ""),
    };
  }
}

async function withMockLawServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/v1/law`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

describe("GitLab CI & Bitbucket Pipelines Legal Compliance Templates (Issue #577)", () => {
  it("contains all required files, zero-dependency package.json manifests pinned at 0.49.0, and clean contract hygiene", () => {
    const requiredGitLab = [
      "package.json",
      "legal-citation-audit.yml",
      "vendor-risk-gate.yml",
      "legal-watch-digest.yml",
      ".gitlab-ci.example.yml",
      "scripts/gitlab-legal-gate.mjs",
      "samples/compliance-policy.md",
      "samples/vendors.csv",
      "README.md",
      "README.vi.md",
    ];
    for (const rel of requiredGitLab) {
      assert.ok(existsSync(join(GITLAB_DIR, rel)), `Missing workflows/gitlab-ci/${rel}`);
    }

    const requiredBitbucket = [
      "package.json",
      "bitbucket-pipelines.yml",
      "scripts/bitbucket-legal-gate.mjs",
      "samples/compliance-policy.md",
      "samples/vendors.csv",
      "README.md",
      "README.vi.md",
    ];
    for (const rel of requiredBitbucket) {
      assert.ok(
        existsSync(join(BITBUCKET_DIR, rel)),
        `Missing workflows/bitbucket-pipelines/${rel}`
      );
    }

    for (const [label, dir] of [
      ["gitlab-ci", GITLAB_DIR],
      ["bitbucket-pipelines", BITBUCKET_DIR],
    ]) {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      assert.equal(pkg.version, "0.49.0", `${label} package.json version must be 0.49.0`);
      assert.equal(pkg.type, "module", `${label} package.json must be ESM`);
      assert.equal(pkg.license, "Apache-2.0", `${label} package.json license must be Apache-2.0`);
      assert.deepEqual(pkg.dependencies, {}, `${label} package.json must have empty dependencies`);
      assert.equal(
        Object.keys(pkg.devDependencies || {}).length,
        0,
        `${label} package.json must have zero devDependencies`
      );

      for (const file of collectFiles(dir)) {
        const text = readFileSync(file, "utf8");
        assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${file}`);
        assert.ok(!TENANT_ORG_ID_RE.test(text), `tenant_org_id found in ${file}`);
        assert.ok(!HARDCODED_SECRET_RE.test(text), `Hardcoded secret found in ${file}`);
        assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${file}`);
        if (/\.ya?ml$/i.test(file)) {
          const nonCommentText = text
            .split(/\r?\n/)
            .filter((line) => !/^\s*#/.test(line))
            .join("\n");
          assert.ok(!SECRET_ECHO_RE.test(nonCommentText), `Potential secret logging pattern in ${file}`);
        }
      }
    }
  });

  it("validates YAML syntax, pinned node:22-alpine, @dos.ai/law@0.49.0, and canonical endpoints across all GitLab & Bitbucket templates", () => {
    const gitlabYamlFiles = [
      "legal-citation-audit.yml",
      "vendor-risk-gate.yml",
      "legal-watch-digest.yml",
      ".gitlab-ci.example.yml",
    ];
    for (const file of gitlabYamlFiles) {
      const raw = readFileSync(join(GITLAB_DIR, file), "utf8");
      const parsed = parseSimpleYaml(raw);
      assert.ok(parsed && typeof parsed === "object", `${file} must parse as valid YAML`);
      assert.ok(raw.includes("@dos.ai/law@0.49.0"), `${file} must pin @dos.ai/law@0.49.0`);
      assert.ok(raw.includes("https://api.dos.ai/v1/law"), `${file} must target https://api.dos.ai/v1/law`);
      assert.ok(!/DOS_API_KEY\s*:\s*["']?dos_sk_/i.test(raw), `${file} must never hardcode DOS_API_KEY`);
    }

    for (const tmpl of ["legal-citation-audit.yml", "vendor-risk-gate.yml", "legal-watch-digest.yml"]) {
      const raw = readFileSync(join(GITLAB_DIR, tmpl), "utf8");
      assert.ok(raw.includes("image: node:22-alpine"), `${tmpl} must pin image: node:22-alpine`);
      assert.ok(raw.includes("codequality:"), `${tmpl} must declare artifacts.reports.codequality`);
    }

    const exampleYaml = readFileSync(join(GITLAB_DIR, ".gitlab-ci.example.yml"), "utf8");
    assert.ok(exampleYaml.includes("include:"), ".gitlab-ci.example.yml must demonstrate include:");
    assert.ok(exampleYaml.includes("legal-citation-audit.yml"));
    assert.ok(exampleYaml.includes("vendor-risk-gate.yml"));
    assert.ok(exampleYaml.includes("legal-watch-digest.yml"));

    const bbRaw = readFileSync(join(BITBUCKET_DIR, "bitbucket-pipelines.yml"), "utf8");
    const bbParsed = parseSimpleYaml(bbRaw);
    assert.ok(bbParsed && typeof bbParsed === "object", "bitbucket-pipelines.yml must parse as YAML");
    assert.ok(bbRaw.includes("image: node:22-alpine"), "bitbucket-pipelines.yml must pin node:22-alpine");
    assert.ok(bbRaw.includes("@dos.ai/law@0.49.0"), "bitbucket-pipelines.yml must pin @dos.ai/law@0.49.0");
    assert.ok(bbRaw.includes("https://api.dos.ai/v1/law"));
    assert.ok(bbRaw.includes("pull-requests:"));
    assert.ok(bbRaw.includes("legal-watch-digest:"));
    assert.ok(bbRaw.includes("vendor-risk-gate:"));
  });

  it("verifies bilingual EN/VI READMEs with language switchers, canonical URLs, and non-professional-advice disclaimers", () => {
    for (const dir of [GITLAB_DIR, BITBUCKET_DIR]) {
      const en = readFileSync(join(dir, "README.md"), "utf8");
      const vi = readFileSync(join(dir, "README.vi.md"), "utf8");

      assert.ok(en.includes("./README.vi.md"), `${dir}/README.md missing VI switcher`);
      assert.ok(vi.includes("./README.md"), `${dir}/README.vi.md missing EN switcher`);

      for (const url of ["https://api.dos.ai/v1/law", "https://luat.app/", "https://dichvucong.gov.vn/"]) {
        assert.ok(en.includes(url), `${dir}/README.md missing ${url}`);
        assert.ok(vi.includes(url), `${dir}/README.vi.md missing ${url}`);
      }

      assert.match(en, /Not legal advice/i);
      assert.match(en, /not tax advice/i);
      assert.match(en, /not professional advice/i);
      assert.match(vi, /Không phải tư vấn pháp lý/i);
      assert.match(vi, /không phải tư vấn thuế/i);
      assert.match(vi, /tư vấn chuyên môn/i);
    }
  });

  it("enforces #545 offline parity (01/2021/NĐ-CP -> 168/2025/NĐ-CP, DVCQG 1.001193/1.004602/2.002043, HS codes) on both runners", () => {
    for (const [name, mod] of [
      ["gitlab", gitlabGate],
      ["bitbucket", bitbucketGate],
    ]) {
      assert.equal(mod.OFFLINE_PROCEDURE_FIXTURES["1.001193"]?.name, "Đăng ký khai sinh", name);
      assert.equal(
        mod.OFFLINE_PROCEDURE_FIXTURES["1.004602"]?.name,
        "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
        name
      );
      const corp = mod.OFFLINE_PROCEDURE_FIXTURES["2.002043"];
      assert.equal(corp?.has_drift_alert, true, name);
      const basis = corp.legal_bases.find((b) => b.doc_number === "01/2021/NĐ-CP");
      assert.equal(basis?.effectiveness_status, "expired", name);
      assert.match(basis?.drift_message || "", /168\/2025\/NĐ-CP/, name);

      // Point-in-time evaluation of Decree 01/2021/NĐ-CP
      const expired = mod.evaluateCitationOffline(
        { kind: "canonical_uri", canonicalUri: "vn/nd/2021/01-nd-cp", invalid: false, warnings: [] },
        "2026-07-01"
      );
      assert.equal(expired.status, "SUPERSEDED");
      assert.equal(expired.replacementDocNumber, "168/2025/NĐ-CP");
      assert.equal(expired.hasIssue, true);

      const activeBefore = mod.evaluateCitationOffline(
        { kind: "canonical_uri", canonicalUri: "vn/nd/2021/01-nd-cp", invalid: false, warnings: [] },
        "2024-06-01"
      );
      assert.equal(activeBefore.status, "VALID");
      assert.equal(activeBefore.hasIssue, false);

      const notYet = mod.evaluateCitationOffline(
        { kind: "canonical_uri", canonicalUri: "vn/nd/2021/01-nd-cp", invalid: false, warnings: [] },
        "2020-12-31"
      );
      assert.equal(notYet.status, "NOT_YET_EFFECTIVE");
      assert.equal(notYet.hasIssue, true);

      // Asia/Ho_Chi_Minh timezone date rollover (UTC 20:00 -> ICT 03:00 next day)
      assert.equal(mod.formatVietnamIsoDate(new Date("2026-12-24T20:00:00Z")), "2026-12-25");
    }
  });

  it("executes GitLab runner CLI offline across citation, vendor-risk, and digest modes with valid CodeQuality JSON", () => {
    const tmp = mkdtempSync(join(tmpdir(), "dos-gitlab-ci-"));
    try {
      const samplePolicy = readFileSync(join(GITLAB_DIR, "samples/compliance-policy.md"), "utf8");
      const sampleVendors = readFileSync(join(GITLAB_DIR, "samples/vendors.csv"), "utf8");
      writeFileSync(join(tmp, "policy.md"), samplePolicy, "utf8");
      writeFileSync(join(tmp, "vendors.csv"), sampleVendors, "utf8");
      writeFileSync(
        join(tmp, "clean-vendors.csv"),
        "tax_code,vendor_name,invoice_date\n0100109106,Clean Corp,2026-06-15\n",
        "utf8"
      );

      // 1. Citation audit with --fail-on-issues -> exits 1 due to 01/2021/NĐ-CP & 2.002043 drift
      const citRes = runNodeCli(
        GITLAB_SCRIPT,
        [
          "--mode",
          "citation",
          "--offline",
          "--as-of",
          "2026-07-01",
          "--paths",
          "policy.md",
          "--output-codequality",
          "out/gl-codequality.json",
          "--output-summary",
          "out/summary.md",
          "--fail-on-issues",
        ],
        { cwd: tmp }
      );
      assert.equal(citRes.status, 1, `Expected exit 1 on superseded decree/drift: ${citRes.stderr}`);

      const cq = JSON.parse(readFileSync(join(tmp, "out/gl-codequality.json"), "utf8"));
      assert.ok(Array.isArray(cq) && cq.length >= 2, "CodeQuality JSON must be non-empty array");
      const fingerprints = new Set();
      for (const issue of cq) {
        assert.equal(typeof issue.description, "string");
        assert.ok(issue.description.length > 0);
        assert.equal(typeof issue.check_name, "string");
        assert.ok(issue.check_name.startsWith("dos-law/"));
        assert.equal(typeof issue.fingerprint, "string");
        assert.ok(/^[0-9a-f]{32}$/.test(issue.fingerprint));
        assert.ok(!fingerprints.has(issue.fingerprint), "Fingerprints must be unique");
        fingerprints.add(issue.fingerprint);
        assert.ok(gitlabGate.VALID_GITLAB_SEVERITIES.has(issue.severity));
        assert.equal(typeof issue.location?.path, "string");
        assert.ok(!issue.location.path.startsWith("/"));
        assert.ok(Number.isInteger(issue.location?.lines?.begin) && issue.location.lines.begin >= 1);
      }
      assert.ok(cq.some((i) => i.check_name === "dos-law/superseded-decree"));
      assert.ok(cq.some((i) => i.check_name === "dos-law/tthc-legal-basis-drift"));

      const summaryMd = readFileSync(join(tmp, "out/summary.md"), "utf8");
      assert.match(summaryMd, /Not legal advice/i);
      assert.match(summaryMd, /Không phải tư vấn pháp lý/i);
      assert.match(summaryMd, /168\/2025\/NĐ-CP/);

      // 2. Vendor risk gate with HOLD vendor -> fail-closed exit 1 even without --fail-on-issues
      const holdRes = runNodeCli(
        GITLAB_SCRIPT,
        [
          "--mode",
          "vendor-risk",
          "--offline",
          "--manifest",
          "vendors.csv",
          "--output-codequality",
          "out/gl-vendor.json",
          "--output-summary",
          "out/vendor-summary.md",
        ],
        { cwd: tmp }
      );
      assert.equal(holdRes.status, 1, "Vendor HOLD must fail closed with exit 1");
      const vendorCq = JSON.parse(readFileSync(join(tmp, "out/gl-vendor.json"), "utf8"));
      assert.ok(vendorCq.some((i) => i.check_name === "dos-law/vendor-risk-hold"));
      assert.ok(vendorCq.some((i) => i.check_name === "dos-law/vendor-risk-warn"));

      // 3. Clean vendor manifest -> exits 0
      const cleanRes = runNodeCli(
        GITLAB_SCRIPT,
        [
          "--mode",
          "vendor-risk",
          "--offline",
          "--manifest",
          "clean-vendors.csv",
          "--fail-on-issues",
        ],
        { cwd: tmp }
      );
      assert.equal(cleanRes.status, 0, `Clean vendor manifest must pass: ${cleanRes.stderr}`);

      // 4. Digest mode offline -> exits 0 without --fail-on-issues and writes valid CodeQuality JSON
      const digestRes = runNodeCli(
        GITLAB_SCRIPT,
        [
          "--mode",
          "digest",
          "--offline",
          "--as-of",
          "2026-07-01",
          "--output-codequality",
          "out/gl-digest.json",
          "--output-summary",
          "out/digest.md",
        ],
        { cwd: tmp }
      );
      assert.equal(digestRes.status, 0, digestRes.stderr);
      const digestCq = JSON.parse(readFileSync(join(tmp, "out/gl-digest.json"), "utf8"));
      assert.ok(digestCq.some((i) => i.check_name === "dos-law/superseded-decree"));
      assert.ok(digestCq.some((i) => i.check_name === "dos-law/tthc-legal-basis-drift"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("executes Bitbucket runner CLI offline across citation, vendor-risk, and digest modes with valid Code Insights JSON", () => {
    const tmp = mkdtempSync(join(tmpdir(), "dos-bitbucket-ci-"));
    try {
      const samplePolicy = readFileSync(join(BITBUCKET_DIR, "samples/compliance-policy.md"), "utf8");
      const sampleVendors = readFileSync(join(BITBUCKET_DIR, "samples/vendors.csv"), "utf8");
      writeFileSync(join(tmp, "policy.md"), samplePolicy, "utf8");
      writeFileSync(join(tmp, "vendors.csv"), sampleVendors, "utf8");
      writeFileSync(
        join(tmp, "clean-vendors.json"),
        JSON.stringify([{ tax_code: "0100109106", vendor_name: "Clean Corp" }], null, 2),
        "utf8"
      );

      // 1. Citation mode with --fail-on-issues -> exits 1 and writes valid Bitbucket Code Insights JSON
      const citRes = runNodeCli(
        BITBUCKET_SCRIPT,
        [
          "--mode",
          "citation",
          "--offline",
          "--as-of",
          "2026-07-01",
          "--paths",
          "policy.md",
          "--output-insights",
          "out/bb-citation.json",
          "--output-summary",
          "out/bb-summary.md",
          "--fail-on-issues",
        ],
        { cwd: tmp }
      );
      assert.equal(citRes.status, 1, `Expected exit 1: ${citRes.stderr}`);

      const insights = JSON.parse(readFileSync(join(tmp, "out/bb-citation.json"), "utf8"));
      assert.equal(insights.schema, "bitbucket-code-insights-v2");
      assert.equal(insights.report.result, "FAILED");
      assert.equal(insights.report.report_type, "SECURITY");
      assert.ok(insights.report.reporter.includes("@dos.ai/law@0.49.0"));
      assert.ok(Array.isArray(insights.report.data) && insights.report.data.length >= 4);
      assert.ok(Array.isArray(insights.annotations) && insights.annotations.length >= 2);

      const extIds = new Set();
      for (const ann of insights.annotations) {
        assert.ok(ann.external_id.startsWith("dos-law-"));
        assert.ok(!extIds.has(ann.external_id), "external_id must be unique");
        extIds.add(ann.external_id);
        assert.ok(bitbucketGate.VALID_BITBUCKET_ANNOTATION_TYPES.has(ann.annotation_type));
        assert.ok(bitbucketGate.VALID_BITBUCKET_SEVERITIES.has(ann.severity));
        assert.equal(typeof ann.path, "string");
        assert.ok(Number.isInteger(ann.line) && ann.line >= 1);
        assert.equal(typeof ann.summary, "string");
        assert.ok(ann.summary.length > 0 && ann.summary.length <= 450);
      }
      assert.ok(insights.annotations.some((a) => /168\/2025\/NĐ-CP/.test(a.summary)));
      assert.ok(insights.annotations.some((a) => /2\.002043/.test(a.summary)));

      const summaryMd = readFileSync(join(tmp, "out/bb-summary.md"), "utf8");
      assert.match(summaryMd, /Not legal advice/i);
      assert.match(summaryMd, /Không phải tư vấn pháp lý/i);

      // 2. Vendor risk HOLD -> fail-closed exit 1 + CRITICAL annotation
      const holdRes = runNodeCli(
        BITBUCKET_SCRIPT,
        [
          "--mode",
          "vendor-risk",
          "--offline",
          "--manifest",
          "vendors.csv",
          "--output-insights",
          "out/bb-vendor.json",
        ],
        { cwd: tmp }
      );
      assert.equal(holdRes.status, 1, "Vendor HOLD must fail closed with exit 1");
      const bbVendor = JSON.parse(readFileSync(join(tmp, "out/bb-vendor.json"), "utf8"));
      assert.equal(bbVendor.report.result, "FAILED");
      assert.ok(bbVendor.annotations.some((a) => a.severity === "CRITICAL" && /HOLD/.test(a.summary)));

      // 3. Clean JSON vendor manifest -> exit 0 + PASSED
      const cleanRes = runNodeCli(
        BITBUCKET_SCRIPT,
        [
          "--mode",
          "vendor-risk",
          "--offline",
          "--manifest",
          "clean-vendors.json",
          "--output-insights",
          "out/bb-clean.json",
          "--fail-on-issues",
        ],
        { cwd: tmp }
      );
      assert.equal(cleanRes.status, 0, cleanRes.stderr);
      const bbClean = JSON.parse(readFileSync(join(tmp, "out/bb-clean.json"), "utf8"));
      assert.equal(bbClean.report.result, "PASSED");
      assert.equal(bbClean.annotations.length, 0);

      // 4. Invalid MST inline -> fail-closed HOLD exit 1
      const badMst = runNodeCli(
        BITBUCKET_SCRIPT,
        ["--mode", "vendor-risk", "--offline", "--tax-ids", "BAD-MST-123"],
        { cwd: tmp }
      );
      assert.equal(badMst.status, 1, "Invalid MST must fail closed");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces strict URL allowlists, SSRF host blocking, path-traversal/symlink guards, and deep secret redaction", () => {
    const tmp = mkdtempSync(join(tmpdir(), "dos-sec-"));
    const outsideTmp = mkdtempSync(join(tmpdir(), "dos-sec-outside-"));
    try {
      const outsideFile = join(outsideTmp, "secret.md");
      writeFileSync(outsideFile, "vn/nd/2021/01-nd-cp\n", "utf8");
      const outsideSub = join(outsideTmp, "sub");
      mkdirSync(outsideSub, { recursive: true });
      writeFileSync(join(outsideSub, "nested.md"), "vn/nd/2021/01-nd-cp\n", "utf8");
      const escapeLink = join(tmp, "escape.md");
      symlinkSync(outsideFile, escapeLink);
      const escapeDirLink = join(tmp, "escape-dir");
      symlinkSync(outsideTmp, escapeDirLink);

      for (const [label, mod] of [
        ["gitlab", gitlabGate],
        ["bitbucket", bitbucketGate],
      ]) {
        // URL allowlists
        assert.equal(mod.validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
        assert.equal(
          mod.validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law"),
          "https://beta-api.dos.ai/v1/law"
        );
        for (const badUrl of [
          "https://law.dos.ai/v1/law",
          "http://api.dos.ai/v1/law",
          "https://api.dos.ai:8443/v1/law",
          "https://user:pass@api.dos.ai/v1/law",
          "https://api.dos.ai/v1/law?foo=bar",
          "https://evil.example.com/v1/law",
          "https://169.254.169.254/v1/law",
          "https://metadata.google.internal/v1/law",
          "https://10.0.0.1/v1/law",
          "https://[::ffff:169.254.169.254]/v1/law",
          "https://0x7f000001/v1/law",
          "http://127.0.0.1:8080/v1/law",
        ]) {
          assert.throws(
            () => mod.validateDosLawBaseUrl(badUrl),
            `${label} must reject non-allowlisted URL: ${badUrl}`
          );
        }

        // DVCQG & Luat.app URL allowlists
        assert.equal(
          mod.sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
        );
        assert.equal(mod.sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
        assert.equal(mod.sanitizeDvcqgUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
        assert.equal(mod.sanitizeDvcqgUrl("https://dichvucong.gov.vn:8443/p/home"), null);
        assert.equal(mod.sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"), "https://luat.app/law/vn/nd/2025/168-nd-cp");
        assert.equal(mod.sanitizeLuatAppUrl("https://evil.example.com/law"), null);

        // Path traversal & escaping symlink guards (both input, symlinked directories, and output)
        assert.throws(() => mod.resolveSafeWorkspaceFile(tmp, "../secret.md"));
        assert.throws(() => mod.resolveSafeWorkspaceFile(tmp, outsideFile));
        assert.throws(() => mod.resolveSafeWorkspaceFile(tmp, "escape.md"));
        assert.throws(() => mod.expandWorkspacePaths(tmp, ["escape-dir/sub"]), /Symlink escape/i);
        assert.throws(() => mod.expandWorkspacePaths(tmp, ["escape-dir/**/*.md"]), /Symlink escape/i);
        assert.throws(() => mod.resolveSafeWorkspaceOutputPath(tmp, "../escape-out.json"));
        assert.throws(() => mod.resolveSafeWorkspaceOutputPath(tmp, join(outsideTmp, "out.json")));
        assert.throws(() => mod.resolveSafeWorkspaceOutputPath(tmp, "escape.md"));

        // Deep secret redaction (including Basic auth, URL creds, and shared DAG non-circular refs)
        const sharedObj = { label: "shared-disclaimer" };
        const secret = "dos_sk_mock_super_secret_token_987654321";
        const redacted = mod.deepRedactSecrets(
          {
            msg: `Auth failed with Bearer ${secret}, Basic dXNlcjpwYXNz, https://alice:s3cr3t@api.dos.ai/v1/law, glpat-abc123456789, ATBBxyz987654321`,
            nested: [{ api_key: "custom_secret_value", detail: `whsec_test_9999 ${secret}` }],
            a: sharedObj,
            b: sharedObj,
          },
          [secret, "custom_secret_value"]
        );
        const serialized = JSON.stringify(redacted);
        assert.ok(!serialized.includes(secret), `${label} leaked dos_sk secret`);
        assert.ok(!serialized.includes("dXNlcjpwYXNz"), `${label} leaked Basic auth`);
        assert.ok(!serialized.includes("alice:s3cr3t"), `${label} leaked URL credentials`);
        assert.ok(!serialized.includes("glpat-abc123456789"), `${label} leaked GitLab PAT`);
        assert.ok(!serialized.includes("ATBBxyz987654321"), `${label} leaked Bitbucket token`);
        assert.ok(!serialized.includes("whsec_test_9999"), `${label} leaked webhook secret`);
        assert.ok(!serialized.includes("custom_secret_value"), `${label} leaked literal secret`);
        assert.equal(redacted.a.label, "shared-disclaimer");
        assert.equal(redacted.b.label, "shared-disclaimer");
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      rmSync(outsideTmp, { recursive: true, force: true });
    }
  });

  it("enforces redirect:manual SSRF block, response size cap, --require-live, and live loopback API verification", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "dos-live-"));
    try {
      writeFileSync(
        join(tmp, "doc.md"),
        "Ref: `vn/nd/2021/01-nd-cp`, Mã TTHC: 1.001193, Mã HS: 8471.30.20\n",
        "utf8"
      );
      writeFileSync(
        join(tmp, "vendors.csv"),
        "tax_code,vendor_name,invoice_date\n0100109106,Good Corp,2026-06-15\n",
        "utf8"
      );

      // --require-live fails closed when DOS_API_KEY is absent
      const reqLiveGitlab = runNodeCli(
        GITLAB_SCRIPT,
        ["--mode", "citation", "--require-live", "--paths", "doc.md"],
        { cwd: tmp }
      );
      assert.equal(reqLiveGitlab.status, 1);
      assert.match(reqLiveGitlab.stderr, /require-live/i);

      const reqLiveBitbucket = runNodeCli(
        BITBUCKET_SCRIPT,
        ["--mode", "vendor-risk", "--require-live", "--manifest", "vendors.csv"],
        { cwd: tmp }
      );
      assert.equal(reqLiveBitbucket.status, 1);
      assert.match(reqLiveBitbucket.stderr, /require-live/i);

      const seenQueryParams = new Map();
      await withMockLawServer(
        (req, res) => {
          const parsedReqUrl = new URL(req.url, "http://127.0.0.1");
          const reqPath = parsedReqUrl.pathname;
          if (reqPath === "/v1/law/redirect-test") {
            res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
            res.end();
            return;
          }
          if (reqPath === "/v1/law/oversize-test") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ data: "x".repeat(4096) }));
            return;
          }
          if (req.method === "POST" && reqPath === "/v1/law/effectiveness") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ effectiveness_status: "expired", warnings: [] }));
            return;
          }
          if (req.method === "GET" && reqPath === "/v1/law/procedures/1.001193") {
            seenQueryParams.set("procedures", parsedReqUrl.searchParams.get("as_of_date"));
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                procedure_code: "1.001193",
                name: "Đăng ký khai sinh",
                source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
                has_drift_alert: false,
                legal_bases: [],
              })
            );
            return;
          }
          if (req.method === "GET" && reqPath === "/v1/law/hs-codes/84713020") {
            seenQueryParams.set("hs", parsedReqUrl.searchParams.get("as_of_date"));
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                code: "84713020",
                description_vi: "Laptop",
                source_doc_uri: "non-canonical-external-ref",
              })
            );
            return;
          }
          if (req.method === "POST" && reqPath === "/v1/law/risk/invoice-check") {
            if (req.headers["authorization"] === "Bearer dos_sk_mock_redirect") {
              res.writeHead(302, { Location: "https://evil.example.com/" });
              res.end();
              return;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                temporal_verdict: "no_notice_recorded_verify_directly",
                risk_level: "low",
                triggering_notices: [],
              })
            );
            return;
          }
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "not found" } }));
        },
        async (baseUrl) => {
          const origin = new URL(baseUrl).origin;

          // Direct redirect & response-size cap checks on both runners
          for (const mod of [gitlabGate, bitbucketGate]) {
            await assert.rejects(
              () =>
                mod.fetchJsonStrict(`${baseUrl}/redirect-test`, {
                  expectedOrigin: origin,
                  allowLoopback: true,
                }),
              /redirect/i
            );
            await assert.rejects(
              () =>
                mod.fetchJsonStrict(`${baseUrl}/oversize-test`, {
                  expectedOrigin: origin,
                  allowLoopback: true,
                  maxResponseBytes: 512,
                }),
              /maximum allowed size/i
            );
          }

          // Live citation audit via loopback mock server (GitLab) — verifies as_of_date query & safe non-canonical source_doc_uri
          const glLive = await gitlabGate.runCitationAudit({
            workspaceDir: tmp,
            paths: ["doc.md"],
            asOfDate: "2026-07-01",
            offline: false,
            requireLive: true,
            apiKey: "dos_sk_mock_live_key",
            baseUrl,
            allowLoopback: true,
          });
          assert.equal(glLive.executionMode, "live");
          assert.equal(glLive.counts.issues, 1);
          assert.equal(glLive.counts.superseded, 1);
          assert.equal(seenQueryParams.get("procedures"), "2026-07-01");
          assert.equal(seenQueryParams.get("hs"), "2026-07-01");
          assert.ok(glLive.results.some((r) => r.kind === "hs_code" && r.status === "VALID" && r.resolvedUrl === null));

          // Live vendor-risk happy path (Bitbucket)
          const bbLivePass = await bitbucketGate.runVendorRiskGate({
            workspaceDir: tmp,
            manifestPath: "vendors.csv",
            asOfDate: "2026-07-01",
            offline: false,
            requireLive: true,
            apiKey: "dos_sk_mock_live_key",
            baseUrl,
            allowLoopback: true,
          });
          assert.equal(bbLivePass.executionMode, "live");
          assert.equal(bbLivePass.passed, true);
          assert.equal(bbLivePass.counts.pass, 1);

          // Live vendor-risk redirect -> MUST fail closed to HOLD and redact API key
          const bbLiveRedirect = await bitbucketGate.runVendorRiskGate({
            workspaceDir: tmp,
            manifestPath: "vendors.csv",
            asOfDate: "2026-07-01",
            offline: false,
            requireLive: true,
            apiKey: "dos_sk_mock_redirect",
            baseUrl,
            allowLoopback: true,
          });
          assert.equal(bbLiveRedirect.passed, false);
          assert.equal(bbLiveRedirect.counts.hold, 1);
          assert.equal(bbLiveRedirect.results[0].decision, "HOLD");
          assert.ok(!JSON.stringify(bbLiveRedirect).includes("dos_sk_mock_redirect"));
        }
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles large-repo glob matching, fail-on-level critical WARN preservation, missing invoice_date HOLD, business_risk_summary escalation, and Bitbucket severity sorting", async () => {
    // 1. Glob expansion from full REPO_ROOT (>500 files) must find workflows/gitlab-ci/samples/*.md
    const glRepoGlob = await gitlabGate.runCitationAudit({
      workspaceDir: REPO_ROOT,
      paths: ["workflows/gitlab-ci/samples/*.md"],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(glRepoGlob.filesScanned, 1);
    assert.ok(glRepoGlob.counts.issues >= 2);
    assert.equal(glRepoGlob.passed, false);

    const bbRepoGlob = await bitbucketGate.runCitationAudit({
      workspaceDir: REPO_ROOT,
      paths: ["workflows/bitbucket-pipelines/samples/*.md"],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(bbRepoGlob.filesScanned, 1);
    assert.ok(bbRepoGlob.counts.issues >= 2);

    const tmp = mkdtempSync(join(tmpdir(), "dos-edge-"));
    try {
      // 2. HIGH vendor under --fail-on-level critical must be WARN (not PASS) + missing invoice_date must HOLD
      writeFileSync(
        join(tmp, "edge-vendors.csv"),
        [
          "tax_code,vendor_name,invoice_date,invoice_number",
          "0108888888,High Risk Vendor,,",
          "0100109106,Missing Date Invoice,,INV-001",
        ].join("\n") + "\n",
        "utf8"
      );

      for (const mod of [gitlabGate, bitbucketGate]) {
        const res = await mod.runVendorRiskGate({
          workspaceDir: tmp,
          manifestPath: "edge-vendors.csv",
          failOnLevel: "critical",
          offline: true,
        });
        assert.equal(res.results[0].decision, "WARN", "HIGH vendor below critical threshold must WARN, not PASS");
        assert.equal(res.results[1].decision, "HOLD", "Invoice missing invoice_date must fail closed to HOLD");
        assert.equal(res.results[1].status, "missing_invoice_date");
        assert.equal(res.passed, false);

        // 3. classifyInvoiceRisk must escalate CRITICAL from business_risk_summary & medium from warnings
        const escalated = mod.classifyInvoiceRisk({
          temporal_verdict: "seller_status_abnormal_date_unknown",
          triggering_notices: [],
          business_risk_summary: {
            overall_status: "tax_status_abnormal",
            entity_profile: { tax_status_code: "06", official_name: "Test Co" },
          },
          warnings: ["verify directly"],
        });
        assert.equal(escalated.riskLevel, "critical");
        assert.equal(escalated.officialName, "Test Co");
      }

      // 4. Bitbucket Code Insights sorts CRITICAL/HIGH ahead of LOW before capping at 100
      const manyAnnotations = [];
      for (let i = 0; i < 105; i += 1) {
        manyAnnotations.push({
          external_id: `dos-law-low-${i}`,
          annotation_type: "CODE_SMELL",
          severity: "LOW",
          path: "policy.md",
          line: i + 1,
          summary: `Low notice ${i}`,
        });
      }
      manyAnnotations.push({
        external_id: "dos-law-crit-final",
        annotation_type: "VULNERABILITY",
        severity: "CRITICAL",
        path: "vendors.csv",
        line: 4,
        summary: "Critical HOLD",
      });
      const insights = bitbucketGate.buildBitbucketCodeInsightsPayload({
        mode: "vendor-risk",
        executionMode: "offline_dry_run",
        asOfDate: "2026-07-01",
        counts: { total: 106, issues: 1, hold: 1, warn: 105 },
        passed: false,
        annotations: manyAnnotations,
      });
      assert.equal(insights.annotations.length, 100);
      assert.equal(insights.annotations[0].severity, "CRITICAL");
      assert.equal(insights.annotations[0].external_id, "dos-law-crit-final");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
