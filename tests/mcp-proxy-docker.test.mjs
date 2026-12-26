import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_UPSTREAM_MCP_URL,
  EXPECTED_MCP_TOOL_COUNT,
  GATEWAY_VERSION,
  validateOtlpEndpoint,
  validateUpstreamMcpUrl,
} from "../examples/mcp-proxy-docker/src/gateway.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "mcp-proxy-docker");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9_.-]{12,}\b/;
const CLOSED_CORE_INFRA_RE =
  /\b(?:supabase|cloud\s*run|drizzle-orm|CREATE\s+TABLE|gcloud\s+run|postgresql:\/\/|PGPASSWORD)\b/i;

const REQUIRED_FILES = [
  "package.json",
  "Dockerfile",
  ".dockerignore",
  ".env.example",
  "docker-compose.yml",
  "README.md",
  "README.vi.md",
  "src/gateway.mjs",
  "src/healthcheck.mjs",
  "k8s/deployment.yaml",
  "k8s/service.yaml",
  "k8s/networkpolicy.yaml",
  "k8s/secret.example.yaml",
  "test/gateway.test.mjs",
];

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("examples/mcp-proxy-docker repo-level contract, container hardening & Closed-Core hygiene", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.56.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/mcp-proxy-docker/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-mcp-proxy-docker");
    assert.equal(pkg.version, "0.56.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies, undefined, "Starter must have zero runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must have zero devDependencies");
    assert.equal(GATEWAY_VERSION, "0.56.0");
    assert.equal(DEFAULT_UPSTREAM_MCP_URL, "https://api.dos.ai/mcp/law");
    assert.equal(EXPECTED_MCP_TOOL_COUNT, 22);
  });

  it("enforces Dockerfile non-root UID, minimal base image, immutable permissions, and healthcheck", () => {
    const dockerfile = readFileSync(join(STARTER_DIR, "Dockerfile"), "utf8");
    assert.match(dockerfile, /^FROM\s+node:22-alpine\b/m, "Dockerfile must use minimal node:22-alpine base");
    assert.match(dockerfile, /^USER\s+10001:10001\b/m, "Dockerfile must run as explicit numeric non-root UID/GID 10001:10001");
    assert.match(dockerfile, /^HEALTHCHECK\b/m, "Dockerfile must define HEALTHCHECK");
    assert.ok(dockerfile.includes("/app/src/healthcheck.mjs"), "Dockerfile HEALTHCHECK must run src/healthcheck.mjs");
    assert.match(
      dockerfile,
      /^ENTRYPOINT\s+\["node",\s*"\/app\/src\/gateway\.mjs"\]/m,
      "Dockerfile ENTRYPOINT must run /app/src/gateway.mjs"
    );
    assert.ok(
      !/\b(?:npm|pnpm|yarn)\s+install\b/i.test(dockerfile),
      "Dockerfile must not run npm/pnpm/yarn install (zero external dependencies)"
    );
    assert.ok(
      !/\b(?:curl|wget)\b/i.test(dockerfile),
      "Dockerfile must not fetch unpinned external scripts with curl/wget"
    );
    assert.ok(
      dockerfile.includes("https://api.dos.ai/mcp/law"),
      "Dockerfile must default upstream to https://api.dos.ai/mcp/law"
    );
  });

  it("enforces docker-compose.yml read-only rootfs, dropped capabilities, non-root user, and loopback binding", () => {
    const compose = readFileSync(join(STARTER_DIR, "docker-compose.yml"), "utf8");
    assert.match(compose, /read_only:\s*true/, "docker-compose.yml must set read_only: true");
    assert.match(compose, /no-new-privileges:true/, "docker-compose.yml must set no-new-privileges:true");
    assert.match(compose, /cap_drop:\s*\r?\n\s*-\s*ALL/, "docker-compose.yml must drop ALL capabilities");
    assert.match(compose, /user:\s*["']10001:10001["']/, "docker-compose.yml must run as non-root 10001:10001");
    assert.ok(
      compose.includes('"127.0.0.1:8080:8080"'),
      "docker-compose.yml must bind host port exclusively to 127.0.0.1 by default"
    );
    assert.ok(
      compose.includes("https://api.dos.ai/mcp/law"),
      "docker-compose.yml must pin DOS_MCP_UPSTREAM_URL to https://api.dos.ai/mcp/law"
    );
    assert.match(compose, /healthcheck:/, "docker-compose.yml must configure healthcheck");
    assert.match(compose, /tmpfs:/, "docker-compose.yml must mount bounded tmpfs for /tmp");
  });

  it("enforces Kubernetes Deployment, Service, and NetworkPolicy security hardening", () => {
    const deployment = readFileSync(join(STARTER_DIR, "k8s/deployment.yaml"), "utf8");
    assert.match(deployment, /kind:\s*Deployment/);
    assert.match(deployment, /automountServiceAccountToken:\s*false/);
    assert.match(deployment, /runAsNonRoot:\s*true/);
    assert.match(deployment, /runAsUser:\s*10001/);
    assert.match(deployment, /readOnlyRootFilesystem:\s*true/);
    assert.match(deployment, /allowPrivilegeEscalation:\s*false/);
    assert.match(deployment, /drop:\s*\r?\n\s*-\s*ALL/);
    assert.match(deployment, /seccompProfile:\s*\r?\n\s*type:\s*RuntimeDefault/);
    assert.match(deployment, /secretKeyRef:/);
    assert.match(deployment, /livenessProbe:/);
    assert.match(deployment, /readinessProbe:/);
    assert.ok(deployment.includes("https://api.dos.ai/mcp/law"));

    const service = readFileSync(join(STARTER_DIR, "k8s/service.yaml"), "utf8");
    assert.match(service, /kind:\s*Service/);
    assert.match(service, /type:\s*ClusterIP/, "Kubernetes Service must be internal ClusterIP");

    const netpol = readFileSync(join(STARTER_DIR, "k8s/networkpolicy.yaml"), "utf8");
    assert.match(netpol, /kind:\s*NetworkPolicy/);
    assert.match(netpol, /-\s*Ingress/);
    assert.match(netpol, /-\s*Egress/);
    assert.ok(netpol.includes("port: 53"), "NetworkPolicy must allow DNS egress");
    assert.ok(netpol.includes("port: 443"), "NetworkPolicy must allow HTTPS 443 egress");
    for (const blockedCidr of ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16"]) {
      assert.ok(
        netpol.includes(blockedCidr),
        `NetworkPolicy egress must exclude private/metadata CIDR ${blockedCidr}`
      );
    }
    assert.ok(netpol.includes("api.dos.ai"), "NetworkPolicy must document api.dos.ai egress pinning");

    const secretExample = readFileSync(join(STARTER_DIR, "k8s/secret.example.yaml"), "utf8");
    assert.match(secretExample, /kind:\s*Secret/);
    assert.ok(secretExample.includes("<REPLACE_WITH_DOS_API_KEY>"));
  });

  it("enforces strict Closed-Core boundary, zero secrets/retired hosts, and bilingual EN/VI docs & disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const fullPath of files) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Forbidden tenant_org_id reference in ${rel}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret in ${rel}`);
      assert.ok(
        !CLOSED_CORE_INFRA_RE.test(text),
        `Closed-Core boundary violation (proprietary backend/DB infra ref) in ${rel}`
      );
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing VI switcher");
    assert.ok(readmeEn.includes("https://api.dos.ai/mcp/law"));
    assert.ok(readmeEn.includes("22 MCP tools"));
    assert.ok(readmeEn.includes("2025-03-26"));
    assert.ok(readmeEn.includes(BILINGUAL_DISCLAIMER.en), "README.md missing canonical EN disclaimer");

    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing EN switcher");
    assert.ok(readmeVi.includes("https://api.dos.ai/mcp/law"));
    assert.ok(readmeVi.includes("22 công cụ MCP"));
    assert.ok(readmeVi.includes("2025-03-26"));
    assert.ok(readmeVi.includes(BILINGUAL_DISCLAIMER.vi), "README.vi.md missing canonical VI disclaimer");

    // Verify exported URL allowlist & SSRF guard invariants directly
    assert.equal(validateUpstreamMcpUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");
    assert.throws(() => validateUpstreamMcpUrl("https://evil.example.com/mcp/law"), /SSRF guard/i);
    assert.throws(() => validateOtlpEndpoint("http://169.254.169.254/latest/meta-data"), /SSRF guard/i);
  });
});
