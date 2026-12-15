#!/usr/bin/env node
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSimpleYaml } from "./build-docs-site.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const POSTMAN_REL_PATH = "collections/postman/law-dos-ai-v1.postman_collection.json";
const INSOMNIA_REL_PATH = "collections/insomnia/law-dos-ai-v1.insomnia.json";
const BRUNO_ROOT_REL = "collections/bruno";

const SECRET_KEY_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const INSOMNIA_FIXED_TIMESTAMP_MS = 1765584000000;
const INSOMNIA_FIXED_EXPORT_DATE = "2026-12-13T00:00:00.000Z";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

export const DOMAIN_GROUPS = [
  { key: "discovery", name: "Discovery", seq: 1, description: "Gateway OpenAPI 3.1.0 discovery (unauthenticated)." },
  {
    key: "laws-bitemporal",
    name: "Laws & Bitemporal",
    seq: 2,
    description:
      "Point-in-time Vietnamese legal search, clause lookup, consolidation, effectiveness checks, version diffs, temporal knowledge graph, recent changes, and catalog browsing.",
  },
  {
    key: "citations-wiki",
    name: "Citations & Wiki",
    seq: 3,
    description: "Grounded Legal Wiki synthesis and anti-hallucination citation verification.",
  },
  {
    key: "compliance-watch",
    name: "Compliance & Watch",
    seq: 4,
    description:
      "Human-approved compliance obligations and Legal Watch HMAC-SHA256 webhook subscriptions (paid tier; tenant organization ID bound server-side).",
  },
  {
    key: "feedback-annotations",
    name: "Feedback & Annotations",
    seq: 5,
    description:
      "Practitioner legal feedback queue and tenant-isolated bookmarks, notes, and watchlists (paid tier; write role required for mutations).",
  },
];

const OPERATION_METADATA = {
  getOpenApiSpec: {
    group: "discovery",
    displayName: "Get OpenAPI Spec",
    slug: "get-openapi-spec",
    tier: "public",
    writeRoleRequired: false,
    auth: "none",
  },
  searchLaws: {
    group: "laws-bitemporal",
    displayName: "Search Laws",
    slug: "search-laws",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
      domains: ["tax", "e-invoices"],
      as_of_date: "2026-01-01",
      min_tier: "silver",
      search_in: "all",
      scope: "all",
      limit: 5,
    },
  },
  getArticle: {
    group: "laws-bitemporal",
    displayName: "Get Article",
    slug: "get-article",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      node_uri: { value: "vn/nd/2020/123-nd-cp/art-10/cl-2", enabled: true },
      as_of_date: { value: "2025-12-31", enabled: true },
    },
  },
  getLawAsOf: {
    group: "laws-bitemporal",
    displayName: "Get Law As Of",
    slug: "get-law-as-of",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      doc_uri: { value: "vn/nd/2020/123-nd-cp", enabled: true },
      as_of_date: { value: "2025-12-31", enabled: true },
      locale: { value: "vi", enabled: false },
    },
  },
  checkEffectiveness: {
    group: "laws-bitemporal",
    displayName: "Check Effectiveness",
    slug: "check-effectiveness",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2025-12-31",
    },
  },
  compareVersions: {
    group: "laws-bitemporal",
    displayName: "Compare Versions",
    slug: "compare-versions",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      date_a: "2022-07-01",
      date_b: "2026-01-01",
    },
  },
  getRelatedLaws: {
    group: "laws-bitemporal",
    displayName: "Get Related Laws",
    slug: "get-related-laws",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      doc_uri: "vn/nd/2020/123-nd-cp",
      relation_types: ["amends", "guides", "implements"],
      depth: 2,
    },
  },
  getRecentChanges: {
    group: "laws-bitemporal",
    displayName: "Get Recent Changes",
    slug: "get-recent-changes",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      since_date: "2026-01-01",
      domains: ["tax", "e-invoices"],
      impact_level: "high",
    },
  },
  browseCatalog: {
    group: "laws-bitemporal",
    displayName: "Browse Catalog",
    slug: "browse-catalog",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      domain: { value: "tax", enabled: true },
      doc_type: { value: "luat", enabled: true },
      as_of_date: { value: "2026-01-01", enabled: false },
      status: { value: "effective", enabled: false },
      issuer: { value: "Quốc hội", enabled: false },
      year: { value: "2020", enabled: false },
      scope: { value: "provincial", enabled: false },
      province: { value: "ha-noi", enabled: false },
      sort: { value: "issued_desc", enabled: true },
      page: { value: "1", enabled: true },
      limit: { value: "20", enabled: true },
    },
  },
  getWikiTopic: {
    group: "citations-wiki",
    displayName: "Get Wiki Topic",
    slug: "get-wiki-topic",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      slug_or_query: "hoa-don-dien-tu-may-tinh-tien",
      include_stale: false,
    },
  },
  getWikiTopicBySlug: {
    group: "citations-wiki",
    displayName: "Get Wiki Topic by Slug",
    slug: "get-wiki-topic-by-slug",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      slug: "hoa-don-dien-tu-may-tinh-tien",
    },
    sampleQuery: {
      include_stale: { value: "false", enabled: false },
    },
  },
  verifyCitation: {
    group: "citations-wiki",
    displayName: "Verify Citation",
    slug: "verify-citation",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      claim_text:
        "Hộ kinh doanh nộp thuế theo phương pháp kê khai sử dụng hóa đơn điện tử có mã của cơ quan thuế.",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-01",
    },
  },
  checkObligations: {
    group: "compliance-watch",
    displayName: "Check Obligations",
    slug: "check-obligations",
    tier: "paid",
    writeRoleRequired: false,
    sampleBody: {
      entity_profile: {
        entity_type: "sme",
        annual_revenue_vnd: 15000000000,
        tax_method: "deduction",
      },
      period_ym: "2026-07",
    },
  },
  subscribeChanges: {
    group: "compliance-watch",
    displayName: "Subscribe Changes",
    slug: "subscribe-changes",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      domains: ["tax", "e-invoices"],
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      webhook_url: "https://api.example.vn/webhooks/dos-law",
    },
  },
  listWatchSubscriptions: {
    group: "compliance-watch",
    displayName: "List Watch Subscriptions",
    slug: "list-watch-subscriptions",
    tier: "paid",
    writeRoleRequired: false,
  },
  deleteWatchSubscription: {
    group: "compliance-watch",
    displayName: "Delete Watch Subscription",
    slug: "delete-watch-subscription",
    tier: "paid",
    writeRoleRequired: true,
    samplePath: {
      id: "01950000-0000-7000-8000-000000000001",
    },
  },
  submitFeedback: {
    group: "feedback-annotations",
    displayName: "Submit Feedback",
    slug: "submit-feedback",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      category: "effectiveness_status",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      doc_number: "123/2020/NĐ-CP",
      as_of_date: "2026-01-01",
      summary: "Cần đối chiếu hướng dẫn áp dụng hóa đơn khởi tạo từ máy tính tiền.",
      practitioner_role: "accountant",
    },
  },
  listAnnotations: {
    group: "feedback-annotations",
    displayName: "List Annotations",
    slug: "list-annotations",
    tier: "paid",
    writeRoleRequired: false,
  },
  createAnnotation: {
    group: "feedback-annotations",
    displayName: "Create Annotation",
    slug: "create-annotation",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      kind: "bookmark",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      title: "Theo dõi quy định hóa đơn điện tử Điều 10 Khoản 2",
      note_body: "Kiểm tra lại trước kỳ kê khai quý tới.",
    },
  },
  deleteAnnotation: {
    group: "feedback-annotations",
    displayName: "Delete Annotation",
    slug: "delete-annotation",
    tier: "paid",
    writeRoleRequired: true,
    samplePath: {
      id: "01950000-0000-7000-8000-000000000009",
    },
  },
};

function deterministicUuid(seed) {
  const hex = createHash("sha256").update(seed).digest("hex");
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `4${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hex.slice(17, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function deterministicInsomniaId(prefix, seed) {
  const hex = createHash("sha256").update(`${prefix}:${seed}`).digest("hex").slice(0, 24);
  return `${prefix}_${hex}`;
}

function toKebabCase(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function toTitleCase(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim();
}

const CORE_LAW_PATHS = new Set([
  "/catalog",
  "/search",
  "/article",
  "/as-of",
  "/effectiveness",
  "/compare",
  "/related",
  "/recent-changes",
]);

function inferDomainGroup(routePath) {
  if (routePath === "/openapi.json") return "discovery";
  if (CORE_LAW_PATHS.has(routePath) || routePath.startsWith("/laws/")) {
    return "laws-bitemporal";
  }
  if (routePath.startsWith("/wiki/") || routePath.startsWith("/citations/")) {
    return "citations-wiki";
  }
  if (routePath.startsWith("/compliance/") || routePath.startsWith("/watch/")) {
    return "compliance-watch";
  }
  if (routePath.startsWith("/feedback") || routePath.startsWith("/annotations")) {
    return "feedback-annotations";
  }
  throw new Error(`Unmapped OpenAPI path domain group: ${routePath}`);
}

function resolveSchemaRef(schemaNode, schemas) {
  if (!schemaNode || typeof schemaNode !== "object") return null;
  if (schemaNode.$ref) {
    const prefix = "#/components/schemas/";
    if (!String(schemaNode.$ref).startsWith(prefix)) return null;
    const refName = String(schemaNode.$ref).slice(prefix.length);
    return schemas?.[refName] ?? null;
  }
  return schemaNode;
}

function synthesizeScalarSample(propName, propSchema) {
  if (!propSchema || typeof propSchema !== "object") return "example";
  if (propSchema.const !== undefined) return propSchema.const;
  if (propSchema.default !== undefined) return propSchema.default;
  if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0) {
    return propSchema.enum[0];
  }
  if (propSchema.format === "date") return "2026-01-01";
  if (propSchema.format === "date-time") return "2026-01-01T00:00:00Z";
  if (propSchema.format === "uuid") return "01950000-0000-7000-8000-000000000001";
  if (propSchema.format === "uri") return "https://api.example.vn/webhooks/dos-law";
  const t = Array.isArray(propSchema.type) ? propSchema.type[0] : propSchema.type;
  if (t === "boolean") return false;
  if (t === "integer" || t === "number") return propSchema.minimum ?? 1;
  if (t === "array") {
    const itemVal = synthesizeScalarSample(propName, propSchema.items ?? { type: "string" });
    return [itemVal];
  }
  if (t === "object") return {};
  if (propName.includes("uri")) return "vn/nd/2020/123-nd-cp";
  return "example";
}

function buildDescription(op) {
  const tierLabel =
    op.auth === "none"
      ? "Public (no authentication required)"
      : op.writeRoleRequired
        ? "Paid tier (non-viewer organization role required)"
        : op.tier === "paid"
          ? "Paid tier"
          : "Free & Paid tiers";

  const lines = [op.summary];
  if (op.description && op.description !== op.summary) {
    const cleanDesc = op.description.replace(/\btenant_org_id\b/g, "tenant organization ID");
    lines.push("", cleanDesc);
  }
  lines.push("", `Operation ID: ${op.operationId}`, `Access: ${tierLabel}`);
  if (op.operationId === "subscribeChanges") {
    lines.push(
      "Security: tenant organization ID is strictly server-bound from the verified API key / DOS.Me claim and must never be sent in the request body."
    );
  }
  return lines.join("\n");
}

function loadNormalizedOperations(repoRoot) {
  const openApiRaw = readFileSync(join(repoRoot, "docs/openapi-v1.yaml"), "utf8");
  const openApi = parseSimpleYaml(openApiRaw);
  const serverUrl = openApi?.servers?.[0]?.url ?? "https://api.dos.ai/v1/law";
  const defaultBaseUrl = serverUrl.replace(/\/+$/, "");
  const v1Prefix = "";
  const schemas = openApi?.components?.schemas ?? {};

  const operations = [];

  // 1. Gateway OpenAPI discovery route (documented in docs/openapi-v1.yaml)
  const discoveryMeta = OPERATION_METADATA.getOpenApiSpec;
  operations.push({
    operationId: "getOpenApiSpec",
    method: "GET",
    openApiPath: "/openapi.json",
    fullPath: "/openapi.json",
    displayName: discoveryMeta.displayName,
    slug: discoveryMeta.slug,
    group: discoveryMeta.group,
    tier: discoveryMeta.tier,
    writeRoleRequired: false,
    auth: "none",
    summary: "Fetch live host-matched OpenAPI 3.1.0 specification",
    description:
      "Public discovery endpoint exposed by the unified api.dos.ai/v1/law gateway with host-matched servers.",
    pathParams: [],
    queryParams: [],
    body: null,
  });

  // 2. All REST v1 operations from docs/openapi-v1.yaml (preserving YAML path & method order)
  for (const [routePath, pathItem] of Object.entries(openApi?.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const methodKey of Object.keys(pathItem)) {
      if (!HTTP_METHODS.includes(methodKey)) continue;
      const op = pathItem[methodKey];
      if (!op || typeof op !== "object") continue;
      const method = methodKey.toUpperCase();
      const operationId = op.operationId;
      if (!operationId) {
        throw new Error(`OpenAPI operation ${method} ${routePath} missing operationId`);
      }

      const meta = OPERATION_METADATA[operationId] ?? {
        group: inferDomainGroup(routePath),
        displayName: toTitleCase(operationId),
        slug: toKebabCase(operationId),
        tier: "paid",
        writeRoleRequired: method !== "GET",
      };

      const rawParams = Array.isArray(op.parameters) ? op.parameters : [];
      const pathParams = [];
      const queryParams = [];

      for (const param of rawParams) {
        const resolvedSchema = resolveSchemaRef(param.schema, schemas) ?? param.schema ?? {};
        if (param.in === "path") {
          const sampleValue =
            meta.samplePath?.[param.name] ??
            String(synthesizeScalarSample(param.name, resolvedSchema));
          pathParams.push({
            name: param.name,
            required: Boolean(param.required),
            value: String(sampleValue),
            description: param.description ?? "",
          });
        } else if (param.in === "query") {
          const sampleCfg = meta.sampleQuery?.[param.name];
          const value =
            sampleCfg?.value !== undefined
              ? String(sampleCfg.value)
              : String(synthesizeScalarSample(param.name, resolvedSchema));
          const enabled =
            sampleCfg?.enabled !== undefined ? Boolean(sampleCfg.enabled) : Boolean(param.required);
          queryParams.push({
            name: param.name,
            required: Boolean(param.required),
            value,
            enabled,
            description: param.description ?? "",
          });
        }
      }

      let body = null;
      const reqBodySchema = op.requestBody?.content?.["application/json"]?.schema;
      if (reqBodySchema) {
        const resolvedBodySchema = resolveSchemaRef(reqBodySchema, schemas) ?? {};
        const sample = meta.sampleBody ? structuredClone(meta.sampleBody) : {};
        for (const reqField of resolvedBodySchema.required ?? []) {
          if (!(reqField in sample)) {
            const propSchema =
              resolveSchemaRef(resolvedBodySchema.properties?.[reqField], schemas) ??
              resolvedBodySchema.properties?.[reqField];
            sample[reqField] = synthesizeScalarSample(reqField, propSchema);
          }
        }
        if ("tenant_org_id" in sample) {
          throw new Error(
            `Security violation: sample body for ${operationId} must never include tenant_org_id`
          );
        }
        body = sample;
      }

      operations.push({
        operationId,
        method,
        openApiPath: routePath,
        fullPath: `${v1Prefix}${routePath}`,
        displayName: meta.displayName,
        slug: meta.slug,
        group: meta.group,
        tier: meta.tier,
        writeRoleRequired: Boolean(meta.writeRoleRequired),
        auth: "bearer",
        summary: op.summary ?? meta.displayName,
        description: op.description ?? op.summary ?? "",
        pathParams,
        queryParams,
        body,
      });
    }
  }

  return {
    openApi,
    defaultBaseUrl,
    v1Prefix,
    operations,
  };
}

function toColonPath(pathTemplate) {
  return pathTemplate.replace(/\{([^}]+)\}/g, ":$1");
}

function buildPostmanCollection({ openApi, defaultBaseUrl, operations }) {
  const itemsByGroup = new Map(DOMAIN_GROUPS.map((g) => [g.key, []]));

  for (const op of operations) {
    const colonPath = toColonPath(op.fullPath);
    const pathSegments = colonPath.replace(/^\/+/, "").split("/");
    const enabledQuery = op.queryParams.filter((q) => q.enabled);
    const qs = enabledQuery.map((q) => `${q.name}=${q.value}`).join("&");
    const rawUrl = `{{base_url}}${colonPath}${qs ? `?${qs}` : ""}`;

    const urlObj = {
      raw: rawUrl,
      host: ["{{base_url}}"],
      path: pathSegments,
    };

    if (op.pathParams.length > 0) {
      urlObj.variable = op.pathParams.map((p) => ({
        key: p.name,
        value: p.value,
        description: p.description || `Path parameter: ${p.name}`,
      }));
    }

    if (op.queryParams.length > 0) {
      urlObj.query = op.queryParams.map((q) => ({
        key: q.name,
        value: q.value,
        disabled: !q.enabled,
        description: q.description || `Query parameter: ${q.name}`,
      }));
    }

    const headers = [];
    if (op.body !== null) {
      headers.push({
        key: "Content-Type",
        value: "application/json",
        type: "text",
      });
    }
    headers.push({
      key: "Accept",
      value: "application/json",
      type: "text",
    });

    const requestObj = {
      method: op.method,
      header: headers,
      url: urlObj,
      description: buildDescription(op),
    };

    if (op.auth === "none") {
      requestObj.auth = { type: "noauth" };
    }

    if (op.body !== null) {
      requestObj.body = {
        mode: "raw",
        raw: JSON.stringify(op.body, null, 2),
        options: {
          raw: {
            language: "json",
          },
        },
      };
    }

    itemsByGroup.get(op.group).push({
      name: op.displayName,
      request: requestObj,
      response: [],
    });
  }

  const collection = {
    info: {
      _postman_id: deterministicUuid("postman:law-dos-ai-v1"),
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      description: `${openApi.info?.description ?? ""}\n\nOpenAPI ${openApi.openapi} (API v${openApi.info?.version ?? "1.0.0"}). Set the collection variable \`api_key\` (Current value) to your dos_sk_... key before calling /v1/law/* endpoints.`,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: {
      type: "bearer",
      bearer: [
        {
          key: "token",
          value: "{{api_key}}",
          type: "string",
        },
      ],
    },
    variable: [
      {
        key: "base_url",
        value: defaultBaseUrl,
        type: "string",
      },
      {
        key: "api_key",
        value: "",
        type: "string",
      },
    ],
    item: DOMAIN_GROUPS.map((group) => ({
      name: group.name,
      description: group.description,
      item: itemsByGroup.get(group.key),
    })),
  };

  return `${JSON.stringify(collection, null, 2)}\n`;
}

function buildInsomniaExport({ openApi, defaultBaseUrl, operations }) {
  const workspaceId = deterministicInsomniaId("wrk", "law-dos-ai-v1");
  const envId = deterministicInsomniaId("env", "law-dos-ai-v1:base");

  const resources = [
    {
      _id: workspaceId,
      parentId: null,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      description: `${openApi.info?.description ?? ""} (OpenAPI ${openApi.openapi}, v${openApi.info?.version ?? "1.0.0"})`,
      scope: "collection",
      _type: "workspace",
    },
    {
      _id: envId,
      parentId: workspaceId,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: "Base Environment",
      data: {
        base_url: defaultBaseUrl,
        api_key: "",
      },
      dataPropertyOrder: {
        "&": ["base_url", "api_key"],
      },
      color: null,
      isPrivate: false,
      metaSortKey: INSOMNIA_FIXED_TIMESTAMP_MS,
      _type: "environment",
    },
  ];

  const groupIdByKey = new Map();
  for (const group of DOMAIN_GROUPS) {
    const groupId = deterministicInsomniaId("fld", `law-dos-ai-v1:${group.key}`);
    groupIdByKey.set(group.key, groupId);
    resources.push({
      _id: groupId,
      parentId: workspaceId,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: group.name,
      description: group.description,
      environment: {},
      environmentPropertyOrder: null,
      metaSortKey: group.seq * 1000,
      _type: "request_group",
    });
  }

  const perGroupCounter = new Map(DOMAIN_GROUPS.map((g) => [g.key, 0]));

  for (const op of operations) {
    const idx = perGroupCounter.get(op.group) + 1;
    perGroupCounter.set(op.group, idx);

    const colonPath = toColonPath(op.fullPath);
    const headers = [];
    if (op.body !== null) {
      headers.push({
        name: "Content-Type",
        value: "application/json",
      });
    }
    headers.push({
      name: "Accept",
      value: "application/json",
    });

    const parameters = op.queryParams.map((q) => ({
      name: q.name,
      value: q.value,
      disabled: !q.enabled,
      description: q.description || "",
    }));

    const pathParameters = op.pathParams.map((p) => ({
      name: p.name,
      value: p.value,
    }));

    const authentication =
      op.auth === "none"
        ? {}
        : {
            type: "bearer",
            token: "{{ _.api_key }}",
          };

    const body =
      op.body !== null
        ? {
            mimeType: "application/json",
            text: JSON.stringify(op.body, null, 2),
          }
        : {};

    resources.push({
      _id: deterministicInsomniaId("req", `law-dos-ai-v1:${op.operationId}`),
      parentId: groupIdByKey.get(op.group),
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      url: `{{ _.base_url }}${colonPath}`,
      name: op.displayName,
      description: buildDescription(op),
      method: op.method,
      body,
      parameters,
      pathParameters,
      headers,
      authentication,
      metaSortKey: idx * 100,
      isPrivate: false,
      settingStoreCookies: true,
      settingSendCookies: true,
      settingDisableRenderRequestBody: false,
      settingEncodeUrl: true,
      settingRebuildPath: true,
      settingFollowRedirects: "global",
      _type: "request",
    });
  }

  const exportDoc = {
    _type: "export",
    __export_format: 4,
    __export_date: INSOMNIA_FIXED_EXPORT_DATE,
    __export_source: "dos-luat.generate-collections:1.0.0",
    resources,
  };

  return `${JSON.stringify(exportDoc, null, 2)}\n`;
}

function buildBrunoDocsSafe(op) {
  return buildDescription(op).replace(/[{}]/g, "");
}

function buildBrunoRequestFile(op, seq) {
  const methodKey = op.method.toLowerCase();
  const colonPath = toColonPath(op.fullPath);
  const bodyMode = op.body !== null ? "json" : "none";
  const authMode = op.auth === "none" ? "none" : "bearer";

  const blocks = [];

  blocks.push(
    [
      "meta {",
      `  name: ${op.displayName}`,
      "  type: http",
      `  seq: ${seq}`,
      "}",
    ].join("\n")
  );

  blocks.push(
    [
      `${methodKey} {`,
      `  url: {{base_url}}${colonPath}`,
      `  body: ${bodyMode}`,
      `  auth: ${authMode}`,
      "}",
    ].join("\n")
  );

  if (op.queryParams.length > 0) {
    const queryLines = op.queryParams.map((q) => {
      const prefix = q.enabled ? "" : "~";
      return `  ${prefix}${q.name}: ${q.value}`;
    });
    blocks.push(["params:query {", ...queryLines, "}"].join("\n"));
  }

  if (op.pathParams.length > 0) {
    const pathLines = op.pathParams.map((p) => `  ${p.name}: ${p.value}`);
    blocks.push(["params:path {", ...pathLines, "}"].join("\n"));
  }

  const headerLines = [];
  if (op.body !== null) {
    headerLines.push("  Content-Type: application/json");
  }
  headerLines.push("  Accept: application/json");
  blocks.push(["headers {", ...headerLines, "}"].join("\n"));

  if (authMode === "bearer") {
    blocks.push(["auth:bearer {", "  token: {{api_key}}", "}"].join("\n"));
  }

  if (op.body !== null) {
    const indentedBody = JSON.stringify(op.body, null, 2)
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    blocks.push(["body:json {", indentedBody, "}"].join("\n"));
  }

  const docsLines = buildBrunoDocsSafe(op)
    .split("\n")
    .map((line) => (line.length > 0 ? `  ${line}` : ""));
  blocks.push(["docs {", ...docsLines, "}"].join("\n"));

  return `${blocks.join("\n\n")}\n`;
}

function buildBrunoFiles({ openApi, defaultBaseUrl, operations }) {
  const files = {};

  files[`${BRUNO_ROOT_REL}/bruno.json`] = `${JSON.stringify(
    {
      version: "1",
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      type: "collection",
      ignore: ["node_modules", ".git"],
    },
    null,
    2
  )}\n`;

  files[`${BRUNO_ROOT_REL}/environments/production.bru`] = [
    "vars {",
    `  base_url: ${defaultBaseUrl}`,
    "}",
    "",
    "vars:secret [",
    "  api_key",
    "]",
    "",
  ].join("\n");

  for (const group of DOMAIN_GROUPS) {
    files[`${BRUNO_ROOT_REL}/${group.key}/folder.bru`] = [
      "meta {",
      `  name: ${group.name}`,
      `  seq: ${group.seq}`,
      "}",
      "",
    ].join("\n");
  }

  const perGroupCounter = new Map(DOMAIN_GROUPS.map((g) => [g.key, 0]));
  for (const op of operations) {
    const seq = perGroupCounter.get(op.group) + 1;
    perGroupCounter.set(op.group, seq);
    files[`${BRUNO_ROOT_REL}/${op.group}/${op.slug}.bru`] = buildBrunoRequestFile(op, seq);
  }

  return files;
}

export function buildCollections({ repoRoot = REPO_ROOT } = {}) {
  const parsed = loadNormalizedOperations(repoRoot);
  const files = {
    [POSTMAN_REL_PATH]: buildPostmanCollection(parsed),
    [INSOMNIA_REL_PATH]: buildInsomniaExport(parsed),
    ...buildBrunoFiles(parsed),
  };

  return {
    files,
    operations: parsed.operations,
    defaultBaseUrl: parsed.defaultBaseUrl,
  };
}

function walkRelativeFiles(dirPath, rootBase) {
  if (!existsSync(dirPath)) return [];
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkRelativeFiles(full, rootBase));
    } else {
      results.push(relative(rootBase, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

export function writeCollections({ repoRoot = REPO_ROOT } = {}) {
  const { files, operations } = buildCollections({ repoRoot });
  const expectedSet = new Set(Object.keys(files));

  for (const existingRel of walkRelativeFiles(join(repoRoot, "collections"), repoRoot)) {
    const isGeneratedSubtree =
      existingRel.startsWith("collections/postman/") ||
      existingRel.startsWith("collections/insomnia/") ||
      existingRel.startsWith("collections/bruno/");
    if (isGeneratedSubtree && !expectedSet.has(existingRel)) {
      rmSync(join(repoRoot, existingRel), { force: true });
    }
  }

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(repoRoot, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, "utf8");
  }

  return {
    fileCount: Object.keys(files).length,
    operationCount: operations.length,
    files: Object.keys(files).sort(),
  };
}

export function verifyCollections({ repoRoot = REPO_ROOT } = {}) {
  const errors = [];
  const { files, operations } = buildCollections({ repoRoot });

  const restOpsCount = operations.filter((op) => op.operationId !== "getOpenApiSpec").length;
  if (restOpsCount !== 19) {
    errors.push(`Expected 19 REST v1 operations from docs/openapi-v1.yaml, got ${restOpsCount}`);
  }
  if (operations.length !== 20) {
    errors.push(`Expected 20 total operations (19 REST v1 + GET /openapi.json), got ${operations.length}`);
  }

  const expectedPaths = Object.keys(files).sort();
  const actualGeneratedFiles = [
    ...walkRelativeFiles(join(repoRoot, "collections/postman"), repoRoot),
    ...walkRelativeFiles(join(repoRoot, "collections/insomnia"), repoRoot),
    ...walkRelativeFiles(join(repoRoot, "collections/bruno"), repoRoot),
  ].sort();

  for (const relPath of expectedPaths) {
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      errors.push(`Missing generated collection file: ${relPath}`);
      continue;
    }
    const actual = readFileSync(absPath, "utf8");
    if (actual !== files[relPath]) {
      errors.push(`Collection drift detected in ${relPath} (run: node scripts/generate-collections.mjs)`);
    }
    if (SECRET_KEY_RE.test(actual)) {
      errors.push(`Secret hygiene violation in ${relPath}: looks like a real dos_sk_ API key`);
    }
    if (actual.includes("tenant_org_id")) {
      errors.push(`Security violation in ${relPath}: unexpected tenant_org_id reference`);
    }
  }

  const expectedSet = new Set(expectedPaths);
  for (const relPath of actualGeneratedFiles) {
    if (!expectedSet.has(relPath)) {
      errors.push(`Unexpected stale file in collections/: ${relPath}`);
    }
  }

  // Structural checks on Postman v2.1.0
  const postmanRaw = files[POSTMAN_REL_PATH];
  const postman = JSON.parse(postmanRaw);
  if (
    postman?.info?.schema !==
    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  ) {
    errors.push(`${POSTMAN_REL_PATH} must use Postman Collection v2.1.0 schema`);
  }
  if (postman?.auth?.type !== "bearer") {
    errors.push(`${POSTMAN_REL_PATH} must define collection-level bearer auth`);
  }
  const postmanVars = Object.fromEntries((postman.variable ?? []).map((v) => [v.key, v.value]));
  if (postmanVars.base_url !== "https://api.dos.ai/v1/law" || postmanVars.api_key !== "") {
    errors.push(`${POSTMAN_REL_PATH} must define base_url="https://api.dos.ai/v1/law" and empty api_key placeholder`);
  }
  const postmanRequests = (postman.item ?? []).flatMap((folder) => folder.item ?? []);
  if ((postman.item ?? []).length !== DOMAIN_GROUPS.length) {
    errors.push(`${POSTMAN_REL_PATH} expected ${DOMAIN_GROUPS.length} folders, found ${postman.item?.length}`);
  }
  if (postmanRequests.length !== 20) {
    errors.push(`${POSTMAN_REL_PATH} expected 20 requests, found ${postmanRequests.length}`);
  }
  const postmanDiscovery = postmanRequests.find((r) => r.request?.url?.raw === "{{base_url}}/openapi.json");
  if (postmanDiscovery?.request?.auth?.type !== "noauth") {
    errors.push(`${POSTMAN_REL_PATH} GET /openapi.json must set auth.type="noauth"`);
  }

  // Structural checks on Insomnia v4
  const insomniaRaw = files[INSOMNIA_REL_PATH];
  const insomnia = JSON.parse(insomniaRaw);
  if (insomnia?._type !== "export" || insomnia?.__export_format !== 4) {
    errors.push(`${INSOMNIA_REL_PATH} must be a valid Insomnia v4 export`);
  }
  const insomniaEnv = (insomnia.resources ?? []).find((r) => r._type === "environment");
  if (
    insomniaEnv?.data?.base_url !== "https://api.dos.ai/v1/law" ||
    insomniaEnv?.data?.api_key !== ""
  ) {
    errors.push(`${INSOMNIA_REL_PATH} Base Environment must define base_url="https://api.dos.ai/v1/law" and empty api_key`);
  }
  const insomniaGroups = (insomnia.resources ?? []).filter((r) => r._type === "request_group");
  if (insomniaGroups.length !== DOMAIN_GROUPS.length) {
    errors.push(`${INSOMNIA_REL_PATH} expected ${DOMAIN_GROUPS.length} request_group resources, found ${insomniaGroups.length}`);
  }
  const insomniaReqs = (insomnia.resources ?? []).filter((r) => r._type === "request");
  if (insomniaReqs.length !== 20) {
    errors.push(`${INSOMNIA_REL_PATH} expected 20 request resources, found ${insomniaReqs.length}`);
  }
  const insomniaDiscovery = insomniaReqs.find((r) => r.url === "{{ _.base_url }}/openapi.json");
  if (!insomniaDiscovery || Object.keys(insomniaDiscovery.authentication ?? {}).length !== 0) {
    errors.push(`${INSOMNIA_REL_PATH} GET /openapi.json must not require authentication`);
  }
  const insomniaAuthReqs = insomniaReqs.filter((r) => r.url !== "{{ _.base_url }}/openapi.json");
  if (
    insomniaAuthReqs.some(
      (r) => r.authentication?.type !== "bearer" || r.authentication?.token !== "{{ _.api_key }}"
    )
  ) {
    errors.push(`${INSOMNIA_REL_PATH} all /v1/law/* requests must use bearer {{ _.api_key }}`);
  }

  // Structural checks on Bruno
  const brunoJson = JSON.parse(files[`${BRUNO_ROOT_REL}/bruno.json`]);
  if (brunoJson?.type !== "collection" || brunoJson?.version !== "1") {
    errors.push(`${BRUNO_ROOT_REL}/bruno.json must declare version "1" and type "collection"`);
  }
  const brunoEnv = files[`${BRUNO_ROOT_REL}/environments/production.bru`] ?? "";
  if (!brunoEnv.includes("base_url: https://api.dos.ai/v1/law") || !brunoEnv.includes("api_key")) {
    errors.push(`${BRUNO_ROOT_REL}/environments/production.bru missing base_url or api_key`);
  }
  const brunoOpenApi = files[`${BRUNO_ROOT_REL}/discovery/get-openapi-spec.bru`] ?? "";
  if (!brunoOpenApi.includes("auth: none")) {
    errors.push(`${BRUNO_ROOT_REL}/discovery/get-openapi-spec.bru must declare auth: none`);
  }
  for (const op of operations) {
    if (op.operationId === "getOpenApiSpec") continue;
    const bruPath = `${BRUNO_ROOT_REL}/${op.group}/${op.slug}.bru`;
    const bruText = files[bruPath] ?? "";
    if (!bruText.includes("auth: bearer") || !bruText.includes("token: {{api_key}}")) {
      errors.push(`${bruPath} must use bearer auth with {{api_key}}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    fileCount: expectedPaths.length,
    operationCount: operations.length,
  };
}

function parseCliArgs(argv) {
  const opts = { check: false, help: false };
  for (const arg of argv) {
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("Usage: node scripts/generate-collections.mjs [--check]");
    return;
  }

  if (opts.check) {
    const result = verifyCollections({ repoRoot: REPO_ROOT });
    if (!result.ok) {
      console.error("API collections parity check FAILED:");
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    console.log(
      `API collections parity check PASSED (${result.operationCount} operations across ${result.fileCount} generated files synced with docs/openapi-v1.yaml).`
    );
    return;
  }

  const writeRes = writeCollections({ repoRoot: REPO_ROOT });
  const verifyRes = verifyCollections({ repoRoot: REPO_ROOT });
  if (!verifyRes.ok) {
    console.error("Generated API collections failed verification:");
    for (const err of verifyRes.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `Generated ${writeRes.fileCount} API collection files (${writeRes.operationCount} operations) into collections/.`
  );
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
