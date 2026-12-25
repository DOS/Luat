#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use dos_law::{
    is_consolidated_legal_doc_ref, is_hs_fta_regime, is_safe_hs_source_url, is_valid_case_law_slug,
    is_valid_curated_template_id, is_valid_docx_download_path, is_valid_dvcqg_source_url,
    is_valid_hs_chapter, is_valid_hs_code, is_valid_procedure_code_or_slug, is_valid_template_id,
    normalize_hs_code_input, sanitize_official_gov_download_url, DosLawClient, DosLawClientConfig,
    DosLawError, DosLawMcpClient, DosLawMcpClientConfig, GetHsTariffInput, GetProcedureInput,
    GetTemplateInput, HsCodeDetailOptions, HsCodeSearchQuery, HsTariffCalculateRequest, JsonValue,
    ProcedureDetail, ProcedureSearchQuery, ProcedureSearchResponse, TemplateDetail,
    TemplatesListQuery, TemplatesListResponse, ANLE_SOURCE_URL_PREFIX, CANONICAL_MCP_TOOLS,
    CASE_LAW_DOMAINS, CASE_LAW_STATUSES, CATALOG_QUERY_MAX_LENGTH, CURATED_CONTRACT_CATEGORIES,
    DEFAULT_BASE_URL, DEFAULT_MCP_URL, DEFAULT_USER_AGENT, DVCQG_SOURCE_URL_PREFIX, HS_CODE_LEVELS,
    HS_FTA_REGIMES, HS_MCP_TOOL_NAMES, HS_TARIFF_CURRENCIES, HS_TARIFF_REGIMES, LAW_ERROR_CODES,
    MCP_PROTOCOL_VERSION, PROCEDURE_DRIFT_SEVERITIES, PROCEDURE_LEVELS, PROCEDURE_MCP_TOOL_NAMES,
    REGULATORY_IMPACT_BASES, SDK_VERSION, TEMPLATE_EFFECTIVENESS_STATUSES, TEMPLATE_FILE_TYPES,
    TEMPLATE_LANGUAGES, TEMPLATE_SOURCE_FILTERS, TEMPLATE_SOURCE_TYPES, TEMPLATE_STATUS_FILTERS,
    VIETNAM_PROVINCE_CODES,
};

fn obj(pairs: Vec<(&str, JsonValue)>) -> JsonValue {
    let mut map = BTreeMap::new();
    for (k, v) in pairs {
        map.insert(k.to_string(), v);
    }
    JsonValue::Object(map)
}

#[derive(Debug, Clone)]
struct RecordedHttp {
    method: String,
    path: String,
    query: String,
    headers: BTreeMap<String, String>,
    body: String,
}

fn read_http_request(stream: &mut std::net::TcpStream) -> Option<RecordedHttp> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).ok()? == 0 {
        return None;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target, String::new()),
    };

    let mut headers = BTreeMap::new();
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if kl == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            headers.insert(kl, val);
        }
    }

    let mut body_bytes = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body_bytes).ok()?;
    }
    let body = String::from_utf8_lossy(&body_bytes).to_string();
    Some(RecordedHttp {
        method,
        path,
        query,
        headers,
        body,
    })
}

fn spawn_mock_server<F>(
    max_requests: usize,
    handler: F,
) -> (String, thread::JoinHandle<Vec<RecordedHttp>>)
where
    F: Fn(&RecordedHttp) -> (u16, Vec<(&'static str, String)>, String, bool) + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let base = format!("http://{addr}");

    let handle = thread::spawn(move || {
        let mut recorded = Vec::with_capacity(max_requests);
        for _ in 0..max_requests {
            let (mut stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => break,
            };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let Some(req) = read_http_request(&mut stream) else {
                continue;
            };
            let (status, extra_headers, body, chunked) = handler(&req);
            recorded.push(req);

            let mut resp = format!("HTTP/1.1 {status} OK\r\nConnection: close\r\n");
            for (k, v) in extra_headers {
                resp.push_str(&format!("{k}: {v}\r\n"));
            }
            if chunked {
                resp.push_str("Transfer-Encoding: chunked\r\n\r\n");
                let _ = stream.write_all(resp.as_bytes());
                let bytes = body.as_bytes();
                let mid = bytes.len() / 2;
                if mid > 0 {
                    let _ = write!(stream, "{:x}\r\n", mid);
                    let _ = stream.write_all(&bytes[..mid]);
                    let _ = stream.write_all(b"\r\n");
                }
                let rem = &bytes[mid..];
                if !rem.is_empty() {
                    let _ = write!(stream, "{:x}\r\n", rem.len());
                    let _ = stream.write_all(rem);
                    let _ = stream.write_all(b"\r\n");
                }
                let _ = stream.write_all(b"0\r\n\r\n");
            } else {
                resp.push_str(&format!("Content-Length: {}\r\n\r\n", body.len()));
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.write_all(body.as_bytes());
            }
            let _ = stream.flush();
        }
        recorded
    });

    (base, handle)
}

#[test]
fn constants_match_canonical_spec() {
    assert_eq!(DEFAULT_BASE_URL, "https://api.dos.ai/v1/law");
    assert_eq!(DEFAULT_MCP_URL, "https://api.dos.ai/mcp/law");
    assert_eq!(MCP_PROTOCOL_VERSION, "2025-03-26");
    assert_eq!(VIETNAM_PROVINCE_CODES.len(), 64);
    assert_eq!(LAW_ERROR_CODES.len(), 13);
    assert_eq!(CANONICAL_MCP_TOOLS.len(), 22);
    assert_eq!(
        REGULATORY_IMPACT_BASES,
        &["mapped_obligations", "unmapped_text_change", "no_change"]
    );
    assert_eq!(CASE_LAW_STATUSES, &["active", "superseded", "revoked"]);
    assert_eq!(
        CASE_LAW_DOMAINS,
        &[
            "dan-su",
            "hinh-su",
            "hanh-chinh",
            "kinh-doanh-thuong-mai",
            "lao-dong",
            "hon-nhan-gia-dinh",
            "dat-dai",
            "thue-tai-chinh",
            "khac",
        ]
    );
    assert_eq!(ANLE_SOURCE_URL_PREFIX, "https://anle.toaan.gov.vn/");
    assert_eq!(
        TEMPLATE_SOURCE_TYPES,
        &[
            "procedure_attachment",
            "statutory_appendix",
            "curated_contract"
        ]
    );
    assert_eq!(
        TEMPLATE_SOURCE_FILTERS,
        &["all", "curated_contract", "procedure", "appendix"]
    );
    assert_eq!(TEMPLATE_LANGUAGES, &["vi", "vi-en"]);
    assert_eq!(
        CURATED_CONTRACT_CATEGORIES,
        &[
            "lao-dong-nhan-su",
            "thuong-mai-dich-vu",
            "bat-dong-san-thue",
            "doanh-nghiep-dau-tu",
            "dan-su",
        ]
    );
    assert_eq!(
        TEMPLATE_EFFECTIVENESS_STATUSES,
        &[
            "valid",
            "amended",
            "expired",
            "not_yet_effective",
            "unknown"
        ]
    );
    assert_eq!(
        TEMPLATE_STATUS_FILTERS,
        &["all", "valid", "amended", "expired"]
    );
    assert_eq!(TEMPLATE_FILE_TYPES, &["docx", "doc", "pdf", "html"]);
    assert_eq!(CATALOG_QUERY_MAX_LENGTH, 160);
    assert_eq!(DEFAULT_USER_AGENT, format!("dos-law-rust/{SDK_VERSION}"));
}

#[test]
fn consolidated_legal_doc_ref_and_impact_vbhn_fields() {
    assert!(is_consolidated_legal_doc_ref(
        Some("vn/vbhn/2025/01-vbhn-vpqh"),
        None
    ));
    assert!(is_consolidated_legal_doc_ref(
        Some("VN/VBHN/2025/01-vbhn-vpqh/art-2"),
        None
    ));
    assert!(is_consolidated_legal_doc_ref(None, Some("01/VBHN-VPQH")));
    assert!(is_consolidated_legal_doc_ref(None, Some("VBHN 02/2025")));
    assert!(is_consolidated_legal_doc_ref(None, Some("2025-vbhn-btc")));
    assert!(is_consolidated_legal_doc_ref(None, Some("VBHN")));
    assert!(!is_consolidated_legal_doc_ref(None, Some("abcVBHNdef")));
    assert!(!is_consolidated_legal_doc_ref(
        Some("vn/nd/2020/123-nd-cp"),
        Some("123/2020/NĐ-CP")
    ));

    let (base, handle) = spawn_mock_server(2, |req| {
        let body = match (req.method.as_str(), req.path.as_str()) {
            ("POST", "/v1/law/compliance/impact") => r#"{
                "target_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                "impact_level": "high",
                "impact_basis": "unmapped_text_change",
                "operative_amending_acts": [
                    {"doc_uri": "vn/nd/2025/70-nd-cp", "doc_number": "70/2025/NĐ-CP"}
                ],
                "human_review_required": true
            }"#
            .to_string(),
            ("GET", "/v1/law/as-of") => r#"{
                "doc_uri": "vn/nd/2020/123-nd-cp",
                "as_of_date": "2025-12-31",
                "consolidation_type": "official_vbhn",
                "consolidated_source_doc_uri": "vn/vbhn/2025/01-vbhn-vpqh",
                "consolidated_source_doc_number": "01/VBHN-VPQH",
                "consolidated_source_issued_date": "2025-08-01",
                "operative_amending_acts": [
                    {"doc_uri": "vn/nd/2025/70-nd-cp", "doc_number": "70/2025/NĐ-CP"}
                ]
            }"#
            .to_string(),
            _ => r#"{"ok":false}"#.to_string(),
        };
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            body,
            false,
        )
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_test_key_123456")
            .with_base_url(format!("{base}/v1/law"))
            .with_max_retries(0),
    )
    .expect("client");

    let impact = client
        .assess_regulatory_impact(&obj(vec![
            (
                "node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
            ),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))]),
            ),
        ]))
        .expect("assess_regulatory_impact");
    let basis = impact.get_str("impact_basis").expect("impact_basis");
    assert!(REGULATORY_IMPACT_BASES.contains(&basis));
    assert_eq!(basis, "unmapped_text_change");
    assert_eq!(
        impact
            .get_array("operative_amending_acts")
            .expect("operative_amending_acts")
            .len(),
        1
    );

    let as_of = client
        .get_law_as_of("vn/nd/2020/123-nd-cp", "2025-12-31", Some("vi"))
        .expect("get_law_as_of");
    let src_uri = as_of.get_str("consolidated_source_doc_uri");
    let src_num = as_of.get_str("consolidated_source_doc_number");
    assert!(is_consolidated_legal_doc_ref(src_uri, src_num));
    assert_eq!(
        as_of.get_str("consolidated_source_issued_date"),
        Some("2025-08-01")
    );
    assert_eq!(
        as_of
            .get_array("operative_amending_acts")
            .expect("operative_amending_acts")
            .len(),
        1
    );

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 2);
}

#[test]
fn e2e_all_27_rest_v1_operations_and_openapi_spec() {
    let (base, handle) = spawn_mock_server(28, |req| {
        let chunked = req.path == "/v1/law/search";
        let body = match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/law/annotations") => r#"[{"id":"a1","kind":"bookmark","nodeUri":"vn/nd/2020/123-nd-cp/art-10","title":"E-invoice"}]"#.to_string(),
            _ => format!(r#"{{"ok":true,"method":"{}","path":"{}"}}"#, req.method, req.path),
        };
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            body,
            chunked,
        )
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_test_key_123456")
            .with_base_url(format!("{base}/v1/law"))
            .with_max_retries(0),
    )
    .expect("client");

    // All 27 REST v1 operations + get_openapi_spec
    assert!(client
        .browse_catalog(&obj(vec![("domain", JsonValue::from("tax"))]))
        .is_ok());
    assert!(client
        .search_laws(&obj(vec![("query", JsonValue::from("hóa đơn điện tử"))]))
        .is_ok());
    assert!(client
        .get_article("vn/nd/2020/123-nd-cp/art-10/cl-2", Some("2025-12-31"))
        .is_ok());
    assert!(client
        .get_law_as_of("vn/nd/2020/123-nd-cp", "2025-12-31", Some("en"))
        .is_ok());
    assert!(client
        .check_effectiveness(&obj(vec![
            (
                "doc_uri_or_node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp")
            ),
            ("as_of_date", JsonValue::from("2025-12-31")),
        ]))
        .is_ok());
    assert!(client
        .compare_versions(&obj(vec![
            ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
        ]))
        .is_ok());
    assert!(client
        .get_related_laws(&obj(vec![(
            "doc_uri",
            JsonValue::from("vn/nd/2020/123-nd-cp")
        )]))
        .is_ok());
    assert!(client
        .get_recent_changes(&obj(vec![("since_date", JsonValue::from("2026-01-01"))]))
        .is_ok());
    assert!(client
        .get_wiki_topic(&obj(vec![(
            "slug_or_query",
            JsonValue::from("hoa-don-dien-tu")
        )]))
        .is_ok());
    assert!(client
        .get_wiki_topic_by_slug("hoa-don-dien-tu", Some(true))
        .is_ok());
    assert!(client
        .verify_citation(&obj(vec![
            ("claim_text", JsonValue::from("claim")),
            ("cited_doc_number", JsonValue::from("123/2020/ND-CP")),
        ]))
        .is_ok());
    assert!(client
        .check_obligations(&obj(vec![
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))])
            ),
            ("period_ym", JsonValue::from("2026-07")),
        ]))
        .is_ok());
    assert!(client
        .assess_regulatory_impact(&obj(vec![
            (
                "node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2")
            ),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))])
            ),
        ]))
        .is_ok());
    assert!(client
        .subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("webhook_url", JsonValue::from("https://example.com/hook")),
        ]))
        .is_ok());
    assert!(client.list_watch_subscriptions().is_ok());
    assert!(client
        .delete_watch_subscription("01950000-0000-7000-8000-000000000010")
        .is_ok());
    assert!(client
        .submit_feedback(&obj(vec![
            ("category", JsonValue::from("text_error")),
            ("summary", JsonValue::from("Clause wording mismatch")),
        ]))
        .is_ok());
    assert!(client.list_annotations().is_ok());
    assert!(client
        .create_annotation(&obj(vec![
            ("kind", JsonValue::from("bookmark")),
            ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
            ("title", JsonValue::from("E-invoice")),
        ]))
        .is_ok());
    assert!(client
        .delete_annotation("01950000-0000-7000-8000-000000000020")
        .is_ok());
    assert!(client.get_entitlements().is_ok());
    assert!(client
        .check_business_risk(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            ("include_industries", JsonValue::Bool(true)),
        ]))
        .is_ok());
    assert!(client
        .check_invoice_vendor_risk(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            ("invoice_date", JsonValue::from("2026-07-01")),
        ]))
        .is_ok());
    assert!(client.list_mst_watchlist(Some(50), Some(0)).is_ok());
    assert!(client
        .add_mst_watchlist(&obj(vec![(
            "items",
            JsonValue::Array(vec![obj(vec![("tax_code", JsonValue::from("0100109106"))])]),
        )]))
        .is_ok());
    assert!(client
        .delete_mst_watchlist_item("01950000-0000-7000-8000-000000000030")
        .is_ok());
    assert!(client
        .create_business_risk_correction(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            (
                "evidence_note",
                JsonValue::from("Official reinstatement notice")
            ),
        ]))
        .is_ok());
    assert!(client.get_openapi_spec().is_ok());

    let recorded = handle.join().expect("server thread");
    assert_eq!(recorded.len(), 28);
    for req in &recorded {
        assert_eq!(
            req.headers.get("authorization").map(String::as_str),
            Some("Bearer dos_sk_test_key_123456")
        );
        assert_eq!(
            req.headers.get("user-agent").map(String::as_str),
            Some(DEFAULT_USER_AGENT)
        );
    }

    // Verify check_business_risk strictly POST JSON body with empty query string.
    let risk_req = recorded
        .iter()
        .find(|r| r.path == "/v1/law/risk/lookup")
        .expect("risk/lookup request");
    assert_eq!(risk_req.method, "POST");
    assert!(risk_req.query.is_empty());
    assert!(risk_req.body.contains("\"tax_code\":\"0100109106\""));
}

#[test]
fn e2e_all_20_mcp_tools_with_sse_and_session_id() {
    // initialize + notifications/initialized + ping + list_tools + 20 tool calls = 24 requests
    let (base, handle) = spawn_mock_server(24, |req| {
        let parsed = JsonValue::parse(&req.body).expect("jsonrpc");
        let method = parsed.get_str("method").unwrap_or("");
        let id = parsed.get_i64("id").unwrap_or(0);
        if method == "notifications/initialized" {
            return (202, vec![], String::new(), false);
        }
        if method == "initialize" {
            let body = format!(
                r#"{{"jsonrpc":"2.0","id":{id},"result":{{"protocolVersion":"2025-03-26","capabilities":{{}},"serverInfo":{{"name":"mock","version":"0.47.0"}}}}}}"#
            );
            return (
                200,
                vec![
                    ("Content-Type", "application/json".to_string()),
                    ("Mcp-Session-Id", "sess-rust-1".to_string()),
                ],
                body,
                false,
            );
        }
        if method == "ping" {
            return (
                200,
                vec![("Content-Type", "application/json".to_string())],
                format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{}}}}"#),
                false,
            );
        }
        if method == "tools/list" {
            let tools: Vec<JsonValue> = CANONICAL_MCP_TOOLS
                .iter()
                .map(|&name| obj(vec![("name", JsonValue::from(name))]))
                .collect();
            let resp = obj(vec![
                ("jsonrpc", JsonValue::from("2.0")),
                ("id", JsonValue::from(id)),
                ("result", obj(vec![("tools", JsonValue::Array(tools))])),
            ]);
            return (
                200,
                vec![("Content-Type", "application/json".to_string())],
                resp.to_json_string(),
                false,
            );
        }
        // tools/call: return SSE for search_laws to test SSE parser, JSON for others
        let tool_name = parsed
            .get("params")
            .and_then(|p| p.get_str("name"))
            .unwrap_or("");
        let has_sess = req.headers.get("mcp-session-id").map(String::as_str) == Some("sess-rust-1");
        let resp = obj(vec![
            ("jsonrpc", JsonValue::from("2.0")),
            ("id", JsonValue::from(id)),
            (
                "result",
                obj(vec![
                    ("content", JsonValue::Array(vec![])),
                    (
                        "structuredContent",
                        obj(vec![
                            ("ok", JsonValue::Bool(true)),
                            ("tool", JsonValue::from(tool_name)),
                            (
                                "session",
                                JsonValue::from(if has_sess { "seen" } else { "missing" }),
                            ),
                        ]),
                    ),
                ]),
            ),
        ]);
        if tool_name == "search_laws" {
            let sse = format!("event: message\ndata: {}\n\n", resp.to_json_string());
            (
                200,
                vec![("Content-Type", "text/event-stream".to_string())],
                sse,
                false,
            )
        } else {
            (
                200,
                vec![("Content-Type", "application/json".to_string())],
                resp.to_json_string(),
                false,
            )
        }
    });

    let mcp = DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new("dos_sk_mcp_key_123456")
            .with_endpoint(format!("{base}/mcp/law"))
            .with_max_retries(0),
    )
    .expect("mcp client");

    let init = mcp.initialize().expect("init");
    assert_eq!(init.get_str("protocolVersion"), Some(MCP_PROTOCOL_VERSION));
    assert_eq!(mcp.session_id().as_deref(), Some("sess-rust-1"));
    mcp.ping().expect("ping");

    let tools = mcp.list_tools().expect("list_tools");
    let names: Vec<&str> = tools
        .get_array("tools")
        .unwrap()
        .iter()
        .filter_map(|t| t.get_str("name"))
        .collect();
    assert_eq!(names.as_slice(), CANONICAL_MCP_TOOLS.as_slice());

    // All 14 MCP tool convenience methods in canonical order
    let results = vec![
        mcp.search_laws(&obj(vec![("query", JsonValue::from("thuế"))])),
        mcp.get_article("vn/nd/2020/123-nd-cp/art-10", None),
        mcp.get_law_as_of("vn/nd/2020/123-nd-cp", "2025-12-31", Some("vi")),
        mcp.check_effectiveness(&obj(vec![
            (
                "doc_uri_or_node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp"),
            ),
            ("as_of_date", JsonValue::from("2025-12-31")),
        ])),
        mcp.compare_versions(&obj(vec![
            ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
        ])),
        mcp.get_related_laws(&obj(vec![(
            "doc_uri",
            JsonValue::from("vn/nd/2020/123-nd-cp"),
        )])),
        mcp.get_recent_changes(&obj(vec![("since_date", JsonValue::from("2026-01-01"))])),
        mcp.get_wiki_topic(&obj(vec![(
            "slug_or_query",
            JsonValue::from("hoa-don-dien-tu"),
        )])),
        mcp.verify_citation(&obj(vec![
            ("claim_text", JsonValue::from("claim")),
            ("cited_doc_number", JsonValue::from("123/2020/ND-CP")),
        ])),
        mcp.check_obligations(&obj(vec![
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))]),
            ),
            ("period_ym", JsonValue::from("2026-07")),
        ])),
        mcp.subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("webhook_url", JsonValue::from("https://example.com/hook")),
        ])),
        mcp.assess_regulatory_impact(&obj(vec![
            (
                "node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp/art-10/cl-2"),
            ),
            ("date_a", JsonValue::from("2025-01-01")),
            ("date_b", JsonValue::from("2026-07-01")),
            (
                "entity_profile",
                obj(vec![("entity_type", JsonValue::from("sme"))]),
            ),
        ])),
        mcp.search_precedents(&obj(vec![
            ("domain", JsonValue::from("dan-su")),
            ("status", JsonValue::from("active")),
        ])),
        mcp.get_precedent("an-le-so-01-2016-al"),
        mcp.search_templates(&obj(vec![
            ("q", JsonValue::from("hop dong")),
            ("status", JsonValue::from("valid")),
        ])),
        mcp.get_template("proc:1.000123-mau-01", None),
        mcp.check_business_risk(&obj(vec![("tax_code", JsonValue::from("0100109106"))])),
        mcp.check_invoice_vendor_risk(&obj(vec![
            ("tax_code", JsonValue::from("0100109106")),
            ("invoice_date", JsonValue::from("2026-07-01")),
        ])),
        mcp.search_hs_codes(&obj(vec![
            ("query", JsonValue::from("cà phê")),
            ("chapter", JsonValue::from("09")),
            ("level", JsonValue::from(8i64)),
            ("regime", JsonValue::from("EVFTA")),
            ("limit", JsonValue::from(10i64)),
        ])),
        mcp.get_hs_tariff(&obj(vec![
            ("hs_code", JsonValue::from("09012110")),
            ("regime", JsonValue::from("EVFTA")),
        ])),
    ];

    for (expected_name, res) in CANONICAL_MCP_TOOLS.iter().zip(results) {
        let val = res.expect("tool call ok");
        let sc = val.get("structuredContent").expect("structuredContent");
        assert_eq!(sc.get_bool("ok"), Some(true));
        assert_eq!(sc.get_str("tool"), Some(*expected_name));
        assert_eq!(sc.get_str("session"), Some("seen"));
    }

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 24);
}

#[test]
fn rejects_tenant_org_id_non_https_webhook_and_retries_only_safe_routes() {
    let client = DosLawClient::new("dos_sk_test_123456").expect("client");

    // Reject tenant_org_id
    let err = client
        .subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("tenant_org_id", JsonValue::from("org_spoof")),
            ("webhook_url", JsonValue::from("https://example.com/hook")),
        ]))
        .unwrap_err();
    assert!(matches!(err, DosLawError::Validation(_)));

    // Reject non-HTTPS webhook_url
    let err = client
        .subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("webhook_url", JsonValue::from("http://example.com/hook")),
        ]))
        .unwrap_err();
    assert!(matches!(err, DosLawError::Validation(_)));

    // Retry 429 on safe GET, do NOT retry 503 on mutating POST /watch/subscriptions
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_srv = calls.clone();
    let (base, handle) = spawn_mock_server(3, move |req| {
        let n = calls_srv.fetch_add(1, Ordering::SeqCst);
        if req.path == "/v1/law/entitlements" && n == 0 {
            return (
                429,
                vec![
                    ("Content-Type", "application/json".to_string()),
                    ("Retry-After", "0".to_string()),
                ],
                r#"{"error":{"type":"rate_limit_error","code":"RATE_LIMITED","message":"slow down"}}"#.to_string(),
                false,
            );
        }
        if req.path == "/v1/law/watch/subscriptions" {
            return (
                503,
                vec![
                    ("Content-Type", "application/json".to_string()),
                    ("X-Request-Id", "req-503".to_string()),
                ],
                r#"{"error":{"type":"server_error","code":"INTERNAL_ERROR","message":"busy"}}"#
                    .to_string(),
                false,
            );
        }
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            r#"{"tier":"pro","watchlist_max_msts":100}"#.to_string(),
            false,
        )
    });

    let retry_client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_retry_test")
            .with_base_url(format!("{base}/v1/law"))
            .with_max_retries(2)
            .with_retry_delays(Duration::from_millis(1), Duration::from_secs(1)),
    )
    .expect("retry client");

    let ent = retry_client
        .get_entitlements()
        .expect("should retry 429 and succeed");
    assert_eq!(ent.get_str("tier"), Some("pro"));

    let sub_err = retry_client
        .subscribe_changes(&obj(vec![
            ("domains", JsonValue::from(vec!["tax".to_string()])),
            ("webhook_url", JsonValue::from("https://example.com/hook")),
        ]))
        .unwrap_err();
    match sub_err {
        DosLawError::Api(api) => {
            assert_eq!(api.status_code, 503);
            assert_eq!(api.code.as_deref(), Some("INTERNAL_ERROR"));
            assert_eq!(api.request_id.as_deref(), Some("req-503"));
        }
        other => panic!("expected ApiError, got {other:?}"),
    }

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 3); // 2 for entitlements + 1 (not retried) for subscribe_changes
}

#[test]
fn case_law_rest_and_mcp_e2e_and_validation() {
    assert!(is_valid_case_law_slug("an-le-01-2016-al"));
    assert!(!is_valid_case_law_slug("../bad"));

    let offline_client = DosLawClient::new("dos_sk_test_123456").expect("client");
    let offline_mcp = DosLawMcpClient::new("dos_sk_test_123456").expect("mcp client");

    // REST & MCP client-side validation checks
    let long_q = "a".repeat(301);
    let invalid_search_cases = vec![
        obj(vec![("q", JsonValue::from(""))]),
        obj(vec![("q", JsonValue::from("   "))]),
        obj(vec![("q", JsonValue::from(long_q.as_str()))]),
        obj(vec![("q", JsonValue::from(123))]),
        obj(vec![("domain", JsonValue::from("unknown-domain"))]),
        obj(vec![("status", JsonValue::from("draft"))]),
        obj(vec![("year", JsonValue::from(1999))]),
        obj(vec![("year", JsonValue::from(2101))]),
        obj(vec![("year", JsonValue::from("2020"))]),
        obj(vec![("doc_uri", JsonValue::from("not-a-uri"))]),
        obj(vec![("page", JsonValue::from(0))]),
        obj(vec![("page", JsonValue::from(201))]),
        obj(vec![("limit", JsonValue::from(0))]),
        obj(vec![("limit", JsonValue::from(51))]),
    ];
    for case in &invalid_search_cases {
        assert!(
            matches!(
                offline_client.search_case_law_precedents(case),
                Err(DosLawError::Validation(_))
            ),
            "expected REST validation error for {case}"
        );
        assert!(
            matches!(
                offline_mcp.search_precedents(case),
                Err(DosLawError::Validation(_))
            ),
            "expected MCP validation error for {case}"
        );
    }

    for bad_slug in [
        "",
        "   ",
        "An-Le-01",
        "an--le-01",
        "-an-le",
        "an-le-",
        "../etc",
    ] {
        assert!(matches!(
            offline_client.get_case_law_precedent(bad_slug),
            Err(DosLawError::Validation(_))
        ));
        assert!(matches!(
            offline_mcp.get_precedent(bad_slug),
            Err(DosLawError::Validation(_))
        ));
    }

    // E2E REST: GET /case-law (with all filters + empty params) and GET /case-law/{slug}
    let (rest_base, rest_handle) = spawn_mock_server(3, |req| {
        let body = match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/law/case-law") => r#"{
                "items": [{"slug": "an-le-01-2016-al", "domain": "hinh-su", "status": "active", "year": 2016}],
                "total": 1,
                "page": 1,
                "limit": 10
            }"#
            .to_string(),
            ("GET", "/v1/law/case-law/an-le-01-2016-al") => r#"{
                "slug": "an-le-01-2016-al",
                "domain": "hinh-su",
                "status": "active",
                "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001"
            }"#
            .to_string(),
            _ => r#"{"ok":false}"#.to_string(),
        };
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            body,
            false,
        )
    });

    let rest_client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_case_law_rest")
            .with_base_url(format!("{rest_base}/v1/law"))
            .with_max_retries(0),
    )
    .expect("rest client");

    let filtered = rest_client
        .search_case_law_precedents(&obj(vec![
            ("q", JsonValue::from("hợp đồng")),
            ("domain", JsonValue::from("dan-su")),
            ("status", JsonValue::from("active")),
            ("year", JsonValue::from(2016)),
            ("doc_uri", JsonValue::from("vn/bl/2015/91-2015-qh13")),
            ("page", JsonValue::from(1)),
            ("limit", JsonValue::from(10)),
        ]))
        .expect("filtered search_case_law_precedents");
    assert_eq!(filtered.get_i64("total"), Some(1));

    let unfiltered = rest_client
        .search_case_law_precedents(&JsonValue::object())
        .expect("unfiltered search_case_law_precedents");
    assert_eq!(unfiltered.get_i64("total"), Some(1));

    let detail = rest_client
        .get_case_law_precedent("  an-le-01-2016-al  ")
        .expect("get_case_law_precedent");
    assert_eq!(detail.get_str("slug"), Some("an-le-01-2016-al"));
    assert!(detail
        .get_str("source_url")
        .is_some_and(|u| u.starts_with(ANLE_SOURCE_URL_PREFIX)));

    let rest_recorded = rest_handle.join().expect("rest server");
    assert_eq!(rest_recorded.len(), 3);
    assert_eq!(rest_recorded[0].method, "GET");
    assert_eq!(rest_recorded[0].path, "/v1/law/case-law");
    assert!(rest_recorded[0].query.contains("domain=dan-su"));
    assert!(rest_recorded[0].query.contains("status=active"));
    assert!(rest_recorded[0].query.contains("year=2016"));
    assert!(rest_recorded[0].query.contains("page=1"));
    assert!(rest_recorded[0].query.contains("limit=10"));
    assert_eq!(rest_recorded[1].path, "/v1/law/case-law");
    assert!(rest_recorded[1].query.is_empty());
    assert_eq!(rest_recorded[2].method, "GET");
    assert_eq!(rest_recorded[2].path, "/v1/law/case-law/an-le-01-2016-al");

    // E2E MCP: search_precedents + get_precedent
    let (mcp_base, mcp_handle) = spawn_mock_server(2, |req| {
        let parsed = JsonValue::parse(&req.body).expect("jsonrpc");
        let id = parsed.get_i64("id").unwrap_or(0);
        let tool_name = parsed
            .get("params")
            .and_then(|p| p.get_str("name"))
            .unwrap_or("");
        let arguments = parsed
            .get("params")
            .and_then(|p| p.get("arguments"))
            .cloned()
            .unwrap_or_else(JsonValue::object);
        let resp = obj(vec![
            ("jsonrpc", JsonValue::from("2.0")),
            ("id", JsonValue::from(id)),
            (
                "result",
                obj(vec![
                    ("content", JsonValue::Array(vec![])),
                    (
                        "structuredContent",
                        obj(vec![
                            ("ok", JsonValue::Bool(true)),
                            ("tool", JsonValue::from(tool_name)),
                            ("arguments", arguments),
                        ]),
                    ),
                ]),
            ),
        ]);
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            resp.to_json_string(),
            false,
        )
    });

    let mcp_client = DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new("dos_sk_case_law_mcp")
            .with_endpoint(format!("{mcp_base}/mcp/law"))
            .with_max_retries(0),
    )
    .expect("mcp client");

    let mcp_search = mcp_client
        .search_precedents(&obj(vec![
            ("q", JsonValue::from("thừa kế")),
            ("domain", JsonValue::from("dan-su")),
            ("limit", JsonValue::from(5)),
        ]))
        .expect("mcp search_precedents");
    let sc_search = mcp_search
        .get("structuredContent")
        .expect("structuredContent");
    assert_eq!(sc_search.get_str("tool"), Some("search_precedents"));
    assert_eq!(
        sc_search.get("arguments").and_then(|a| a.get_str("domain")),
        Some("dan-su")
    );

    let mcp_get = mcp_client
        .get_precedent("  an-le-01-2016-al  ")
        .expect("mcp get_precedent");
    let sc_get = mcp_get.get("structuredContent").expect("structuredContent");
    assert_eq!(sc_get.get_str("tool"), Some("get_precedent"));
    assert_eq!(
        sc_get.get("arguments").and_then(|a| a.get_str("slug")),
        Some("an-le-01-2016-al")
    );

    let mcp_recorded = mcp_handle.join().expect("mcp server");
    assert_eq!(mcp_recorded.len(), 2);
}
#[test]
fn templates_rest_and_mcp_e2e_validation_and_types() {
    assert!(is_valid_template_id("proc:1.000123-01"));
    assert!(is_valid_template_id("app:vn_tt_2021_80-app-1"));
    assert!(!is_valid_template_id("other:123"));
    assert_eq!(
        sanitize_official_gov_download_url("https://dichvucong.gov.vn/files/mau-01.docx")
            .as_deref(),
        Some("https://dichvucong.gov.vn/files/mau-01.docx")
    );
    assert_eq!(
        sanitize_official_gov_download_url("http://dichvucong.gov.vn/files/mau-01.docx"),
        None
    );

    let offline_client = DosLawClient::new("dos_sk_test_123456").expect("client");
    let offline_mcp = DosLawMcpClient::new("dos_sk_test_123456").expect("mcp client");

    let long_q = "a".repeat(201);
    let long_domain = "d".repeat(161);
    let invalid_list_cases = vec![
        obj(vec![("q", JsonValue::from(""))]),
        obj(vec![("q", JsonValue::from("   "))]),
        obj(vec![("q", JsonValue::from(long_q.as_str()))]),
        obj(vec![("q", JsonValue::from(123))]),
        obj(vec![("domain", JsonValue::from(""))]),
        obj(vec![("domain", JsonValue::from(long_domain.as_str()))]),
        obj(vec![(
            "source_type",
            JsonValue::from("procedure_attachment"),
        )]),
        obj(vec![("status", JsonValue::from("unknown"))]),
        obj(vec![("as_of_date", JsonValue::from("2026-02-30"))]),
        obj(vec![("as_of_date", JsonValue::from("not-a-date"))]),
        obj(vec![("page", JsonValue::from(0))]),
        obj(vec![("page", JsonValue::from(1001))]),
        obj(vec![("limit", JsonValue::from(0))]),
        obj(vec![("limit", JsonValue::from(101))]),
        obj(vec![("tenant_org_id", JsonValue::from("org_spoof"))]),
    ];
    for case in &invalid_list_cases {
        assert!(
            matches!(
                offline_client.list_templates(case),
                Err(DosLawError::Validation(_))
            ),
            "expected REST validation error for {case}"
        );
        assert!(
            matches!(
                offline_mcp.search_templates(case),
                Err(DosLawError::Validation(_))
            ),
            "expected MCP validation error for {case}"
        );
    }

    for bad_id in ["", "   ", "proc:", "PROC:123", "proc:.abc", "../proc:1"] {
        assert!(matches!(
            offline_client.get_template_by_id(bad_id, None),
            Err(DosLawError::Validation(_))
        ));
        assert!(matches!(
            offline_client.get_template(bad_id, None),
            Err(DosLawError::Validation(_))
        ));
        assert!(matches!(
            offline_mcp.get_template(bad_id, None),
            Err(DosLawError::Validation(_))
        ));
    }
    assert!(matches!(
        offline_client.get_template_by_id("proc:1.000123-01", Some("2026-13-01")),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        offline_mcp.get_template("proc:1.000123-01", Some("2026-13-01")),
        Err(DosLawError::Validation(_))
    ));

    // E2E REST: GET /templates (filtered + unfiltered) and GET /templates/{id} (%3A encoding)
    let (rest_base, rest_handle) = spawn_mock_server(4, |req| {
        let body = match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/law/templates") => r#"{
                "items": [{
                    "id": "proc:1.000123-01",
                    "title": "Tờ khai thuế GTGT (Mẫu 01/GTGT)",
                    "form_code": "01/GTGT",
                    "source_type": "procedure_attachment",
                    "domain": "tax",
                    "issuing_body": "Bộ Tài chính",
                    "legal_basis_doc_uri": "vn/tt/2021/80-2021-tt-btc",
                    "legal_basis_doc_number": "80/2021/TT-BTC",
                    "effectiveness_status": "valid",
                    "download_url": "https://dichvucong.gov.vn/files/01-gtgt.docx",
                    "file_type": "docx",
                    "reader_node_uri": "vn/tt/2021/80-2021-tt-btc/app-2",
                    "procedure_code": "1.000123",
                    "procedure_slug": "khai-thue-gtgt",
                    "procedure_name": "Khai thuế GTGT theo tháng/quý",
                    "updated_at": "2026-12-01T00:00:00Z"
                }],
                "pagination": {"page": 1, "limit": 10, "total_items": 1, "total_pages": 1},
                "as_of_date": "2026-12-20",
                "filters": {"q": "tờ khai", "domain": "tax", "source_type": "procedure", "status": "valid"},
                "counts_by_source": {"all": 2, "procedure": 1, "appendix": 1},
                "available_domains": ["tax", "enterprise"]
            }"#
            .to_string(),
            ("GET", "/v1/law/templates/proc%3A1.000123-01") => r#"{
                "id": "proc:1.000123-01",
                "title": "Tờ khai thuế GTGT (Mẫu 01/GTGT)",
                "form_code": "01/GTGT",
                "source_type": "procedure_attachment",
                "domain": "tax",
                "issuing_body": "Bộ Tài chính",
                "legal_basis_doc_uri": "vn/tt/2021/80-2021-tt-btc",
                "legal_basis_doc_number": "80/2021/TT-BTC",
                "effectiveness_status": "valid",
                "download_url": "https://dichvucong.gov.vn/files/01-gtgt.docx",
                "file_type": "docx",
                "reader_node_uri": "vn/tt/2021/80-2021-tt-btc/app-2",
                "procedure_code": "1.000123",
                "procedure_slug": "khai-thue-gtgt",
                "procedure_name": "Khai thuế GTGT theo tháng/quý",
                "updated_at": "2026-12-01T00:00:00Z",
                "as_of_date": "2026-12-20",
                "file_name": "01-gtgt.docx",
                "component_name": "Tờ khai thuế GTGT",
                "preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
                "legal_bases": [{
                    "doc_uri": "vn/tt/2021/80-2021-tt-btc",
                    "doc_number": "80/2021/TT-BTC",
                    "doc_title": "Thông tư 80/2021/TT-BTC",
                    "effectiveness_status": "valid"
                }],
                "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
            }"#
            .to_string(),
            _ => r#"{"ok":false}"#.to_string(),
        };
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            body,
            false,
        )
    });

    let rest_client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_templates_rest")
            .with_base_url(format!("{rest_base}/v1/law"))
            .with_max_retries(0),
    )
    .expect("rest client");

    let query = TemplatesListQuery {
        q: Some("tờ khai".to_string()),
        domain: Some("tax".to_string()),
        source_type: Some("procedure".to_string()),
        status: Some("valid".to_string()),
        as_of_date: Some("2026-12-20".to_string()),
        page: Some(1),
        limit: Some(10),
    };
    let filtered_json = rest_client
        .list_templates(&query.to_json_value())
        .expect("filtered list_templates");
    let parsed_list =
        TemplatesListResponse::from_json_value(&filtered_json).expect("TemplatesListResponse");
    assert_eq!(parsed_list.items.len(), 1);
    assert_eq!(parsed_list.items[0].id, "proc:1.000123-01");
    assert_eq!(parsed_list.pagination.total_items, 1);
    assert_eq!(
        parsed_list.counts_by_source.as_ref().map(|c| c.all),
        Some(2)
    );
    assert_eq!(parsed_list.available_domains, vec!["tax", "enterprise"]);

    let unfiltered = rest_client
        .list_templates(&JsonValue::object())
        .expect("unfiltered list_templates");
    assert_eq!(unfiltered.get_array("items").expect("items").len(), 1);

    let input = GetTemplateInput {
        id: "  proc:1.000123-01  ".to_string(),
        as_of_date: Some("2026-12-20".to_string()),
    };
    assert_eq!(
        input.to_json_value().get_str("as_of_date"),
        Some("2026-12-20")
    );
    let detail_json = rest_client
        .get_template_by_id(&input.id, input.as_of_date.as_deref())
        .expect("get_template_by_id");
    let detail = TemplateDetail::from_json_value(&detail_json).expect("TemplateDetail");
    assert_eq!(detail.id, "proc:1.000123-01");
    assert_eq!(detail.legal_bases.len(), 1);
    assert_eq!(
        detail
            .download_url
            .as_deref()
            .and_then(sanitize_official_gov_download_url)
            .as_deref(),
        Some("https://dichvucong.gov.vn/files/01-gtgt.docx")
    );

    let alias_json = rest_client
        .get_template("proc:1.000123-01", None)
        .expect("get_template alias");
    assert_eq!(alias_json.get_str("id"), Some("proc:1.000123-01"));

    let rest_recorded = rest_handle.join().expect("rest server");
    assert_eq!(rest_recorded.len(), 4);
    assert_eq!(rest_recorded[0].method, "GET");
    assert_eq!(rest_recorded[0].path, "/v1/law/templates");
    assert!(rest_recorded[0].query.contains("source_type=procedure"));
    assert!(rest_recorded[0].query.contains("status=valid"));
    assert!(rest_recorded[0].query.contains("as_of_date=2026-12-20"));
    assert!(rest_recorded[0].query.contains("page=1"));
    assert!(rest_recorded[0].query.contains("limit=10"));
    assert_eq!(rest_recorded[1].path, "/v1/law/templates");
    assert!(rest_recorded[1].query.is_empty());
    assert_eq!(
        rest_recorded[2].path,
        "/v1/law/templates/proc%3A1.000123-01"
    );
    assert_eq!(rest_recorded[2].query, "as_of_date=2026-12-20");
    assert_eq!(
        rest_recorded[3].path,
        "/v1/law/templates/proc%3A1.000123-01"
    );
    assert!(rest_recorded[3].query.is_empty());

    // E2E MCP: search_templates + get_template
    let (mcp_base, mcp_handle) = spawn_mock_server(2, |req| {
        let parsed = JsonValue::parse(&req.body).expect("jsonrpc");
        let id = parsed.get_i64("id").unwrap_or(0);
        let tool_name = parsed
            .get("params")
            .and_then(|p| p.get_str("name"))
            .unwrap_or("");
        let arguments = parsed
            .get("params")
            .and_then(|p| p.get("arguments"))
            .cloned()
            .unwrap_or_else(JsonValue::object);
        let resp = obj(vec![
            ("jsonrpc", JsonValue::from("2.0")),
            ("id", JsonValue::from(id)),
            (
                "result",
                obj(vec![
                    ("content", JsonValue::Array(vec![])),
                    (
                        "structuredContent",
                        obj(vec![
                            ("ok", JsonValue::Bool(true)),
                            ("tool", JsonValue::from(tool_name)),
                            ("arguments", arguments),
                        ]),
                    ),
                ]),
            ),
        ]);
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            resp.to_json_string(),
            false,
        )
    });

    let mcp_client = DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new("dos_sk_templates_mcp")
            .with_endpoint(format!("{mcp_base}/mcp/law"))
            .with_max_retries(0),
    )
    .expect("mcp client");

    let mcp_search = mcp_client
        .search_templates(&query.to_json_value())
        .expect("mcp search_templates");
    let sc_search = mcp_search
        .get("structuredContent")
        .expect("structuredContent");
    assert_eq!(sc_search.get_str("tool"), Some("search_templates"));
    assert_eq!(
        sc_search
            .get("arguments")
            .and_then(|a| a.get_str("source_type")),
        Some("procedure")
    );

    let mcp_get = mcp_client
        .get_template("  proc:1.000123-01  ", Some("2026-12-20"))
        .expect("mcp get_template");
    let sc_get = mcp_get.get("structuredContent").expect("structuredContent");
    assert_eq!(sc_get.get_str("tool"), Some("get_template"));
    assert_eq!(
        sc_get.get("arguments").and_then(|a| a.get_str("id")),
        Some("proc:1.000123-01")
    );
    assert_eq!(
        sc_get
            .get("arguments")
            .and_then(|a| a.get_str("as_of_date")),
        Some("2026-12-20")
    );

    let mcp_recorded = mcp_handle.join().expect("mcp server");
    assert_eq!(mcp_recorded.len(), 2);
}

fn spawn_binary_mock_server<F>(
    expected_requests: usize,
    handler: F,
) -> (String, thread::JoinHandle<Vec<RecordedHttp>>)
where
    F: Fn(&RecordedHttp) -> (u16, Vec<(&'static str, String)>, Vec<u8>) + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let base_url = format!("http://127.0.0.1:{}", addr.port());

    let handle = thread::spawn(move || {
        let mut recorded = Vec::new();
        for _ in 0..expected_requests {
            let (mut stream, _) = listener.accept().expect("accept");
            let req = read_http_request(&mut stream).expect("http request");
            let (status, resp_headers, resp_body) = handler(&req);
            recorded.push(req);

            let reason = match status {
                200 => "OK",
                404 => "Not Found",
                503 => "Service Unavailable",
                _ => "Status",
            };
            let mut wire = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n",
                resp_body.len()
            )
            .into_bytes();
            for (k, v) in resp_headers {
                wire.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
            }
            wire.extend_from_slice(b"\r\n");
            wire.extend_from_slice(&resp_body);
            stream.write_all(&wire).expect("write resp");
            stream.flush().expect("flush");
        }
        recorded
    });

    (base_url, handle)
}

#[test]
fn curated_contract_templates_and_docx_download() {
    let curated_id = "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han";
    let docx_path = format!("/v1/law/templates/{curated_id}/docx");
    assert!(is_valid_curated_template_id(curated_id));
    assert!(is_valid_template_id(curated_id));
    assert!(is_valid_docx_download_path(&docx_path));

    let fake_docx: Vec<u8> = vec![0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0xFF, 0x00, 0xFE, 0x80];
    let fake_docx_for_server = fake_docx.clone();
    let docx_attempt = Arc::new(AtomicUsize::new(0));
    let docx_attempt_server = Arc::clone(&docx_attempt);

    let (base, handle) = spawn_binary_mock_server(5, move |req| {
        if req.path == "/v1/law/templates" {
            let body = obj(vec![
                (
                    "items",
                    JsonValue::Array(vec![obj(vec![
                        ("id", JsonValue::from(curated_id)),
                        (
                            "title",
                            JsonValue::from("Hợp đồng lao động không xác định thời hạn"),
                        ),
                        ("source_type", JsonValue::from("curated_contract")),
                        ("effectiveness_status", JsonValue::from("valid")),
                        ("language", JsonValue::from("vi")),
                        ("category", JsonValue::from("lao-dong-nhan-su")),
                        ("summary", JsonValue::from("Mẫu HĐLĐ chuẩn theo BLLĐ 2019.")),
                        (
                            "placeholders",
                            JsonValue::Array(vec![
                                JsonValue::from("{{ten_nguoi_su_dung_lao_dong}}"),
                                JsonValue::from("{{muc_luong_co_ban}}"),
                            ]),
                        ),
                        (
                            "sections",
                            JsonValue::Array(vec![obj(vec![
                                ("heading", JsonValue::from("Điều 1. Công việc và địa điểm")),
                                ("body", JsonValue::from("Nội dung công việc...")),
                            ])]),
                        ),
                        (
                            "curated_legal_bases",
                            JsonValue::Array(vec![obj(vec![
                                ("doc_uri", JsonValue::from("vn/bl/2019/45-2019-qh14")),
                                ("doc_number", JsonValue::from("45/2019/QH14")),
                                ("title", JsonValue::from("Bộ luật Lao động 2019")),
                                ("articles", JsonValue::from("Điều 13, Điều 20, Điều 21")),
                            ])]),
                        ),
                        (
                            "compliance_notes",
                            JsonValue::Array(vec![JsonValue::from(
                                "Kiểm tra mức lương tối thiểu vùng hiện hành.",
                            )]),
                        ),
                        ("docx_download_path", JsonValue::from(docx_path.as_str())),
                    ])]),
                ),
                (
                    "pagination",
                    obj(vec![
                        ("page", JsonValue::from(1)),
                        ("limit", JsonValue::from(10)),
                        ("total_items", JsonValue::from(1)),
                        ("total_pages", JsonValue::from(1)),
                    ]),
                ),
                (
                    "filters",
                    obj(vec![
                        ("source_type", JsonValue::from("curated_contract")),
                        ("status", JsonValue::from("valid")),
                    ]),
                ),
                (
                    "counts_by_source",
                    obj(vec![
                        ("all", JsonValue::from(12)),
                        ("procedure", JsonValue::from(5)),
                        ("appendix", JsonValue::from(2)),
                        ("curated_contract", JsonValue::from(5)),
                    ]),
                ),
                (
                    "available_domains",
                    JsonValue::Array(vec![JsonValue::from("labor")]),
                ),
            ]);
            return (
                200,
                vec![("Content-Type", "application/json".to_string())],
                body.to_json_string().into_bytes(),
            );
        }
        if req.path == "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han" {
            let body = obj(vec![
                ("id", JsonValue::from(curated_id)),
                (
                    "title",
                    JsonValue::from("Hợp đồng lao động không xác định thời hạn"),
                ),
                ("source_type", JsonValue::from("curated_contract")),
                ("effectiveness_status", JsonValue::from("valid")),
                ("language", JsonValue::from("vi")),
                ("category", JsonValue::from("lao-dong-nhan-su")),
                ("summary", JsonValue::from("Mẫu HĐLĐ chuẩn.")),
                (
                    "placeholders",
                    JsonValue::Array(vec![JsonValue::from("{{ten_nguoi_lao_dong}}")]),
                ),
                (
                    "sections",
                    JsonValue::Array(vec![obj(vec![
                        ("heading", JsonValue::from("Điều 1")),
                        ("body", JsonValue::from("Công việc")),
                    ])]),
                ),
                (
                    "curated_legal_bases",
                    JsonValue::Array(vec![obj(vec![
                        ("doc_number", JsonValue::from("45/2019/QH14")),
                        ("title", JsonValue::from("Bộ luật Lao động 2019")),
                    ])]),
                ),
                (
                    "compliance_notes",
                    JsonValue::Array(vec![JsonValue::from("Ký bằng 02 bản có giá trị như nhau.")]),
                ),
                ("docx_download_path", JsonValue::from(docx_path.as_str())),
            ]);
            return (
                200,
                vec![("Content-Type", "application/json".to_string())],
                body.to_json_string().into_bytes(),
            );
        }
        if req.path == "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
        {
            let n = docx_attempt_server.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                return (
                    503,
                    vec![
                        ("Content-Type", "application/json".to_string()),
                        ("Retry-After", "0".to_string()),
                    ],
                    br#"{"error":{"code":"RATE_LIMITED","message":"try again"}}"#.to_vec(),
                );
            }
            return (
                200,
                vec![
                    (
                        "Content-Type",
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                            .to_string(),
                    ),
                    (
                        "Content-Disposition",
                        "attachment; filename=\"hop-dong-lao-dong.docx\"; filename*=UTF-8''hop-dong-lao-dong-utf8.docx"
                            .to_string(),
                    ),
                    ("X-Request-Id", "req-docx-42".to_string()),
                ],
                fake_docx_for_server.clone(),
            );
        }
        // 404 for unknown curated template
        (
            404,
            vec![
                ("Content-Type", "application/json".to_string()),
                ("X-Request-Id", "req-docx-404".to_string()),
            ],
            br#"{"error":{"code":"NOT_FOUND","message":"Template not found"}}"#.to_vec(),
        )
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_curated_test")
            .with_base_url(format!("{base}/v1/law"))
            .with_max_retries(1)
            .with_retry_delays(Duration::from_millis(1), Duration::from_millis(10)),
    )
    .expect("client");

    // 1. Validation rejects non-curated IDs for download_template_docx
    assert!(matches!(
        client.download_template_docx("proc:1.000123-01"),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.download_template_docx("curated:BAD_ID"),
        Err(DosLawError::Validation(_))
    ));

    // 2. list_templates with source_type=curated_contract
    let list_json = client
        .list_templates(
            &TemplatesListQuery {
                source_type: Some("curated_contract".to_string()),
                ..Default::default()
            }
            .to_json_value(),
        )
        .expect("list_templates curated");
    let parsed_list =
        TemplatesListResponse::from_json_value(&list_json).expect("TemplatesListResponse");
    assert_eq!(
        parsed_list
            .counts_by_source
            .as_ref()
            .map(|c| c.curated_contract),
        Some(5)
    );
    let item = &parsed_list.items[0];
    assert_eq!(item.source_type, "curated_contract");
    assert_eq!(item.language.as_deref(), Some("vi"));
    assert_eq!(item.category.as_deref(), Some("lao-dong-nhan-su"));
    assert_eq!(item.placeholders.len(), 2);
    assert_eq!(item.sections.len(), 1);
    assert_eq!(item.curated_legal_bases.len(), 1);
    assert_eq!(item.compliance_notes.len(), 1);
    assert!(item
        .docx_download_path
        .as_deref()
        .is_some_and(is_valid_docx_download_path));

    // 3. get_template_by_id with curated:<slug>
    let detail_json = client
        .get_template_by_id(curated_id, None)
        .expect("get_template_by_id curated");
    let detail = TemplateDetail::from_json_value(&detail_json).expect("TemplateDetail");
    assert_eq!(detail.id, curated_id);
    assert_eq!(detail.language.as_deref(), Some("vi"));
    assert_eq!(detail.category.as_deref(), Some("lao-dong-nhan-su"));
    assert_eq!(detail.placeholders, vec!["{{ten_nguoi_lao_dong}}"]);
    assert_eq!(detail.sections[0].heading, "Điều 1");
    assert_eq!(detail.sections[0].body, "Công việc");
    assert_eq!(
        detail.curated_legal_bases[0].doc_number.as_deref(),
        Some("45/2019/QH14")
    );
    assert_eq!(detail.compliance_notes.len(), 1);

    // 4. download_template_docx retries 503 and returns raw binary bytes + metadata
    let docx = client
        .download_template_docx(&format!("  {curated_id}  "))
        .expect("download_template_docx");
    assert_eq!(docx.data, fake_docx);
    assert_eq!(
        docx.content_type,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert_eq!(
        docx.filename.as_deref(),
        Some("hop-dong-lao-dong-utf8.docx")
    );
    assert_eq!(docx.request_id.as_deref(), Some("req-docx-42"));

    // 5. 404 JSON error on missing curated template
    let err = client
        .download_template_docx("curated:missing-template")
        .expect_err("expected 404");
    match err {
        DosLawError::Api(api_err) => {
            assert_eq!(api_err.status_code, 404);
            assert_eq!(api_err.code.as_deref(), Some("NOT_FOUND"));
            assert_eq!(api_err.request_id.as_deref(), Some("req-docx-404"));
        }
        other => panic!("expected Api error, got {other:?}"),
    }

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 5);
    assert_eq!(
        recorded[2].path,
        "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
    );
    assert_eq!(
        recorded[3].path,
        "/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
    );
}

#[test]
fn browse_catalog_q_validation_trimming_and_degraded_flag() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_srv = Arc::clone(&call_count);

    let (base, handle) = spawn_mock_server(4, move |_req| {
        let idx = call_count_srv.fetch_add(1, Ordering::SeqCst);
        let body = if idx == 0 {
            r#"{"items":[{"doc_uri":"vn/nd/2020/123-nd-cp","doc_number":"123/2020/NĐ-CP"}],"pagination":{"page":1,"limit":20,"total_items":1,"total_pages":1},"facets":{"total_documents":1,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":true}"#
        } else {
            r#"{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":false}"#
        };
        (
            200,
            vec![("Content-Type", "application/json".to_string())],
            body.to_string(),
            false,
        )
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_test_key_123456")
            .with_base_url(format!("{base}/v1/law"))
            .with_max_retries(0),
    )
    .expect("client");

    // 1. Trimmed q forwarded and degraded: true preserved in response.
    let res = client
        .browse_catalog(&obj(vec![
            ("domain", JsonValue::from("tax")),
            ("q", JsonValue::from("  Nghị định 123  ")),
        ]))
        .expect("browse_catalog with trimmed q");
    assert_eq!(res.get_bool("degraded"), Some(true));
    assert_eq!(res.get_array("items").map(|a| a.len()), Some(1));

    // 2. Whitespace-only q cleanly omitted (no error).
    let res_ws = client
        .browse_catalog(&obj(vec![
            ("domain", JsonValue::from("tax")),
            ("q", JsonValue::from("   \t\n  ")),
        ]))
        .expect("browse_catalog with whitespace q");
    assert_eq!(res_ws.get_bool("degraded"), Some(false));

    // 3. Null q cleanly omitted (no error).
    client
        .browse_catalog(&obj(vec![
            ("domain", JsonValue::from("tax")),
            ("q", JsonValue::Null),
        ]))
        .expect("browse_catalog with null q");

    // 4. Exactly 160 Unicode scalar values (multi-byte Vietnamese char 'đ') with surrounding spaces passes.
    let exact_160 = "đ".repeat(CATALOG_QUERY_MAX_LENGTH);
    let padded_160 = format!("  {exact_160}  ");
    assert_eq!(exact_160.chars().count(), 160);
    assert_eq!(exact_160.len(), 320); // multi-byte UTF-8
    client
        .browse_catalog(&obj(vec![("q", JsonValue::from(padded_160))]))
        .expect("browse_catalog with 160-char Unicode q");

    // 5. 161 Unicode scalar values rejected client-side before sending HTTP request.
    let over_ascii = "a".repeat(CATALOG_QUERY_MAX_LENGTH + 1);
    let err_ascii = client
        .browse_catalog(&obj(vec![("q", JsonValue::from(over_ascii))]))
        .expect_err("expected 161 ASCII chars to fail");
    assert!(
        matches!(err_ascii, DosLawError::Validation(ref m) if m.contains("160")),
        "unexpected error: {err_ascii:?}"
    );

    let over_unicode = "đ".repeat(CATALOG_QUERY_MAX_LENGTH + 1);
    let err_unicode = client
        .browse_catalog(&obj(vec![("q", JsonValue::from(over_unicode))]))
        .expect_err("expected 161 Unicode chars to fail");
    assert!(
        matches!(err_unicode, DosLawError::Validation(ref m) if m.contains("160")),
        "unexpected error: {err_unicode:?}"
    );

    // 6. Non-string q values rejected client-side before sending HTTP request.
    for bad_q in [
        JsonValue::from(123),
        JsonValue::Bool(true),
        JsonValue::Array(vec![JsonValue::from("tax")]),
        obj(vec![("nested", JsonValue::from("x"))]),
    ] {
        let err = client
            .browse_catalog(&obj(vec![("q", bad_q.clone())]))
            .expect_err("expected non-string q to fail");
        assert!(
            matches!(err, DosLawError::Validation(ref m) if m.contains("q must be a string")),
            "unexpected error for {bad_q:?}: {err:?}"
        );
    }

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 4);
    assert_eq!(call_count.load(Ordering::SeqCst), 4);

    // Request 0: trimmed q present
    assert_eq!(
        recorded[0].query,
        "domain=tax&q=Ngh%E1%BB%8B%20%C4%91%E1%BB%8Bnh%20123"
    );
    // Request 1: whitespace-only q omitted
    assert_eq!(recorded[1].query, "domain=tax");
    // Request 2: null q omitted
    assert_eq!(recorded[2].query, "domain=tax");
    // Request 3: 160-char trimmed Unicode q present
    assert_eq!(recorded[3].query, format!("q={}", "%C4%91".repeat(160)));
}

#[test]
fn hs_tariff_constants_and_helpers_match_contract() {
    assert_eq!(HS_TARIFF_REGIMES.len(), 21);
    assert_eq!(HS_FTA_REGIMES.len(), 16);
    assert_eq!(HS_CODE_LEVELS, [2, 4, 6, 8]);
    assert_eq!(HS_TARIFF_CURRENCIES, ["VND", "USD"]);
    assert_eq!(HS_MCP_TOOL_NAMES, ["search_hs_codes", "get_hs_tariff"]);
    // CANONICAL_MCP_TOOLS stays 18 until Stage B atomic flip.
    assert_eq!(CANONICAL_MCP_TOOLS.len(), 22);

    // Every FTA regime is in HS_TARIFF_REGIMES, and the 5 non-FTA regimes are excluded.
    for regime in HS_TARIFF_REGIMES {
        let is_non_fta = matches!(regime, "MFN" | "NORMAL" | "EXPORT" | "VAT" | "SCT");
        assert_eq!(is_hs_fta_regime(regime), !is_non_fta, "regime={regime}");
    }
    for fta in HS_FTA_REGIMES {
        assert!(HS_TARIFF_REGIMES.contains(&fta));
    }

    assert_eq!(normalize_hs_code_input(" 8471.30.20 ").unwrap(), "84713020");
    assert_eq!(normalize_hs_code_input("84 71").unwrap(), "8471");
    assert!(is_valid_hs_code("84"));
    assert!(is_valid_hs_code("8471.30"));
    assert!(!is_valid_hs_code("../8471"));
    assert!(!is_valid_hs_code("８４７１"));
    assert!(!is_valid_hs_code("8471\n30"));

    assert!(is_valid_hs_chapter("01"));
    assert!(is_valid_hs_chapter("84"));
    assert!(!is_valid_hs_chapter("8"));
    assert!(!is_valid_hs_chapter("847"));
    assert!(!is_valid_hs_chapter("８４"));

    assert!(is_safe_hs_source_url(
        "https://customs.gov.vn/bieu-thue/2026"
    ));
    assert!(!is_safe_hs_source_url("http://customs.gov.vn/bieu-thue"));
    assert!(!is_safe_hs_source_url("javascript:alert(1)"));
    assert!(!is_safe_hs_source_url(
        "https://user:pass@customs.gov.vn/bieu-thue"
    ));
}

#[test]
fn hs_tariff_rest_endpoints_loopback_and_validation() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let counter = call_count.clone();

    let (base_url, handle) = spawn_mock_server(5, move |req| {
        let n = counter.fetch_add(1, Ordering::SeqCst);
        // Simulate transient 503 on first POST /hs-codes/calculate to verify read-only retry.
        if n == 3 {
            return (
                503,
                vec![("Retry-After", "0".to_string())],
                r#"{"error":{"code":"RATE_LIMITED","message":"retry"}}"#.to_string(),
                false,
            );
        }
        let body = match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/law/hs-codes") => {
                r#"{"items":[{"hs_code":"84713020","chapter":"84","level":8}],"total":1}"#
            }
            ("GET", "/v1/law/hs-codes/84713020") => {
                r#"{"hs_code":"84713020","regime":"EVFTA","mfn_rate_pct":0.0}"#
            }
            ("POST", "/v1/law/hs-codes/calculate") => {
                r#"{"hs_code":"84713020","total_tax_vnd":25000000.0}"#
            }
            _ => r#"{"error":{"code":"NOT_FOUND","message":"unexpected route"}}"#,
        };
        (200, vec![], body.to_string(), false)
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_hs_test")
            .with_base_url(format!("{base_url}/v1/law"))
            .with_max_retries(1)
            .with_retry_delays(Duration::from_millis(1), Duration::from_millis(10)),
    )
    .expect("client");

    // 1. GET /hs-codes via typed HsCodeSearchQuery
    let search_q = HsCodeSearchQuery {
        q: Some("  máy tính xách tay  ".to_string()),
        chapter: Some("84".to_string()),
        level: Some(8),
        regime: Some("EVFTA".to_string()),
        as_of: Some("2026-12-20".to_string()),
        page: Some(1),
        limit: Some(10),
    };
    let res_search = client
        .search_hs_codes(&search_q.to_json_value())
        .expect("search_hs_codes");
    assert_eq!(res_search.get_i64("total"), Some(1));

    // 2. GET /hs-codes/{code} with dotted code normalized in URL path
    let detail_opts = HsCodeDetailOptions {
        regime: Some("EVFTA".to_string()),
        as_of: Some("2026-12-20".to_string()),
    };
    let res_detail = client
        .get_hs_code_detail(" 8471.30.20 ", Some(&detail_opts))
        .expect("get_hs_code_detail");
    assert_eq!(res_detail.get_str("hs_code"), Some("84713020"));

    // 3. POST /hs-codes/calculate with VND defaults
    let calc_vnd = HsTariffCalculateRequest::new("8471.30.20", 100_000_000.0);
    let res_vnd = client
        .calculate_hs_tariff(&calc_vnd.to_json_value())
        .expect("calculate_hs_tariff VND");
    assert_eq!(res_vnd.get_str("hs_code"), Some("84713020"));

    // 4. POST /hs-codes/calculate with USD + exchange_rate_vnd (triggers 503 then retry succeeds)
    let mut calc_usd = HsTariffCalculateRequest::new("8471 30 20", 10_000.0);
    calc_usd.currency = Some("USD".to_string());
    calc_usd.exchange_rate_vnd = Some(25_000.0);
    calc_usd.regime = Some("CPTPP".to_string());
    calc_usd.vat_rate_pct = Some(10.0);
    calc_usd.sct_rate_pct = Some(0.0);
    calc_usd.as_of = Some("2026-12-20".to_string());
    let res_usd = client
        .calculate_hs_tariff(&calc_usd.to_json_value())
        .expect("calculate_hs_tariff USD");
    assert_eq!(res_usd.get_str("hs_code"), Some("84713020"));

    // Client-side validation errors MUST fail without hitting the server.
    for bad_search in [
        obj(vec![("q", JsonValue::from("   "))]),
        obj(vec![("q", JsonValue::from("a".repeat(201)))]),
        obj(vec![("chapter", JsonValue::from("847"))]),
        obj(vec![("chapter", JsonValue::from("８４"))]),
        obj(vec![("level", JsonValue::from(3))]),
        obj(vec![("regime", JsonValue::from("INVALID"))]),
        obj(vec![("as_of", JsonValue::from("2026-02-30"))]),
        obj(vec![("page", JsonValue::from(0))]),
        obj(vec![("page", JsonValue::from(201))]),
        obj(vec![("limit", JsonValue::from(0))]),
        obj(vec![("limit", JsonValue::from(51))]),
        obj(vec![("tenant_org_id", JsonValue::from("org-1"))]),
    ] {
        let err = client
            .search_hs_codes(&bad_search)
            .expect_err("expected search validation error");
        assert!(
            matches!(err, DosLawError::Validation(_)),
            "unexpected error for {bad_search:?}: {err:?}"
        );
    }

    assert!(matches!(
        client.get_hs_code_detail("../8471", None),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.get_hs_code_detail(
            "8471",
            Some(&HsCodeDetailOptions {
                regime: Some("BAD".to_string()),
                as_of: None,
            })
        ),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.get_hs_code_detail(
            "8471",
            Some(&HsCodeDetailOptions {
                regime: None,
                as_of: Some("2026-13-01".to_string()),
            })
        ),
        Err(DosLawError::Validation(_))
    ));

    for bad_calc in [
        obj(vec![
            ("hs_code", JsonValue::from("847")),
            ("cif_value", JsonValue::from(1000.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(0.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(-5.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1e15 + 1e10)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::Number(f64::NAN)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::Number(f64::INFINITY)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("currency", JsonValue::from("EUR")),
        ]),
        // USD requires exchange_rate_vnd
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("currency", JsonValue::from("USD")),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("currency", JsonValue::from("USD")),
            ("exchange_rate_vnd", JsonValue::from(0.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("currency", JsonValue::from("USD")),
            ("exchange_rate_vnd", JsonValue::from(1e9 + 1.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("regime", JsonValue::from("UNKNOWN")),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("vat_rate_pct", JsonValue::from(-1.0)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("vat_rate_pct", JsonValue::from(100.1)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("sct_rate_pct", JsonValue::from(-0.1)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("sct_rate_pct", JsonValue::from(500.1)),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("as_of", JsonValue::from("2026-02-29")),
        ]),
        obj(vec![
            ("hs_code", JsonValue::from("8471")),
            ("cif_value", JsonValue::from(1000.0)),
            ("tenant_org_id", JsonValue::from("org-1")),
        ]),
    ] {
        let err = client
            .calculate_hs_tariff(&bad_calc)
            .expect_err("expected calculate validation error");
        assert!(
            matches!(err, DosLawError::Validation(_)),
            "unexpected error for {bad_calc:?}: {err:?}"
        );
    }

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 5);
    assert_eq!(call_count.load(Ordering::SeqCst), 5);

    assert_eq!(recorded[0].method, "GET");
    assert_eq!(recorded[0].path, "/v1/law/hs-codes");
    assert!(recorded[0].query.contains("chapter=84"));
    assert!(recorded[0].query.contains("level=8"));
    assert!(recorded[0].query.contains("regime=EVFTA"));
    assert!(recorded[0].query.contains("as_of=2026-12-20"));

    assert_eq!(recorded[1].method, "GET");
    assert_eq!(recorded[1].path, "/v1/law/hs-codes/84713020");
    assert_eq!(recorded[1].query, "regime=EVFTA&as_of=2026-12-20");

    let body_vnd = JsonValue::parse(&recorded[2].body).expect("vnd body json");
    assert_eq!(body_vnd.get_str("hs_code"), Some("84713020"));
    assert_eq!(body_vnd.get_str("currency"), Some("VND"));
    assert_eq!(body_vnd.get_str("regime"), Some("MFN"));

    let body_usd = JsonValue::parse(&recorded[4].body).expect("usd body json");
    assert_eq!(body_usd.get_str("hs_code"), Some("84713020"));
    assert_eq!(body_usd.get_str("currency"), Some("USD"));
    assert_eq!(body_usd.get_str("regime"), Some("CPTPP"));
    assert_eq!(
        body_usd
            .get("exchange_rate_vnd")
            .and_then(JsonValue::as_f64),
        Some(25_000.0)
    );
}

#[test]
fn hs_tariff_mcp_tools_loopback_and_validation() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let counter = call_count.clone();

    let (base_url, handle) = spawn_mock_server(3, move |req| {
        let n = counter.fetch_add(1, Ordering::SeqCst);
        if n == 1 {
            // Simulate 503 on first get_hs_tariff call to prove read-only retryability.
            return (
                503,
                vec![("Retry-After", "0".to_string())],
                r#"{"error":{"code":-32000,"message":"temporary"}}"#.to_string(),
                false,
            );
        }
        let parsed = JsonValue::parse(&req.body).expect("rpc json");
        let tool_name = parsed
            .get("params")
            .and_then(|p| p.get_str("name"))
            .unwrap_or("unknown");
        let resp = format!(
            r#"{{"jsonrpc":"2.0","id":1,"result":{{"isError":false,"structuredContent":{{"ok":true,"tool":"{tool_name}"}}}}}}"#
        );
        (
            200,
            vec![("Mcp-Session-Id", "sess-hs-1".to_string())],
            resp,
            false,
        )
    });

    let mcp = DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new("dos_sk_hs_mcp")
            .with_endpoint(format!("{base_url}/mcp"))
            .with_max_retries(1)
            .with_retry_delays(Duration::from_millis(1), Duration::from_millis(10)),
    )
    .expect("mcp client");

    let res_search = mcp
        .search_hs_codes(
            &HsCodeSearchQuery {
                q: Some("máy tính".to_string()),
                chapter: Some("84".to_string()),
                level: Some(8),
                regime: Some("EVFTA".to_string()),
                as_of: Some("2026-12-20".to_string()),
                page: Some(1),
                limit: Some(5),
            }
            .to_json_value(),
        )
        .expect("mcp search_hs_codes");
    assert_eq!(
        res_search
            .get("structuredContent")
            .and_then(|s| s.get_str("tool")),
        Some("search_hs_codes")
    );

    let mut tariff_in = GetHsTariffInput::new("8471.30.20");
    tariff_in.regime = Some("EVFTA".to_string());
    tariff_in.as_of = Some("2026-12-20".to_string());
    tariff_in.cif_value = Some(5000.0);
    tariff_in.currency = Some("USD".to_string());
    tariff_in.exchange_rate_vnd = Some(25_000.0);
    let res_tariff = mcp
        .get_hs_tariff(&tariff_in.to_json_value())
        .expect("mcp get_hs_tariff");
    assert_eq!(
        res_tariff
            .get("structuredContent")
            .and_then(|s| s.get_str("tool")),
        Some("get_hs_tariff")
    );

    // Validation errors fail client-side before sending any HTTP request.
    assert!(matches!(
        mcp.search_hs_codes(&obj(vec![("level", JsonValue::from(5))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.get_hs_tariff(&obj(vec![("hs_code", JsonValue::from("invalid"))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.get_hs_tariff(&obj(vec![
            ("hs_code", JsonValue::from("84713020")),
            ("currency", JsonValue::from("USD")),
        ])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.get_hs_tariff(&obj(vec![
            ("hs_code", JsonValue::from("84713020")),
            ("tenant_org_id", JsonValue::from("org-1")),
        ])),
        Err(DosLawError::Validation(_))
    ));

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 3);
    assert_eq!(call_count.load(Ordering::SeqCst), 3);

    let rpc_tariff = JsonValue::parse(&recorded[2].body).expect("rpc tariff json");
    let args = rpc_tariff
        .get("params")
        .and_then(|p| p.get("arguments"))
        .expect("arguments");
    assert_eq!(args.get_str("hs_code"), Some("84713020"));
    assert_eq!(args.get_str("regime"), Some("EVFTA"));
    assert_eq!(args.get_str("currency"), Some("USD"));
}

#[test]
fn procedure_constants_and_validators() {
    assert_eq!(PROCEDURE_LEVELS, ["ministry", "province", "ward"]);
    assert_eq!(
        PROCEDURE_DRIFT_SEVERITIES,
        [
            "expired",
            "partially_repealed",
            "amended",
            "not_yet_effective"
        ]
    );
    assert_eq!(DVCQG_SOURCE_URL_PREFIX, "https://dichvucong.gov.vn/");
    assert_eq!(
        PROCEDURE_MCP_TOOL_NAMES,
        ["search_procedures", "get_procedure"]
    );
    // Keep CANONICAL_MCP_TOOLS at 20 until Stage B (#477) flips the manifest.
    assert_eq!(CANONICAL_MCP_TOOLS.len(), 22);

    assert!(is_valid_procedure_code_or_slug("1.002044"));
    assert!(is_valid_procedure_code_or_slug("2.002043.H26"));
    assert!(is_valid_procedure_code_or_slug(
        "2-002043-dang-ky-thanh-lap-cong-ty-co-phan"
    ));
    assert!(!is_valid_procedure_code_or_slug(""));
    assert!(!is_valid_procedure_code_or_slug("1..002044"));
    assert!(!is_valid_procedure_code_or_slug("../1.002044"));
    assert!(!is_valid_procedure_code_or_slug("-1.002044"));

    assert!(is_valid_dvcqg_source_url(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"
    ));
    assert!(!is_valid_dvcqg_source_url("https://dichvucong.gov.vn"));
    assert!(!is_valid_dvcqg_source_url(
        "http://dichvucong.gov.vn/p/home"
    ));
    assert!(!is_valid_dvcqg_source_url(
        "https://dichvucong.gov.vn.evil.com/p/home"
    ));

    let input = GetProcedureInput {
        code_or_slug: "1.002044".to_string(),
        as_of_date: Some("2026-12-20".to_string()),
    };
    let val = input.to_json_value();
    assert_eq!(val.get_str("code_or_slug"), Some("1.002044"));
    assert_eq!(val.get_str("as_of_date"), Some("2026-12-20"));
}

#[test]
fn rest_procedures_search_detail_typed_parsing_and_validation() {
    let search_body = r#"{
        "items": [
            {
                "id": "11111111-1111-4111-8111-111111111111",
                "dvcqg_id": "1002044",
                "procedure_code": "1.002044",
                "slug": "1-002044-dang-ky-thanh-lap-cong-ty-co-phan",
                "name": "Đăng ký thành lập công ty cổ phần",
                "formality_type": "DVC_TT",
                "state": "PUBLISHED",
                "decision_number": "123/QĐ-BTC",
                "decision_date": "2025-05-01",
                "publication_date": "2025-05-05",
                "promulgating_agency_code": "G12",
                "promulgating_agency_name": "Bộ Tài chính",
                "executing_agencies": "Sở Tài chính",
                "is_ministry": false,
                "is_province": true,
                "is_ward": false,
                "is_other_agency": false,
                "is_full_process": true,
                "is_non_territorial": false,
                "is_offline_only": false,
                "categories": ["Doanh nghiệp"],
                "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
                "source_updated_at": "2026-12-01T00:00:00Z",
                "legal_basis_count": 2,
                "linked_legal_basis_count": 2,
                "has_drift_alert": true
            }
        ],
        "pagination": {
            "page": 1,
            "page_size": 10,
            "total_items": 1,
            "total_pages": 1
        },
        "filters": {
            "q": "công ty cổ phần",
            "level": "province",
            "agency_code": "G12",
            "category": "Doanh nghiệp",
            "full_process": true
        }
    }"#;

    let detail_body = r#"{
        "id": "11111111-1111-4111-8111-111111111111",
        "dvcqg_id": "1002044",
        "procedure_code": "1.002044",
        "slug": "1-002044-dang-ky-thanh-lap-cong-ty-co-phan",
        "name": "Đăng ký thành lập công ty cổ phần",
        "formality_type": "DVC_TT",
        "state": "PUBLISHED",
        "decision_number": "123/QĐ-BTC",
        "decision_date": "2025-05-01",
        "publication_date": "2025-05-05",
        "promulgating_agency_code": "G12",
        "promulgating_agency_name": "Bộ Tài chính",
        "executing_agencies": "Sở Tài chính",
        "is_ministry": false,
        "is_province": true,
        "is_ward": false,
        "is_other_agency": false,
        "is_full_process": true,
        "is_non_territorial": false,
        "is_offline_only": false,
        "categories": ["Doanh nghiệp"],
        "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
        "source_updated_at": "2026-12-01T00:00:00Z",
        "legal_basis_count": 1,
        "linked_legal_basis_count": 1,
        "has_drift_alert": true,
        "executing_agencies_details": [{"id": "a1", "code": "STC", "name": "Sở Tài chính"}],
        "categories_details": [{"id": null, "code": "DN", "name": "Doanh nghiệp"}],
        "subject_types": [{"name": "Tổ chức"}],
        "results": [{"name": "Giấy chứng nhận đăng ký doanh nghiệp"}],
        "execution_methods": [
            {
                "submission_method": "ONLINE",
                "processing_time": 3,
                "processing_time_unit": "WORKING_DAY",
                "description": "Nộp hồ sơ trực tuyến",
                "fees": [
                    {
                        "type": "FEE",
                        "value": 50000,
                        "currency_name": "VNĐ",
                        "description": "Lệ phí đăng ký doanh nghiệp"
                    }
                ]
            }
        ],
        "execution_steps": [
            {"step_order": 1, "name": "Nộp hồ sơ", "description": "Nộp hồ sơ qua Cổng DVCQG"}
        ],
        "execution_cases": [
            {
                "name": "Trường hợp thông thường",
                "profile_components": [
                    {
                        "profile_component_id": "pc-1",
                        "code": "GDN",
                        "name": "Giấy đề nghị đăng ký doanh nghiệp",
                        "original_qty": 1,
                        "copy_qty": 0,
                        "required": true,
                        "attachments": [{"id": "att-ref-1", "file_name": "phu-luc-I-4.docx"}]
                    }
                ]
            }
        ],
        "requirements_and_conditions": "Không thuộc trường hợp bị cấm thành lập doanh nghiệp",
        "legal_bases": [
            {
                "id": "22222222-2222-4222-8222-222222222222",
                "raw_code": "59/2020/QH14",
                "doc_number": "59/2020/QH14",
                "title": "Luật Doanh nghiệp",
                "ordinal": 1,
                "doc_uri": "vn/luat/2020/59-2020-qh14",
                "linked_doc_title": "Luật Doanh nghiệp 2020",
                "effectiveness_status": "amended",
                "is_partially_repealed": false,
                "drift_alert": true,
                "drift_severity": "amended",
                "drift_message": "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung."
            }
        ],
        "attachments": [
            {
                "id": "33333333-3333-4333-8333-333333333333",
                "dvcqg_file_id": "f-999",
                "file_name": "phu-luc-I-4.docx",
                "component_name": "Giấy đề nghị đăng ký doanh nghiệp",
                "case_name": "Trường hợp thông thường",
                "storage_uri": "https://dichvucong.gov.vn/files/phu-luc-I-4.docx",
                "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "byte_size": 24576,
                "ordinal": 1
            }
        ],
        "as_of_date": "2026-12-20",
        "content_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    }"#;

    let search_body_s = search_body.to_string();
    let detail_body_s = detail_body.to_string();
    let (base_url, handle) = spawn_mock_server(3, move |req| {
        if req.path == "/v1/law/procedures" {
            (200, vec![], search_body_s.clone(), false)
        } else {
            (200, vec![], detail_body_s.clone(), false)
        }
    });

    let client = DosLawClient::with_config(
        DosLawClientConfig::new("dos_sk_proc_rest")
            .with_base_url(format!("{base_url}/v1/law"))
            .with_max_retries(0),
    )
    .expect("client");

    let q = ProcedureSearchQuery {
        q: Some("  công ty cổ phần  ".to_string()),
        level: Some("province".to_string()),
        agency_code: Some("G12".to_string()),
        category: Some("Doanh nghiệp".to_string()),
        full_process: Some(true),
        page: Some(1),
        page_size: Some(10),
    };
    let search_raw = client
        .search_procedures(&q.to_json_value())
        .expect("search_procedures");
    let search_typed = ProcedureSearchResponse::from_json_value(&search_raw).expect("typed search");
    assert_eq!(search_typed.items.len(), 1);
    assert_eq!(search_typed.items[0].procedure_code, "1.002044");
    assert!(search_typed.items[0].is_province);
    assert!(search_typed.items[0].has_drift_alert);
    assert_eq!(search_typed.pagination.page_size, 10);
    assert_eq!(search_typed.filters.full_process, Some(true));

    let detail_raw = client
        .get_procedure(" 1.002044 ", Some("2026-12-20"))
        .expect("get_procedure by code");
    let detail_typed = ProcedureDetail::from_json_value(&detail_raw).expect("typed detail");
    assert_eq!(detail_typed.procedure_code, "1.002044");
    assert_eq!(detail_typed.as_of_date, "2026-12-20");
    assert_eq!(detail_typed.execution_methods.len(), 1);
    assert_eq!(
        detail_typed.execution_methods[0].fees[0]
            .fee_type
            .as_deref(),
        Some("FEE")
    );
    assert_eq!(
        detail_typed.execution_methods[0].fees[0].value,
        Some(50000.0)
    );
    assert_eq!(detail_typed.execution_steps[0].step_order, 1);
    assert_eq!(
        detail_typed.execution_cases[0].profile_components[0].original_qty,
        Some(1)
    );
    assert!(detail_typed.legal_bases[0].drift_alert);
    assert_eq!(
        detail_typed.legal_bases[0].drift_severity.as_deref(),
        Some("amended")
    );
    assert_eq!(detail_typed.attachments[0].byte_size, Some(24576));

    // Also test lookup by slug without as_of_date
    let _ = client
        .get_procedure("1-002044-dang-ky-thanh-lap-cong-ty-co-phan", None)
        .expect("get_procedure by slug");

    // Client-side validation errors (no HTTP requests sent)
    assert!(matches!(
        client.search_procedures(&obj(vec![("page_size", JsonValue::from(51))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("page_size", JsonValue::from(0))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("page", JsonValue::from(0))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("page", JsonValue::from(1001))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("level", JsonValue::from("district"))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("full_process", JsonValue::from("true"))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("q", JsonValue::from("   "))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("q", JsonValue::from("a".repeat(201)))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("agency_code", JsonValue::from("A".repeat(65)))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.search_procedures(&obj(vec![("tenant_org_id", JsonValue::from("org-1"))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.get_procedure("../1.002044", None),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.get_procedure("1..002044", None),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        client.get_procedure("1.002044", Some("2026-02-31")),
        Err(DosLawError::Validation(_))
    ));

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 3);
    assert_eq!(recorded[0].method, "GET");
    assert_eq!(recorded[0].path, "/v1/law/procedures");
    assert!(recorded[0].query.contains("level=province"));
    assert!(recorded[0].query.contains("agency_code=G12"));
    assert!(recorded[0].query.contains("full_process=true"));
    assert!(recorded[0].query.contains("page=1"));
    assert!(recorded[0].query.contains("page_size=10"));

    assert_eq!(recorded[1].method, "GET");
    assert_eq!(recorded[1].path, "/v1/law/procedures/1.002044");
    assert_eq!(recorded[1].query, "as_of_date=2026-12-20");

    assert_eq!(recorded[2].method, "GET");
    assert_eq!(
        recorded[2].path,
        "/v1/law/procedures/1-002044-dang-ky-thanh-lap-cong-ty-co-phan"
    );
    assert!(recorded[2].query.is_empty());
}

#[test]
fn mcp_procedures_tools_retry_and_validation() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_srv = call_count.clone();

    let (base_url, handle) = spawn_mock_server(3, move |req| {
        let n = call_count_srv.fetch_add(1, Ordering::SeqCst);
        if n == 0 {
            return (
                503,
                vec![("Retry-After", "0".to_string())],
                r#"{"error":{"message":"transient"}}"#.to_string(),
                false,
            );
        }
        let parsed = JsonValue::parse(&req.body).expect("rpc json");
        let tool_name = parsed
            .get("params")
            .and_then(|p| p.get_str("name"))
            .unwrap_or("unknown");
        let resp = format!(
            r#"{{"jsonrpc":"2.0","id":1,"result":{{"isError":false,"structuredContent":{{"ok":true,"tool":"{tool_name}"}}}}}}"#
        );
        (
            200,
            vec![("Mcp-Session-Id", "sess-proc-1".to_string())],
            resp,
            false,
        )
    });

    let mcp = DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new("dos_sk_proc_mcp")
            .with_endpoint(format!("{base_url}/mcp"))
            .with_max_retries(1)
            .with_retry_delays(Duration::from_millis(1), Duration::from_millis(10)),
    )
    .expect("mcp client");

    let res_search = mcp
        .search_procedures(
            &ProcedureSearchQuery {
                q: Some("công ty cổ phần".to_string()),
                level: Some("province".to_string()),
                agency_code: Some("G12".to_string()),
                category: Some("Doanh nghiệp".to_string()),
                full_process: Some(true),
                page: Some(1),
                page_size: Some(20),
            }
            .to_json_value(),
        )
        .expect("mcp search_procedures");
    assert_eq!(
        res_search
            .get("structuredContent")
            .and_then(|s| s.get_str("tool")),
        Some("search_procedures")
    );

    let res_detail = mcp
        .get_procedure(" 1.002044 ", Some("2026-12-20"))
        .expect("mcp get_procedure");
    assert_eq!(
        res_detail
            .get("structuredContent")
            .and_then(|s| s.get_str("tool")),
        Some("get_procedure")
    );

    // Validation errors fail client-side before sending any HTTP request.
    assert!(matches!(
        mcp.search_procedures(&obj(vec![("page_size", JsonValue::from(51))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.search_procedures(&obj(vec![("level", JsonValue::from("invalid"))])),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.get_procedure("../bad", None),
        Err(DosLawError::Validation(_))
    ));
    assert!(matches!(
        mcp.get_procedure("1.002044", Some("not-a-date")),
        Err(DosLawError::Validation(_))
    ));

    let recorded = handle.join().expect("server");
    assert_eq!(recorded.len(), 3);
    assert_eq!(call_count.load(Ordering::SeqCst), 3);

    let rpc_detail = JsonValue::parse(&recorded[2].body).expect("rpc detail json");
    let args = rpc_detail
        .get("params")
        .and_then(|p| p.get("arguments"))
        .expect("arguments");
    assert_eq!(args.get_str("code_or_slug"), Some("1.002044"));
    assert_eq!(args.get_str("as_of_date"), Some("2026-12-20"));
}
