import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BLUEPRINT_VERSION,
  CANONICAL_MCP_PROTOCOL_VERSION,
  CANONICAL_UPSTREAM_MCP_URL,
  EXPECTED_MCP_TOOL_COUNT,
  parseSimpleYaml,
  REQUIRED_HELM_TEMPLATES,
  REQUIRED_TERRAFORM_FILES,
  scanSecurityHygiene,
  validateBlueprint,
  validateChartManifest,
  validateHelmTemplates,
  validateTerraformFiles,
  validateValuesAgainstSchema,
} from "../src/validate-infra.mjs";

const BLUEPRINT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CHART_DIR = join(BLUEPRINT_ROOT, "charts", "dos-law-mcp-gateway");
const TF_DIR = join(BLUEPRINT_ROOT, "terraform");

const RAW_CHART = readFileSync(join(CHART_DIR, "Chart.yaml"), "utf8");
const RAW_VALUES = readFileSync(join(CHART_DIR, "values.yaml"), "utf8");
const VALUES_SCHEMA = JSON.parse(readFileSync(join(CHART_DIR, "values.schema.json"), "utf8"));

function loadTemplates() {
  const map = {};
  for (const name of REQUIRED_HELM_TEMPLATES) {
    map[name] = readFileSync(join(CHART_DIR, "templates", name), "utf8");
  }
  return map;
}

function loadTerraform() {
  const map = {};
  for (const rel of REQUIRED_TERRAFORM_FILES) {
    map[rel] = readFileSync(join(TF_DIR, rel), "utf8");
  }
  return map;
}

describe("Enterprise MCP Gateway Helm Chart & Terraform Module static validator", () => {
  it("passes full end-to-end validation on the production blueprint", () => {
    const result = validateBlueprint(BLUEPRINT_ROOT);
    assert.equal(result.ok, true, `Unexpected validation errors:\n${result.errors.join("\n")}`);
    assert.equal(result.summary.templatesChecked, REQUIRED_HELM_TEMPLATES.length);
    assert.equal(result.summary.terraformChecked, REQUIRED_TERRAFORM_FILES.length);
    assert.equal(BLUEPRINT_VERSION, "0.54.0");
    assert.equal(CANONICAL_UPSTREAM_MCP_URL, "https://api.dos.ai/mcp/law");
    assert.equal(CANONICAL_MCP_PROTOCOL_VERSION, "2025-03-26");
    assert.equal(EXPECTED_MCP_TOOL_COUNT, 22);
  });

  it("parses nested YAML structures in values.yaml accurately and rejects bad indentation", () => {
    const parsed = parseSimpleYaml(RAW_VALUES);
    assert.equal(parsed.replicaCount, 2);
    assert.equal(parsed.gateway.upstreamUrl, "https://api.dos.ai/mcp/law");
    assert.equal(parsed.podSecurityContext.runAsUser, 10001);
    assert.deepEqual(parsed.securityContext.capabilities.drop, ["ALL"]);
    assert.equal(parsed.ingress.hosts[0].paths[0].path, "/mcp");
    assert.equal(parsed.ingress.tls[0].secretName, "dos-law-mcp-gateway-tls");
    assert.ok(parsed.networkPolicy.egressExceptCidrs.includes("169.254.0.0/16"));

    assert.throws(
      () => parseSimpleYaml("a: 1\n  b: 2\n"),
      /Unexpected YAML indentation/
    );

    // Private registry with explicit port is accepted by Draft-07 values.schema.json
    assert.equal(VALUES_SCHEMA.$schema, "http://json-schema.org/draft-07/schema#");
    const privateRegValues = RAW_VALUES.replace(
      "repository: ghcr.io/your-org/dos-law-mcp-gateway",
      "repository: registry.internal.corp:5000/org/dos-law-mcp-gateway"
    );
    assert.deepEqual(validateValuesAgainstSchema(privateRegValues, VALUES_SCHEMA), []);
  });

  it("rejects tampered Chart.yaml metadata or version drift", () => {
    const badApi = RAW_CHART.replace("apiVersion: v2", "apiVersion: v1");
    assert.ok(validateChartManifest(badApi).some((e) => e.includes('apiVersion must be "v2"')));

    const badVersion = RAW_CHART.replace("version: 0.54.0", "version: 0.43.0");
    assert.ok(validateChartManifest(badVersion).some((e) => e.includes("Chart.yaml version")));
  });

  it("rejects root UIDs, runAsNonRoot: false, and allowPrivilegeEscalation: true in values.yaml", () => {
    const rootUid = RAW_VALUES.replace("runAsUser: 10001", "runAsUser: 0");
    const rootErrors = validateValuesAgainstSchema(rootUid, VALUES_SCHEMA);
    assert.ok(
      rootErrors.some((e) => e.includes("runAsUser") && (e.includes("minimum") || e.includes("non-root"))),
      `Expected root UID error, got: ${rootErrors.join("; ")}`
    );

    const runAsRootFlag = RAW_VALUES.replace("runAsNonRoot: true", "runAsNonRoot: false");
    const runAsRootErrors = validateValuesAgainstSchema(runAsRootFlag, VALUES_SCHEMA);
    assert.ok(
      runAsRootErrors.some((e) => e.includes("runAsNonRoot")),
      `Expected runAsNonRoot error, got: ${runAsRootErrors.join("; ")}`
    );

    const privEsc = RAW_VALUES.replace("allowPrivilegeEscalation: false", "allowPrivilegeEscalation: true");
    const privErrors = validateValuesAgainstSchema(privEsc, VALUES_SCHEMA);
    assert.ok(
      privErrors.some((e) => e.includes("allowPrivilegeEscalation")),
      `Expected allowPrivilegeEscalation error, got: ${privErrors.join("; ")}`
    );

    const writableRootfs = RAW_VALUES.replace("readOnlyRootFilesystem: true", "readOnlyRootFilesystem: false");
    const rootfsErrors = validateValuesAgainstSchema(writableRootfs, VALUES_SCHEMA);
    assert.ok(
      rootfsErrors.some((e) => e.includes("readOnlyRootFilesystem")),
      `Expected readOnlyRootFilesystem error, got: ${rootfsErrors.join("; ")}`
    );

    const automountSa = RAW_VALUES.replace("automount: false", "automount: true");
    const automountErrors = validateValuesAgainstSchema(automountSa, VALUES_SCHEMA);
    assert.ok(
      automountErrors.some((e) => e.includes("automount")),
      `Expected serviceAccount.automount error, got: ${automountErrors.join("; ")}`
    );
  });

  it("rejects non-allowlisted upstream URLs, public LoadBalancer services, and invalid HPA bounds", () => {
    const evilUpstream = RAW_VALUES.replace(
      'upstreamUrl: "https://api.dos.ai/mcp/law"',
      'upstreamUrl: "https://evil.example.com/mcp/law"'
    );
    const upstreamErrors = validateValuesAgainstSchema(evilUpstream, VALUES_SCHEMA);
    assert.ok(
      upstreamErrors.some((e) => e.includes("upstreamUrl")),
      `Expected upstreamUrl allowlist error, got: ${upstreamErrors.join("; ")}`
    );

    const publicService = RAW_VALUES.replace("type: ClusterIP", "type: LoadBalancer");
    const serviceErrors = validateValuesAgainstSchema(publicService, VALUES_SCHEMA);
    assert.ok(
      serviceErrors.some((e) => e.includes("service.type")),
      `Expected ClusterIP error, got: ${serviceErrors.join("; ")}`
    );

    const badHpa = RAW_VALUES.replace("minReplicas: 2\n  maxReplicas: 10", "minReplicas: 8\n  maxReplicas: 2");
    const hpaErrors = validateValuesAgainstSchema(badHpa, VALUES_SCHEMA);
    assert.ok(
      hpaErrors.some((e) => e.includes("maxReplicas")),
      `Expected HPA min/max error, got: ${hpaErrors.join("; ")}`
    );

    const noMetadataBlock = RAW_VALUES.replace('    - "169.254.0.0/16"\n', "");
    const netpolErrors = validateValuesAgainstSchema(noMetadataBlock, VALUES_SCHEMA);
    assert.ok(
      netpolErrors.some((e) => e.includes("169.254.0.0/16")),
      `Expected metadata CIDR exclusion error, got: ${netpolErrors.join("; ")}`
    );
  });

  it("catches hardcoded dos_sk_ API keys, ConfigMap secret leaks, and weakened Helm templates", () => {
    const fakeKey = "dos_sk_" + "AbCdEfGhIjKlMnOpQrStUvWx";

    const leakedValues = `${RAW_VALUES}\n# leaked: ${fakeKey}\n`;
    assert.ok(
      validateValuesAgainstSchema(leakedValues, VALUES_SCHEMA).some((e) => e.includes("dos_sk_"))
    );

    const templates = loadTemplates();
    templates["configmap.yaml"] += `\n  DOS_API_KEY: "should-never-be-here"\n`;
    assert.ok(
      validateHelmTemplates(templates).some((e) => e.includes("configmap.yaml MUST NEVER contain DOS_API_KEY"))
    );

    const badDeployTemplates = loadTemplates();
    badDeployTemplates["deployment.yaml"] = badDeployTemplates["deployment.yaml"]
      .replace("allowPrivilegeEscalation: false", "allowPrivilegeEscalation: true")
      .replace("/healthz", "/bad-health");
    const deployErrs = validateHelmTemplates(badDeployTemplates);
    assert.ok(deployErrs.some((e) => e.includes("allowPrivilegeEscalation")));
    assert.ok(deployErrs.some((e) => e.includes("/healthz")));

    const unbalancedTemplates = loadTemplates();
    unbalancedTemplates["service.yaml"] += "\n{{ if .Values.broken\n";
    assert.ok(
      validateHelmTemplates(unbalancedTemplates).some((e) => e.includes("unbalanced"))
    );
  });

  it("catches missing restricted PSS labels, raw API key Terraform variables, and hygiene violations", () => {
    const tf = loadTerraform();
    tf["main.tf"] = tf["main.tf"].replace('"pod-security.kubernetes.io/enforce"         = "restricted"', '"pod-security.kubernetes.io/enforce"         = "privileged"');
    assert.ok(
      validateTerraformFiles(tf).some((e) => e.includes("pod-security.kubernetes.io/enforce"))
    );

    const tfRawSecret = loadTerraform();
    tfRawSecret["variables.tf"] += '\nvariable "dos_api_key" { type = string }\n';
    assert.ok(
      validateTerraformFiles(tfRawSecret).some((e) => e.includes("dos_api_key"))
    );

    const syntheticKey = "dos_sk_" + "1234567890abcdef123456";
    const retiredHost = ["law", "dos", "ai"].join(".");
    const tenantField = ["tenant", "org", "id"].join("_");
    const closedCoreToken = ["google", "cloud", "run"].join("_");

    const hygieneErrors = scanSecurityHygiene({
      "a.yaml": `token: ${syntheticKey}`,
      "b.md": `https://${retiredHost}/mcp`,
      "c.yaml": `${tenantField}: org_123`,
      "d.tf": `resource "${closedCoreToken}_v2_service" "bad" {}`,
    });
    assert.ok(hygieneErrors.some((e) => e.includes("Hardcoded dos_sk_")));
    assert.ok(hygieneErrors.some((e) => e.includes("Retired host")));
    assert.ok(hygieneErrors.some((e) => e.includes("tenant_org_id")));
    assert.ok(hygieneErrors.some((e) => e.includes("Closed-Core")));
  });

  it("enforces NetworkPolicy except: guard, Ingress auto-allow guard, and custom non-nginx controller labels", () => {
    // 1. Removing {{- if .Values.networkPolicy.egressExceptCidrs }} around except: must fail validation
    const unguardedExcept = loadTemplates();
    unguardedExcept["networkpolicy.yaml"] = unguardedExcept["networkpolicy.yaml"].replace(
      /\{\{- if \.Values\.networkPolicy\.egressExceptCidrs \}\}\s*\n(\s*except:[\s\S]*?\{\{- end \}\})\s*\n\s*\{\{- end \}\}/,
      "$1"
    );
    assert.ok(
      validateHelmTemplates(unguardedExcept).some((e) => e.includes("guard ipBlock except:")),
      "Expected missing egressExceptCidrs guard to fail template validation"
    );

    // 2. Reverting Ingress guard to allowIngressController.enabled only (ignoring ingress.enabled) must fail
    const narrowIngressGuard = loadTemplates();
    narrowIngressGuard["networkpolicy.yaml"] = narrowIngressGuard["networkpolicy.yaml"].replace(
      "{{- if or .Values.networkPolicy.allowIngressController.enabled .Values.ingress.enabled }}",
      "{{- if .Values.networkPolicy.allowIngressController.enabled }}"
    );
    assert.ok(
      validateHelmTemplates(narrowIngressGuard).some((e) => e.includes("ingress.enabled")),
      "Expected narrow Ingress guard without .Values.ingress.enabled to fail template validation"
    );

    // 3. values.schema.json accepts custom non-nginx namespaceLabels/podLabels and rejects empty label values
    const customLabelsValues = RAW_VALUES.replace(
      "    namespaceLabels: {}\n    podLabels: {}",
      [
        "    namespaceLabels:",
        '      kubernetes.io/metadata.name: "traefik-system"',
        "    podLabels:",
        '      app.kubernetes.io/name: "traefik"',
      ].join("\n")
    );
    assert.deepEqual(validateValuesAgainstSchema(customLabelsValues, VALUES_SCHEMA), []);

    const emptyLabelValue = RAW_VALUES.replace(
      "    namespaceLabels: {}",
      '    namespaceLabels:\n      kubernetes.io/metadata.name: ""'
    );
    assert.ok(
      validateValuesAgainstSchema(emptyLabelValue, VALUES_SCHEMA).some((e) =>
        e.includes("namespaceLabels")
      ),
      "Expected empty namespaceLabels value to be rejected by values.schema.json"
    );
  });

  it("enforces Terraform Ingress controller label forwarding and non-sensitive plan visibility", () => {
    // 1. Re-introducing sensitive = true on non-secret Kubernetes resource-name variables must fail
    for (const varName of [
      "existing_secret_name",
      "external_secret_remote_key",
      "ingress_tls_secret_name",
    ]) {
      const tfSensitive = loadTerraform();
      const targetRe = new RegExp(`(variable\\s+"${varName}"\\s*\\{[\\s\\S]*?type\\s*=\\s*string)`);
      tfSensitive["variables.tf"] = tfSensitive["variables.tf"].replace(
        targetRe,
        "$1\n  sensitive   = true"
      );
      assert.ok(
        validateTerraformFiles(tfSensitive).some(
          (e) => e.includes(varName) && e.includes("must NOT set sensitive = true")
        ),
        `Expected sensitive = true on ${varName} to fail validation`
      );
    }

    // 2. Removing raw dos_sk_ validation guard on existing_secret_name must fail
    const tfNoKeyGuard = loadTerraform();
    tfNoKeyGuard["variables.tf"] = tfNoKeyGuard["variables.tf"].replace(
      ' && !startswith(var.existing_secret_name, "dos_sk_")',
      ""
    );
    assert.ok(
      validateTerraformFiles(tfNoKeyGuard).some(
        (e) => e.includes("existing_secret_name") && e.includes("dos_sk_")
      ),
      "Expected missing dos_sk_ validation on existing_secret_name to fail"
    );

    // 3. Removing namespaceLabels / podLabels forwarding in main.tf must fail
    const tfNoNsForward = loadTerraform();
    tfNoNsForward["main.tf"] = tfNoNsForward["main.tf"].replace(
      /\s*namespaceLabels\s*=\s*var\.ingress_controller_namespace_labels/,
      ""
    );
    assert.ok(
      validateTerraformFiles(tfNoNsForward).some((e) =>
        e.includes("namespaceLabels = var.ingress_controller_namespace_labels")
      )
    );

    const tfNoPodForward = loadTerraform();
    tfNoPodForward["main.tf"] = tfNoPodForward["main.tf"].replace(
      /\s*podLabels\s*=\s*var\.ingress_controller_pod_labels/,
      ""
    );
    assert.ok(
      validateTerraformFiles(tfNoPodForward).some((e) =>
        e.includes("podLabels = var.ingress_controller_pod_labels")
      )
    );
  });
});
