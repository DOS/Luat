import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  BLUEPRINT_VERSION,
  CANONICAL_MCP_PROTOCOL_VERSION,
  CANONICAL_UPSTREAM_MCP_URL,
  EXPECTED_MCP_TOOL_COUNT,
  REQUIRED_HELM_TEMPLATES,
  REQUIRED_TERRAFORM_FILES,
  scanSecurityHygiene,
  validateBlueprint,
  validateValuesAgainstSchema,
} from "../examples/mcp-proxy-helm-terraform/src/validate-infra.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BLUEPRINT_DIR = join(REPO_ROOT, "examples", "mcp-proxy-helm-terraform");
const DOCKER_STARTER_DIR = join(REPO_ROOT, "examples", "mcp-proxy-docker");

const REQUIRED_BLUEPRINT_FILES = [
  "package.json",
  "README.md",
  "README.vi.md",
  "src/validate-infra.mjs",
  "test/mcp-proxy-helm-terraform.test.mjs",
  "charts/dos-law-mcp-gateway/Chart.yaml",
  "charts/dos-law-mcp-gateway/values.yaml",
  "charts/dos-law-mcp-gateway/values.schema.json",
  ...REQUIRED_HELM_TEMPLATES.map((t) => `charts/dos-law-mcp-gateway/templates/${t}`),
  ...REQUIRED_TERRAFORM_FILES.map((f) => `terraform/${f}`),
];

describe("examples/mcp-proxy-helm-terraform repo-level contract, Docker parity & Closed-Core boundary", () => {
  it("contains all required Helm, Terraform, validator, test, and doc files with zero-dependency package.json at 0.50.0", () => {
    for (const rel of REQUIRED_BLUEPRINT_FILES) {
      assert.ok(
        existsSync(join(BLUEPRINT_DIR, rel)),
        `Missing required file: examples/mcp-proxy-helm-terraform/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(BLUEPRINT_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-mcp-proxy-helm-terraform");
    assert.equal(pkg.version, BLUEPRINT_VERSION);
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.engines?.node, ">=20.0.0");
    assert.equal(
      Object.keys(pkg.dependencies ?? {}).length,
      0,
      "Blueprint must have empty runtime dependencies"
    );
    assert.equal(
      Object.keys(pkg.devDependencies ?? {}).length,
      0,
      "Blueprint must have empty devDependencies"
    );

    const validation = validateBlueprint(BLUEPRINT_DIR);
    assert.equal(validation.ok, true, `Blueprint validation failed:\n${validation.errors.join("\n")}`);
  });

  it("aligns 1:1 with examples/mcp-proxy-docker env vars, port 8080, probes, UID 10001, and upstream endpoint", () => {
    const dockerDeployment = readFileSync(
      join(DOCKER_STARTER_DIR, "k8s", "deployment.yaml"),
      "utf8"
    );
    const helmConfigMap = readFileSync(
      join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "templates", "configmap.yaml"),
      "utf8"
    );
    const helmDeployment = readFileSync(
      join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "templates", "deployment.yaml"),
      "utf8"
    );
    const helmValues = readFileSync(
      join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "values.yaml"),
      "utf8"
    );

    const alignedEnvVars = [
      "DOS_MCP_UPSTREAM_URL",
      "MCP_GATEWAY_HOST",
      "MCP_GATEWAY_PORT",
      "MCP_PROTOCOL_VERSION",
      "MCP_UPSTREAM_TIMEOUT_MS",
      "MCP_MAX_BODY_BYTES",
      "MCP_MAX_RESPONSE_BYTES",
      "MCP_ALLOWED_ORIGINS",
      "OTEL_ALLOW_INSECURE_CLUSTER_HTTP",
      "OTEL_SERVICE_NAME",
      "OTEL_EXPORTER_OTLP_ENDPOINT",
    ];
    for (const envVar of alignedEnvVars) {
      assert.ok(
        dockerDeployment.includes(envVar),
        `Reference docker k8s/deployment.yaml expected to declare ${envVar}`
      );
      assert.ok(
        helmConfigMap.includes(envVar),
        `Helm configmap.yaml must align 1:1 with docker starter env var ${envVar}`
      );
    }

    for (const secretEnvVar of ["DOS_API_KEY", "MCP_GATEWAY_AUTH_TOKEN"]) {
      assert.ok(dockerDeployment.includes(secretEnvVar));
      assert.ok(
        helmDeployment.includes(secretEnvVar),
        `Helm deployment.yaml must source ${secretEnvVar} via secretKeyRef`
      );
    }

    assert.ok(helmValues.includes(`upstreamUrl: "${CANONICAL_UPSTREAM_MCP_URL}"`));
    assert.ok(helmValues.includes(`protocolVersion: "${CANONICAL_MCP_PROTOCOL_VERSION}"`));
    assert.ok(helmValues.includes("port: 8080"));
    assert.ok(helmValues.includes("runAsUser: 10001"));
    assert.ok(helmDeployment.includes("/healthz"));
    assert.ok(helmDeployment.includes("/readyz"));
    assert.equal(EXPECTED_MCP_TOOL_COUNT, 22);
  });

  it("enforces narrow .tf exemption and Closed-Core Terraform guard in scripts/validate-specs.mjs", () => {
    const validateSpecsSource = readFileSync(
      join(REPO_ROOT, "scripts", "validate-specs.mjs"),
      "utf8"
    );

    assert.match(
      validateSpecsSource,
      /FORBIDDEN_EXTENSIONS\s*=\s*new Set\(\[[^\]]*"\.tf"[^\]]*\]\)/,
      'scripts/validate-specs.mjs must keep ".tf" in FORBIDDEN_EXTENSIONS globally'
    );
    assert.match(
      validateSpecsSource,
      /ALLOWED_TERRAFORM_EXAMPLE_RE\s*=\s*\/\^examples\\\/mcp-proxy-helm-terraform\\\/terraform\\\/\[\^\/\]\+\\\.tf\$\//,
      "scripts/validate-specs.mjs must exempt .tf strictly for top-level examples/mcp-proxy-helm-terraform/terraform/*.tf"
    );

    // Verify regex scoping directly: only top-level terraform/*.tf matches
    const allowedRe = /^examples\/mcp-proxy-helm-terraform\/terraform\/[^/]+\.tf$/;
    assert.equal(allowedRe.test("examples/mcp-proxy-helm-terraform/terraform/main.tf"), true);
    assert.equal(allowedRe.test("examples/mcp-proxy-helm-terraform/terraform/sub/main.tf"), false);
    assert.equal(allowedRe.test("terraform/main.tf"), false);
    assert.equal(allowedRe.test("examples/other/main.tf"), false);

    // Verify all 6 Closed-Core Terraform infrastructure patterns are guarded
    for (const marker of [
      "google_cloud_run",
      "google_sql_",
      "google_storage_bucket",
      "supabase_",
      "dos--ai",
      "dos-legal-raw",
    ]) {
      assert.ok(
        validateSpecsSource.includes(marker),
        `scripts/validate-specs.mjs missing Closed-Core Terraform guard for ${marker}`
      );
    }

    // Confirm negative regression detection in static validator as well
    const schema = JSON.parse(
      readFileSync(
        join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "values.schema.json"),
        "utf8"
      )
    );
    const values = readFileSync(
      join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "values.yaml"),
      "utf8"
    );
    assert.ok(
      validateValuesAgainstSchema(values.replace("runAsUser: 10001", "runAsUser: 0"), schema).length > 0
    );
    assert.ok(
      scanSecurityHygiene({
        "terraform/bad.tf": 'resource "google_cloud_run_v2_service" "closed_core" {}',
      }).length > 0
    );
  });

  it("includes complete bilingual EN/VI documentation, GKE/EKS/AKS quickstarts, ExternalSecrets guide, and canonical disclaimers", () => {
    const readmeEn = readFileSync(join(BLUEPRINT_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(BLUEPRINT_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing VI switcher");
    assert.ok(readmeEn.includes(CANONICAL_UPSTREAM_MCP_URL));
    assert.ok(readmeEn.includes(CANONICAL_MCP_PROTOCOL_VERSION));
    assert.ok(readmeEn.includes("22 MCP tools"));
    for (const cloud of ["GKE", "EKS", "AKS", "ExternalSecrets", "traceparent"]) {
      assert.ok(readmeEn.includes(cloud), `README.md must document ${cloud}`);
    }
    assert.ok(
      readmeEn.includes(BILINGUAL_DISCLAIMER.en),
      "README.md missing canonical EN disclaimer"
    );

    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing EN switcher");
    assert.ok(readmeVi.includes(CANONICAL_UPSTREAM_MCP_URL));
    assert.ok(readmeVi.includes(CANONICAL_MCP_PROTOCOL_VERSION));
    assert.ok(readmeVi.includes("22 công cụ MCP"));
    for (const cloud of ["GKE", "EKS", "AKS", "ExternalSecrets", "traceparent"]) {
      assert.ok(readmeVi.includes(cloud), `README.vi.md must document ${cloud}`);
    }
    assert.ok(
      readmeVi.includes(BILINGUAL_DISCLAIMER.vi),
      "README.vi.md missing canonical VI disclaimer"
    );
  });

  it("hardens NetworkPolicy templates, non-nginx Ingress controller label forwarding, and Terraform plan visibility", () => {
    const netpol = readFileSync(
      join(BLUEPRINT_DIR, "charts", "dos-law-mcp-gateway", "templates", "networkpolicy.yaml"),
      "utf8"
    );
    const tfVars = readFileSync(join(BLUEPRINT_DIR, "terraform", "variables.tf"), "utf8");
    const tfMain = readFileSync(join(BLUEPRINT_DIR, "terraform", "main.tf"), "utf8");

    // 1. except: is guarded so empty egressExceptCidrs never produces invalid empty YAML
    assert.match(
      netpol,
      /\{\{-?\s*if\s+\.Values\.networkPolicy\.egressExceptCidrs\s*-?\}\}\s*\r?\n\s*except:/
    );

    // 2. Ingress controller rule activates whenever allowIngressController.enabled OR ingress.enabled
    assert.match(
      netpol,
      /\{\{-?\s*if\s+or\s+\.Values\.networkPolicy\.allowIngressController\.enabled\s+\.Values\.ingress\.enabled\s*-?\}\}/
    );

    // 3. Terraform exposes & forwards customizable non-nginx Ingress controller labels
    assert.match(tfVars, /variable\s+"ingress_controller_namespace_labels"/);
    assert.match(tfVars, /"kubernetes\.io\/metadata\.name"\s*=\s*"ingress-nginx"/);
    assert.match(tfVars, /variable\s+"ingress_controller_pod_labels"/);
    assert.match(tfVars, /"app\.kubernetes\.io\/name"\s*=\s*"ingress-nginx"/);
    assert.match(tfMain, /namespaceLabels\s*=\s*var\.ingress_controller_namespace_labels/);
    assert.match(tfMain, /podLabels\s*=\s*var\.ingress_controller_pod_labels/);

    // 4. Non-secret Kubernetes resource-name variables do not set sensitive = true (preserving terraform plan diffs)
    assert.doesNotMatch(
      tfVars,
      /^\s*sensitive\s*=\s*true\b/m,
      "Non-secret Kubernetes resource-name variables must not set sensitive = true"
    );
    assert.match(tfVars, /!startswith\(var\.existing_secret_name,\s*"dos_sk_"\)/);
    assert.match(tfVars, /!startswith\(var\.external_secret_remote_key,\s*"dos_sk_"\)/);
  });
});
