//! Cross-SDK conformance runner for `dos-law` (Rust).
//!
//! Mirrors `sdks/go/cmd/conformance/main.go` and `sdks/dotnet/tests/Dos.Law.Conformance/Program.cs`
//! for 1:1 protocol compatibility with `scripts/run-conformance.mjs`.

#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs;
use std::io::{self, Read};
use std::process;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use dos_law::{
    classify_tax_code_kind, extract_document_uri, headers_map_to_pairs,
    is_consolidated_legal_doc_ref, is_hs_fta_regime, is_loopback_host, is_safe_hs_source_url,
    is_valid_canonical_uri, is_valid_case_law_slug, is_valid_curated_template_id,
    is_valid_document_uri, is_valid_docx_download_path, is_valid_dvcqg_source_url,
    is_valid_hs_chapter, is_valid_hs_code, is_valid_procedure_code_or_slug, is_valid_tax_code,
    is_valid_template_id, normalize_hs_code_input, parse_canonical_uri, parse_webhook_event,
    sanitize_official_gov_download_url, sign_webhook_payload, verify_webhook_signature,
    DosLawClient, DosLawClientConfig, DosLawError, DosLawMcpClient, DosLawMcpClientConfig,
    HsCodeDetailOptions, HttpRequest, HttpResponse, HttpTransport, JsonValue, SignWebhookOptions,
    StdHttpTransport, VerifyWebhookOptions, ANLE_SOURCE_URL_PREFIX, CASE_LAW_DOMAINS,
    CASE_LAW_STATUSES, CATALOG_QUERY_MAX_LENGTH, CURATED_CONTRACT_CATEGORIES, DEFAULT_BASE_URL,
    DEFAULT_MCP_URL, DEFAULT_USER_AGENT, DVCQG_SOURCE_URL_PREFIX, HEADER_WEBHOOK_TIMESTAMP,
    HS_CODE_LEVELS, HS_FTA_REGIMES, HS_MCP_TOOL_NAMES, HS_TARIFF_CURRENCIES, HS_TARIFF_REGIMES,
    LAW_ERROR_CODES, MCP_PROTOCOL_VERSION, PROCEDURE_DRIFT_SEVERITIES, PROCEDURE_LEVELS,
    PROCEDURE_MCP_TOOL_NAMES, REGULATORY_IMPACT_BASES, SEARCH_IN_SCOPES,
    TEMPLATE_EFFECTIVENESS_STATUSES, TEMPLATE_FILE_TYPES, TEMPLATE_LANGUAGES,
    TEMPLATE_SOURCE_FILTERS, TEMPLATE_SOURCE_TYPES, TEMPLATE_STATUS_FILTERS,
    VIETNAM_PROVINCE_CODES,
};

#[derive(Clone, Copy, Default)]
struct FeatureFlags {
    business_risk: bool,
    regulatory_impact: bool,
    case_law: bool,
    templates: bool,
    curated_docx: bool,
    catalog_query: bool,
    hs_tariff: bool,
    procedures: bool,
}

#[derive(Default)]
struct Reporter {
    errors: Vec<String>,
}

impl Reporter {
    fn check(&mut self, cond: bool, msg: impl FnOnce() -> String) {
        if !cond {
            self.errors.push(msg());
        }
    }
}

#[derive(Clone, Debug)]
struct CapturedRequest {
    method: String,
    path: String,
    raw_query: String,
    authorization: String,
    accept: String,
    content_type: String,
    user_agent: String,
    mcp_session: String,
    mcp_version: String,
}

struct RecordingTransport {
    inner: StdHttpTransport,
    requests: Mutex<Vec<CapturedRequest>>,
}

impl RecordingTransport {
    fn new() -> Self {
        Self {
            inner: StdHttpTransport::new(),
            requests: Mutex::new(Vec::new()),
        }
    }

    fn snapshot(&self) -> Vec<CapturedRequest> {
        self.requests.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

impl HttpTransport for RecordingTransport {
    fn send(&self, request: &HttpRequest) -> dos_law::Result<HttpResponse> {
        let (path, raw_query) = split_url_path_query(&request.url);
        let get_h = |name: &str| -> String {
            request
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.clone())
                .unwrap_or_default()
        };
        if let Ok(mut guard) = self.requests.lock() {
            guard.push(CapturedRequest {
                method: request.method.clone(),
                path,
                raw_query,
                authorization: get_h("Authorization"),
                accept: get_h("Accept"),
                content_type: get_h("Content-Type"),
                user_agent: get_h("User-Agent"),
                mcp_session: get_h("Mcp-Session-Id"),
                mcp_version: get_h("MCP-Protocol-Version"),
            });
        }
        self.inner.send(request)
    }
}

fn split_url_path_query(url: &str) -> (String, String) {
    let after_scheme = url.split_once("://").map_or(url, |(_, rest)| rest);
    let path_and_query = match after_scheme.find('/') {
        Some(idx) => &after_scheme[idx..],
        None => "/",
    };
    match path_and_query.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (path_and_query.to_string(), String::new()),
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let (mode_arg, input_path) = match parse_args(&args) {
        Ok(v) => v,
        Err(msg) => {
            write_error_and_exit(&msg);
        }
    };

    let raw_input = match input_path {
        Some(path) if !path.trim().is_empty() => match fs::read_to_string(&path) {
            Ok(s) => s,
            Err(e) => write_error_and_exit(&format!("read conformance input {path:?}: {e}")),
        },
        _ => {
            let mut buf = String::new();
            if let Err(e) = io::stdin().read_to_string(&mut buf) {
                write_error_and_exit(&format!("read conformance stdin: {e}"));
            }
            buf
        }
    };

    let cfg = match JsonValue::parse(&raw_input) {
        Ok(v) => v,
        Err(e) => write_error_and_exit(&format!("decode conformance input JSON: {e}")),
    };

    let modes = match parse_modes(&mode_arg) {
        Ok(m) => m,
        Err(msg) => write_error_and_exit(&msg),
    };

    let mut rep = Reporter::default();
    let mut executed = 0usize;
    let mut uri_checked: usize = 0;
    let mut hmac_results: Option<Vec<JsonValue>> = None;
    let mut rest_routes: Option<Vec<String>> = None;
    let mut mcp_tools: Option<Vec<String>> = None;

    let run_all = modes.contains("all");

    if run_all || modes.contains("constants") {
        if let Some(constants) = cfg.get("constants").filter(|v| !v.is_null()) {
            executed += 1;
            verify_constants(&mut rep, constants);
        } else if !run_all {
            rep.check(false, || {
                "constants mode requested without constants input".to_string()
            });
        }
    }

    if run_all || modes.contains("uri") {
        if let Some(vectors) = cfg.get_array("uriVectors").filter(|a| !a.is_empty()) {
            executed += 1;
            uri_checked = verify_uris(&mut rep, vectors);
        } else if !run_all {
            rep.check(false, || {
                "uri mode requested without uriVectors input".to_string()
            });
        }
    }

    if run_all || modes.contains("hmac") {
        if let Some(vectors) = cfg.get_array("hmacVectors").filter(|a| !a.is_empty()) {
            executed += 1;
            let events = cfg.get_array("webhookEvents").unwrap_or(&[]);
            hmac_results = Some(verify_hmac(&mut rep, vectors, events));
        } else if !run_all {
            rep.check(false, || {
                "hmac mode requested without hmacVectors input".to_string()
            });
        }
    }

    let mut flags = FeatureFlags {
        business_risk: cfg.get_bool("enableBusinessRisk").unwrap_or(false),
        regulatory_impact: cfg.get_bool("enableRegulatoryImpact").unwrap_or(false),
        case_law: cfg.get_bool("enableCaseLaw").unwrap_or(false),
        templates: cfg.get_bool("enableTemplates").unwrap_or(false),
        curated_docx: cfg.get_bool("enableCuratedDocx").unwrap_or(false),
        catalog_query: cfg.get_bool("enableCatalogQuery").unwrap_or(false),
        hs_tariff: cfg.get_bool("enableHsTariff").unwrap_or(false),
        procedures: cfg.get_bool("enableProcedures").unwrap_or(false),
    };

    if run_all || modes.contains("mcp") {
        if let Some(endpoint) = cfg.get_str("mcpEndpoint").filter(|s| !s.is_empty()) {
            executed += 1;
            let api_key = cfg.get_str("mcpApiKey").unwrap_or("");
            let expected_tools: Vec<String> = cfg
                .get_array("expectedMcpTools")
                .map(|arr| {
                    arr.iter()
                        .filter_map(JsonValue::as_str)
                        .map(ToString::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let (tools, detected) = verify_mcp(&mut rep, endpoint, api_key, &expected_tools, flags);
            mcp_tools = Some(tools);
            flags = detected;
        } else if !run_all {
            rep.check(false, || {
                "mcp mode requested without mcpEndpoint input".to_string()
            });
        }
    }

    if run_all || modes.contains("rest") {
        if let Some(base_url) = cfg.get_str("restBaseUrl").filter(|s| !s.is_empty()) {
            executed += 1;
            let api_key = cfg.get_str("restApiKey").unwrap_or("");
            rest_routes = Some(verify_rest(&mut rep, base_url, api_key, flags));
        } else if !run_all {
            rep.check(false, || {
                "rest mode requested without restBaseUrl input".to_string()
            });
        }
    }

    if flags.business_risk {
        verify_tax_codes(&mut rep);
    }
    if flags.case_law {
        verify_case_law_slugs(&mut rep);
    }
    if flags.templates {
        verify_template_validators(&mut rep);
    }
    if flags.hs_tariff {
        verify_hs_validators(&mut rep);
    }
    if flags.procedures {
        verify_procedure_validators(&mut rep);
    }

    if executed == 0 {
        rep.check(false, || {
            "no conformance suites executed (check --mode and JSON input)".to_string()
        });
    }

    let ok = rep.errors.is_empty();
    let mut out = BTreeMap::new();
    out.insert("ok".to_string(), JsonValue::Bool(ok));
    out.insert("uriChecked".to_string(), JsonValue::from(uri_checked));
    if let Some(hr) = hmac_results {
        out.insert("hmacResults".to_string(), JsonValue::Array(hr));
    }
    if let Some(rr) = rest_routes {
        out.insert("restRoutes".to_string(), JsonValue::from(rr));
    }
    if let Some(mt) = mcp_tools {
        out.insert("mcpTools".to_string(), JsonValue::from(mt));
    }
    if !rep.errors.is_empty() {
        out.insert("errors".to_string(), JsonValue::from(rep.errors));
    }

    println!("{}", JsonValue::Object(out).to_json_string());
    if !ok {
        process::exit(1);
    }
}

fn write_error_and_exit(msg: &str) -> ! {
    let mut out = BTreeMap::new();
    out.insert("ok".to_string(), JsonValue::Bool(false));
    out.insert(
        "errors".to_string(),
        JsonValue::Array(vec![JsonValue::from(msg)]),
    );
    println!("{}", JsonValue::Object(out).to_json_string());
    process::exit(1);
}

fn parse_args(args: &[String]) -> Result<(String, Option<String>), String> {
    let mut mode = "all".to_string();
    let mut input_path: Option<String> = None;
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        if arg == "--mode" || arg == "-mode" {
            i += 1;
            if i >= args.len() {
                return Err(format!("missing value for {arg}"));
            }
            mode = args[i].clone();
        } else if let Some(v) = arg
            .strip_prefix("--mode=")
            .or_else(|| arg.strip_prefix("-mode="))
        {
            mode = v.to_string();
        } else if arg == "--input" || arg == "-input" {
            i += 1;
            if i >= args.len() {
                return Err(format!("missing value for {arg}"));
            }
            input_path = Some(args[i].clone());
        } else if let Some(v) = arg
            .strip_prefix("--input=")
            .or_else(|| arg.strip_prefix("-input="))
        {
            input_path = Some(v.to_string());
        } else {
            return Err(format!("unknown argument {arg:?}"));
        }
        i += 1;
    }
    Ok((mode, input_path))
}

fn parse_modes(raw: &str) -> Result<BTreeSet<String>, String> {
    let mut modes = BTreeSet::new();
    for part in raw.split(',') {
        let clean = part.trim().to_ascii_lowercase();
        if clean.is_empty() {
            continue;
        }
        match clean.as_str() {
            "all" | "constants" | "uri" | "hmac" | "rest" | "mcp" => {
                modes.insert(clean);
            }
            "webhook" => {
                modes.insert("hmac".to_string());
            }
            "mock-server" => {
                modes.insert("rest".to_string());
                modes.insert("mcp".to_string());
            }
            _ => return Err(format!("unknown conformance mode {clean:?}")),
        }
    }
    if modes.is_empty() {
        return Err("conformance --mode must not be empty".to_string());
    }
    Ok(modes)
}

fn require_loopback(raw_url: &str, label: &str) -> Result<(), String> {
    let trimmed = raw_url.trim();
    let Some((scheme_raw, rest)) = trimmed.split_once("://") else {
        return Err(format!("invalid {label} URL: {raw_url:?}"));
    };
    let scheme = scheme_raw.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "{label} URL must use http/https (got {scheme_raw:?})"
        ));
    }
    let authority = rest.split('/').next().unwrap_or("");
    let host = if let Some(after_b) = authority.strip_prefix('[') {
        after_b.split(']').next().unwrap_or("")
    } else {
        authority.rsplit_once(':').map_or(authority, |(h, _)| h)
    };
    if !is_loopback_host(host) {
        return Err(format!(
            "{label} URL must target a loopback host (got {host:?})"
        ));
    }
    Ok(())
}

fn verify_constants(rep: &mut Reporter, want: &JsonValue) {
    if let Some(base) = want.get_str("defaultBaseUrl") {
        rep.check(DEFAULT_BASE_URL == base, || {
            format!("DEFAULT_BASE_URL = {DEFAULT_BASE_URL:?}, want {base:?}")
        });
    }
    if let Some(mcp) = want.get_str("defaultMcpUrl") {
        rep.check(DEFAULT_MCP_URL == mcp, || {
            format!("DEFAULT_MCP_URL = {DEFAULT_MCP_URL:?}, want {mcp:?}")
        });
    }
    if let Some(ver) = want.get_str("mcpProtocolVersion") {
        rep.check(MCP_PROTOCOL_VERSION == ver, || {
            format!("MCP_PROTOCOL_VERSION = {MCP_PROTOCOL_VERSION:?}, want {ver:?}")
        });
    }
    if let Some(provinces) = want.get_array("vietnamProvinceCodes") {
        let want_vec: Vec<&str> = provinces.iter().filter_map(JsonValue::as_str).collect();
        rep.check(
            VIETNAM_PROVINCE_CODES.as_slice() == want_vec.as_slice(),
            || {
                format!(
                    "VIETNAM_PROVINCE_CODES diverged (got {}, want {})",
                    VIETNAM_PROVINCE_CODES.len(),
                    want_vec.len()
                )
            },
        );
    }
    if let Some(scopes) = want.get_array("searchInScopes") {
        let want_vec: Vec<&str> = scopes.iter().filter_map(JsonValue::as_str).collect();
        rep.check(SEARCH_IN_SCOPES.as_slice() == want_vec.as_slice(), || {
            format!("SEARCH_IN_SCOPES diverged: want {want_vec:?}")
        });
    }
    if let Some(codes) = want.get_array("lawErrorCodes") {
        let want_vec: Vec<&str> = codes.iter().filter_map(JsonValue::as_str).collect();
        if !want_vec.is_empty() {
            rep.check(LAW_ERROR_CODES.len() == want_vec.len(), || {
                format!(
                    "LAW_ERROR_CODES len = {}, want {}",
                    LAW_ERROR_CODES.len(),
                    want_vec.len()
                )
            });
            for c in want_vec {
                rep.check(LAW_ERROR_CODES.contains(&c), || {
                    format!("LAW_ERROR_CODES missing {c:?}")
                });
            }
        }
    }
    if let Some(bases) = want.get_array("regulatoryImpactBases") {
        let want_vec: Vec<&str> = bases.iter().filter_map(JsonValue::as_str).collect();
        rep.check(REGULATORY_IMPACT_BASES == want_vec.as_slice(), || {
            format!("REGULATORY_IMPACT_BASES diverged: want {want_vec:?}")
        });
    }
    rep.check(
        REGULATORY_IMPACT_BASES == ["mapped_obligations", "unmapped_text_change", "no_change"],
        || format!("REGULATORY_IMPACT_BASES unexpected: {REGULATORY_IMPACT_BASES:?}"),
    );
    if let Some(statuses) = want.get_array("caseLawStatuses") {
        let want_vec: Vec<&str> = statuses.iter().filter_map(JsonValue::as_str).collect();
        rep.check(CASE_LAW_STATUSES == want_vec.as_slice(), || {
            format!("CASE_LAW_STATUSES diverged: want {want_vec:?}")
        });
    }
    if let Some(domains) = want.get_array("caseLawDomains") {
        let want_vec: Vec<&str> = domains.iter().filter_map(JsonValue::as_str).collect();
        rep.check(CASE_LAW_DOMAINS == want_vec.as_slice(), || {
            format!("CASE_LAW_DOMAINS diverged: want {want_vec:?}")
        });
    }
    if let Some(prefix) = want.get_str("anleSourceUrlPrefix") {
        rep.check(ANLE_SOURCE_URL_PREFIX == prefix, || {
            format!("ANLE_SOURCE_URL_PREFIX = {ANLE_SOURCE_URL_PREFIX:?}, want {prefix:?}")
        });
    }
    rep.check(
        CASE_LAW_STATUSES == ["active", "superseded", "revoked"],
        || format!("CASE_LAW_STATUSES unexpected: {CASE_LAW_STATUSES:?}"),
    );
    rep.check(CASE_LAW_DOMAINS.len() == 9, || {
        format!("CASE_LAW_DOMAINS len = {}, want 9", CASE_LAW_DOMAINS.len())
    });
    rep.check(
        ANLE_SOURCE_URL_PREFIX == "https://anle.toaan.gov.vn/",
        || format!("ANLE_SOURCE_URL_PREFIX unexpected: {ANLE_SOURCE_URL_PREFIX:?}"),
    );
    if let Some(vals) = want.get_array("templateSourceTypes") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(TEMPLATE_SOURCE_TYPES == want_vec.as_slice(), || {
            format!("TEMPLATE_SOURCE_TYPES diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("templateSourceFilters") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(TEMPLATE_SOURCE_FILTERS == want_vec.as_slice(), || {
            format!("TEMPLATE_SOURCE_FILTERS diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("templateEffectivenessStatuses") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(
            TEMPLATE_EFFECTIVENESS_STATUSES == want_vec.as_slice(),
            || format!("TEMPLATE_EFFECTIVENESS_STATUSES diverged: want {want_vec:?}"),
        );
    }
    if let Some(vals) = want.get_array("templateStatusFilters") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(TEMPLATE_STATUS_FILTERS == want_vec.as_slice(), || {
            format!("TEMPLATE_STATUS_FILTERS diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("templateFileTypes") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(TEMPLATE_FILE_TYPES == want_vec.as_slice(), || {
            format!("TEMPLATE_FILE_TYPES diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("templateLanguages") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(TEMPLATE_LANGUAGES == want_vec.as_slice(), || {
            format!("TEMPLATE_LANGUAGES diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("curatedContractCategories") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(CURATED_CONTRACT_CATEGORIES == want_vec.as_slice(), || {
            format!("CURATED_CONTRACT_CATEGORIES diverged: want {want_vec:?}")
        });
    }
    rep.check(
        TEMPLATE_SOURCE_TYPES
            == [
                "procedure_attachment",
                "statutory_appendix",
                "curated_contract",
            ],
        || format!("TEMPLATE_SOURCE_TYPES unexpected: {TEMPLATE_SOURCE_TYPES:?}"),
    );
    rep.check(
        TEMPLATE_SOURCE_FILTERS == ["all", "curated_contract", "procedure", "appendix"],
        || format!("TEMPLATE_SOURCE_FILTERS unexpected: {TEMPLATE_SOURCE_FILTERS:?}"),
    );
    rep.check(TEMPLATE_LANGUAGES == ["vi", "vi-en"], || {
        format!("TEMPLATE_LANGUAGES unexpected: {TEMPLATE_LANGUAGES:?}")
    });
    rep.check(
        CURATED_CONTRACT_CATEGORIES
            == [
                "lao-dong-nhan-su",
                "thuong-mai-dich-vu",
                "bat-dong-san-thue",
                "doanh-nghiep-dau-tu",
                "dan-su",
            ],
        || format!("CURATED_CONTRACT_CATEGORIES unexpected: {CURATED_CONTRACT_CATEGORIES:?}"),
    );
    rep.check(
        TEMPLATE_EFFECTIVENESS_STATUSES
            == [
                "valid",
                "amended",
                "expired",
                "not_yet_effective",
                "unknown",
            ],
        || {
            format!(
                "TEMPLATE_EFFECTIVENESS_STATUSES unexpected: {TEMPLATE_EFFECTIVENESS_STATUSES:?}"
            )
        },
    );
    rep.check(
        TEMPLATE_STATUS_FILTERS == ["all", "valid", "amended", "expired"],
        || format!("TEMPLATE_STATUS_FILTERS unexpected: {TEMPLATE_STATUS_FILTERS:?}"),
    );
    rep.check(
        TEMPLATE_FILE_TYPES == ["docx", "doc", "pdf", "html"],
        || format!("TEMPLATE_FILE_TYPES unexpected: {TEMPLATE_FILE_TYPES:?}"),
    );
    if let Some(max_len) = want.get_i64("catalogQueryMaxLength") {
        rep.check(CATALOG_QUERY_MAX_LENGTH as i64 == max_len, || {
            format!("CATALOG_QUERY_MAX_LENGTH = {CATALOG_QUERY_MAX_LENGTH}, want {max_len}")
        });
    }
    rep.check(CATALOG_QUERY_MAX_LENGTH == 160, || {
        format!("CATALOG_QUERY_MAX_LENGTH unexpected: {CATALOG_QUERY_MAX_LENGTH}")
    });
    if let Some(vals) = want.get_array("hsTariffRegimes") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(HS_TARIFF_REGIMES.as_slice() == want_vec.as_slice(), || {
            format!("HS_TARIFF_REGIMES diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("hsFtaRegimes") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(HS_FTA_REGIMES.as_slice() == want_vec.as_slice(), || {
            format!("HS_FTA_REGIMES diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("hsCodeLevels") {
        let want_vec: Vec<u8> = vals
            .iter()
            .filter_map(JsonValue::as_i64)
            .filter_map(|n| u8::try_from(n).ok())
            .collect();
        rep.check(HS_CODE_LEVELS.as_slice() == want_vec.as_slice(), || {
            format!("HS_CODE_LEVELS diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("hsTariffCurrencies") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(
            HS_TARIFF_CURRENCIES.as_slice() == want_vec.as_slice(),
            || format!("HS_TARIFF_CURRENCIES diverged: want {want_vec:?}"),
        );
    }
    rep.check(HS_TARIFF_REGIMES.len() == 21, || {
        format!(
            "HS_TARIFF_REGIMES len = {}, want 21",
            HS_TARIFF_REGIMES.len()
        )
    });
    rep.check(HS_FTA_REGIMES.len() == 16, || {
        format!("HS_FTA_REGIMES len = {}, want 16", HS_FTA_REGIMES.len())
    });
    rep.check(HS_CODE_LEVELS == [2, 4, 6, 8], || {
        format!("HS_CODE_LEVELS unexpected: {HS_CODE_LEVELS:?}")
    });
    rep.check(HS_TARIFF_CURRENCIES == ["VND", "USD"], || {
        format!("HS_TARIFF_CURRENCIES unexpected: {HS_TARIFF_CURRENCIES:?}")
    });
    rep.check(
        HS_MCP_TOOL_NAMES == ["search_hs_codes", "get_hs_tariff"],
        || format!("HS_MCP_TOOL_NAMES unexpected: {HS_MCP_TOOL_NAMES:?}"),
    );
    if let Some(vals) = want.get_array("procedureLevels") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(PROCEDURE_LEVELS.as_slice() == want_vec.as_slice(), || {
            format!("PROCEDURE_LEVELS diverged: want {want_vec:?}")
        });
    }
    if let Some(vals) = want.get_array("procedureDriftSeverities") {
        let want_vec: Vec<&str> = vals.iter().filter_map(JsonValue::as_str).collect();
        rep.check(
            PROCEDURE_DRIFT_SEVERITIES.as_slice() == want_vec.as_slice(),
            || format!("PROCEDURE_DRIFT_SEVERITIES diverged: want {want_vec:?}"),
        );
    }
    if let Some(prefix) = want.get_str("dvcqgSourceUrlPrefix") {
        rep.check(DVCQG_SOURCE_URL_PREFIX == prefix, || {
            format!("DVCQG_SOURCE_URL_PREFIX diverged: want {prefix:?}")
        });
    }
    rep.check(PROCEDURE_LEVELS == ["ministry", "province", "ward"], || {
        format!("PROCEDURE_LEVELS unexpected: {PROCEDURE_LEVELS:?}")
    });
    rep.check(
        PROCEDURE_DRIFT_SEVERITIES
            == [
                "expired",
                "partially_repealed",
                "amended",
                "not_yet_effective",
            ],
        || format!("PROCEDURE_DRIFT_SEVERITIES unexpected: {PROCEDURE_DRIFT_SEVERITIES:?}"),
    );
    rep.check(
        DVCQG_SOURCE_URL_PREFIX == "https://dichvucong.gov.vn/",
        || format!("DVCQG_SOURCE_URL_PREFIX unexpected: {DVCQG_SOURCE_URL_PREFIX:?}"),
    );
    rep.check(
        PROCEDURE_MCP_TOOL_NAMES == ["search_procedures", "get_procedure"],
        || format!("PROCEDURE_MCP_TOOL_NAMES unexpected: {PROCEDURE_MCP_TOOL_NAMES:?}"),
    );
}

fn verify_vbhn_vectors(rep: &mut Reporter) {
    let cases: &[(Option<&str>, Option<&str>, bool)] = &[
        (Some("vn/vbhn/2025/01-vbhn-vpqh"), None, true),
        (Some("VN/VBHN/2025/01-vbhn-vpqh"), None, true),
        (Some("  vn/vbhn/2025/01-vbhn-vpqh/art-1  "), None, true),
        (None, Some("01/VBHN-VPQH"), true),
        (None, Some("VBHN 02/2025"), true),
        (None, Some("2025-vbhn-btc"), true),
        (None, Some("VBHN"), true),
        (Some("vn/nd/2020/123-nd-cp"), Some("01/VBHN-VPQH"), true),
        (Some("not-a-uri"), Some("01/VBHN-VPQH"), true),
        (None, Some("abcVBHNdef"), false),
        (Some("vn/nd/2020/123-nd-cp"), Some("123/2020/NĐ-CP"), false),
        (None, None, false),
    ];
    for &(doc_uri, doc_number, want) in cases {
        let got = is_consolidated_legal_doc_ref(doc_uri, doc_number);
        rep.check(got == want, || {
            format!(
                "is_consolidated_legal_doc_ref({doc_uri:?}, {doc_number:?}) = {got}, want {want}"
            )
        });
    }
}

fn verify_optional_impact_and_vbhn_fields(rep: &mut Reporter, label: &str, val: &JsonValue) {
    if let Some(basis) = val.get("impact_basis").filter(|v| !v.is_null()) {
        rep.check(
            basis
                .as_str()
                .is_some_and(|s| REGULATORY_IMPACT_BASES.contains(&s)),
            || format!("{label}: invalid impact_basis {basis:?}"),
        );
    }
    if let Some(acts) = val.get("operative_amending_acts").filter(|v| !v.is_null()) {
        rep.check(acts.as_array().is_some(), || {
            format!("{label}: operative_amending_acts must be an array, got {acts:?}")
        });
    }
    if let Some(obj_map) = val.as_object() {
        for (k, v) in obj_map {
            if k.starts_with("consolidated_source_") && !v.is_null() {
                rep.check(v.as_str().is_some_and(|s| !s.is_empty()), || {
                    format!("{label}: {k} must be a non-empty string, got {v:?}")
                });
            }
        }
    }
}

fn verify_uris(rep: &mut Reporter, vectors: &[JsonValue]) -> usize {
    let mut checked = 0;
    for vec in vectors {
        checked += 1;
        let uri = vec.get_str("uri").unwrap_or("");
        let valid_canonical = vec.get_bool("validCanonical").unwrap_or(false);
        let valid_document = vec.get_bool("validDocument").unwrap_or(false);

        let got_canonical = is_valid_canonical_uri(uri);
        rep.check(got_canonical == valid_canonical, || {
            format!("is_valid_canonical_uri({uri:?}) = {got_canonical}, want {valid_canonical}")
        });
        let got_document = is_valid_document_uri(uri);
        rep.check(got_document == valid_document, || {
            format!("is_valid_document_uri({uri:?}) = {got_document}, want {valid_document}")
        });

        let parsed = parse_canonical_uri(uri);
        if !valid_canonical {
            rep.check(parsed.is_err(), || {
                format!("parse_canonical_uri({uri:?}) expected error")
            });
            continue;
        }
        let Ok(p) = parsed else {
            rep.check(false, || format!("parse_canonical_uri({uri:?}) failed"));
            continue;
        };

        rep.check(p.is_document_uri == valid_document, || {
            format!("parse_canonical_uri({uri:?}).is_document_uri mismatch")
        });
        if let Some(country) = vec.get_str("expectedCountry").filter(|s| !s.is_empty()) {
            rep.check(p.country == country, || {
                format!("country = {:?}, want {country:?}", p.country)
            });
        }
        if let Some(dt) = vec.get_str("expectedDocType").filter(|s| !s.is_empty()) {
            rep.check(p.doc_type == dt, || {
                format!("doc_type = {:?}, want {dt:?}", p.doc_type)
            });
        }
        if let Some(year) = vec.get_i64("expectedYear").filter(|&y| y != 0) {
            rep.check(i64::from(p.year) == year, || {
                format!("year = {}, want {year}", p.year)
            });
        }
        if let Some(num) = vec
            .get_str("expectedNormalizedNumber")
            .filter(|s| !s.is_empty())
        {
            rep.check(p.normalized_number == num, || {
                format!(
                    "normalized_number = {:?}, want {num:?}",
                    p.normalized_number
                )
            });
        }
        if let Some(doc_uri) = vec.get_str("expectedDocURI").filter(|s| !s.is_empty()) {
            rep.check(p.doc_uri == doc_uri, || {
                format!("doc_uri = {:?}, want {doc_uri:?}", p.doc_uri)
            });
        }
        if let Some(node_type) = vec.get_str("expectedNodeType").filter(|s| !s.is_empty()) {
            rep.check(p.node_type == node_type, || {
                format!("node_type = {:?}, want {node_type:?}", p.node_type)
            });
        }
        if let Some(segs) = vec.get_array("expectedSegments") {
            rep.check(p.segments.len() == segs.len(), || {
                format!("segments len = {}, want {}", p.segments.len(), segs.len())
            });
            for (got, want_seg) in p.segments.iter().zip(segs.iter()) {
                let wp = want_seg.get_str("prefix").unwrap_or("");
                let wi = want_seg.get_str("id").unwrap_or("");
                rep.check(got.prefix == wp && got.id == wi, || {
                    format!("segment = {:?}, want ({wp:?}, {wi:?})", got)
                });
            }
        }
        let extracted = extract_document_uri(&p.raw);
        rep.check(
            extracted.as_deref().ok() == Some(p.doc_uri.as_str()),
            || format!("extract_document_uri({:?}) mismatch", p.raw),
        );
    }
    verify_vbhn_vectors(rep);
    checked
}

fn json_headers_to_pairs(val: &JsonValue) -> Vec<(String, String)> {
    val.as_object()
        .map(|m| {
            m.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                .collect()
        })
        .unwrap_or_default()
}

fn verify_hmac(
    rep: &mut Reporter,
    vectors: &[JsonValue],
    webhook_events: &[JsonValue],
) -> Vec<JsonValue> {
    let mut results = Vec::with_capacity(vectors.len());

    for vec in vectors {
        let name = vec.get_str("name").unwrap_or("");
        let secret = vec.get_str("secret").unwrap_or("");
        let ts = vec.get_i64("timestampSec").unwrap_or(0);
        let delivery_id = vec.get_str("deliveryId").unwrap_or("");
        let raw_body = vec.get_str("rawBody").unwrap_or("").as_bytes();
        let expected_sig = vec.get_str("expectedSignature").unwrap_or("");

        let signed = match sign_webhook_payload(
            secret,
            raw_body,
            Some(SignWebhookOptions {
                timestamp_sec: Some(ts),
                delivery_id: Some(delivery_id.to_string()),
            }),
        ) {
            Ok(s) => s,
            Err(e) => {
                rep.check(false, || {
                    format!("sign_webhook_payload({name}) failed: {e}")
                });
                continue;
            }
        };

        rep.check(signed.signature == expected_sig, || {
            format!(
                "sign_webhook_payload({name}) sig = {}, want {expected_sig}",
                signed.signature
            )
        });

        let pairs = headers_map_to_pairs(&signed.headers);
        let within = Some(VerifyWebhookOptions {
            tolerance_seconds: None,
            now_seconds: Some(ts + 5),
        });
        let self_res = verify_webhook_signature(secret, raw_body, &pairs, within.clone());
        rep.check(
            self_res
                .as_ref()
                .is_ok_and(|r| r.valid && r.delivery_id == delivery_id && r.timestamp == ts),
            || format!("Rust self-verify({name}) failed: {self_res:?}"),
        );

        for (label, field) in [
            ("TS", "tsHeaders"),
            ("Py", "pyHeaders"),
            ("Go", "goHeaders"),
            ("PHP", "phpHeaders"),
            ("DotNet", "dotnetHeaders"),
        ] {
            if let Some(h_val) = vec.get(field).filter(|v| !v.is_null()) {
                let h_pairs = json_headers_to_pairs(h_val);
                if !h_pairs.is_empty() {
                    let res = verify_webhook_signature(secret, raw_body, &h_pairs, within.clone());
                    rep.check(
                        res.as_ref()
                            .is_ok_and(|r| r.valid && r.delivery_id == delivery_id),
                        || format!("{label}->Rust verify({name}) failed: {res:?}"),
                    );
                }
            }
        }

        // Past & future replay rejection
        let past_err = verify_webhook_signature(
            secret,
            raw_body,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts + 301),
            }),
        );
        rep.check(
            matches!(past_err, Err(DosLawError::Webhook(ref e)) if e.code == "WEBHOOK_REPLAY_EXPIRED"),
            || format!("replay past expired ({name}) failed: {past_err:?}"),
        );

        let future_err = verify_webhook_signature(
            secret,
            raw_body,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts - 301),
            }),
        );
        rep.check(
            matches!(future_err, Err(DosLawError::Webhook(ref e)) if e.code == "WEBHOOK_REPLAY_EXPIRED"),
            || format!("replay future expired ({name}) failed: {future_err:?}"),
        );

        // Wrong secret
        let wrong_secret = format!("{secret}_wrong");
        let ws_err = verify_webhook_signature(
            &wrong_secret,
            raw_body,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts),
            }),
        );
        rep.check(
            matches!(ws_err, Err(DosLawError::Webhook(ref e)) if e.code == "WEBHOOK_SIGNATURE_INVALID"),
            || format!("wrong secret ({name}) failed: {ws_err:?}"),
        );

        // Tampered body
        let mut tampered = raw_body.to_vec();
        tampered.push(b' ');
        let tamp_err = verify_webhook_signature(
            secret,
            &tampered,
            &pairs,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts),
            }),
        );
        rep.check(
            matches!(tamp_err, Err(DosLawError::Webhook(ref e)) if e.code == "WEBHOOK_SIGNATURE_INVALID"),
            || format!("tampered body ({name}) failed: {tamp_err:?}"),
        );

        // Duplicate header
        let mut dup = pairs.clone();
        dup.push((HEADER_WEBHOOK_TIMESTAMP.to_string(), ts.to_string()));
        let dup_err = verify_webhook_signature(
            secret,
            raw_body,
            &dup,
            Some(VerifyWebhookOptions {
                tolerance_seconds: None,
                now_seconds: Some(ts),
            }),
        );
        rep.check(
            matches!(dup_err, Err(DosLawError::Webhook(ref e)) if e.code == "WEBHOOK_SIGNATURE_INVALID"),
            || format!("duplicate header ({name}) failed: {dup_err:?}"),
        );

        let mut h_obj = BTreeMap::new();
        for (k, v) in signed.headers {
            h_obj.insert(k, JsonValue::String(v));
        }
        let mut res_obj = BTreeMap::new();
        res_obj.insert("name".to_string(), JsonValue::from(name));
        res_obj.insert("signature".to_string(), JsonValue::String(signed.signature));
        res_obj.insert("headers".to_string(), JsonValue::Object(h_obj));
        results.push(JsonValue::Object(res_obj));
    }

    for (i, ev_val) in webhook_events.iter().enumerate() {
        let raw = ev_val.to_json_string();
        let parsed = parse_webhook_event(raw.as_bytes());
        rep.check(
            parsed
                .as_ref()
                .is_ok_and(|e| !e.event_type.is_empty() && !e.delivery_id.is_empty()),
            || format!("parse_webhook_event[{i}] failed: {parsed:?}"),
        );
    }

    results
}

fn verify_tax_codes(rep: &mut Reporter) {
    for (code, kind) in [
        ("0100109106", "enterprise"),
        ("0100109106-001", "branch"),
        ("001099012345", "household"),
    ] {
        rep.check(is_valid_tax_code(code), || {
            format!("is_valid_tax_code({code:?}) = false, want true")
        });
        rep.check(classify_tax_code_kind(code).ok() == Some(kind), || {
            format!("classify_tax_code_kind({code:?}) != {kind:?}")
        });
    }
    for bad in [
        "",
        "010010910",
        "01001091061",
        "0100109106-01",
        " 0100109106 ",
        "0100109106\n",
        "０１００１０９１０６",
        "01012345\u{0666}\u{0667}",
        "010010910A",
    ] {
        rep.check(!is_valid_tax_code(bad), || {
            format!("is_valid_tax_code({bad:?}) = true, want false")
        });
        rep.check(classify_tax_code_kind(bad).is_err(), || {
            format!("classify_tax_code_kind({bad:?}) expected error")
        });
    }
}

fn verify_case_law_slugs(rep: &mut Reporter) {
    for good in [
        "an-le-01-2016-al",
        "an-le-72-2024-al",
        "  an-le-01-2016-al  ",
    ] {
        rep.check(is_valid_case_law_slug(good), || {
            format!("is_valid_case_law_slug({good:?}) = false, want true")
        });
    }
    let too_long = "a".repeat(161);
    for bad in [
        "",
        "   ",
        "-an-le-01",
        "an-le-01-",
        "an--le-01",
        "An-Le-01",
        "an_le_01",
        "../an-le-01",
        too_long.as_str(),
    ] {
        rep.check(!is_valid_case_law_slug(bad), || {
            format!("is_valid_case_law_slug({bad:?}) = true, want false")
        });
    }
}

fn verify_template_validators(rep: &mut Reporter) {
    for good in [
        "proc:1.000123-01",
        "app:vn_tt_2021_80-app-1",
        "  proc:1.000123-01  ",
        "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
        "  curated:nda-song-ngu-01  ",
    ] {
        rep.check(is_valid_template_id(good), || {
            format!("is_valid_template_id({good:?}) = false, want true")
        });
    }
    for good_curated in [
        "curated:a",
        "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
        "  curated:nda-song-ngu-01  ",
    ] {
        rep.check(is_valid_curated_template_id(good_curated), || {
            format!("is_valid_curated_template_id({good_curated:?}) = false, want true")
        });
    }
    for bad_curated in [
        "",
        "curated:",
        "curated:-bad",
        "curated:bad-",
        "curated:a--b",
        "curated:BAD",
        "proc:1.000123-01",
    ] {
        rep.check(!is_valid_curated_template_id(bad_curated), || {
            format!("is_valid_curated_template_id({bad_curated:?}) = true, want false")
        });
    }
    rep.check(
        is_valid_docx_download_path(
            "/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
        ),
        || "is_valid_docx_download_path valid path = false".to_string(),
    );
    rep.check(
        !is_valid_docx_download_path("/v1/law/templates/proc:1.000123-01/docx"),
        || "is_valid_docx_download_path proc path = true".to_string(),
    );
    let too_long = format!("proc:{}", "a".repeat(192));
    for bad in [
        "",
        "proc:",
        "app:",
        "PROC:123",
        "other:123",
        "proc:.bad",
        "proc:a/b",
        "../proc:1",
        too_long.as_str(),
    ] {
        rep.check(!is_valid_template_id(bad), || {
            format!("is_valid_template_id({bad:?}) = true, want false")
        });
    }

    for good_url in [
        "https://dichvucong.gov.vn/files/mau-01.docx",
        "https://vbpl.vn/FileData/mau.pdf",
        "https://quochoi.vn/files/mau.html",
        "https://thuedientu.gdt.gov.vn:443/mau.doc",
    ] {
        rep.check(
            sanitize_official_gov_download_url(good_url).is_some(),
            || format!("sanitize_official_gov_download_url({good_url:?}) = None, want Some"),
        );
    }
    for bad_url in [
        "http://dichvucong.gov.vn/mau.docx",
        "https://evil.com/mau.docx",
        "https://gov.vn/mau.docx",
        "https://user:pass@dichvucong.gov.vn/mau.docx",
        "https://dichvucong.gov.vn:8443/mau.docx",
    ] {
        rep.check(
            sanitize_official_gov_download_url(bad_url).is_none(),
            || format!("sanitize_official_gov_download_url({bad_url:?}) = Some, want None"),
        );
    }
}

fn verify_hs_validators(rep: &mut Reporter) {
    for (raw, want) in [
        ("84", "84"),
        ("8471", "8471"),
        ("8471.30", "847130"),
        ("8471.30.20", "84713020"),
        (" 8471 30 20 ", "84713020"),
    ] {
        rep.check(normalize_hs_code_input(raw).as_deref() == Ok(want), || {
            format!("normalize_hs_code_input({raw:?}) != Ok({want:?})")
        });
        rep.check(is_valid_hs_code(raw), || {
            format!("is_valid_hs_code({raw:?}) = false, want true")
        });
    }
    for bad in ["", "847", "8471A020", "../8471", "8471\n30", "８４７１"] {
        rep.check(normalize_hs_code_input(bad).is_err(), || {
            format!("normalize_hs_code_input({bad:?}) = Ok, want Err")
        });
        rep.check(!is_valid_hs_code(bad), || {
            format!("is_valid_hs_code({bad:?}) = true, want false")
        });
    }
    rep.check(is_valid_hs_chapter("84"), || {
        "is_valid_hs_chapter(\"84\") = false, want true".to_string()
    });
    rep.check(!is_valid_hs_chapter("8471"), || {
        "is_valid_hs_chapter(\"8471\") = true, want false".to_string()
    });
    rep.check(is_hs_fta_regime("EVFTA"), || {
        "is_hs_fta_regime(\"EVFTA\") = false, want true".to_string()
    });
    rep.check(!is_hs_fta_regime("MFN"), || {
        "is_hs_fta_regime(\"MFN\") = true, want false".to_string()
    });
    rep.check(
        is_safe_hs_source_url("https://customs.gov.vn/bieu-thue/2026"),
        || "is_safe_hs_source_url(valid https) = false, want true".to_string(),
    );
    for bad_url in [
        "http://customs.gov.vn/bieu-thue",
        "javascript:alert(1)",
        "https://user:pass@customs.gov.vn/bieu-thue",
    ] {
        rep.check(!is_safe_hs_source_url(bad_url), || {
            format!("is_safe_hs_source_url({bad_url:?}) = true, want false")
        });
    }
}

fn verify_procedure_validators(rep: &mut Reporter) {
    for valid in [
        "1.002044",
        "2.002043.H26",
        "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
        "  1.002044  ",
    ] {
        rep.check(is_valid_procedure_code_or_slug(valid), || {
            format!("is_valid_procedure_code_or_slug({valid:?}) = false, want true")
        });
    }
    for bad in [
        "",
        "   ",
        ".",
        "..",
        "1..002044",
        "-1.002044",
        ".1.002044",
        "_1.002044",
        "../1.002044",
        "1.002044/extra",
        "1.002044?x=1",
    ] {
        rep.check(!is_valid_procedure_code_or_slug(bad), || {
            format!("is_valid_procedure_code_or_slug({bad:?}) = true, want false")
        });
    }
    rep.check(
        is_valid_dvcqg_source_url(
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
        ),
        || "is_valid_dvcqg_source_url(valid) = false, want true".to_string(),
    );
    for bad_url in [
        "http://dichvucong.gov.vn/p/home",
        "https://dichvucong.gov.vn",
        "https://dichvucong.gov.vn.evil.com/p/home",
        "javascript:alert(1)",
    ] {
        rep.check(!is_valid_dvcqg_source_url(bad_url), || {
            format!("is_valid_dvcqg_source_url({bad_url:?}) = true, want false")
        });
    }
}

fn obj(pairs: Vec<(&str, JsonValue)>) -> JsonValue {
    let mut map = BTreeMap::new();
    for (k, v) in pairs {
        map.insert(k.to_string(), v);
    }
    JsonValue::Object(map)
}

fn verify_rest(
    rep: &mut Reporter,
    base_url: &str,
    api_key: &str,
    flags: FeatureFlags,
) -> Vec<String> {
    if let Err(e) = require_loopback(base_url, "REST") {
        rep.check(false, || e);
        return Vec::new();
    }

    let transport = Arc::new(RecordingTransport::new());
    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(api_key)
            .with_base_url(base_url)
            .with_max_retries(0)
            .with_timeout(Duration::from_secs(15))
            .with_transport(transport.clone()),
    ) {
        Ok(c) => c,
        Err(e) => {
            rep.check(false, || format!("DosLawClient::with_config failed: {e}"));
            return Vec::new();
        }
    };

    // 1. BrowseCatalog -> GET /catalog
    let cat = client.browse_catalog(&obj(vec![
        ("domain", JsonValue::from("tax")),
        ("doc_type", JsonValue::from("nghi_dinh")),
        ("as_of_date", JsonValue::from("2026-12-12")),
        ("status", JsonValue::from("effective")),
        ("issuer", JsonValue::from("Chính phủ")),
        ("year", JsonValue::from(2020)),
        ("sort", JsonValue::from("effective_desc")),
        ("page", JsonValue::from(1)),
        ("limit", JsonValue::from(20)),
        ("scope", JsonValue::from("all")),
        ("province", JsonValue::from("ho-chi-minh")),
    ]));
    rep.check(
        cat.as_ref().is_ok_and(|v| {
            v.get_array("items").is_some_and(|a| a.len() == 3)
                && v.get("facets").and_then(|f| f.get_i64("total_documents")) == Some(3)
        }),
        || format!("browse_catalog failed: {cat:?}"),
    );

    // 2. SearchLaws -> POST /search
    let pack = client.search_laws(&obj(vec![
        ("query", JsonValue::from("hóa đơn điện tử")),
        (
            "domains",
            JsonValue::from(vec!["tax".to_string(), "einvoice".to_string()]),
        ),
        ("as_of_date", JsonValue::from("2025-12-31")),
        ("min_tier", JsonValue::from("gold")),
        ("limit", JsonValue::from(10)),
        ("scope", JsonValue::from("all")),
        ("province", JsonValue::from("ha-noi")),
        ("doc_type", JsonValue::from("nd")),
        ("status", JsonValue::from("effective")),
        ("issuer", JsonValue::from("Chính phủ")),
        ("year", JsonValue::from(2020)),
        ("search_in", JsonValue::from("content")),
    ]));
    rep.check(
        pack.as_ref().is_ok_and(|v| {
            v.get_str("confidence") == Some("high")
                && v.get_array("evidence").is_some_and(|e| e.len() == 3)
        }),
        || format!("search_laws failed: {pack:?}"),
    );

    // 3. GetArticle -> GET /article
    let art = client.get_article("vn/nd/2020/123-nd-cp/art-10/cl-2", Some("2025-12-31"));
    rep.check(
        art.as_ref()
            .is_ok_and(|v| v.get_array("breadcrumbs").is_some_and(|b| b.len() == 1)),
        || format!("get_article failed: {art:?}"),
    );

    // 4. GetLawAsOf -> GET /as-of
    let as_of = client.get_law_as_of("vn/nd/2020/123-nd-cp", "2025-12-31", Some("en"));
    rep.check(
        as_of.as_ref().is_ok_and(|v| {
            v.get_str("doc_uri") == Some("vn/nd/2020/123-nd-cp")
                && v.get_str("consolidation_type") == Some("synthesized")
        }),
        || format!("get_law_as_of failed: {as_of:?}"),
    );
    if let Ok(ref v) = as_of {
        verify_optional_impact_and_vbhn_fields(rep, "get_law_as_of", v);
    }

    // 5. CheckEffectiveness -> POST /effectiveness
    let eff = client.check_effectiveness(&obj(vec![
        (
            "doc_uri_or_node_uri",
            JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
        ),
        ("as_of_date", JsonValue::from("2025-12-31")),
    ]));
    rep.check(
        eff.as_ref()
            .is_ok_and(|v| v.get_str("effectiveness_status") == Some("effective")),
        || format!("check_effectiveness failed: {eff:?}"),
    );

    // 6. CompareVersions -> POST /compare
    let cmp = client.compare_versions(&obj(vec![
        (
            "node_uri",
            JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
        ),
        ("date_a", JsonValue::from("2025-01-01")),
        ("date_b", JsonValue::from("2026-07-01")),
    ]));
    rep.check(
        cmp.as_ref()
            .is_ok_and(|v| v.get_bool("changed") == Some(true)),
        || format!("compare_versions failed: {cmp:?}"),
    );

    // 7. GetRelatedLaws -> POST /related
    let rel = client.get_related_laws(&obj(vec![
        ("doc_uri", JsonValue::from("vn/nd/2020/123-nd-cp")),
        (
            "relation_types",
            JsonValue::from(vec!["guides".to_string(), "amends".to_string()]),
        ),
        ("depth", JsonValue::from(2)),
    ]));
    rep.check(
        rel.as_ref()
            .is_ok_and(|v| v.get_str("root_doc_uri") == Some("vn/nd/2020/123-nd-cp")),
        || format!("get_related_laws failed: {rel:?}"),
    );

    // 8. GetRecentChanges -> POST /recent-changes
    let chg = client.get_recent_changes(&obj(vec![
        ("since_date", JsonValue::from("2026-01-01")),
        ("domains", JsonValue::from(vec!["tax".to_string()])),
        ("impact_level", JsonValue::from("high")),
    ]));
    rep.check(
        chg.as_ref()
            .is_ok_and(|v| v.get_str("since_date") == Some("2026-01-01")),
        || format!("get_recent_changes failed: {chg:?}"),
    );

    // 9. GetWikiTopic -> POST /wiki/topics
    let wiki_post = client.get_wiki_topic(&obj(vec![(
        "slug_or_query",
        JsonValue::from("hoa-don-dien-tu"),
    )]));
    rep.check(
        wiki_post
            .as_ref()
            .is_ok_and(|v| v.get_str("slug") == Some("hoa-don-dien-tu")),
        || format!("get_wiki_topic failed: {wiki_post:?}"),
    );

    // 10. GetWikiTopicBySlug -> GET /wiki/topics/{slug}
    let wiki_get = client.get_wiki_topic_by_slug("hoa-don-dien-tu", Some(true));
    rep.check(
        wiki_get
            .as_ref()
            .is_ok_and(|v| v.get_str("slug") == Some("hoa-don-dien-tu")),
        || format!("get_wiki_topic_by_slug failed: {wiki_get:?}"),
    );

    // 11. VerifyCitation -> POST /citations/verify
    let ver = client.verify_citation(&obj(vec![
        (
            "claim_text",
            JsonValue::from("Hóa đơn điện tử từ máy tính tiền"),
        ),
        ("cited_doc_number", JsonValue::from("123/2020/ND-CP")),
        ("cited_article", JsonValue::from("Điều 10")),
        ("as_of_date", JsonValue::from("2025-12-31")),
    ]));
    rep.check(
        ver.as_ref()
            .is_ok_and(|v| v.get_str("verdict") == Some("supported")),
        || format!("verify_citation failed: {ver:?}"),
    );

    // 12. CheckObligations -> POST /compliance/obligations
    let obl = client.check_obligations(&obj(vec![
        (
            "entity_profile",
            obj(vec![
                ("entity_type", JsonValue::from("sme")),
                ("tax_method", JsonValue::from("deduction")),
            ]),
        ),
        ("period_ym", JsonValue::from("2026-07")),
    ]));
    rep.check(
        obl.as_ref()
            .is_ok_and(|v| v.get_str("period_ym") == Some("2026-07")),
        || format!("check_obligations failed: {obl:?}"),
    );

    // 13. SubscribeChanges -> POST /watch/subscriptions
    let sub = client.subscribe_changes(&obj(vec![
        ("domains", JsonValue::from(vec!["tax".to_string()])),
        (
            "doc_uris",
            JsonValue::from(vec!["vn/nd/2020/123-nd-cp".to_string()]),
        ),
        ("webhook_url", JsonValue::from("https://example.com/hook")),
    ]));
    rep.check(
        sub.as_ref()
            .is_ok_and(|v| v.get_str("webhook_url_host") == Some("example.com")),
        || format!("subscribe_changes failed: {sub:?}"),
    );

    // 14. ListWatchSubscriptions -> GET /watch/subscriptions
    let subs = client.list_watch_subscriptions();
    rep.check(
        subs.as_ref()
            .is_ok_and(|v| v.get_array("subscriptions").is_some_and(|a| a.len() == 1)),
        || format!("list_watch_subscriptions failed: {subs:?}"),
    );

    // 15. DeleteWatchSubscription -> DELETE /watch/subscriptions/{id}
    let del_sub = client.delete_watch_subscription("01950000-0000-7000-8000-000000000010");
    rep.check(
        del_sub
            .as_ref()
            .is_ok_and(|v| v.get_bool("deleted") == Some(true)),
        || format!("delete_watch_subscription failed: {del_sub:?}"),
    );

    // 16. SubmitFeedback -> POST /feedback
    let fb = client.submit_feedback(&obj(vec![
        ("category", JsonValue::from("text_error")),
        (
            "summary",
            JsonValue::from("Clause 2 wording differs from official gazette PDF."),
        ),
        (
            "node_uri",
            JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
        ),
        ("practitioner_role", JsonValue::from("accountant")),
    ]));
    rep.check(
        fb.as_ref()
            .is_ok_and(|v| v.get_str("status") == Some("queued_for_review")),
        || format!("submit_feedback failed: {fb:?}"),
    );

    // 17. ListAnnotations -> GET /annotations
    let anns = client.list_annotations();
    rep.check(
        anns.as_ref()
            .is_ok_and(|v| v.as_array().is_some_and(|a| a.len() == 1)),
        || format!("list_annotations failed: {anns:?}"),
    );

    // 18. CreateAnnotation -> POST /annotations
    let ann = client.create_annotation(&obj(vec![
        ("kind", JsonValue::from("bookmark")),
        ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
        ("title", JsonValue::from("E-invoice")),
        ("note_body", JsonValue::from("Key provision")),
    ]));
    rep.check(
        ann.as_ref()
            .is_ok_and(|v| v.get_str("title") == Some("E-invoice")),
        || format!("create_annotation failed: {ann:?}"),
    );

    // 19. DeleteAnnotation -> DELETE /annotations/{id}
    let del_ann = client.delete_annotation("01950000-0000-7000-8000-000000000020");
    rep.check(
        del_ann
            .as_ref()
            .is_ok_and(|v| v.get_bool("deleted") == Some(true)),
        || format!("delete_annotation failed: {del_ann:?}"),
    );

    let mut expected_routes: Vec<(&str, &str, bool)> = vec![
        ("GET", "/v1/law/catalog", false),
        ("POST", "/v1/law/search", true),
        ("GET", "/v1/law/article", false),
        ("GET", "/v1/law/as-of", false),
        ("POST", "/v1/law/effectiveness", true),
        ("POST", "/v1/law/compare", true),
        ("POST", "/v1/law/related", true),
        ("POST", "/v1/law/recent-changes", true),
        ("POST", "/v1/law/wiki/topics", true),
        ("GET", "/v1/law/wiki/topics/hoa-don-dien-tu", false),
        ("POST", "/v1/law/citations/verify", true),
        ("POST", "/v1/law/compliance/obligations", true),
        ("POST", "/v1/law/watch/subscriptions", true),
        ("GET", "/v1/law/watch/subscriptions", false),
        (
            "DELETE",
            "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
            false,
        ),
        ("POST", "/v1/law/feedback", true),
        ("GET", "/v1/law/annotations", false),
        ("POST", "/v1/law/annotations", true),
        (
            "DELETE",
            "/v1/law/annotations/01950000-0000-7000-8000-000000000020",
            false,
        ),
    ];

    if flags.business_risk {
        // 20. GetEntitlements -> GET /entitlements
        let ent = client.get_entitlements();
        rep.check(
            ent.as_ref().is_ok_and(|v| {
                v.get_str("tier").is_some_and(|s| !s.is_empty())
                    && v.get_i64("watchlist_max_msts").is_some_and(|n| n >= 5)
            }),
            || format!("get_entitlements failed: {ent:?}"),
        );

        // 21. CheckBusinessRisk -> POST /risk/lookup (JSON body, never query string)
        let risk = client.check_business_risk(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            ("include_industries", JsonValue::Bool(true)),
        ]));
        rep.check(
            risk.as_ref()
                .is_ok_and(|v| v.get_str("tax_code") == Some("0100109106")),
            || format!("check_business_risk failed: {risk:?}"),
        );

        // 22. CheckInvoiceVendorRisk -> POST /risk/invoice-check
        let inv = client.check_invoice_vendor_risk(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            ("invoice_date", JsonValue::from("2026-07-01")),
        ]));
        rep.check(
            inv.as_ref()
                .is_ok_and(|v| v.get_str("tax_code") == Some("0100109106")),
            || format!("check_invoice_vendor_risk failed: {inv:?}"),
        );

        // 23. ListMstWatchlist -> GET /risk/watchlist
        let wl = client.list_mst_watchlist(Some(50), Some(0));
        rep.check(
            wl.as_ref()
                .is_ok_and(|v| v.get_i64("watchlist_max_msts").is_some_and(|n| n >= 5)),
            || format!("list_mst_watchlist failed: {wl:?}"),
        );

        // 24. AddMstWatchlist -> POST /risk/watchlist
        let added = client.add_mst_watchlist(&obj(vec![(
            "items",
            JsonValue::Array(vec![obj(vec![
                ("tax_code", JsonValue::from("0100109106")),
                ("label", JsonValue::from("Supplier A")),
            ])]),
        )]));
        rep.check(
            added
                .as_ref()
                .is_ok_and(|v| v.get_str("subscription_id").is_some_and(|s| !s.is_empty())),
            || format!("add_mst_watchlist failed: {added:?}"),
        );

        // 25. DeleteMstWatchlistItem -> DELETE /risk/watchlist/{id}
        let del_wl = client.delete_mst_watchlist_item("01950000-0000-7000-8000-000000000030");
        rep.check(
            del_wl
                .as_ref()
                .is_ok_and(|v| v.get_bool("deleted") == Some(true)),
            || format!("delete_mst_watchlist_item failed: {del_wl:?}"),
        );

        // 26. CreateBusinessRiskCorrection -> POST /risk/corrections
        let corr = client.create_business_risk_correction(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            (
                "evidence_note",
                JsonValue::from("Official reinstatement notice verified."),
            ),
        ]));
        rep.check(
            corr.as_ref()
                .is_ok_and(|v| v.get_str("tax_code") == Some("0100109106")),
            || format!("create_business_risk_correction failed: {corr:?}"),
        );

        expected_routes.extend([
            ("GET", "/v1/law/entitlements", false),
            ("POST", "/v1/law/risk/lookup", true),
            ("POST", "/v1/law/risk/invoice-check", true),
            ("GET", "/v1/law/risk/watchlist", false),
            ("POST", "/v1/law/risk/watchlist", true),
            (
                "DELETE",
                "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030",
                false,
            ),
            ("POST", "/v1/law/risk/corrections", true),
        ]);
    }

    if flags.regulatory_impact {
        // 27. AssessRegulatoryImpact -> POST /compliance/impact
        let impact = client.assess_regulatory_impact(&obj(vec![
            (
                "node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
            ),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
            (
                "entity_profile",
                obj(vec![
                    ("entity_type", JsonValue::from("sme")),
                    ("tax_method", JsonValue::from("deduction")),
                ]),
            ),
            ("domains", JsonValue::from(vec!["tax".to_string()])),
        ]));
        rep.check(
            impact
                .as_ref()
                .is_ok_and(|v| v.get_bool("human_review_required") == Some(true)),
            || format!("assess_regulatory_impact failed: {impact:?}"),
        );
        if let Ok(ref v) = impact {
            verify_optional_impact_and_vbhn_fields(rep, "assess_regulatory_impact", v);
        }

        expected_routes.push(("POST", "/v1/law/compliance/impact", true));
    }

    if flags.case_law {
        // 28. SearchCaseLawPrecedents -> GET /case-law
        let cl_search = client.search_case_law_precedents(&obj(vec![
            ("q", JsonValue::from("hợp đồng")),
            ("domain", JsonValue::from("dan-su")),
            ("status", JsonValue::from("active")),
            ("year", JsonValue::from(2016)),
            ("doc_uri", JsonValue::from("vn/bl/2015/91-2015-qh13")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(10)),
        ]));
        rep.check(
            cl_search.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("search_case_law_precedents failed: {cl_search:?}"),
        );

        // 29. GetCaseLawPrecedent -> GET /case-law/{slug}
        let cl_get = client.get_case_law_precedent("an-le-01-2016-al");
        rep.check(
            cl_get
                .as_ref()
                .is_ok_and(|v| v.get_str("slug") == Some("an-le-01-2016-al")),
            || format!("get_case_law_precedent failed: {cl_get:?}"),
        );

        expected_routes.extend([
            ("GET", "/v1/law/case-law", false),
            ("GET", "/v1/law/case-law/an-le-01-2016-al", false),
        ]);
    }

    if flags.templates {
        // 30. ListTemplates -> GET /templates
        let tpl_list = client.list_templates(&obj(vec![
            ("q", JsonValue::from("tờ khai thuế")),
            ("source_type", JsonValue::from("procedure")),
            ("status", JsonValue::from("valid")),
            ("as_of_date", JsonValue::from("2026-12-20")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(10)),
        ]));
        rep.check(
            tpl_list.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("list_templates failed: {tpl_list:?}"),
        );

        // 31. GetTemplateById -> GET /templates/{id}
        let tpl_get = client.get_template_by_id("proc:1.000123-01", Some("2026-12-20"));
        rep.check(
            tpl_get
                .as_ref()
                .is_ok_and(|v| v.get_str("id") == Some("proc:1.000123-01")),
            || format!("get_template_by_id failed: {tpl_get:?}"),
        );

        expected_routes.extend([
            ("GET", "/v1/law/templates", false),
            ("GET", "/v1/law/templates/proc%3A1.000123-01", false),
        ]);
    }

    if flags.curated_docx {
        // 32. DownloadTemplateDocx -> GET /templates/{id}/docx
        let curated_id = "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han";
        let docx = client.download_template_docx(curated_id);
        rep.check(
            docx.as_ref().is_ok_and(|d| {
                d.data.len() >= 4
                    && d.data.starts_with(&[0x50, 0x4b, 0x03, 0x04])
                    && d.content_type
                        .to_ascii_lowercase()
                        .contains("wordprocessingml.document")
            }),
            || format!("download_template_docx failed: {docx:?}"),
        );
        expected_routes.push((
            "GET",
            "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
            false,
        ));
    }

    if flags.hs_tariff {
        // 33. SearchHsCodes -> GET /hs-codes
        let hs_search = client.search_hs_codes(&obj(vec![
            ("q", JsonValue::from("máy tính")),
            ("chapter", JsonValue::from("84")),
            ("level", JsonValue::from(8)),
            ("regime", JsonValue::from("EVFTA")),
            ("as_of", JsonValue::from("2026-12-20")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(10)),
        ]));
        rep.check(
            hs_search.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("search_hs_codes failed: {hs_search:?}"),
        );

        // 34. GetHsCodeDetail -> GET /hs-codes/{code}
        let hs_detail = client.get_hs_code_detail(
            "8471.30.20",
            Some(&HsCodeDetailOptions {
                regime: Some("EVFTA".to_string()),
                as_of: Some("2026-12-20".to_string()),
            }),
        );
        rep.check(
            hs_detail.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("get_hs_code_detail failed: {hs_detail:?}"),
        );

        // 35. CalculateHsTariff -> POST /hs-codes/calculate
        let hs_calc = client.calculate_hs_tariff(&obj(vec![
            ("hs_code", JsonValue::from("8471.30.20")),
            ("cif_value", JsonValue::from(10000.0)),
            ("currency", JsonValue::from("USD")),
            ("exchange_rate_vnd", JsonValue::from(25000.0)),
            ("regime", JsonValue::from("EVFTA")),
            ("vat_rate_pct", JsonValue::from(10.0)),
            ("as_of", JsonValue::from("2026-12-20")),
        ]));
        rep.check(
            hs_calc.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("calculate_hs_tariff failed: {hs_calc:?}"),
        );

        expected_routes.extend([
            ("GET", "/v1/law/hs-codes", false),
            ("GET", "/v1/law/hs-codes/84713020", false),
            ("POST", "/v1/law/hs-codes/calculate", true),
        ]);
    }

    if flags.procedures {
        // 36. SearchProcedures -> GET /procedures
        let proc_search = client.search_procedures(&obj(vec![
            ("q", JsonValue::from("công ty cổ phần")),
            ("level", JsonValue::from("province")),
            ("agency_code", JsonValue::from("G12")),
            ("category", JsonValue::from("Doanh nghiệp")),
            ("full_process", JsonValue::from(true)),
            ("page", JsonValue::from(1)),
            ("page_size", JsonValue::from(10)),
        ]));
        rep.check(
            proc_search.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("search_procedures failed: {proc_search:?}"),
        );

        // 37. GetProcedure -> GET /procedures/{code_or_slug}
        let proc_detail = client.get_procedure("1.002044", Some("2026-12-20"));
        rep.check(
            proc_detail.as_ref().is_ok_and(|v| v.as_object().is_some()),
            || format!("get_procedure failed: {proc_detail:?}"),
        );

        expected_routes.extend([
            ("GET", "/v1/law/procedures", false),
            ("GET", "/v1/law/procedures/1.002044", false),
        ]);
    }

    let mut catalog_q_idx: Option<usize> = None;
    let mut catalog_q_blank_idx: Option<usize> = None;
    if flags.catalog_query {
        // Opt-in GET /catalog q validation & degraded flag checks (DOS/DOS.AI#11405).
        let over_limit = "a".repeat(CATALOG_QUERY_MAX_LENGTH + 1);
        let over_err = client.browse_catalog(&obj(vec![("q", JsonValue::from(over_limit))]));
        rep.check(matches!(over_err, Err(DosLawError::Validation(_))), || {
            format!("browse_catalog(q > 160) expected Validation error, got {over_err:?}")
        });
        let non_str_err = client.browse_catalog(&obj(vec![("q", JsonValue::from(123))]));
        rep.check(
            matches!(non_str_err, Err(DosLawError::Validation(_))),
            || {
                format!(
                    "browse_catalog(non-string q) expected Validation error, got {non_str_err:?}"
                )
            },
        );

        catalog_q_idx = Some(expected_routes.len());
        let cat_q = client.browse_catalog(&obj(vec![
            ("domain", JsonValue::from("tax")),
            ("doc_type", JsonValue::from("nghi_dinh")),
            ("as_of_date", JsonValue::from("2026-12-12")),
            ("status", JsonValue::from("effective")),
            ("issuer", JsonValue::from("Chính phủ")),
            ("year", JsonValue::from(2020)),
            ("sort", JsonValue::from("effective_desc")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(20)),
            ("scope", JsonValue::from("all")),
            ("province", JsonValue::from("ho-chi-minh")),
            ("q", JsonValue::from("  hóa đơn điện tử  ")),
        ]));
        rep.check(
            cat_q.as_ref().is_ok_and(|v| {
                v.get_array("items").is_some_and(|a| !a.is_empty())
                    && v.get("degraded")
                        .filter(|d| !d.is_null())
                        .map_or(true, |d| d.as_bool().is_some())
            }),
            || format!("browse_catalog(with q) failed: {cat_q:?}"),
        );
        expected_routes.push(("GET", "/v1/law/catalog", false));

        catalog_q_blank_idx = Some(expected_routes.len());
        let cat_blank = client.browse_catalog(&obj(vec![
            ("domain", JsonValue::from("tax")),
            ("doc_type", JsonValue::from("nghi_dinh")),
            ("as_of_date", JsonValue::from("2026-12-12")),
            ("status", JsonValue::from("effective")),
            ("issuer", JsonValue::from("Chính phủ")),
            ("year", JsonValue::from(2020)),
            ("sort", JsonValue::from("effective_desc")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(20)),
            ("scope", JsonValue::from("all")),
            ("province", JsonValue::from("ho-chi-minh")),
            ("q", JsonValue::from("   ")),
        ]));
        rep.check(
            cat_blank
                .as_ref()
                .is_ok_and(|v| v.get_array("items").is_some_and(|a| !a.is_empty())),
            || format!("browse_catalog(whitespace q) failed: {cat_blank:?}"),
        );
        expected_routes.push(("GET", "/v1/law/catalog", false));
    }

    let captured = transport.snapshot();
    rep.check(captured.len() == expected_routes.len(), || {
        format!(
            "expected {} REST requests, captured {}",
            expected_routes.len(),
            captured.len()
        )
    });
    if let Some(idx) = catalog_q_idx {
        if let Some(req) = captured.get(idx) {
            let want_q = "q=h%C3%B3a%20%C4%91%C6%A1n%20%C4%91i%E1%BB%87n%20t%E1%BB%AD";
            rep.check(req.raw_query.split('&').any(|part| part == want_q), || {
                format!(
                    "browse_catalog(with q) missing trimmed q in query: {:?}",
                    req.raw_query
                )
            });
        }
    }
    if let Some(idx) = catalog_q_blank_idx {
        if let Some(req) = captured.get(idx) {
            rep.check(
                !req.raw_query.split('&').any(|part| part.starts_with("q=")),
                || {
                    format!(
                        "browse_catalog(whitespace q) must omit q from query: {:?}",
                        req.raw_query
                    )
                },
            );
        }
    }
    if flags.business_risk && captured.len() >= 21 {
        rep.check(captured[20].raw_query.is_empty(), || {
            format!(
                "check_business_risk MUST NOT send query parameters (got {:?})",
                captured[20].raw_query
            )
        });
    }

    let want_auth = format!("Bearer {api_key}");
    let mut routes = Vec::with_capacity(captured.len());
    for (i, req) in captured.iter().enumerate() {
        let route = format!("{} {}", req.method, req.path);
        routes.push(route.clone());
        if let Some(&(exp_m, exp_p, has_body)) = expected_routes.get(i) {
            rep.check(req.method == exp_m && req.path == exp_p, || {
                format!("REST route[{i}] = {route:?}, want {exp_m} {exp_p}")
            });
            if has_body {
                rep.check(req.content_type == "application/json", || {
                    format!("REST route[{i}] Content-Type = {:?}", req.content_type)
                });
            }
        }
        rep.check(req.authorization == want_auth, || {
            format!("REST route[{i}] Authorization mismatch")
        });
        if req.path.ends_with("/docx") {
            rep.check(
                req.accept
                    .to_ascii_lowercase()
                    .contains("wordprocessingml.document"),
                || format!("REST route[{i}] Accept = {:?}", req.accept),
            );
        } else {
            rep.check(req.accept == "application/json", || {
                format!("REST route[{i}] Accept = {:?}", req.accept)
            });
        }
        rep.check(req.user_agent == DEFAULT_USER_AGENT, || {
            format!(
                "REST route[{i}] User-Agent = {:?}, want {DEFAULT_USER_AGENT:?}",
                req.user_agent
            )
        });
    }

    routes
}

fn verify_mcp(
    rep: &mut Reporter,
    endpoint: &str,
    api_key: &str,
    expected_tools: &[String],
    mut flags: FeatureFlags,
) -> (Vec<String>, FeatureFlags) {
    if let Err(e) = require_loopback(endpoint, "MCP") {
        rep.check(false, || e);
        return (Vec::new(), flags);
    }

    let transport = Arc::new(RecordingTransport::new());
    let mcp = match DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new(api_key)
            .with_endpoint(endpoint)
            .with_max_retries(0)
            .with_timeout(Duration::from_secs(15))
            .with_transport(transport.clone()),
    ) {
        Ok(c) => c,
        Err(e) => {
            rep.check(false, || {
                format!("DosLawMcpClient::with_config failed: {e}")
            });
            return (Vec::new(), flags);
        }
    };

    let init = mcp.initialize();
    rep.check(
        init.as_ref()
            .is_ok_and(|v| v.get_str("protocolVersion") == Some(MCP_PROTOCOL_VERSION)),
        || format!("MCP initialize failed: {init:?}"),
    );
    rep.check(
        mcp.session_id().as_deref() == Some("mock-sess-2026"),
        || {
            format!(
                "MCP session_id = {:?}, want mock-sess-2026",
                mcp.session_id()
            )
        },
    );

    let ping = mcp.ping();
    rep.check(ping.is_ok(), || format!("MCP ping failed: {ping:?}"));

    let list = mcp.list_tools();
    if let Ok(ref res) = list {
        let got_names: Vec<String> = res
            .get_array("tools")
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.get_str("name").map(ToString::to_string))
                    .collect()
            })
            .unwrap_or_default();
        if got_names.iter().any(|n| n == "check_business_risk") {
            flags.business_risk = true;
        }
        if got_names.iter().any(|n| n == "assess_regulatory_impact") {
            flags.regulatory_impact = true;
        }
        if got_names.iter().any(|n| n == "search_precedents") {
            flags.case_law = true;
        }
        if got_names.iter().any(|n| n == "search_templates") {
            flags.templates = true;
        }
        if got_names
            .iter()
            .any(|n| n == "search_hs_codes" || n == "get_hs_tariff")
        {
            flags.hs_tariff = true;
        }
        if got_names
            .iter()
            .any(|n| n == "search_procedures" || n == "get_procedure")
        {
            flags.procedures = true;
        }
        if !expected_tools.is_empty() {
            rep.check(got_names == expected_tools, || {
                format!("MCP tools/list = {got_names:?}, want {expected_tools:?}")
            });
        }
    } else {
        rep.check(false, || format!("MCP list_tools failed: {list:?}"));
    }

    let raw = mcp.call_tool(
        "search_laws",
        obj(vec![("query", JsonValue::from("hóa đơn điện tử"))]),
    );
    assert_mcp_tool_result(rep, "call_tool(search_laws)", "search_laws", &raw);

    let mut called = Vec::new();
    let mut run_tool = |name: &str, res: dos_law::Result<JsonValue>| {
        if assert_mcp_tool_result(rep, name, name, &res) {
            called.push(name.to_string());
        }
    };

    run_tool(
        "search_laws",
        mcp.search_laws(&obj(vec![("query", JsonValue::from("hóa đơn điện tử"))])),
    );
    run_tool(
        "get_article",
        mcp.get_article("vn/nd/2020/123-nd-cp/art-10/cl-2", None),
    );
    run_tool(
        "get_law_as_of",
        mcp.get_law_as_of("vn/nd/2020/123-nd-cp", "2025-12-31", None),
    );
    run_tool(
        "check_effectiveness",
        mcp.check_effectiveness(&obj(vec![
            (
                "doc_uri_or_node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp"),
            ),
            ("as_of_date", JsonValue::from("2025-12-31")),
        ])),
    );
    run_tool(
        "compare_versions",
        mcp.compare_versions(&obj(vec![
            ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
        ])),
    );
    run_tool(
        "get_related_laws",
        mcp.get_related_laws(&obj(vec![
            ("doc_uri", JsonValue::from("vn/nd/2020/123-nd-cp")),
            ("depth", JsonValue::from(2)),
        ])),
    );
    run_tool(
        "get_recent_changes",
        mcp.get_recent_changes(&obj(vec![("since_date", JsonValue::from("2026-01-01"))])),
    );
    run_tool(
        "get_wiki_topic",
        mcp.get_wiki_topic(&obj(vec![(
            "slug_or_query",
            JsonValue::from("hoa-don-dien-tu"),
        )])),
    );
    run_tool(
        "verify_citation",
        mcp.verify_citation(&obj(vec![
            ("claim_text", JsonValue::from("claim")),
            ("cited_doc_number", JsonValue::from("123/2020/ND-CP")),
        ])),
    );
    run_tool(
        "check_obligations",
        mcp.check_obligations(&obj(vec![
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))]),
            ),
            ("period_ym", JsonValue::from("2026-07")),
        ])),
    );
    run_tool(
        "subscribe_changes",
        mcp.subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("webhook_url", JsonValue::from("https://example.com/hook")),
        ])),
    );

    if flags.business_risk {
        run_tool(
            "check_business_risk",
            mcp.check_business_risk(&obj(vec![("tax_code", JsonValue::from("0100109106"))])),
        );
        run_tool(
            "check_invoice_vendor_risk",
            mcp.check_invoice_vendor_risk(&obj(vec![
                ("tax_code", JsonValue::from("0100109106")),
                ("invoice_date", JsonValue::from("2026-07-01")),
            ])),
        );
    }

    if flags.regulatory_impact {
        run_tool(
            "assess_regulatory_impact",
            mcp.assess_regulatory_impact(&obj(vec![
                (
                    "node_uri",
                    JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
                ),
                ("date_a", JsonValue::from("2025-01-01")),
                ("date_b", JsonValue::from("2026-07-01")),
                (
                    "entity_profile",
                    obj(vec![
                        ("entity_type", JsonValue::from("sme")),
                        ("tax_method", JsonValue::from("deduction")),
                    ]),
                ),
                ("domains", JsonValue::from(vec!["tax".to_string()])),
            ])),
        );
    }

    if flags.case_law {
        run_tool(
            "search_precedents",
            mcp.search_precedents(&obj(vec![
                ("q", JsonValue::from("hợp đồng")),
                ("domain", JsonValue::from("dan-su")),
                ("status", JsonValue::from("active")),
                ("limit", JsonValue::from(10)),
            ])),
        );
        run_tool("get_precedent", mcp.get_precedent("an-le-01-2016-al"));
    }

    if flags.templates {
        run_tool(
            "search_templates",
            mcp.search_templates(&obj(vec![
                ("q", JsonValue::from("tờ khai thuế")),
                ("source_type", JsonValue::from("procedure")),
                ("status", JsonValue::from("valid")),
                ("limit", JsonValue::from(10)),
            ])),
        );
        run_tool(
            "get_template",
            mcp.get_template("proc:1.000123-01", Some("2026-12-20")),
        );
    }

    if flags.hs_tariff {
        run_tool(
            "search_hs_codes",
            mcp.search_hs_codes(&obj(vec![
                ("q", JsonValue::from("máy tính")),
                ("chapter", JsonValue::from("84")),
                ("level", JsonValue::from(8)),
                ("regime", JsonValue::from("EVFTA")),
                ("page", JsonValue::from(1)),
                ("limit", JsonValue::from(10)),
            ])),
        );
        run_tool(
            "get_hs_tariff",
            mcp.get_hs_tariff(&obj(vec![
                ("hs_code", JsonValue::from("8471.30.20")),
                ("regime", JsonValue::from("EVFTA")),
                ("as_of", JsonValue::from("2026-12-20")),
            ])),
        );
    }

    if flags.procedures {
        run_tool(
            "search_procedures",
            mcp.search_procedures(&obj(vec![
                ("q", JsonValue::from("công ty cổ phần")),
                ("level", JsonValue::from("province")),
                ("full_process", JsonValue::from(true)),
                ("page", JsonValue::from(1)),
                ("page_size", JsonValue::from(10)),
            ])),
        );
        run_tool(
            "get_procedure",
            mcp.get_procedure("1.002044", Some("2026-12-20")),
        );
    }

    let captured = transport.snapshot();
    let mut expected_count = 16usize;
    if flags.business_risk {
        expected_count += 2;
    }
    if flags.regulatory_impact {
        expected_count += 1;
    }
    if flags.case_law {
        expected_count += 2;
    }
    if flags.templates {
        expected_count += 2;
    }
    if flags.hs_tariff {
        expected_count += 2;
    }
    if flags.procedures {
        expected_count += 2;
    }
    rep.check(captured.len() == expected_count, || {
        format!(
            "expected {expected_count} MCP HTTP requests, captured {}",
            captured.len()
        )
    });

    let want_auth = format!("Bearer {api_key}");
    for (i, req) in captured.iter().enumerate() {
        rep.check(req.method == "POST", || {
            format!("MCP request[{i}] method = {}", req.method)
        });
        rep.check(req.authorization == want_auth, || {
            format!("MCP request[{i}] Authorization mismatch")
        });
        rep.check(req.accept == "application/json, text/event-stream", || {
            format!("MCP request[{i}] Accept = {:?}", req.accept)
        });
        rep.check(req.content_type == "application/json", || {
            format!("MCP request[{i}] Content-Type = {:?}", req.content_type)
        });
        rep.check(req.user_agent == DEFAULT_USER_AGENT, || {
            format!("MCP request[{i}] User-Agent = {:?}", req.user_agent)
        });
        rep.check(req.mcp_version == MCP_PROTOCOL_VERSION, || {
            format!(
                "MCP request[{i}] MCP-Protocol-Version = {:?}",
                req.mcp_version
            )
        });
        if i > 0 {
            rep.check(req.mcp_session == "mock-sess-2026", || {
                format!(
                    "MCP request[{i}] Mcp-Session-Id = {:?}, want mock-sess-2026",
                    req.mcp_session
                )
            });
        }
    }

    (called, flags)
}

fn assert_mcp_tool_result(
    rep: &mut Reporter,
    label: &str,
    expected_tool: &str,
    res: &dos_law::Result<JsonValue>,
) -> bool {
    let Ok(val) = res else {
        rep.check(false, || format!("MCP tool {label} failed: {res:?}"));
        return false;
    };
    let is_err = val.get_bool("isError").unwrap_or(false);
    let sc = val.get("structuredContent");
    let ok = !is_err
        && sc.and_then(|s| s.get_bool("ok")) == Some(true)
        && sc.and_then(|s| s.get_str("tool")) == Some(expected_tool)
        && sc.and_then(|s| s.get_str("session")) == Some("seen");
    rep.check(ok, || format!("MCP tool {label} unexpected result: {val}"));
    ok
}
