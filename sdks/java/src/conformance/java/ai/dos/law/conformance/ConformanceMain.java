package ai.dos.law.conformance;

import ai.dos.law.CanonicalUri;
import ai.dos.law.DosLawClient;
import ai.dos.law.DosLawMcpClient;
import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import ai.dos.law.TaxCode;
import ai.dos.law.TemplateDocxDownload;
import ai.dos.law.WebhookVerifier;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Cross-SDK conformance runner for the DOS Legal Core Java / Kotlin SDK ({@code ai.dos:dos-law}).
 *
 * <p>Implements the exact JSON stdin/stdout protocol used by {@code scripts/run-conformance.mjs}
 * alongside the Go and .NET conformance runners. Supports {@code --mode} values:
 * {@code all}, {@code constants}, {@code uri}, {@code hmac} (alias {@code webhook}),
 * {@code rest}, {@code mcp}, and {@code mock-server} (alias for {@code rest,mcp}).
 */
public final class ConformanceMain {

    private ConformanceMain() {
    }

    public static void main(String[] args) {
        String modeArg = "all";
        String inputPath = "";

        for (int i = 0; i < args.length; i++) {
            String arg = args[i];
            if ("--mode".equals(arg) || "-mode".equals(arg)) {
                if (i + 1 >= args.length) {
                    writeFailure("missing value for " + arg);
                    System.exit(1);
                }
                modeArg = args[++i];
            } else if (arg.startsWith("--mode=")) {
                modeArg = arg.substring("--mode=".length());
            } else if (arg.startsWith("-mode=")) {
                modeArg = arg.substring("-mode=".length());
            } else if ("--input".equals(arg) || "-input".equals(arg)) {
                if (i + 1 >= args.length) {
                    writeFailure("missing value for " + arg);
                    System.exit(1);
                }
                inputPath = args[++i];
            } else if (arg.startsWith("--input=")) {
                inputPath = arg.substring("--input=".length());
            } else if (arg.startsWith("-input=")) {
                inputPath = arg.substring("-input=".length());
            } else {
                writeFailure("unknown argument '" + arg + "'");
                System.exit(1);
            }
        }

        Set<String> modes;
        try {
            modes = parseModes(modeArg);
        } catch (IllegalArgumentException ex) {
            writeFailure(ex.getMessage());
            System.exit(1);
            return;
        }

        Map<String, Object> cfg;
        try {
            String rawJson = inputPath.isBlank()
                ? new String(System.in.readAllBytes(), StandardCharsets.UTF_8)
                : Files.readString(Path.of(inputPath), StandardCharsets.UTF_8);
            cfg = Json.parseObject(rawJson);
        } catch (Exception ex) {
            writeFailure("read conformance input: " + ex.getMessage());
            System.exit(1);
            return;
        }

        Reporter rep = new Reporter();
        Map<String, Object> output = new LinkedHashMap<>();
        int executed = 0;

        if (modes.contains("all") || modes.contains("constants")) {
            Map<String, Object> constants = Json.asObject(cfg.get("constants"));
            if (constants != null) {
                executed++;
                verifyConstants(rep, constants);
            } else if (!modes.contains("all")) {
                rep.check(false, "constants mode requested without constants input");
            }
        }

        if (modes.contains("all") || modes.contains("uri")) {
            List<Object> uriVectors = Json.asArray(cfg.get("uriVectors"));
            if (uriVectors != null && !uriVectors.isEmpty()) {
                executed++;
                output.put("uriChecked", verifyUris(rep, uriVectors));
            } else if (!modes.contains("all")) {
                rep.check(false, "uri mode requested without uriVectors input");
            }
        }

        if (modes.contains("all") || modes.contains("hmac")) {
            List<Object> hmacVectors = Json.asArray(cfg.get("hmacVectors"));
            List<Object> webhookEvents = Json.asArray(cfg.get("webhookEvents"));
            if (hmacVectors != null && !hmacVectors.isEmpty()) {
                executed++;
                output.put("hmacResults", verifyHmac(rep, hmacVectors, webhookEvents));
            } else if (!modes.contains("all")) {
                rep.check(false, "hmac mode requested without hmacVectors input");
            }
        }

        boolean businessRiskAdvertised = Boolean.TRUE.equals(cfg.get("enableBusinessRisk"));
        boolean regulatoryImpactAdvertised = Boolean.TRUE.equals(cfg.get("enableRegulatoryImpact"));
        boolean caseLawAdvertised = Boolean.TRUE.equals(cfg.get("enableCaseLaw"));
        boolean templatesAdvertised = Boolean.TRUE.equals(cfg.get("enableTemplates"));
        boolean curatedDocxAdvertised = Boolean.TRUE.equals(cfg.get("enableCuratedDocx"));
        boolean catalogQueryAdvertised = Boolean.TRUE.equals(cfg.get("enableCatalogQuery"));
        boolean hsTariffAdvertised = Boolean.TRUE.equals(cfg.get("enableHsTariff"));
        boolean proceduresAdvertised = Boolean.TRUE.equals(cfg.get("enableProcedures"));

        if (modes.contains("all") || modes.contains("mcp")) {
            String mcpEndpoint = Json.asString(cfg.get("mcpEndpoint"));
            if (mcpEndpoint != null && !mcpEndpoint.isEmpty()) {
                executed++;
                String mcpApiKey = Json.asString(cfg.get("mcpApiKey"));
                List<Object> expectedToolsRaw = Json.asArray(cfg.get("expectedMcpTools"));
                McpRunResult mcpRes = verifyMcp(
                    rep,
                    mcpEndpoint,
                    mcpApiKey != null ? mcpApiKey : "",
                    toStringList(expectedToolsRaw),
                    businessRiskAdvertised,
                    regulatoryImpactAdvertised,
                    caseLawAdvertised,
                    templatesAdvertised,
                    hsTariffAdvertised,
                    proceduresAdvertised
                );
                if (mcpRes.tools != null) {
                    output.put("mcpTools", mcpRes.tools);
                }
                if (mcpRes.businessRiskAdvertised) {
                    businessRiskAdvertised = true;
                }
                if (mcpRes.regulatoryImpactAdvertised) {
                    regulatoryImpactAdvertised = true;
                }
                if (mcpRes.caseLawAdvertised) {
                    caseLawAdvertised = true;
                }
                if (mcpRes.templatesAdvertised) {
                    templatesAdvertised = true;
                }
                if (mcpRes.hsTariffAdvertised) {
                    hsTariffAdvertised = true;
                }
                if (mcpRes.proceduresAdvertised) {
                    proceduresAdvertised = true;
                }
            } else if (!modes.contains("all")) {
                rep.check(false, "mcp mode requested without mcpEndpoint input");
            }
        }

        if (modes.contains("all") || modes.contains("rest")) {
            String restBaseUrl = Json.asString(cfg.get("restBaseUrl"));
            if (restBaseUrl != null && !restBaseUrl.isEmpty()) {
                executed++;
                String restApiKey = Json.asString(cfg.get("restApiKey"));
                List<String> routes = verifyRest(
                    rep,
                    restBaseUrl,
                    restApiKey != null ? restApiKey : "",
                    businessRiskAdvertised,
                    regulatoryImpactAdvertised,
                    caseLawAdvertised,
                    templatesAdvertised,
                    curatedDocxAdvertised,
                    catalogQueryAdvertised,
                    hsTariffAdvertised,
                    proceduresAdvertised
                );
                if (routes != null) {
                    output.put("restRoutes", routes);
                }
            } else if (!modes.contains("all")) {
                rep.check(false, "rest mode requested without restBaseUrl input");
            }
        }

        if (businessRiskAdvertised) {
            verifyTaxCodeValidator(rep);
        }

        if (executed == 0) {
            rep.check(false, "no conformance suites executed (check --mode and JSON input)");
        }

        boolean ok = rep.errors.isEmpty();
        Map<String, Object> finalOut = new LinkedHashMap<>();
        finalOut.put("ok", ok);
        if (output.containsKey("uriChecked")) {
            finalOut.put("uriChecked", output.get("uriChecked"));
        } else {
            finalOut.put("uriChecked", 0);
        }
        if (output.containsKey("hmacResults")) {
            finalOut.put("hmacResults", output.get("hmacResults"));
        }
        if (output.containsKey("restRoutes")) {
            finalOut.put("restRoutes", output.get("restRoutes"));
        }
        if (output.containsKey("mcpTools")) {
            finalOut.put("mcpTools", output.get("mcpTools"));
        }
        if (!ok) {
            finalOut.put("errors", rep.errors);
        }

        System.out.println(Json.stringify(finalOut));
        System.exit(ok ? 0 : 1);
    }

    private static Set<String> parseModes(String raw) {
        Set<String> modes = new LinkedHashSet<>();
        for (String part : raw.split(",")) {
            String clean = part.trim().toLowerCase(Locale.ROOT);
            if (clean.isEmpty()) {
                continue;
            }
            switch (clean) {
                case "all", "constants", "uri", "hmac", "rest", "mcp" -> modes.add(clean);
                case "webhook" -> modes.add("hmac");
                case "mock-server" -> {
                    modes.add("rest");
                    modes.add("mcp");
                }
                default -> throw new IllegalArgumentException("unknown conformance mode '" + clean + "'");
            }
        }
        if (modes.isEmpty()) {
            throw new IllegalArgumentException("conformance --mode must not be empty");
        }
        return modes;
    }

    private static void writeFailure(String error) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", false);
        out.put("errors", List.of(error));
        System.out.println(Json.stringify(out));
    }

    private static boolean requireLoopbackEndpoint(Reporter rep, String rawUrl, String label) {
        try {
            URI parsed = URI.create(rawUrl.trim());
            String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                rep.check(false, label + " URL must use http/https (got '" + parsed.getScheme() + "')");
                return false;
            }
            String host = parsed.getHost();
            if (host == null || host.isEmpty()) {
                rep.check(false, label + " URL missing host");
                return false;
            }
            if ("localhost".equalsIgnoreCase(host)) {
                return true;
            }
            String unbracketed = host.startsWith("[") && host.endsWith("]")
                ? host.substring(1, host.length() - 1)
                : host;
            if (!InetAddress.getByName(unbracketed).isLoopbackAddress()) {
                rep.check(false, label + " URL must target a loopback host (got '" + host + "')");
                return false;
            }
            return true;
        } catch (Exception ex) {
            rep.check(false, "invalid " + label + " URL '" + rawUrl + "': " + ex.getMessage());
            return false;
        }
    }

    private static void verifyConstants(Reporter rep, Map<String, Object> want) {
        String wantBase = Json.asString(want.get("defaultBaseUrl"));
        String wantMcp = Json.asString(want.get("defaultMcpUrl"));
        String wantProto = Json.asString(want.get("mcpProtocolVersion"));

        rep.check(LawConstants.DEFAULT_BASE_URL.equals(wantBase),
            "DEFAULT_BASE_URL = '" + LawConstants.DEFAULT_BASE_URL + "', want '" + wantBase + "'");
        rep.check(LawConstants.DEFAULT_MCP_URL.equals(wantMcp),
            "DEFAULT_MCP_URL = '" + LawConstants.DEFAULT_MCP_URL + "', want '" + wantMcp + "'");
        rep.check(LawConstants.MCP_PROTOCOL_VERSION.equals(wantProto),
            "MCP_PROTOCOL_VERSION = '" + LawConstants.MCP_PROTOCOL_VERSION + "', want '" + wantProto + "'");

        List<String> wantProvinces = toStringList(Json.asArray(want.get("vietnamProvinceCodes")));
        rep.check(LawConstants.VIETNAM_PROVINCE_CODES.equals(wantProvinces),
            "VIETNAM_PROVINCE_CODES diverged (got " + LawConstants.VIETNAM_PROVINCE_CODES.size()
                + ", want " + wantProvinces.size() + ")");

        List<String> wantSearchIn = toStringList(Json.asArray(want.get("searchInScopes")));
        rep.check(LawConstants.SEARCH_IN_SCOPES.equals(wantSearchIn),
            "SEARCH_IN_SCOPES diverged: got " + LawConstants.SEARCH_IN_SCOPES + ", want " + wantSearchIn);

        List<String> wantErrorCodes = toStringList(Json.asArray(want.get("lawErrorCodes")));
        if (!wantErrorCodes.isEmpty()) {
            Set<String> gotSet = Set.copyOf(LawConstants.LAW_ERROR_CODES);
            rep.check(LawConstants.LAW_ERROR_CODES.size() == wantErrorCodes.size(),
                "LAW_ERROR_CODES len = " + LawConstants.LAW_ERROR_CODES.size() + ", want " + wantErrorCodes.size());
            for (String code : wantErrorCodes) {
                rep.check(gotSet.contains(code), "LAW_ERROR_CODES missing '" + code + "'");
            }
        }

        List<String> canonicalImpactBases = List.of("mapped_obligations", "unmapped_text_change", "no_change");
        rep.check(LawConstants.REGULATORY_IMPACT_BASES.equals(canonicalImpactBases),
            "REGULATORY_IMPACT_BASES diverged: got " + LawConstants.REGULATORY_IMPACT_BASES);
        List<String> wantImpactBases = toStringList(Json.asArray(want.get("regulatoryImpactBases")));
        if (!wantImpactBases.isEmpty()) {
            rep.check(LawConstants.REGULATORY_IMPACT_BASES.equals(wantImpactBases),
                "REGULATORY_IMPACT_BASES diverged from expectation: got " + LawConstants.REGULATORY_IMPACT_BASES
                    + ", want " + wantImpactBases);
        }

        List<String> canonicalCaseLawStatuses = List.of("active", "superseded", "revoked");
        rep.check(LawConstants.CASE_LAW_STATUSES.equals(canonicalCaseLawStatuses),
            "CASE_LAW_STATUSES diverged: got " + LawConstants.CASE_LAW_STATUSES);
        List<String> wantCaseLawStatuses = toStringList(Json.asArray(want.get("caseLawStatuses")));
        if (!wantCaseLawStatuses.isEmpty()) {
            rep.check(LawConstants.CASE_LAW_STATUSES.equals(wantCaseLawStatuses),
                "CASE_LAW_STATUSES diverged from expectation: got " + LawConstants.CASE_LAW_STATUSES
                    + ", want " + wantCaseLawStatuses);
        }

        List<String> canonicalCaseLawDomains = List.of(
            "dan-su",
            "hinh-su",
            "hanh-chinh",
            "kinh-doanh-thuong-mai",
            "lao-dong",
            "hon-nhan-gia-dinh",
            "dat-dai",
            "thue-tai-chinh",
            "khac"
        );
        rep.check(LawConstants.CASE_LAW_DOMAINS.equals(canonicalCaseLawDomains),
            "CASE_LAW_DOMAINS diverged: got " + LawConstants.CASE_LAW_DOMAINS);
        List<String> wantCaseLawDomains = toStringList(Json.asArray(want.get("caseLawDomains")));
        if (!wantCaseLawDomains.isEmpty()) {
            rep.check(LawConstants.CASE_LAW_DOMAINS.equals(wantCaseLawDomains),
                "CASE_LAW_DOMAINS diverged from expectation: got " + LawConstants.CASE_LAW_DOMAINS
                    + ", want " + wantCaseLawDomains);
        }

        rep.check("https://anle.toaan.gov.vn/".equals(LawConstants.ANLE_SOURCE_URL_PREFIX),
            "ANLE_SOURCE_URL_PREFIX = '" + LawConstants.ANLE_SOURCE_URL_PREFIX + "'");

        rep.check(LawConstants.CATALOG_QUERY_MAX_LENGTH == 160,
            "CATALOG_QUERY_MAX_LENGTH = " + LawConstants.CATALOG_QUERY_MAX_LENGTH + ", want 160");
        Integer wantCatalogQueryMaxLen = Json.asInt(want.get("catalogQueryMaxLength"));
        if (wantCatalogQueryMaxLen != null) {
            rep.check(LawConstants.CATALOG_QUERY_MAX_LENGTH == wantCatalogQueryMaxLen,
                "CATALOG_QUERY_MAX_LENGTH = " + LawConstants.CATALOG_QUERY_MAX_LENGTH + ", want " + wantCatalogQueryMaxLen);
        }

        List<String> canonicalTemplateSourceTypes = List.of("procedure_attachment", "statutory_appendix", "curated_contract");
        rep.check(LawConstants.TEMPLATE_SOURCE_TYPES.equals(canonicalTemplateSourceTypes),
            "TEMPLATE_SOURCE_TYPES diverged: got " + LawConstants.TEMPLATE_SOURCE_TYPES);
        List<String> wantTemplateSourceTypes = toStringList(Json.asArray(want.get("templateSourceTypes")));
        if (!wantTemplateSourceTypes.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_SOURCE_TYPES.equals(wantTemplateSourceTypes),
                "TEMPLATE_SOURCE_TYPES diverged from expectation");
        }

        List<String> canonicalTemplateSourceFilters = List.of("all", "curated_contract", "procedure", "appendix");
        rep.check(LawConstants.TEMPLATE_SOURCE_FILTERS.equals(canonicalTemplateSourceFilters),
            "TEMPLATE_SOURCE_FILTERS diverged: got " + LawConstants.TEMPLATE_SOURCE_FILTERS);
        List<String> wantTemplateSourceFilters = toStringList(Json.asArray(want.get("templateSourceFilters")));
        if (!wantTemplateSourceFilters.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_SOURCE_FILTERS.equals(wantTemplateSourceFilters),
                "TEMPLATE_SOURCE_FILTERS diverged from expectation");
        }

        List<String> canonicalTemplateLanguages = List.of("vi", "vi-en");
        rep.check(LawConstants.TEMPLATE_LANGUAGES.equals(canonicalTemplateLanguages),
            "TEMPLATE_LANGUAGES diverged: got " + LawConstants.TEMPLATE_LANGUAGES);
        List<String> wantTemplateLanguages = toStringList(Json.asArray(want.get("templateLanguages")));
        if (!wantTemplateLanguages.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_LANGUAGES.equals(wantTemplateLanguages),
                "TEMPLATE_LANGUAGES diverged from expectation");
        }

        List<String> canonicalCuratedCategories = List.of(
            "lao-dong-nhan-su",
            "thuong-mai-dich-vu",
            "bat-dong-san-thue",
            "doanh-nghiep-dau-tu",
            "dan-su"
        );
        rep.check(LawConstants.CURATED_CONTRACT_CATEGORIES.equals(canonicalCuratedCategories),
            "CURATED_CONTRACT_CATEGORIES diverged: got " + LawConstants.CURATED_CONTRACT_CATEGORIES);
        List<String> wantCuratedCategories = toStringList(Json.asArray(want.get("curatedContractCategories")));
        if (!wantCuratedCategories.isEmpty()) {
            rep.check(LawConstants.CURATED_CONTRACT_CATEGORIES.equals(wantCuratedCategories),
                "CURATED_CONTRACT_CATEGORIES diverged from expectation");
        }

        List<String> canonicalTemplateEffectivenessStatuses = List.of("valid", "amended", "expired", "not_yet_effective", "unknown");
        rep.check(LawConstants.TEMPLATE_EFFECTIVENESS_STATUSES.equals(canonicalTemplateEffectivenessStatuses),
            "TEMPLATE_EFFECTIVENESS_STATUSES diverged: got " + LawConstants.TEMPLATE_EFFECTIVENESS_STATUSES);
        List<String> wantTemplateEffectivenessStatuses = toStringList(Json.asArray(want.get("templateEffectivenessStatuses")));
        if (!wantTemplateEffectivenessStatuses.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_EFFECTIVENESS_STATUSES.equals(wantTemplateEffectivenessStatuses),
                "TEMPLATE_EFFECTIVENESS_STATUSES diverged from expectation");
        }

        List<String> canonicalTemplateStatusFilters = List.of("all", "valid", "amended", "expired");
        rep.check(LawConstants.TEMPLATE_STATUS_FILTERS.equals(canonicalTemplateStatusFilters),
            "TEMPLATE_STATUS_FILTERS diverged: got " + LawConstants.TEMPLATE_STATUS_FILTERS);
        List<String> wantTemplateStatusFilters = toStringList(Json.asArray(want.get("templateStatusFilters")));
        if (!wantTemplateStatusFilters.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_STATUS_FILTERS.equals(wantTemplateStatusFilters),
                "TEMPLATE_STATUS_FILTERS diverged from expectation");
        }

        List<String> canonicalTemplateFileTypes = List.of("docx", "doc", "pdf", "html");
        rep.check(LawConstants.TEMPLATE_FILE_TYPES.equals(canonicalTemplateFileTypes),
            "TEMPLATE_FILE_TYPES diverged: got " + LawConstants.TEMPLATE_FILE_TYPES);
        List<String> wantTemplateFileTypes = toStringList(Json.asArray(want.get("templateFileTypes")));
        if (!wantTemplateFileTypes.isEmpty()) {
            rep.check(LawConstants.TEMPLATE_FILE_TYPES.equals(wantTemplateFileTypes),
                "TEMPLATE_FILE_TYPES diverged from expectation");
        }

        List<String> canonicalHsTariffRegimes = List.of(
            "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
            "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
            "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA"
        );
        rep.check(LawConstants.HS_TARIFF_REGIMES.equals(canonicalHsTariffRegimes),
            "HS_TARIFF_REGIMES diverged: got " + LawConstants.HS_TARIFF_REGIMES);
        List<String> wantHsRegimes = toStringList(Json.asArray(want.get("hsTariffRegimes")));
        if (!wantHsRegimes.isEmpty()) {
            rep.check(LawConstants.HS_TARIFF_REGIMES.equals(wantHsRegimes),
                "HS_TARIFF_REGIMES diverged from expectation");
        }

        List<String> canonicalHsFtaRegimes = List.of(
            "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
            "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA"
        );
        rep.check(LawConstants.HS_FTA_REGIMES.equals(canonicalHsFtaRegimes),
            "HS_FTA_REGIMES diverged: got " + LawConstants.HS_FTA_REGIMES);
        List<String> wantHsFtaRegimes = toStringList(Json.asArray(want.get("hsFtaRegimes")));
        if (!wantHsFtaRegimes.isEmpty()) {
            rep.check(LawConstants.HS_FTA_REGIMES.equals(wantHsFtaRegimes),
                "HS_FTA_REGIMES diverged from expectation");
        }

        rep.check(LawConstants.HS_CODE_LEVELS.equals(List.of(2, 4, 6, 8)),
            "HS_CODE_LEVELS diverged: got " + LawConstants.HS_CODE_LEVELS);
        rep.check(LawConstants.HS_TARIFF_CURRENCIES.equals(List.of("VND", "USD")),
            "HS_TARIFF_CURRENCIES diverged: got " + LawConstants.HS_TARIFF_CURRENCIES);
        rep.check(LawConstants.HS_MCP_TOOL_NAMES.equals(List.of("search_hs_codes", "get_hs_tariff")),
            "HS_MCP_TOOL_NAMES diverged: got " + LawConstants.HS_MCP_TOOL_NAMES);

        rep.check("https://dichvucong.gov.vn/".equals(LawConstants.DVCQG_SOURCE_URL_PREFIX),
            "DVCQG_SOURCE_URL_PREFIX = '" + LawConstants.DVCQG_SOURCE_URL_PREFIX + "'");
        String wantDvcqgPrefix = Json.asString(want.get("dvcqgSourceUrlPrefix"));
        if (wantDvcqgPrefix != null && !wantDvcqgPrefix.isEmpty()) {
            rep.check(LawConstants.DVCQG_SOURCE_URL_PREFIX.equals(wantDvcqgPrefix),
                "DVCQG_SOURCE_URL_PREFIX diverged from expectation");
        }

        List<String> canonicalProcLevels = List.of("ministry", "province", "ward");
        rep.check(LawConstants.PROCEDURE_LEVELS.equals(canonicalProcLevels),
            "PROCEDURE_LEVELS diverged: got " + LawConstants.PROCEDURE_LEVELS);
        List<String> wantProcLevels = toStringList(Json.asArray(want.get("procedureLevels")));
        if (!wantProcLevels.isEmpty()) {
            rep.check(LawConstants.PROCEDURE_LEVELS.equals(wantProcLevels),
                "PROCEDURE_LEVELS diverged from expectation");
        }

        List<String> canonicalProcDriftSeverities = List.of("expired", "partially_repealed", "amended", "not_yet_effective");
        rep.check(LawConstants.PROCEDURE_DRIFT_SEVERITIES.equals(canonicalProcDriftSeverities),
            "PROCEDURE_DRIFT_SEVERITIES diverged: got " + LawConstants.PROCEDURE_DRIFT_SEVERITIES);
        List<String> wantProcDriftSeverities = toStringList(Json.asArray(want.get("procedureDriftSeverities")));
        if (!wantProcDriftSeverities.isEmpty()) {
            rep.check(LawConstants.PROCEDURE_DRIFT_SEVERITIES.equals(wantProcDriftSeverities),
                "PROCEDURE_DRIFT_SEVERITIES diverged from expectation");
        }

        List<String> canonicalProcMcpTools = List.of("search_procedures", "get_procedure");
        rep.check(LawConstants.PROCEDURE_MCP_TOOL_NAMES.equals(canonicalProcMcpTools),
            "PROCEDURE_MCP_TOOL_NAMES diverged: got " + LawConstants.PROCEDURE_MCP_TOOL_NAMES);
        List<String> wantProcMcpTools = toStringList(Json.asArray(want.get("procedureMcpToolNames")));
        if (!wantProcMcpTools.isEmpty()) {
            rep.check(LawConstants.PROCEDURE_MCP_TOOL_NAMES.equals(wantProcMcpTools),
                "PROCEDURE_MCP_TOOL_NAMES diverged from expectation");
        }
    }

    private static int verifyUris(Reporter rep, List<Object> vectors) {
        int checked = 0;
        for (Object obj : vectors) {
            Map<String, Object> vec = Json.asObject(obj);
            checked++;
            String uri = Json.asString(vec.get("uri"));
            boolean validCanonical = Boolean.TRUE.equals(vec.get("validCanonical"));
            boolean validDocument = Boolean.TRUE.equals(vec.get("validDocument"));

            boolean gotCanonical = CanonicalUri.isValidCanonicalUri(uri);
            rep.check(gotCanonical == validCanonical,
                "isValidCanonicalUri('" + uri + "') = " + gotCanonical + ", want " + validCanonical);

            boolean gotDocument = CanonicalUri.isValidDocumentUri(uri);
            rep.check(gotDocument == validDocument,
                "isValidDocumentUri('" + uri + "') = " + gotDocument + ", want " + validDocument);

            CanonicalUri.ParsedCanonicalUri parsed = CanonicalUri.parseCanonicalUri(uri);
            if (!validCanonical) {
                rep.check(parsed == null, "parseCanonicalUri('" + uri + "') expected null, got " + parsed);
                continue;
            }
            rep.check(parsed != null, "parseCanonicalUri('" + uri + "') unexpected null");
            if (parsed == null) {
                continue;
            }
            rep.check(parsed.isDocumentUri() == validDocument,
                "parseCanonicalUri('" + uri + "').isDocumentUri = " + parsed.isDocumentUri() + ", want " + validDocument);

            String expCountry = Json.asString(vec.get("expectedCountry"));
            if (expCountry != null && !expCountry.isEmpty()) {
                rep.check(parsed.country().equals(expCountry), "country mismatch for '" + uri + "'");
            }
            String expDocType = Json.asString(vec.get("expectedDocType"));
            if (expDocType != null && !expDocType.isEmpty()) {
                rep.check(parsed.docType().equals(expDocType), "docType mismatch for '" + uri + "'");
            }
            Integer expYear = Json.asInt(vec.get("expectedYear"));
            if (expYear != null && expYear != 0) {
                rep.check(parsed.year() == expYear, "year mismatch for '" + uri + "'");
            }
            String expNorm = Json.asString(vec.get("expectedNormalizedNumber"));
            if (expNorm != null && !expNorm.isEmpty()) {
                rep.check(parsed.normalizedNumber().equals(expNorm), "normalizedNumber mismatch for '" + uri + "'");
            }
            String expDocUri = Json.asString(vec.get("expectedDocURI"));
            if (expDocUri == null) {
                expDocUri = Json.asString(vec.get("expectedDocUri"));
            }
            if (expDocUri != null && !expDocUri.isEmpty()) {
                rep.check(parsed.docUri().equals(expDocUri), "docUri mismatch for '" + uri + "'");
            }
            String expNodeType = Json.asString(vec.get("expectedNodeType"));
            if (expNodeType != null && !expNodeType.isEmpty()) {
                rep.check(parsed.nodeType().equals(expNodeType), "nodeType mismatch for '" + uri + "'");
            }
            List<Object> expSegsRaw = Json.asArray(vec.get("expectedSegments"));
            if (expSegsRaw != null) {
                List<CanonicalUri.StructuralSegment> expSegs = new ArrayList<>();
                for (Object sObj : expSegsRaw) {
                    Map<String, Object> sm = Json.asObject(sObj);
                    expSegs.add(new CanonicalUri.StructuralSegment(
                        Json.asString(sm.get("prefix")),
                        Json.asString(sm.get("id"))
                    ));
                }
                rep.check(parsed.segments().equals(expSegs), "segments mismatch for '" + uri + "'");
            }

            try {
                String extracted = CanonicalUri.extractDocumentUri(parsed.raw());
                rep.check(extracted.equals(parsed.docUri()), "extractDocumentUri mismatch for '" + parsed.raw() + "'");
            } catch (Exception ex) {
                rep.check(false, "extractDocumentUri('" + parsed.raw() + "') threw: " + ex.getMessage());
            }
        }

        // Golden VBHN consolidated legal document reference checks (#11148)
        record VbhnVec(String docUri, String docNumber, boolean expected) {
        }
        List<VbhnVec> vbhnVectors = List.of(
            new VbhnVec("vn/vbhn/2026/03-vbhn-btc", null, true),
            new VbhnVec("VN/VBHN/2026/03-VBHN-BTC/art-4", null, true),
            new VbhnVec("vn/nd/2025/181-nd-cp", "03/VBHN-BTC", true),
            new VbhnVec("not-a-uri", "12-vbhn-2026", true),
            new VbhnVec(null, "03 VBHN BTC", true),
            new VbhnVec("vn/nd/2026/144-nd-cp", "144/2026/N\u0110-CP", false),
            new VbhnVec(null, "03/VBHN2026-BTC", false),
            new VbhnVec(null, null, false)
        );
        for (VbhnVec v : vbhnVectors) {
            boolean got = CanonicalUri.isConsolidatedLegalDocRef(v.docUri(), v.docNumber());
            rep.check(got == v.expected(),
                "isConsolidatedLegalDocRef('" + v.docUri() + "', '" + v.docNumber() + "') = " + got + ", want " + v.expected());
        }

        // Golden Official Legal Template ID & gov download URL sanitizer checks (#11333, #11357)
        rep.check(CanonicalUri.isValidTemplateId("proc:1.000001_0"), "isValidTemplateId proc");
        rep.check(CanonicalUri.isValidTemplateId("  app:vn-tt-2021-80-app-1  "), "isValidTemplateId app trimmed");
        rep.check(CanonicalUri.isValidTemplateId("curated:hop-dong-lao-dong"), "isValidTemplateId curated");
        rep.check(CanonicalUri.isValidCuratedTemplateId("curated:hop-dong-lao-dong"), "isValidCuratedTemplateId accepts valid slug");
        rep.check(!CanonicalUri.isValidCuratedTemplateId("proc:1.000001_0"), "isValidCuratedTemplateId rejects proc:");
        rep.check(CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:hop-dong-lao-dong/docx"),
            "isValidDocxDownloadPath accepts valid path");
        rep.check(!CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/proc:1.000001_0/docx"),
            "isValidDocxDownloadPath rejects proc: path");
        rep.check(!CanonicalUri.isValidTemplateId("other:123"), "isValidTemplateId rejects invalid prefix");
        rep.check(!CanonicalUri.isValidTemplateId("proc:a/b"), "isValidTemplateId rejects slash");
        rep.check("https://dichvucong.gov.vn/files/mau-01.docx".equals(
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx")),
            "sanitizeOfficialGovDownloadUrl accepts *.gov.vn");
        rep.check("https://vbpl.vn/FileData/mau.pdf".equals(
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://vbpl.vn/FileData/mau.pdf")),
            "sanitizeOfficialGovDownloadUrl accepts vbpl.vn");
        rep.check("https://quochoi.vn/forms/mau.doc".equals(
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://quochoi.vn/forms/mau.doc")),
            "sanitizeOfficialGovDownloadUrl accepts quochoi.vn");
        rep.check(CanonicalUri.sanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/mau.docx") == null,
            "sanitizeOfficialGovDownloadUrl rejects http");
        rep.check(CanonicalUri.sanitizeOfficialGovDownloadUrl("https://evil.com/mau.docx") == null,
            "sanitizeOfficialGovDownloadUrl rejects non-gov host");

        // Golden Supreme Court Precedent (Án lệ) slug validator checks (#11206)
        record SlugVec(String slug, boolean expected) {
        }
        List<SlugVec> slugVectors = List.of(
            new SlugVec("an-le-so-01-2016-al", true),
            new SlugVec("  an-le-so-01-2016-al  ", true),
            new SlugVec("a", true),
            new SlugVec("a".repeat(160), true),
            new SlugVec(null, false),
            new SlugVec("", false),
            new SlugVec("   ", false),
            new SlugVec("a".repeat(161), false),
            new SlugVec("An-Le-01", false),
            new SlugVec("an_le_01", false),
            new SlugVec("-an-le-01", false),
            new SlugVec("an-le-01-", false),
            new SlugVec("an--le-01", false),
            new SlugVec("an-le/01", false)
        );
        for (SlugVec v : slugVectors) {
            boolean got = CanonicalUri.isValidCaseLawSlug(v.slug());
            rep.check(got == v.expected(),
                "isValidCaseLawSlug('" + v.slug() + "') = " + got + ", want " + v.expected());
        }

        // Golden HS Code & FTA Tariff helper checks (DOS/DOS.AI#11576)
        rep.check("85171300".equals(CanonicalUri.normalizeHsCodeInput("8517.13.00")), "normalizeHsCodeInput 8-digit dotted");
        rep.check("85171300".equals(CanonicalUri.normalizeHsCodeInput("  8517 13 00  ")), "normalizeHsCodeInput 8-digit spaced");
        rep.check("85".equals(CanonicalUri.normalizeHsCodeInput("85")), "normalizeHsCodeInput 2-digit");
        rep.check("8517".equals(CanonicalUri.normalizeHsCodeInput("8517")), "normalizeHsCodeInput 4-digit");
        rep.check("851713".equals(CanonicalUri.normalizeHsCodeInput("8517.13")), "normalizeHsCodeInput 6-digit");
        rep.check(CanonicalUri.normalizeHsCodeInput("851") == null, "normalizeHsCodeInput rejects 3-digit");
        rep.check(CanonicalUri.normalizeHsCodeInput("8517.13.00\n") == null, "normalizeHsCodeInput rejects newline");
        rep.check(CanonicalUri.normalizeHsCodeInput("\uff18\uff15\uff11\uff17") == null, "normalizeHsCodeInput rejects fullwidth");
        rep.check(CanonicalUri.normalizeHsCodeInput("../8517") == null, "normalizeHsCodeInput rejects path traversal");
        rep.check(CanonicalUri.isValidHsCode("8517.13.00"), "isValidHsCode accepts valid");
        rep.check(!CanonicalUri.isValidHsCode("8517A"), "isValidHsCode rejects letters");
        rep.check(CanonicalUri.isHsFtaRegime("EVFTA"), "isHsFtaRegime accepts EVFTA");
        rep.check(!CanonicalUri.isHsFtaRegime("MFN"), "isHsFtaRegime rejects MFN");
        rep.check(CanonicalUri.isValidHsChapter("85"), "isValidHsChapter accepts 85");
        rep.check(!CanonicalUri.isValidHsChapter("851"), "isValidHsChapter rejects 3-digit");
        rep.check(CanonicalUri.isSafeHsSourceUrl("https://customs.gov.vn/hs/85171300"), "isSafeHsSourceUrl accepts https");
        rep.check(!CanonicalUri.isSafeHsSourceUrl("http://customs.gov.vn/hs/85171300"), "isSafeHsSourceUrl rejects http");
        rep.check(!CanonicalUri.isSafeHsSourceUrl("javascript:alert(1)"), "isSafeHsSourceUrl rejects javascript:");
        rep.check(!CanonicalUri.isSafeHsSourceUrl("https://user:pass@customs.gov.vn/hs"), "isSafeHsSourceUrl rejects userinfo");

        // Golden Administrative Procedures (TTHC) validator checks (DOS/DOS.AI#11643)
        rep.check(CanonicalUri.isValidProcedureCodeOrSlug("1.002044"), "isValidProcedureCodeOrSlug accepts numeric dotted code");
        rep.check(CanonicalUri.isValidProcedureCodeOrSlug("2.002043.H26"), "isValidProcedureCodeOrSlug accepts code with suffix");
        rep.check(CanonicalUri.isValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"), "isValidProcedureCodeOrSlug accepts slug");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug("."), "isValidProcedureCodeOrSlug rejects dot");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug(".."), "isValidProcedureCodeOrSlug rejects double dot");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug("..."), "isValidProcedureCodeOrSlug rejects triple dot");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug("---"), "isValidProcedureCodeOrSlug rejects punctuation-only");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug("2.002043/extra"), "isValidProcedureCodeOrSlug rejects slash");
        rep.check(!CanonicalUri.isValidProcedureCodeOrSlug("1.002044\n"), "isValidProcedureCodeOrSlug rejects newline");
        rep.check(CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"), "isValidDvcqgSourceUrl accepts canonical DVCQG URL");
        rep.check(!CanonicalUri.isValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home/dvc.html"), "isValidDvcqgSourceUrl rejects http");
        rep.check(!CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), "isValidDvcqgSourceUrl rejects suffix hijack");
        rep.check(!CanonicalUri.isValidDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), "isValidDvcqgSourceUrl rejects userinfo");

        return checked;
    }

    private static List<Map<String, Object>> verifyHmac(
        Reporter rep,
        List<Object> vectors,
        List<Object> webhookEvents
    ) {
        List<Map<String, Object>> results = new ArrayList<>(vectors.size());
        for (Object obj : vectors) {
            Map<String, Object> vec = Json.asObject(obj);
            String name = Json.asString(vec.get("name"));
            String secret = Json.asString(vec.get("secret"));
            long ts = Json.asLong(vec.get("timestampSec"));
            String deliveryId = Json.asString(vec.get("deliveryId"));
            String rawBodyStr = Json.asString(vec.get("rawBody"));
            String expectedSig = Json.asString(vec.get("expectedSignature"));
            byte[] rawBody = rawBodyStr.getBytes(StandardCharsets.UTF_8);

            WebhookVerifier.SignedPayload signed;
            try {
                signed = WebhookVerifier.signPayload(secret, rawBody, ts, deliveryId);
            } catch (Exception ex) {
                rep.check(false, "signPayload(" + name + ") failed: " + ex.getMessage());
                continue;
            }

            rep.check(signed.signature().equals(expectedSig),
                "signPayload(" + name + ") signature = " + signed.signature() + ", want " + expectedSig);

            Instant withinWindow = Instant.ofEpochSecond(ts + 5);
            WebhookVerifier.VerificationResult selfRes =
                WebhookVerifier.verifySignature(secret, rawBody, signed.headers(), null, withinWindow);
            rep.check(selfRes.valid() && deliveryId.equals(selfRes.deliveryId()) && Long.valueOf(ts).equals(selfRes.timestamp()),
                "Java self-verify(" + name + ") failed: " + selfRes);

            for (String key : List.of("tsHeaders", "pyHeaders", "goHeaders", "phpHeaders", "dotnetHeaders")) {
                Map<String, Object> crossRaw = Json.asObject(vec.get(key));
                if (crossRaw != null && !crossRaw.isEmpty()) {
                    Map<String, String> crossHeaders = toStringMap(crossRaw);
                    WebhookVerifier.VerificationResult crossRes =
                        WebhookVerifier.verifySignature(secret, rawBody, crossHeaders, null, withinWindow);
                    rep.check(crossRes.valid() && deliveryId.equals(crossRes.deliveryId()),
                        key + "->Java verify(" + name + ") failed: " + crossRes);
                }
            }

            // Replay-window rejection (past & future outside +/-300s)
            WebhookVerifier.VerificationResult pastRes = WebhookVerifier.verifySignature(
                secret, rawBody, signed.headers(), null, Instant.ofEpochSecond(ts + 301));
            rep.check(!pastRes.valid() && LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED.equals(pastRes.code()),
                "replay past expired (" + name + "): got " + pastRes);

            WebhookVerifier.VerificationResult futureRes = WebhookVerifier.verifySignature(
                secret, rawBody, signed.headers(), null, Instant.ofEpochSecond(ts - 301));
            rep.check(!futureRes.valid() && LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED.equals(futureRes.code()),
                "replay future expired (" + name + "): got " + futureRes);

            // Wrong secret
            WebhookVerifier.VerificationResult wrongSecret = WebhookVerifier.verifySignature(
                secret + "_wrong", rawBody, signed.headers(), null, Instant.ofEpochSecond(ts));
            rep.check(!wrongSecret.valid() && LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID.equals(wrongSecret.code()),
                "wrong secret (" + name + "): got " + wrongSecret);

            // Tampered body
            byte[] tampered = (rawBodyStr + " ").getBytes(StandardCharsets.UTF_8);
            WebhookVerifier.VerificationResult tamperedRes = WebhookVerifier.verifySignature(
                secret, tampered, signed.headers(), null, Instant.ofEpochSecond(ts));
            rep.check(!tamperedRes.valid() && LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID.equals(tamperedRes.code()),
                "tampered body (" + name + "): got " + tamperedRes);

            // Duplicate header
            List<Map.Entry<String, String>> dupEntries = new ArrayList<>(signed.headers().entrySet());
            dupEntries.add(Map.entry(WebhookVerifier.HEADER_TIMESTAMP, Long.toString(ts)));
            WebhookVerifier.VerificationResult dupRes = WebhookVerifier.verifySignatureEntries(
                secret, rawBody, dupEntries, null, Instant.ofEpochSecond(ts));
            rep.check(!dupRes.valid() && LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID.equals(dupRes.code()),
                "duplicate header (" + name + "): got " + dupRes);

            Map<String, Object> outItem = new LinkedHashMap<>();
            outItem.put("name", name);
            outItem.put("signature", signed.signature());
            outItem.put("headers", signed.headers());
            results.add(outItem);
        }

        if (webhookEvents != null) {
            for (int i = 0; i < webhookEvents.size(); i++) {
                try {
                    String evJson = Json.stringify(webhookEvents.get(i));
                    Map<String, Object> ev = WebhookVerifier.parseWebhookEvent(evJson);
                    rep.check(ev.get("event_type") != null && ev.get("delivery_id") != null,
                        "parseWebhookEvent[" + i + "] missing event_type or delivery_id");
                } catch (Exception ex) {
                    rep.check(false, "parseWebhookEvent[" + i + "] failed: " + ex.getMessage());
                }
            }
        }
        return results;
    }

    private static void verifyTaxCodeValidator(Reporter rep) {
        rep.check(TaxCode.isValid("0101234567"), "TaxCode should accept 10-digit enterprise MST");
        rep.check(TaxCode.isValid("0101234567-001"), "TaxCode should accept 10-3 branch MST");
        rep.check(TaxCode.isValid("079090001234"), "TaxCode should accept 12-digit CCCD HKD");
        rep.check("enterprise".equals(TaxCode.classifyKind("0101234567")), "classifyKind 10-digit");
        rep.check("branch".equals(TaxCode.classifyKind("0101234567-001")), "classifyKind 10-3");
        rep.check("household".equals(TaxCode.classifyKind("079090001234")), "classifyKind 12-digit");
        rep.check(!TaxCode.isValid("0101234567\n"), "TaxCode must reject trailing newline");
        rep.check(!TaxCode.isValid("01012345\u0666\u0667"), "TaxCode must reject Arabic-Indic digits");
        rep.check(!TaxCode.isValid("01012345\uff16\uff17"), "TaxCode must reject fullwidth digits");
        rep.check(!TaxCode.isValid("010123456"), "TaxCode must reject 9-digit code");
        rep.check(!TaxCode.isValid(" 0101234567"), "TaxCode must reject leading whitespace");
    }

    private static List<String> verifyRest(
        Reporter rep,
        String baseUrl,
        String apiKey,
        boolean enableBusinessRisk,
        boolean enableRegulatoryImpact,
        boolean enableCaseLaw,
        boolean enableTemplates,
        boolean enableCuratedDocx,
        boolean enableCatalogQuery,
        boolean enableHsTariff,
        boolean enableProcedures
    ) {
        if (!requireLoopbackEndpoint(rep, baseUrl, "REST")) {
            return null;
        }
        List<DosLawClient.RecordedRequest> captured = Collections.synchronizedList(new ArrayList<>());
        DosLawClient client = DosLawClient.builder(apiKey)
            .baseUrl(baseUrl)
            .maxRetries(0)
            .timeout(Duration.ofSeconds(15))
            .requestObserver(captured::add)
            .build();

        try {
            // 1. browseCatalog -> GET /catalog
            Map<String, Object> catQuery = new LinkedHashMap<>();
            catQuery.put("domain", "tax");
            catQuery.put("doc_type", "nghi_dinh");
            catQuery.put("as_of_date", "2026-12-12");
            catQuery.put("status", "effective");
            catQuery.put("issuer", "Ch\u00ednh ph\u1ee7");
            catQuery.put("year", 2020);
            catQuery.put("sort", "effective_desc");
            catQuery.put("page", 1);
            catQuery.put("limit", 20);
            catQuery.put("scope", "all");
            catQuery.put("province", "ho-chi-minh");
            if (enableCatalogQuery) {
                catQuery.put("q", "  h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed  ");
            }
            Map<String, Object> cat = client.browseCatalog(catQuery);
            List<Object> catItems = Json.asArray(cat.get("items"));
            Map<String, Object> catFacets = Json.asObject(cat.get("facets"));
            rep.check(catItems != null && catItems.size() == 3 && catFacets != null, "browseCatalog response mismatch");
            if (enableCatalogQuery) {
                boolean rejectedOverlong = false;
                try {
                    client.browseCatalog(Map.of("q", "a".repeat(LawConstants.CATALOG_QUERY_MAX_LENGTH + 1)));
                } catch (IllegalArgumentException expectedEx) {
                    rejectedOverlong = true;
                }
                rep.check(rejectedOverlong, "browseCatalog must reject q > 160 characters client-side");

                boolean rejectedNonString = false;
                try {
                    client.browseCatalog(Map.of("q", 123));
                } catch (IllegalArgumentException expectedEx) {
                    rejectedNonString = true;
                }
                rep.check(rejectedNonString, "browseCatalog must reject non-string q client-side");
            }

            // 2. searchLaws -> POST /search
            Map<String, Object> searchBody = new LinkedHashMap<>();
            searchBody.put("query", "h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed");
            searchBody.put("domains", List.of("tax", "einvoice"));
            searchBody.put("as_of_date", "2025-12-31");
            searchBody.put("min_tier", "gold");
            searchBody.put("limit", 10);
            searchBody.put("scope", "all");
            searchBody.put("province", "ha-noi");
            searchBody.put("doc_type", "nd");
            searchBody.put("status", "effective");
            searchBody.put("issuer", "Ch\u00ednh ph\u1ee7");
            searchBody.put("year", 2020);
            searchBody.put("search_in", "content");
            Map<String, Object> pack = client.searchLaws(searchBody);
            List<Object> evidence = Json.asArray(pack.get("evidence"));
            rep.check("high".equals(pack.get("confidence")) && evidence != null && evidence.size() == 3,
                "searchLaws response mismatch");

            // 3. getArticle -> GET /article
            Map<String, Object> art = client.getArticle("vn/nd/2020/123-nd-cp/art-10/cl-2", "2025-12-31");
            rep.check(Json.asArray(art.get("breadcrumbs")).size() == 1, "getArticle response mismatch");

            // 4. getLawAsOf -> GET /as-of
            Map<String, Object> asOf = client.getLawAsOf("vn/nd/2020/123-nd-cp", "2025-12-31", "en");
            rep.check("vn/nd/2020/123-nd-cp".equals(asOf.get("doc_uri")), "getLawAsOf response mismatch");

            // 5. checkEffectiveness -> POST /effectiveness
            Map<String, Object> eff = client.checkEffectiveness("vn/nd/2020/123-nd-cp/art-10/cl-2", "2025-12-31");
            rep.check("effective".equals(eff.get("effectiveness_status")), "checkEffectiveness response mismatch");

            // 6. compareVersions -> POST /compare
            Map<String, Object> cmp = client.compareVersions("vn/nd/2020/123-nd-cp/art-10/cl-2", "2025-01-01", "2026-07-01");
            rep.check(Boolean.TRUE.equals(cmp.get("changed")), "compareVersions response mismatch");

            // 7. getRelatedLaws -> POST /related
            Map<String, Object> rel = client.getRelatedLaws(Map.of(
                "doc_uri", "vn/nd/2020/123-nd-cp",
                "relation_types", List.of("guides", "amends"),
                "depth", 2
            ));
            rep.check("vn/nd/2020/123-nd-cp".equals(rel.get("root_doc_uri")), "getRelatedLaws response mismatch");

            // 8. getRecentChanges -> POST /recent-changes
            Map<String, Object> chg = client.getRecentChanges(Map.of(
                "since_date", "2026-01-01",
                "domains", List.of("tax"),
                "impact_level", "high"
            ));
            rep.check("2026-01-01".equals(chg.get("since_date")), "getRecentChanges response mismatch");

            // 9. getWikiTopic -> POST /wiki/topics
            Map<String, Object> wikiPost = client.getWikiTopic(Map.of("slug_or_query", "hoa-don-dien-tu"));
            rep.check("hoa-don-dien-tu".equals(wikiPost.get("slug")), "getWikiTopic response mismatch");

            // 10. getWikiTopicBySlug -> GET /wiki/topics/{slug}
            Map<String, Object> wikiGet = client.getWikiTopicBySlug("hoa-don-dien-tu", true);
            rep.check("hoa-don-dien-tu".equals(wikiGet.get("slug")), "getWikiTopicBySlug response mismatch");

            // 11. verifyCitation -> POST /citations/verify
            Map<String, Object> ver = client.verifyCitation(Map.of(
                "claim_text", "H\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed t\u1eeb m\u00e1y t\u00ednh ti\u1ec1n",
                "cited_doc_number", "123/2020/ND-CP",
                "cited_article", "\u0110i\u1ec1u 10",
                "as_of_date", "2025-12-31"
            ));
            rep.check("supported".equals(ver.get("verdict")), "verifyCitation response mismatch");

            // 12. checkObligations -> POST /compliance/obligations
            Map<String, Object> obl = client.checkObligations(Map.of(
                "entity_profile", Map.of("entity_type", "sme", "tax_method", "deduction"),
                "period_ym", "2026-07"
            ));
            rep.check("2026-07".equals(obl.get("period_ym")), "checkObligations response mismatch");

            // 13. subscribeChanges -> POST /watch/subscriptions
            Map<String, Object> sub = client.subscribeChanges(Map.of(
                "domains", List.of("tax"),
                "doc_uris", List.of("vn/nd/2020/123-nd-cp"),
                "webhook_url", "https://example.com/hook"
            ));
            rep.check("example.com".equals(sub.get("webhook_url_host")), "subscribeChanges response mismatch");

            // 14. listWatchSubscriptions -> GET /watch/subscriptions
            Map<String, Object> subs = client.listWatchSubscriptions();
            rep.check(Json.asArray(subs.get("subscriptions")).size() == 1, "listWatchSubscriptions response mismatch");

            // 15. deleteWatchSubscription -> DELETE /watch/subscriptions/{id}
            Map<String, Object> delSub = client.deleteWatchSubscription("01950000-0000-7000-8000-000000000010");
            rep.check(Boolean.TRUE.equals(delSub.get("deleted")), "deleteWatchSubscription response mismatch");

            // 16. submitFeedback -> POST /feedback
            Map<String, Object> fb = client.submitFeedback(Map.of(
                "category", "text_error",
                "summary", "Clause 2 wording differs from official gazette PDF.",
                "node_uri", "vn/nd/2020/123-nd-cp/art-10/cl-2",
                "practitioner_role", "accountant"
            ));
            rep.check("queued_for_review".equals(fb.get("status")), "submitFeedback response mismatch");

            // 17. listAnnotations -> GET /annotations
            List<Object> anns = client.listAnnotations();
            rep.check(anns.size() == 1, "listAnnotations response mismatch");

            // 18. createAnnotation -> POST /annotations
            Map<String, Object> ann = client.createAnnotation(Map.of(
                "kind", "bookmark",
                "node_uri", "vn/nd/2020/123-nd-cp/art-10",
                "title", "E-invoice",
                "note_body", "Key provision"
            ));
            rep.check("E-invoice".equals(ann.get("title")), "createAnnotation response mismatch");

            // 19. deleteAnnotation -> DELETE /annotations/{id}
            Map<String, Object> delAnn = client.deleteAnnotation("01950000-0000-7000-8000-000000000020");
            rep.check(Boolean.TRUE.equals(delAnn.get("deleted")), "deleteAnnotation response mismatch");

            if (enableBusinessRisk) {
                // 20. getEntitlements -> GET /entitlements
                Map<String, Object> ent = client.getEntitlements();
                rep.check(ent.get("tier") != null, "getEntitlements response mismatch");

                // 21. checkBusinessRisk -> POST /risk/lookup
                Map<String, Object> risk = client.checkBusinessRisk(Map.of(
                    "tax_code", "0101234567",
                    "include_industries", true,
                    "include_fuzzy_matches", false
                ));
                rep.check("0101234567".equals(risk.get("tax_code")), "checkBusinessRisk response mismatch");

                // 22. checkInvoiceVendorRisk -> POST /risk/invoice-check
                Map<String, Object> inv = client.checkInvoiceVendorRisk(Map.of(
                    "tax_code", "0101234567",
                    "invoice_date", "2025-08-15",
                    "invoice_amount_vnd", 10_000_000,
                    "invoice_type", "vat_einvoice"
                ));
                rep.check("0101234567".equals(inv.get("tax_code")), "checkInvoiceVendorRisk response mismatch");

                // 23. listMstWatchlist -> GET /risk/watchlist
                Map<String, Object> wl = client.listMstWatchlist(Map.of("limit", 50, "offset", 0));
                rep.check(wl.get("watchlist_plan") != null, "listMstWatchlist response mismatch");

                // 24. addMstWatchlist -> POST /risk/watchlist
                Map<String, Object> added = client.addMstWatchlist(Map.of(
                    "items", List.of(Map.of("tax_code", "0101234567", "label", "Vendor A"))
                ));
                rep.check(added.get("subscription_id") != null, "addMstWatchlist response mismatch");

                // 25. deleteMstWatchlistItem -> DELETE /risk/watchlist/{id}
                Map<String, Object> delWl = client.deleteMstWatchlistItem("01950000-0000-7000-8000-000000000030");
                rep.check(Boolean.TRUE.equals(delWl.get("deleted")), "deleteMstWatchlistItem response mismatch");

                // 26. createBusinessRiskCorrection -> POST /risk/corrections
                Map<String, Object> corr = client.createBusinessRiskCorrection(Map.of(
                    "tax_code", "0101234567",
                    "reinstatement_notice_number", "TB-2026-001",
                    "evidence_note", "Taxpayer status restored to 00 per official notice."
                ));
                rep.check("0101234567".equals(corr.get("tax_code")), "createBusinessRiskCorrection response mismatch");
            }

            if (enableRegulatoryImpact) {
                // 27. assessRegulatoryImpact -> POST /compliance/impact
                Map<String, Object> impact = client.assessRegulatoryImpact(Map.of(
                    "node_uri", "vn/nd/2020/123-nd-cp/art-10/cl-2",
                    "date_a", "2025-01-01",
                    "date_b", "2026-07-01",
                    "entity_profile", Map.of("entity_type", "sme", "tax_method", "deduction")
                ));
                rep.check(Boolean.TRUE.equals(impact.get("human_review_required")),
                    "assessRegulatoryImpact response mismatch");
                String impactBasis = Json.asString(impact.get("impact_basis"));
                if (impactBasis != null) {
                    rep.check(LawConstants.REGULATORY_IMPACT_BASIS_SET.contains(impactBasis),
                        "assessRegulatoryImpact unexpected impact_basis '" + impactBasis + "'");
                }
                Map<String, Object> diffSummary = Json.asObject(impact.get("diff_summary"));
                if (diffSummary != null) {
                    List<Object> opActs = Json.asArray(diffSummary.get("operative_amending_acts"));
                    if (opActs != null) {
                        for (Object actObj : opActs) {
                            Map<String, Object> act = Json.asObject(actObj);
                            String actUri = act != null ? Json.asString(act.get("doc_uri")) : null;
                            rep.check(actUri != null && CanonicalUri.isValidDocumentUri(actUri),
                                "assessRegulatoryImpact operative_amending_acts invalid doc_uri '" + actUri + "'");
                        }
                    }
                    String consUri = Json.asString(diffSummary.get("consolidated_source_doc_uri"));
                    String consNum = Json.asString(diffSummary.get("consolidated_source_doc_number"));
                    if (consUri != null) {
                        rep.check(CanonicalUri.isValidDocumentUri(consUri)
                                && CanonicalUri.isConsolidatedLegalDocRef(consUri, consNum),
                            "assessRegulatoryImpact invalid consolidated_source_doc_uri '" + consUri + "'");
                    }
                }
            }

            if (enableCaseLaw) {
                // 28. searchCaseLawPrecedents -> GET /case-law
                Map<String, Object> caseLawSearch = client.searchCaseLawPrecedents(Map.of(
                    "domain", "dan-su",
                    "status", "active",
                    "page", 1,
                    "limit", 20
                ));
                List<Object> caseLawItems = Json.asArray(caseLawSearch.get("items"));
                Map<String, Object> caseLawFacets = Json.asObject(caseLawSearch.get("facets"));
                rep.check(caseLawItems != null && !caseLawItems.isEmpty() && caseLawFacets != null,
                    "searchCaseLawPrecedents response mismatch");

                // 29. getCaseLawPrecedent -> GET /case-law/{slug}
                Map<String, Object> precedent = client.getCaseLawPrecedent("an-le-so-01-2016-al");
                String srcUrl = Json.asString(precedent.get("source_url"));
                rep.check("an-le-so-01-2016-al".equals(precedent.get("slug"))
                        && srcUrl != null
                        && srcUrl.startsWith(LawConstants.ANLE_SOURCE_URL_PREFIX)
                        && Json.asArray(precedent.get("legal_bases")) != null,
                    "getCaseLawPrecedent response mismatch");
            }

            if (enableTemplates) {
                // 30. listTemplates -> GET /templates
                Map<String, Object> tplList = client.listTemplates(Map.of(
                    "source_type", "procedure",
                    "status", "valid",
                    "page", 1,
                    "limit", 20
                ));
                List<Object> tplItems = Json.asArray(tplList.get("items"));
                Map<String, Object> tplPagination = Json.asObject(tplList.get("pagination"));
                rep.check(tplItems != null && !tplItems.isEmpty() && tplPagination != null,
                    "listTemplates response mismatch");

                // 31. getTemplateById -> GET /templates/{id}
                Map<String, Object> tpl = client.getTemplateById("proc:1.000001_0", "2026-12-20");
                rep.check("proc:1.000001_0".equals(tpl.get("id"))
                        && Json.asString(tpl.get("title")) != null
                        && Json.asArray(tpl.get("legal_bases")) != null,
                    "getTemplateById response mismatch");
            }

            if (enableCuratedDocx) {
                // 32. downloadTemplateDocx -> GET /templates/{id}/docx
                TemplateDocxDownload docx = client.downloadTemplateDocx("curated:hop-dong-lao-dong");
                rep.check(docx.data().length > 0 && !docx.contentType().isEmpty(),
                    "downloadTemplateDocx response mismatch");
            }

            if (enableHsTariff) {
                // 33. searchHsCodes -> GET /hs-codes
                Map<String, Object> hsSearch = client.searchHsCodes(Map.of(
                    "q", "\u0111i\u1ec7n tho\u1ea1i",
                    "chapter", "85",
                    "level", 8,
                    "regime", "MFN",
                    "as_of", "2026-12-20",
                    "page", 1,
                    "limit", 20
                ));
                List<Object> hsItems = Json.asArray(hsSearch.get("items"));
                rep.check(hsItems != null && !hsItems.isEmpty(), "searchHsCodes response mismatch");

                // 34. getHsCodeDetail -> GET /hs-codes/{code}
                Map<String, Object> hsDetail = client.getHsCodeDetail("8517.13.00", "EVFTA", "2026-12-20");
                rep.check("85171300".equals(hsDetail.get("code")) && Json.asArray(hsDetail.get("rates")) != null,
                    "getHsCodeDetail response mismatch");

                // 35. calculateHsTariff -> POST /hs-codes/calculate
                Map<String, Object> hsCalc = client.calculateHsTariff(Map.of(
                    "hs_code", "8517.13.00",
                    "cif_value", 10_000,
                    "currency", "USD",
                    "exchange_rate_vnd", 25_000,
                    "regime", "EVFTA",
                    "as_of", "2026-12-20"
                ));
                rep.check("85171300".equals(hsCalc.get("hs_code")) && hsCalc.get("landed_cost_vnd") != null,
                    "calculateHsTariff response mismatch");
            }

            if (enableProcedures) {
                // 36. searchProcedures -> GET /procedures
                Map<String, Object> procSearch = client.searchProcedures(Map.of(
                    "q", "\u0111\u0103ng k\u00fd doanh nghi\u1ec7p",
                    "level", "province",
                    "full_process", true,
                    "page", 1,
                    "page_size", 20
                ));
                List<Object> procItems = Json.asArray(procSearch.get("items"));
                rep.check(procItems != null && !procItems.isEmpty()
                        && Json.asObject(procSearch.get("pagination")) != null
                        && Json.asObject(procSearch.get("filters")) != null,
                    "searchProcedures response mismatch");

                // 37. getProcedure -> GET /procedures/{codeOrSlug}
                Map<String, Object> procDetail = client.getProcedure("1.002044", "2026-12-20");
                String procSourceUrl = Json.asString(procDetail.get("source_url"));
                rep.check("1.002044".equals(procDetail.get("procedure_code"))
                        && Json.asString(procDetail.get("name")) != null
                        && CanonicalUri.isValidDvcqgSourceUrl(procSourceUrl)
                        && Json.asArray(procDetail.get("legal_bases")) != null,
                    "getProcedure response mismatch");
            }
        } catch (Exception ex) {
            rep.check(false, "REST verification threw exception: " + ex.getMessage());
        }

        List<ExpectedRoute> expected = new ArrayList<>(List.of(
            new ExpectedRoute("GET", "/v1/law/catalog", false),
            new ExpectedRoute("POST", "/v1/law/search", true),
            new ExpectedRoute("GET", "/v1/law/article", false),
            new ExpectedRoute("GET", "/v1/law/as-of", false),
            new ExpectedRoute("POST", "/v1/law/effectiveness", true),
            new ExpectedRoute("POST", "/v1/law/compare", true),
            new ExpectedRoute("POST", "/v1/law/related", true),
            new ExpectedRoute("POST", "/v1/law/recent-changes", true),
            new ExpectedRoute("POST", "/v1/law/wiki/topics", true),
            new ExpectedRoute("GET", "/v1/law/wiki/topics/hoa-don-dien-tu", false),
            new ExpectedRoute("POST", "/v1/law/citations/verify", true),
            new ExpectedRoute("POST", "/v1/law/compliance/obligations", true),
            new ExpectedRoute("POST", "/v1/law/watch/subscriptions", true),
            new ExpectedRoute("GET", "/v1/law/watch/subscriptions", false),
            new ExpectedRoute("DELETE", "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010", false),
            new ExpectedRoute("POST", "/v1/law/feedback", true),
            new ExpectedRoute("GET", "/v1/law/annotations", false),
            new ExpectedRoute("POST", "/v1/law/annotations", true),
            new ExpectedRoute("DELETE", "/v1/law/annotations/01950000-0000-7000-8000-000000000020", false)
        ));
        if (enableBusinessRisk) {
            expected.add(new ExpectedRoute("GET", "/v1/law/entitlements", false));
            expected.add(new ExpectedRoute("POST", "/v1/law/risk/lookup", true));
            expected.add(new ExpectedRoute("POST", "/v1/law/risk/invoice-check", true));
            expected.add(new ExpectedRoute("GET", "/v1/law/risk/watchlist", false));
            expected.add(new ExpectedRoute("POST", "/v1/law/risk/watchlist", true));
            expected.add(new ExpectedRoute("DELETE", "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030", false));
            expected.add(new ExpectedRoute("POST", "/v1/law/risk/corrections", true));
        }
        if (enableRegulatoryImpact) {
            expected.add(new ExpectedRoute("POST", "/v1/law/compliance/impact", true));
        }
        if (enableCaseLaw) {
            expected.add(new ExpectedRoute("GET", "/v1/law/case-law", false));
            expected.add(new ExpectedRoute("GET", "/v1/law/case-law/an-le-so-01-2016-al", false));
        }
        if (enableTemplates) {
            expected.add(new ExpectedRoute("GET", "/v1/law/templates", false));
            expected.add(new ExpectedRoute("GET", "/v1/law/templates/proc%3A1.000001_0", false));
        }
        if (enableCuratedDocx) {
            expected.add(new ExpectedRoute("GET", "/v1/law/templates/curated%3Ahop-dong-lao-dong/docx", false));
        }
        if (enableHsTariff) {
            expected.add(new ExpectedRoute("GET", "/v1/law/hs-codes", false));
            expected.add(new ExpectedRoute("GET", "/v1/law/hs-codes/85171300", false));
            expected.add(new ExpectedRoute("POST", "/v1/law/hs-codes/calculate", true));
        }
        if (enableProcedures) {
            expected.add(new ExpectedRoute("GET", "/v1/law/procedures", false));
            expected.add(new ExpectedRoute("GET", "/v1/law/procedures/1.002044", false));
        }

        rep.check(captured.size() == expected.size(),
            "expected " + expected.size() + " REST requests, captured " + captured.size());

        List<String> routes = new ArrayList<>(captured.size());
        String wantAuth = "Bearer " + apiKey;
        String wantUa = LawConstants.DEFAULT_USER_AGENT;
        for (int i = 0; i < captured.size(); i++) {
            DosLawClient.RecordedRequest req = captured.get(i);
            String route = req.method() + " " + req.path();
            routes.add(route);
            if (i < expected.size()) {
                ExpectedRoute exp = expected.get(i);
                rep.check(req.method().equals(exp.method) && req.path().equals(exp.path),
                    "REST route[" + i + "] = '" + route + "', want '" + exp.method + " " + exp.path + "'");
                if (exp.hasBody) {
                    rep.check("application/json".equals(req.contentType()),
                        "REST route[" + i + "] Content-Type = '" + req.contentType() + "'");
                }
            }
            rep.check(wantAuth.equals(req.authorization()), "REST route[" + i + "] Authorization mismatch");
            String wantAccept = req.path().endsWith("/docx")
                ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json"
                : "application/json";
            rep.check(wantAccept.equals(req.accept()), "REST route[" + i + "] Accept mismatch");
            rep.check(wantUa.equals(req.userAgent()), "REST route[" + i + "] User-Agent mismatch");
        }

        if (captured.size() >= 10) {
            Map<String, String> qCat = parseQuery(captured.get(0).rawQuery());
            rep.check("tax".equals(qCat.get("domain")) && "nghi_dinh".equals(qCat.get("doc_type"))
                && "ho-chi-minh".equals(qCat.get("province")), "browseCatalog query mismatch");
            if (enableCatalogQuery) {
                rep.check("h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed".equals(qCat.get("q")),
                    "browseCatalog q query mismatch: " + captured.get(0).rawQuery());
            }
            Map<String, String> qArt = parseQuery(captured.get(2).rawQuery());
            rep.check("vn/nd/2020/123-nd-cp/art-10/cl-2".equals(qArt.get("node_uri")), "getArticle query mismatch");
            Map<String, String> qWiki = parseQuery(captured.get(9).rawQuery());
            rep.check("true".equals(qWiki.get("include_stale")), "getWikiTopicBySlug query mismatch");
        }

        return routes;
    }

    private record McpRunResult(
        List<String> tools,
        boolean businessRiskAdvertised,
        boolean regulatoryImpactAdvertised,
        boolean caseLawAdvertised,
        boolean templatesAdvertised,
        boolean hsTariffAdvertised,
        boolean proceduresAdvertised
    ) {
    }

    private static McpRunResult verifyMcp(
        Reporter rep,
        String endpoint,
        String apiKey,
        List<String> expectedTools,
        boolean enableBusinessRisk,
        boolean enableRegulatoryImpact,
        boolean enableCaseLaw,
        boolean enableTemplates,
        boolean enableHsTariff,
        boolean enableProcedures
    ) {
        if (!requireLoopbackEndpoint(rep, endpoint, "MCP")) {
            return new McpRunResult(null, false, false, false, false, false, false);
        }
        List<DosLawClient.RecordedRequest> captured = Collections.synchronizedList(new ArrayList<>());
        DosLawMcpClient mcp = DosLawMcpClient.builder(apiKey)
            .endpoint(endpoint)
            .maxRetries(0)
            .timeout(Duration.ofSeconds(15))
            .requestObserver(captured::add)
            .build();

        List<String> called = new ArrayList<>();
        boolean hasBusinessRisk = enableBusinessRisk;
        boolean hasRegulatoryImpact = enableRegulatoryImpact;
        boolean hasCaseLaw = enableCaseLaw;
        boolean hasTemplates = enableTemplates;
        boolean hasHsTariff = enableHsTariff;
        boolean hasProcedures = enableProcedures;

        try {
            Map<String, Object> initRes = mcp.initialize();
            rep.check(LawConstants.MCP_PROTOCOL_VERSION.equals(initRes.get("protocolVersion")),
                "MCP initialize protocolVersion = '" + initRes.get("protocolVersion") + "'");
            rep.check("mock-sess-2026".equals(mcp.getSessionId()),
                "MCP sessionId = '" + mcp.getSessionId() + "', want 'mock-sess-2026'");

            mcp.ping();

            Map<String, Object> toolsRes = mcp.listTools();
            List<Object> toolsList = Json.asArray(toolsRes.get("tools"));
            int count = toolsList != null ? toolsList.size() : 0;
            rep.check(count == 11 || count == 13 || count == 14 || count == 16 || count == 18 || count == 20 || count == 22 || count == 25 || count == 26, "MCP listTools count = " + count);

            List<String> gotNames = new ArrayList<>();
            if (toolsList != null) {
                for (Object t : toolsList) {
                    String name = Json.asString(Json.asObject(t).get("name"));
                    gotNames.add(name);
                    if ("check_business_risk".equals(name)) {
                        hasBusinessRisk = true;
                    }
                    if ("assess_regulatory_impact".equals(name)) {
                        hasRegulatoryImpact = true;
                    }
                    if ("search_precedents".equals(name)) {
                        hasCaseLaw = true;
                    }
                    if ("search_templates".equals(name)) {
                        hasTemplates = true;
                    }
                    if ("search_hs_codes".equals(name)) {
                        hasHsTariff = true;
                    }
                    if ("search_procedures".equals(name)) {
                        hasProcedures = true;
                    }
                }
            }
            if (!expectedTools.isEmpty()) {
                rep.check(gotNames.equals(expectedTools), "MCP tools/list diverged");
            }

            DosLawMcpClient.ToolCallResult rawRes =
                mcp.callTool("search_laws", Map.of("query", "h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed"));
            assertMcpEcho(rep, "callTool(search_laws)", "search_laws", rawRes);

            record NamedCall(String name, java.util.function.Supplier<DosLawMcpClient.ToolCallResult> fn) {
            }

            List<NamedCall> calls = new ArrayList<>(List.of(
                new NamedCall("search_laws", () -> mcp.searchLaws(Map.of("query", "h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed"))),
                new NamedCall("get_article", () -> mcp.getArticle(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10/cl-2"))),
                new NamedCall("get_law_as_of", () -> mcp.getLawAsOf(Map.of("doc_uri", "vn/nd/2020/123-nd-cp", "as_of_date", "2025-12-31"))),
                new NamedCall("check_effectiveness", () -> mcp.checkEffectiveness(Map.of("doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp", "as_of_date", "2025-12-31"))),
                new NamedCall("compare_versions", () -> mcp.compareVersions(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10", "date_a", "2025-01-01", "date_b", "2026-07-01"))),
                new NamedCall("get_related_laws", () -> mcp.getRelatedLaws(Map.of("doc_uri", "vn/nd/2020/123-nd-cp", "depth", 2))),
                new NamedCall("get_recent_changes", () -> mcp.getRecentChanges(Map.of("since_date", "2026-01-01"))),
                new NamedCall("get_wiki_topic", () -> mcp.getWikiTopic(Map.of("slug_or_query", "hoa-don-dien-tu"))),
                new NamedCall("verify_citation", () -> mcp.verifyCitation(Map.of("claim_text", "claim", "cited_doc_number", "123/2020/ND-CP"))),
                new NamedCall("check_obligations", () -> mcp.checkObligations(Map.of("entity_profile", Map.of("entity_type", "sme"), "period_ym", "2026-07"))),
                new NamedCall("subscribe_changes", () -> mcp.subscribeChanges(Map.of("domains", List.of("tax"), "webhook_url", "https://example.com/hook")))
            ));

            if (hasBusinessRisk) {
                calls.add(new NamedCall("check_business_risk", () -> mcp.checkBusinessRisk(Map.of("tax_code", "0101234567"))));
                calls.add(new NamedCall("check_invoice_vendor_risk", () -> mcp.checkInvoiceVendorRisk(Map.of("tax_code", "0101234567", "invoice_date", "2025-08-15"))));
            }
            if (hasRegulatoryImpact) {
                calls.add(new NamedCall("assess_regulatory_impact", () -> mcp.assessRegulatoryImpact(Map.of(
                    "node_uri", "vn/nd/2020/123-nd-cp/art-10/cl-2",
                    "date_a", "2025-01-01",
                    "date_b", "2026-07-01",
                    "entity_profile", Map.of("entity_type", "sme", "tax_method", "deduction")
                ))));
            }
            if (hasCaseLaw) {
                calls.add(new NamedCall("search_precedents", () -> mcp.searchPrecedents(Map.of(
                    "domain", "dan-su",
                    "status", "active",
                    "page", 1,
                    "limit", 20
                ))));
                calls.add(new NamedCall("get_precedent", () -> mcp.getPrecedent("an-le-so-01-2016-al")));
            }
            if (hasTemplates) {
                calls.add(new NamedCall("search_templates", () -> mcp.searchTemplates(Map.of(
                    "source_type", "procedure",
                    "status", "valid",
                    "page", 1,
                    "limit", 20
                ))));
                calls.add(new NamedCall("get_template", () -> mcp.getTemplate("proc:1.000001_0", "2026-12-20")));
            }
            if (hasHsTariff) {
                calls.add(new NamedCall("search_hs_codes", () -> mcp.searchHsCodes(Map.of(
                    "q", "\u0111i\u1ec7n tho\u1ea1i",
                    "chapter", "85",
                    "level", 8,
                    "regime", "MFN",
                    "page", 1,
                    "limit", 20
                ))));
                calls.add(new NamedCall("get_hs_tariff", () -> mcp.getHsTariff("8517.13.00", "EVFTA", "2026-12-20")));
            }
            if (hasProcedures) {
                calls.add(new NamedCall("search_procedures", () -> mcp.searchProcedures(Map.of(
                    "q", "\u0111\u0103ng k\u00fd doanh nghi\u1ec7p",
                    "level", "province",
                    "full_process", true,
                    "page", 1,
                    "page_size", 20
                ))));
                calls.add(new NamedCall("get_procedure", () -> mcp.getProcedure("1.002044", "2026-12-20")));
            }

            for (NamedCall c : calls) {
                DosLawMcpClient.ToolCallResult r = c.fn().get();
                if (assertMcpEcho(rep, c.name(), c.name(), r)) {
                    called.add(c.name());
                }
            }
        } catch (Exception ex) {
            rep.check(false, "MCP verification threw exception: " + ex.getMessage());
        }

        int expectedReqs = 16 + (hasBusinessRisk ? 2 : 0) + (hasRegulatoryImpact ? 1 : 0) + (hasCaseLaw ? 2 : 0) + (hasTemplates ? 2 : 0) + (hasHsTariff ? 2 : 0) + (hasProcedures ? 2 : 0);
        rep.check(captured.size() == expectedReqs,
            "expected " + expectedReqs + " MCP HTTP requests, captured " + captured.size());

        String wantAuth = "Bearer " + apiKey;
        String wantUa = LawConstants.DEFAULT_USER_AGENT;
        for (int i = 0; i < captured.size(); i++) {
            DosLawClient.RecordedRequest req = captured.get(i);
            rep.check("POST".equals(req.method()), "MCP request[" + i + "] method != POST");
            rep.check(wantAuth.equals(req.authorization()), "MCP request[" + i + "] Authorization mismatch");
            rep.check("application/json, text/event-stream".equals(req.accept()), "MCP request[" + i + "] Accept mismatch");
            rep.check("application/json".equals(req.contentType()), "MCP request[" + i + "] Content-Type mismatch");
            rep.check(wantUa.equals(req.userAgent()), "MCP request[" + i + "] User-Agent mismatch");
            rep.check(LawConstants.MCP_PROTOCOL_VERSION.equals(req.mcpProtocolVersion()),
                "MCP request[" + i + "] MCP-Protocol-Version mismatch");
            if (i > 0) {
                rep.check("mock-sess-2026".equals(req.mcpSessionId()),
                    "MCP request[" + i + "] missing Mcp-Session-Id=mock-sess-2026");
            }
        }

        return new McpRunResult(called, hasBusinessRisk, hasRegulatoryImpact, hasCaseLaw, hasTemplates, hasHsTariff, hasProcedures);
    }

    private static boolean assertMcpEcho(
        Reporter rep,
        String label,
        String expectedTool,
        DosLawMcpClient.ToolCallResult res
    ) {
        Map<String, Object> sc = res.structuredContent();
        boolean ok = !res.isError()
            && sc != null
            && Boolean.TRUE.equals(sc.get("ok"))
            && expectedTool.equals(sc.get("tool"))
            && "seen".equals(sc.get("session"));
        rep.check(ok, "MCP tool " + label + " unexpected result: " + sc);
        return ok;
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        Map<String, String> out = new LinkedHashMap<>();
        if (rawQuery == null || rawQuery.isEmpty()) {
            return out;
        }
        for (String pair : rawQuery.split("&")) {
            if (pair.isEmpty()) {
                continue;
            }
            int eq = pair.indexOf('=');
            if (eq < 0) {
                out.put(URLDecoder.decode(pair, StandardCharsets.UTF_8), "");
            } else {
                out.put(
                    URLDecoder.decode(pair.substring(0, eq), StandardCharsets.UTF_8),
                    URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8)
                );
            }
        }
        return out;
    }

    private static List<String> toStringList(List<Object> raw) {
        if (raw == null) {
            return List.of();
        }
        List<String> out = new ArrayList<>(raw.size());
        for (Object item : raw) {
            out.add(Json.asString(item));
        }
        return out;
    }

    private static Map<String, String> toStringMap(Map<String, Object> raw) {
        Map<String, String> out = new LinkedHashMap<>(raw.size());
        for (Map.Entry<String, Object> e : raw.entrySet()) {
            out.put(e.getKey(), Json.asString(e.getValue()));
        }
        return out;
    }

    private record ExpectedRoute(String method, String path, boolean hasBody) {
    }

    private static final class Reporter {
        final List<String> errors = new ArrayList<>();

        void check(boolean cond, String msg) {
            if (!cond) {
                errors.add(msg);
            }
        }
    }
}
