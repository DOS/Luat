//! Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client (`DosLawMcpClient`).

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::Duration;

use crate::client::{
    build_assess_regulatory_impact_payload, build_check_business_risk_payload,
    build_check_invoice_vendor_risk_payload, build_get_hs_tariff_payload,
    build_list_templates_payload, build_search_case_law_payload, build_search_hs_codes_payload,
    build_search_laws_payload, build_search_procedures_payload, build_subscribe_changes_payload,
    compute_retry_delay, parse_retry_after_secs, validate_iso_date,
};
use crate::constants::{
    DEFAULT_MCP_URL, DEFAULT_USER_AGENT, LEGAL_LOCALES, MCP_PROTOCOL_VERSION, SDK_VERSION,
};
use crate::error::{ApiError, DosLawError, McpError, Result};
use crate::json::JsonValue;
use crate::transport::{validate_endpoint_url, HttpRequest, HttpTransport, StdHttpTransport};
use crate::uri::{is_valid_case_law_slug, is_valid_procedure_code_or_slug, is_valid_template_id};

const DEFAULT_MAX_RETRIES: u32 = 2;
const MAX_ALLOWED_RETRIES: u32 = 5;
const DEFAULT_TIMEOUT_SECS: u64 = 30;
const DEFAULT_RETRY_BASE_MS: u64 = 250;
const DEFAULT_RETRY_MAX_SECS: u64 = 10;

/// Configuration for [`DosLawMcpClient`].
pub struct DosLawMcpClientConfig {
    pub api_key: String,
    pub endpoint: String,
    pub protocol_version: String,
    pub client_name: String,
    pub client_version: String,
    pub user_agent: String,
    pub timeout: Duration,
    pub max_retries: u32,
    pub retry_base_delay: Duration,
    pub retry_max_delay: Duration,
    pub transport: Arc<dyn HttpTransport>,
}

impl DosLawMcpClientConfig {
    /// Creates a new MCP client configuration targeting `https://api.dos.ai/mcp/law`.
    pub fn new(api_key: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            endpoint: DEFAULT_MCP_URL.to_string(),
            protocol_version: MCP_PROTOCOL_VERSION.to_string(),
            client_name: "dos-law-rust".to_string(),
            client_version: SDK_VERSION.to_string(),
            user_agent: DEFAULT_USER_AGENT.to_string(),
            timeout: Duration::from_secs(DEFAULT_TIMEOUT_SECS),
            max_retries: DEFAULT_MAX_RETRIES,
            retry_base_delay: Duration::from_millis(DEFAULT_RETRY_BASE_MS),
            retry_max_delay: Duration::from_secs(DEFAULT_RETRY_MAX_SECS),
            transport: Arc::new(StdHttpTransport::new()),
        }
    }

    pub fn with_endpoint(mut self, endpoint: impl Into<String>) -> Self {
        self.endpoint = endpoint.into();
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn with_max_retries(mut self, max_retries: u32) -> Self {
        self.max_retries = max_retries;
        self
    }

    pub fn with_retry_delays(mut self, base_delay: Duration, max_delay: Duration) -> Self {
        self.retry_base_delay = base_delay;
        self.retry_max_delay = max_delay;
        self
    }

    pub fn with_protocol_version(mut self, version: impl Into<String>) -> Self {
        let trimmed = version.into();
        if !trimmed.trim().is_empty() {
            self.protocol_version = trimmed.trim().to_string();
        }
        self
    }

    pub fn with_client_info(mut self, name: impl Into<String>, version: impl Into<String>) -> Self {
        let n = name.into();
        if !n.trim().is_empty() {
            self.client_name = n.trim().to_string();
        }
        let v = version.into();
        if !v.trim().is_empty() {
            self.client_version = v.trim().to_string();
        }
        self
    }

    pub fn with_user_agent(mut self, user_agent: impl Into<String>) -> Self {
        let ua = user_agent.into();
        if !ua.trim().is_empty() {
            self.user_agent = ua.trim().to_string();
        }
        self
    }

    pub fn with_transport(mut self, transport: Arc<dyn HttpTransport>) -> Self {
        self.transport = transport;
        self
    }
}

/// Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client.
pub struct DosLawMcpClient {
    api_key: String,
    endpoint: String,
    protocol_version: String,
    client_name: String,
    client_version: String,
    user_agent: String,
    timeout: Duration,
    max_retries: u32,
    retry_base_delay: Duration,
    retry_max_delay: Duration,
    transport: Arc<dyn HttpTransport>,
    next_id: AtomicI64,
    session_id: RwLock<Option<String>>,
}

impl DosLawMcpClient {
    /// Creates a new MCP client with default configuration targeting `https://api.dos.ai/mcp/law`.
    pub fn new(api_key: impl Into<String>) -> Result<Self> {
        Self::with_config(DosLawMcpClientConfig::new(api_key))
    }

    /// Creates a new MCP client from an explicit [`DosLawMcpClientConfig`].
    pub fn with_config(config: DosLawMcpClientConfig) -> Result<Self> {
        if config.api_key.trim().is_empty() {
            return Err(DosLawError::Validation(
                "DosLawMcpClient requires a non-empty api_key (dos_sk_...)".to_string(),
            ));
        }
        if config.timeout.is_zero() {
            return Err(DosLawError::Validation(
                "MCP timeout must be positive".to_string(),
            ));
        }
        if config.max_retries > MAX_ALLOWED_RETRIES {
            return Err(DosLawError::Validation(format!(
                "max_retries must be between 0 and {MAX_ALLOWED_RETRIES}"
            )));
        }
        let endpoint = validate_endpoint_url(&config.endpoint, "mcp_endpoint")?;

        Ok(Self {
            api_key: config.api_key,
            endpoint,
            protocol_version: config.protocol_version,
            client_name: config.client_name,
            client_version: config.client_version,
            user_agent: config.user_agent,
            timeout: config.timeout,
            max_retries: config.max_retries,
            retry_base_delay: config.retry_base_delay,
            retry_max_delay: config.retry_max_delay,
            transport: config.transport,
            next_id: AtomicI64::new(0),
            session_id: RwLock::new(None),
        })
    }

    /// Returns the negotiated `Mcp-Session-Id`, if any.
    pub fn session_id(&self) -> Option<String> {
        self.session_id.read().ok().and_then(|g| g.clone())
    }

    fn set_session_id(&self, id: &str) {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.session_id.write() {
            *guard = Some(trimmed.to_string());
        }
    }

    fn build_headers(&self) -> Vec<(String, String)> {
        let mut headers = vec![
            (
                "Authorization".to_string(),
                format!("Bearer {}", self.api_key),
            ),
            ("Content-Type".to_string(), "application/json".to_string()),
            (
                "Accept".to_string(),
                "application/json, text/event-stream".to_string(),
            ),
            (
                "MCP-Protocol-Version".to_string(),
                self.protocol_version.clone(),
            ),
            ("User-Agent".to_string(), self.user_agent.clone()),
        ];
        if let Some(sid) = self.session_id() {
            headers.push(("Mcp-Session-Id".to_string(), sid));
        }
        headers
    }

    fn notify(&self, method: &str, params: Option<JsonValue>) -> Result<()> {
        let mut req_obj = BTreeMap::new();
        req_obj.insert("jsonrpc".to_string(), JsonValue::from("2.0"));
        req_obj.insert("method".to_string(), JsonValue::from(method));
        if let Some(p) = params {
            req_obj.insert("params".to_string(), p);
        }
        let payload = JsonValue::Object(req_obj).to_json_string().into_bytes();

        let resp = self.transport.send(&HttpRequest {
            method: "POST".to_string(),
            url: self.endpoint.clone(),
            headers: self.build_headers(),
            body: Some(payload),
            timeout: self.timeout,
        })?;
        if let Some(sid) = resp.header("Mcp-Session-Id") {
            self.set_session_id(sid);
        }
        if !(200..300).contains(&resp.status_code) {
            return Err(DosLawError::Api(Box::new(ApiError {
                status_code: resp.status_code,
                error_type: None,
                code: None,
                message: format!(
                    "MCP notification HTTP {}: {}",
                    resp.status_code,
                    String::from_utf8_lossy(&resp.body)
                ),
                request_id: resp.header("X-Request-Id").map(ToString::to_string),
                retry_after_secs: parse_retry_after_secs(resp.header("Retry-After")),
                raw_body: resp.body,
            })));
        }
        Ok(())
    }

    fn rpc(&self, method: &str, params: Option<JsonValue>, retryable: bool) -> Result<JsonValue> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let mut req_obj = BTreeMap::new();
        req_obj.insert("jsonrpc".to_string(), JsonValue::from("2.0"));
        req_obj.insert("id".to_string(), JsonValue::from(id));
        req_obj.insert("method".to_string(), JsonValue::from(method));
        if let Some(p) = params {
            req_obj.insert("params".to_string(), p);
        }
        let payload = JsonValue::Object(req_obj).to_json_string().into_bytes();

        let mut attempt: u32 = 0;
        loop {
            let resp = self.transport.send(&HttpRequest {
                method: "POST".to_string(),
                url: self.endpoint.clone(),
                headers: self.build_headers(),
                body: Some(payload.clone()),
                timeout: self.timeout,
            })?;
            if let Some(sid) = resp.header("Mcp-Session-Id") {
                self.set_session_id(sid);
            }

            let content_type = resp
                .header("Content-Type")
                .unwrap_or("")
                .to_ascii_lowercase();

            if !(200..300).contains(&resp.status_code) {
                let retry_after_secs = parse_retry_after_secs(resp.header("Retry-After"));
                if retryable && matches!(resp.status_code, 429 | 503) && attempt < self.max_retries
                {
                    if let Some(delay) = compute_retry_delay(
                        attempt,
                        retry_after_secs,
                        self.retry_base_delay,
                        self.retry_max_delay,
                    ) {
                        if !delay.is_zero() {
                            thread::sleep(delay);
                        }
                        attempt += 1;
                        continue;
                    }
                }

                if content_type.contains("application/json") {
                    if let Ok(text) = std::str::from_utf8(&resp.body) {
                        if let Ok(parsed) = JsonValue::parse(text) {
                            if let Some(mcp_err) = extract_mcp_error(&parsed) {
                                return Err(DosLawError::Mcp(Box::new(mcp_err)));
                            }
                        }
                    }
                }

                return Err(DosLawError::Api(Box::new(ApiError {
                    status_code: resp.status_code,
                    error_type: None,
                    code: None,
                    message: format!(
                        "MCP HTTP {}: {}",
                        resp.status_code,
                        String::from_utf8_lossy(&resp.body)
                    ),
                    request_id: resp
                        .header("X-Request-Id")
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty()),
                    retry_after_secs,
                    raw_body: resp.body,
                })));
            }

            let text = std::str::from_utf8(&resp.body)
                .map_err(|e| DosLawError::Json(format!("non-UTF-8 MCP response: {e}")))?;
            let envelope = if content_type.contains("text/event-stream") {
                parse_sse_jsonrpc(text)?
            } else {
                JsonValue::parse(text)?
            };

            if let Some(mcp_err) = extract_mcp_error(&envelope) {
                return Err(DosLawError::Mcp(Box::new(mcp_err)));
            }

            return Ok(envelope.get("result").cloned().unwrap_or(JsonValue::Null));
        }
    }

    /// Performs the MCP 2025-03-26 initialization handshake (`initialize` + `notifications/initialized`).
    pub fn initialize(&self) -> Result<JsonValue> {
        let mut client_info = BTreeMap::new();
        client_info.insert(
            "name".to_string(),
            JsonValue::from(self.client_name.as_str()),
        );
        client_info.insert(
            "version".to_string(),
            JsonValue::from(self.client_version.as_str()),
        );

        let mut params = BTreeMap::new();
        params.insert(
            "protocolVersion".to_string(),
            JsonValue::from(self.protocol_version.as_str()),
        );
        params.insert("capabilities".to_string(), JsonValue::object());
        params.insert("clientInfo".to_string(), JsonValue::Object(client_info));

        let result = self.rpc("initialize", Some(JsonValue::Object(params)), true)?;
        self.notify("notifications/initialized", None)?;
        Ok(result)
    }

    /// Sends an MCP JSON-RPC `ping` health check.
    pub fn ping(&self) -> Result<()> {
        let _ = self.rpc("ping", None, true)?;
        Ok(())
    }

    /// Calls `tools/list` to discover available MCP tools.
    pub fn list_tools(&self) -> Result<JsonValue> {
        self.rpc("tools/list", None, true)
    }

    /// Calls a named MCP tool via `tools/call`. Mutating `subscribe_changes` is never auto-retried.
    pub fn call_tool(&self, name: &str, arguments: JsonValue) -> Result<JsonValue> {
        if name.trim().is_empty() {
            return Err(DosLawError::Validation(
                "call_tool requires a non-empty tool name".to_string(),
            ));
        }
        let args = if arguments.is_null() {
            JsonValue::object()
        } else {
            arguments
        };
        let mut params = BTreeMap::new();
        params.insert("name".to_string(), JsonValue::from(name));
        params.insert("arguments".to_string(), args);

        let retryable = name != "subscribe_changes";
        self.rpc("tools/call", Some(JsonValue::Object(params)), retryable)
    }

    // Convenience methods for all 14 canonical MCP tools in manifest order:

    // 1. search_laws
    pub fn search_laws(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_laws_payload(params)?;
        self.call_tool("search_laws", payload)
    }

    // 2. get_article
    pub fn get_article(&self, node_uri: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        if node_uri.trim().is_empty() {
            return Err(DosLawError::Validation(
                "MCP get_article requires a non-empty node_uri".to_string(),
            ));
        }
        let mut obj = BTreeMap::new();
        obj.insert("node_uri".to_string(), JsonValue::from(node_uri));
        if let Some(d) = as_of_date.map(str::trim).filter(|s| !s.is_empty()) {
            obj.insert("as_of_date".to_string(), JsonValue::from(d));
        }
        self.call_tool("get_article", JsonValue::Object(obj))
    }

    // 3. get_law_as_of
    pub fn get_law_as_of(
        &self,
        doc_uri: &str,
        as_of_date: &str,
        locale: Option<&str>,
    ) -> Result<JsonValue> {
        if doc_uri.trim().is_empty() || as_of_date.trim().is_empty() {
            return Err(DosLawError::Validation(
                "MCP get_law_as_of requires non-empty doc_uri and as_of_date".to_string(),
            ));
        }
        let mut obj = BTreeMap::new();
        obj.insert("doc_uri".to_string(), JsonValue::from(doc_uri));
        obj.insert("as_of_date".to_string(), JsonValue::from(as_of_date));
        if let Some(loc) = locale.map(str::trim).filter(|s| !s.is_empty()) {
            if !LEGAL_LOCALES.contains(&loc) {
                return Err(DosLawError::Validation(format!(
                    "invalid locale {loc:?} (must be vi or en)"
                )));
            }
            obj.insert("locale".to_string(), JsonValue::from(loc));
        }
        self.call_tool("get_law_as_of", JsonValue::Object(obj))
    }

    // 4. check_effectiveness
    pub fn check_effectiveness(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "doc_uri_or_node_uri", "check_effectiveness")?;
        require_mcp_field(params, "as_of_date", "check_effectiveness")?;
        self.call_tool("check_effectiveness", params.clone())
    }

    // 5. compare_versions
    pub fn compare_versions(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "node_uri", "compare_versions")?;
        require_mcp_field(params, "date_a", "compare_versions")?;
        require_mcp_field(params, "date_b", "compare_versions")?;
        self.call_tool("compare_versions", params.clone())
    }

    // 6. get_related_laws
    pub fn get_related_laws(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "doc_uri", "get_related_laws")?;
        self.call_tool("get_related_laws", params.clone())
    }

    // 7. get_recent_changes
    pub fn get_recent_changes(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "since_date", "get_recent_changes")?;
        self.call_tool("get_recent_changes", params.clone())
    }

    // 8. get_wiki_topic
    pub fn get_wiki_topic(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "slug_or_query", "get_wiki_topic")?;
        self.call_tool("get_wiki_topic", params.clone())
    }

    // 9. verify_citation
    pub fn verify_citation(&self, params: &JsonValue) -> Result<JsonValue> {
        require_mcp_field(params, "claim_text", "verify_citation")?;
        require_mcp_field(params, "cited_doc_number", "verify_citation")?;
        self.call_tool("verify_citation", params.clone())
    }

    // 10. check_obligations
    pub fn check_obligations(&self, params: &JsonValue) -> Result<JsonValue> {
        let map = params.as_object().ok_or_else(|| {
            DosLawError::Validation("MCP check_obligations requires a JSON object".to_string())
        })?;
        let has_profile = map.get("entity_profile").is_some_and(|v| !v.is_null());
        let has_id = map
            .get("entity_profile_id")
            .and_then(JsonValue::as_str)
            .is_some_and(|s| !s.trim().is_empty());
        if !has_profile && !has_id {
            return Err(DosLawError::Validation(
                "MCP check_obligations requires entity_profile or entity_profile_id".to_string(),
            ));
        }
        require_mcp_field(params, "period_ym", "check_obligations")?;
        self.call_tool("check_obligations", params.clone())
    }

    // 11. subscribe_changes (never sends tenant_org_id, requires https:// webhook_url, never retried)
    pub fn subscribe_changes(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_subscribe_changes_payload(params)?;
        self.call_tool("subscribe_changes", payload)
    }

    // 12. assess_regulatory_impact
    pub fn assess_regulatory_impact(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_assess_regulatory_impact_payload(params)?;
        self.call_tool("assess_regulatory_impact", payload)
    }

    // 13. check_business_risk
    pub fn check_business_risk(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_check_business_risk_payload(params)?;
        self.call_tool("check_business_risk", payload)
    }

    // 14. check_invoice_vendor_risk
    pub fn check_invoice_vendor_risk(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_check_invoice_vendor_risk_payload(params)?;
        self.call_tool("check_invoice_vendor_risk", payload)
    }

    // 15. search_precedents
    pub fn search_precedents(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_case_law_payload(params)?;
        self.call_tool("search_precedents", payload)
    }

    // 16. get_precedent
    pub fn get_precedent(&self, slug: &str) -> Result<JsonValue> {
        let clean = slug.trim();
        if !is_valid_case_law_slug(clean) {
            return Err(DosLawError::Validation(format!(
                "MCP get_precedent requires a valid case-law slug, got {slug:?}"
            )));
        }
        let mut obj = BTreeMap::new();
        obj.insert("slug".to_string(), JsonValue::from(clean));
        self.call_tool("get_precedent", JsonValue::Object(obj))
    }

    // 17. search_templates
    pub fn search_templates(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_list_templates_payload(params)?;
        self.call_tool("search_templates", payload)
    }

    // 18. get_template
    pub fn get_template(&self, id: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        let clean = id.trim();
        if !is_valid_template_id(clean) {
            return Err(DosLawError::Validation(format!(
                "MCP get_template requires a valid template id, got {id:?}"
            )));
        }
        let mut obj = BTreeMap::new();
        obj.insert("id".to_string(), JsonValue::from(clean));
        if let Some(raw_date) = as_of_date {
            let date = validate_iso_date(raw_date, "as_of_date")?;
            obj.insert("as_of_date".to_string(), JsonValue::from(date));
        }
        self.call_tool("get_template", JsonValue::Object(obj))
    }

    // 19. search_hs_codes (read-only, retryable)
    pub fn search_hs_codes(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_hs_codes_payload(params)?;
        self.call_tool("search_hs_codes", payload)
    }

    // 20. get_hs_tariff (read-only, retryable)
    pub fn get_hs_tariff(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_get_hs_tariff_payload(params)?;
        self.call_tool("get_hs_tariff", payload)
    }

    // 21. search_procedures (read-only, retryable)
    pub fn search_procedures(&self, params: &JsonValue) -> Result<JsonValue> {
        let payload = build_search_procedures_payload(params)?;
        self.call_tool("search_procedures", payload)
    }

    // 22. get_procedure (read-only, retryable)
    pub fn get_procedure(&self, code_or_slug: &str, as_of_date: Option<&str>) -> Result<JsonValue> {
        if !is_valid_procedure_code_or_slug(code_or_slug) {
            return Err(DosLawError::Validation(format!(
                "MCP get_procedure requires a valid procedure code or slug, got {code_or_slug:?}"
            )));
        }
        let clean = code_or_slug.trim();
        let mut obj = BTreeMap::new();
        obj.insert("code_or_slug".to_string(), JsonValue::from(clean));
        if let Some(raw_date) = as_of_date {
            let date = validate_iso_date(raw_date, "as_of_date")?;
            obj.insert("as_of_date".to_string(), JsonValue::from(date));
        }
        self.call_tool("get_procedure", JsonValue::Object(obj))
    }

    // 23. screen_decree_141 (read-only, retryable)
    pub fn screen_decree_141(&self, params: &JsonValue) -> Result<JsonValue> {
        self.call_tool("screen_decree_141", params.clone())
    }

    // 24. screen_decree_441 (read-only, retryable)
    pub fn screen_decree_441(&self, params: &JsonValue) -> Result<JsonValue> {
        self.call_tool("screen_decree_441", params.clone())
    }

    // 25. check_vat_2027 (read-only, retryable)
    pub fn check_vat_2027(&self, params: &JsonValue) -> Result<JsonValue> {
        self.call_tool("check_vat_2027", params.clone())
    }

    // 26. check_pit_bhxh_2026 (read-only, retryable)
    pub fn check_pit_bhxh_2026(&self, params: &JsonValue) -> Result<JsonValue> {
        self.call_tool("check_pit_bhxh_2026", params.clone())
    }
}

fn require_mcp_field(params: &JsonValue, field: &str, tool: &str) -> Result<()> {
    let ok = params
        .as_object()
        .and_then(|m| m.get(field))
        .and_then(JsonValue::as_str)
        .is_some_and(|s| !s.trim().is_empty());
    if !ok {
        return Err(DosLawError::Validation(format!(
            "MCP {tool} requires a non-empty {field}"
        )));
    }
    Ok(())
}

fn extract_mcp_error(envelope: &JsonValue) -> Option<McpError> {
    let err = envelope.get_object("error")?;
    let code = err
        .get("code")
        .and_then(JsonValue::as_i64)
        .unwrap_or(-32603);
    let message = err
        .get("message")
        .and_then(JsonValue::as_str)
        .unwrap_or("unknown MCP error")
        .to_string();
    let data = err.get("data").cloned();
    Some(McpError {
        code,
        message,
        data,
    })
}

fn parse_sse_jsonrpc(raw_sse: &str) -> Result<JsonValue> {
    let mut data_lines: Vec<&str> = Vec::new();
    let mut last_parsed: Option<JsonValue> = None;

    let flush = |lines: &mut Vec<&str>, last: &mut Option<JsonValue>| -> Result<()> {
        if lines.is_empty() {
            return Ok(());
        }
        let payload = lines.join("\n");
        lines.clear();
        let trimmed = payload.trim();
        if trimmed.is_empty() || trimmed == "[DONE]" {
            return Ok(());
        }
        *last = Some(JsonValue::parse(trimmed)?);
        Ok(())
    };

    for raw_line in raw_sse.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if let Some(rest) = line.strip_prefix("data:") {
            data_lines.push(rest.trim_start_matches([' ', '\t']));
        } else if line.trim().is_empty() {
            flush(&mut data_lines, &mut last_parsed)?;
        }
    }
    flush(&mut data_lines, &mut last_parsed)?;

    last_parsed.ok_or_else(|| {
        DosLawError::Json("MCP SSE stream ended without a JSON-RPC payload".to_string())
    })
}
