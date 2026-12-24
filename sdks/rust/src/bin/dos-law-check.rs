//! Zero-dependency developer CLI (`dos-law-check`) for DOS Legal Core REST v1
//! and Streamable HTTP MCP 2025-03-26.
//!
//! Pure Rust 1.75+ standard library + `dos_law` (`#![forbid(unsafe_code)]`).

#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use dos_law::{
    is_hs_fta_regime, is_valid_curated_template_id, is_valid_hs_chapter,
    is_valid_procedure_code_or_slug, is_valid_template_id, normalize_hs_code_input, percent_encode,
    sanitize_official_gov_download_url, validate_endpoint_url, DosLawClient, DosLawClientConfig,
    DosLawError, DosLawMcpClient, DosLawMcpClientConfig, HsCodeDetailOptions, HsCodeSearchQuery,
    HsTariffCalculateRequest, HttpRequest, HttpTransport, JsonValue, ProcedureSearchQuery,
    StdHttpTransport, BROWSE_CATALOG_SORTS, CANONICAL_MCP_TOOLS, CATALOG_DOC_TYPE_INPUTS,
    CATALOG_QUERY_MAX_LENGTH, DEFAULT_BASE_URL, DEFAULT_MCP_URL, DEFAULT_USER_AGENT,
    EFFECTIVENESS_STATUSES, HS_CODE_LEVELS, HS_TARIFF_CURRENCIES, HS_TARIFF_REGIMES,
    JURISDICTION_SCOPES, MCP_PROTOCOL_VERSION, PROCEDURE_LEVELS, SDK_VERSION,
    TEMPLATE_SOURCE_FILTERS, TEMPLATE_STATUS_FILTERS,
};

const DEFAULT_API_KEY_ENV: &str = "DOS_API_KEY";
const DEFAULT_MCP_TEST_TIMEOUT_MS: u64 = 15_000;
const MOCK_API_KEY: &str = "dos_sk_mock_loopback_00000000";
const MOCK_SESSION_ID: &str = "mock-session-dos-law-rust-1";
const DOCX_ZIP_MAGIC: &[u8; 4] = b"PK\x03\x04";

const EXIT_OK: i32 = 0;
const EXIT_FAILURE: i32 = 1;
const EXIT_USAGE: i32 = 2;

const MAIN_HELP: &str = r#"dos-law-check — Zero-dependency Rust CLI for DOS Legal Core REST v1 & MCP 2025-03-26

Usage:
  dos-law-check <command> [options]
  dos-law-check --version | -V
  dos-law-check --help | -h

Commands:
  doctor      Verify SDK version, endpoint URL safety, API key config, REST /health & MCP tools
  mcp-test    Run MCP 2025-03-26 handshake, tools/list (20 tools), and safe read-only tools/call
  templates   Search, inspect, export .docx, and offline-validate Vietnamese legal templates
  catalog     Browse & search the Vietnamese legal document catalog (/v1/law/catalog)
  hs          Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)
  procedures  Search/inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts & offline code validation (/v1/law/procedures)

Run `dos-law-check <command> --help` for subcommand options.

Security:
  API keys (dos_sk_...) are redacted from all output (prefer DOS_API_KEY / --api-key-env).
  Non-loopback endpoints strictly require https://; loopback http:// is allowed for --mock/tests."#;

const DOCTOR_HELP: &str = r#"dos-law-check doctor — Environment, endpoint URL, REST /health & MCP diagnostics

Usage:
  dos-law-check doctor [--base-url <url>] [--mcp-url <url>] [--api-key <key>] [--api-key-env <var>] [--mock | --offline] [--json]

Options:
  --base-url <url>       REST v1 base URL (default: https://api.dos.ai/v1/law)
  --mcp-url <url>        MCP 2025-03-26 endpoint (default: https://api.dos.ai/mcp/law)
  --mcp-endpoint <url>   Alias for --mcp-url
  --api-key <key>        Explicit API key (prefer DOS_API_KEY env var)
  --api-key-env <var>    Environment variable holding API key (default: DOS_API_KEY)
  --mock                 Run checks against a self-contained loopback mock server
  --offline              Run local SDK/URL/key checks without network requests
  --json                 Emit machine-readable JSON output
  --help, -h             Show this help message"#;

const MCP_TEST_HELP: &str = r#"dos-law-check mcp-test — End-to-end Streamable HTTP MCP 2025-03-26 tester

Usage:
  dos-law-check mcp-test [--mock] [--all] [--endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--tool <name>] [--args <json>] [--timeout-ms <ms>] [--json]

Options:
  --mock                 Start an ephemeral loopback mock MCP 2025-03-26 server (no key required)
  --all                  Run all 6 safe read-only smoke tools (default when --tool is omitted)
  --endpoint <url>       Live MCP endpoint (default: https://api.dos.ai/mcp/law)
  --api-key <key>        Explicit API key (prefer DOS_API_KEY env var)
  --api-key-env <var>    Environment variable holding API key (default: DOS_API_KEY)
  --tool <name>          Run a single read-only MCP tool (subscribe_changes is blocked)
  --args <json>          JSON object arguments for --tool (default: {})
  --timeout-ms <ms>      Per-request timeout in milliseconds (default: 15000)
  --json                 Emit structured JSON report
  --help, -h             Show this help message"#;

const TEMPLATES_HELP: &str = r#"dos-law-check templates — Search, inspect, download .docx & offline-validate legal templates

Usage:
  dos-law-check templates [query] [--query <text>] [--source-type <all|curated_contract|procedure|appendix>] [--status <all|valid|amended|expired>] [--domain <text>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--base-url <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check templates --id <proc:...|app:...|curated:...> [--as-of <YYYY-MM-DD>] [--base-url <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check templates --docx <curated:slug> [--out <path>] [--force] [--base-url <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check templates --validate-id <id> [--json]
  dos-law-check templates --check-url <url> [--json]

Offline Validators (zero network, no API key required):
  --validate-id <id>     Validate template ID format (exit 0 valid, 1 invalid)
  --check-url <url>      Verify HTTPS official gov URL (*.gov.vn, vbpl.vn, quochoi.vn; exit 0 safe, 1 rejected)

Security:
  --docx verifies PK\x03\x04 ZIP/DOCX header, sanitizes filenames, and refuses symlinks/overwrites without --force."#;

const CATALOG_HELP: &str = r#"dos-law-check catalog — Browse & search the Vietnamese legal catalog (/v1/law/catalog)

Usage:
  dos-law-check catalog [query] [--q <text> | --query <text>] [--domain <key>] [--doc-type <type>] [--scope <central|provincial|all>] [--province <slug|name>] [--as-of <YYYY-MM-DD>] [--status <status>] [--issuer <text>] [--year <YYYY>] [--sort <issued_desc|effective_desc|doc_number_asc>] [--page <n>] [--limit <n>] [--base-url <url>] [--api-key <key>] [--api-key-env <var>] [--json]

Validation:
  Query text (positional, --q, or --query) is trimmed and must be <= 160 characters.
  Conflicting query arguments or > 160 characters fail before any HTTP call with exit code 2."#;

const HS_HELP: &str = r#"dos-law-check hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)

Usage:
  dos-law-check hs --normalize <raw_code> [--json]
  dos-law-check hs search [query] [--query <text>] [--chapter <00-99>] [--level <2|4|6|8>] [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check hs detail <code> [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check hs calc <code> --cif <amount> [--currency <VND|USD>] [--exchange-rate <vnd>] [--regime <MFN|EVFTA|...>] [--vat <pct>] [--sct <pct>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]

Offline Modes (zero network, no API key required):
  --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline fixtures for search, detail, or calc

Regimes:
  MFN, NORMAL, EXPORT, VAT, SCT, ATIGA, ACFTA, AJCEP, VJEPA, AKFTA, AANZFTA, AIFTA, VKFTA, VCFTA, VN_EAEU, CPTPP, EVFTA, UKVFTA, RCEP, AHKFTA, VIFTA

Security:
  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key)."#;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let code = run_cli(&args);
    process::exit(code);
}

fn run_cli(args: &[String]) -> i32 {
    if args.is_empty() {
        println!("{MAIN_HELP}");
        return EXIT_OK;
    }

    match args[0].as_str() {
        "--help" | "-h" => {
            println!("{MAIN_HELP}");
            EXIT_OK
        }
        "--version" | "-V" => {
            println!("dos-law-check {SDK_VERSION}");
            EXIT_OK
        }
        "doctor" => run_doctor(&args[1..]),
        "mcp-test" => run_mcp_test(&args[1..]),
        "templates" => run_templates(&args[1..]),
        "catalog" => run_catalog(&args[1..]),
        "hs" => run_hs(&args[1..]),
        "procedures" => run_procedures(&args[1..]),
        other => {
            build_redactor_from_raw_args(args).stderr(&format!(
                "Error: unknown command {other:?}. Run `dos-law-check --help` for usage."
            ));
            EXIT_USAGE
        }
    }
}

// ---------------------------------------------------------------------------
// Secret Redaction & Output Helpers
// ---------------------------------------------------------------------------

struct Redactor {
    literals: Vec<String>,
}

impl Redactor {
    fn new(secrets: Vec<Option<String>>) -> Self {
        let mut set = BTreeSet::new();
        for item in secrets.into_iter().flatten() {
            let trimmed = item.trim().to_string();
            if item.len() >= 4 {
                set.insert(item);
            }
            if trimmed.len() >= 4 {
                set.insert(trimmed);
            }
        }
        let mut literals: Vec<String> = set.into_iter().collect();
        literals.sort_by_key(|a| std::cmp::Reverse(a.len()));
        Self { literals }
    }

    fn redact(&self, input: &str) -> String {
        let mut out = redact_dos_sk_tokens(input);
        out = redact_bearer_tokens(&out);
        for secret in &self.literals {
            if !secret.is_empty() {
                out = out.replace(secret, "[REDACTED]");
            }
        }
        out
    }

    fn stdout(&self, line: &str) {
        println!("{}", self.redact(line));
    }

    fn stderr(&self, line: &str) {
        eprintln!("{}", self.redact(line));
    }
}

fn redact_dos_sk_tokens(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find("dos_sk_") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + "dos_sk_".len()..];
        let token_len = after
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
            .count();
        if token_len > 0 {
            out.push_str("dos_sk_[REDACTED]");
            rest = &after[token_len..];
        } else {
            out.push_str("dos_sk_");
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 7 <= bytes.len()
            && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
            && bytes[i + 6].is_ascii_whitespace()
        {
            out.push_str("Bearer ");
            i += 6;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let start = i;
            while i < bytes.len()
                && !bytes[i].is_ascii_whitespace()
                && !matches!(bytes[i], b'"' | b'\'' | b',' | b';' | b'}' | b']')
            {
                i += 1;
            }
            if i > start {
                out.push_str("[REDACTED]");
            }
        } else {
            let ch = input[i..].chars().next().unwrap_or('\0');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn build_redactor_from_raw_args(args: &[String]) -> Redactor {
    let mut secrets: Vec<Option<String>> = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if let Some(val) = arg.strip_prefix("--api-key=") {
            secrets.push(Some(val.to_string()));
        } else if arg == "--api-key" && i + 1 < args.len() {
            secrets.push(Some(args[i + 1].clone()));
            i += 1;
        } else if let Some(env_name) = arg.strip_prefix("--api-key-env=") {
            let trimmed = env_name.trim();
            if !trimmed.is_empty() {
                secrets.push(env::var(trimmed).ok());
            }
        } else if arg == "--api-key-env" && i + 1 < args.len() {
            let trimmed = args[i + 1].trim();
            if !trimmed.is_empty() {
                secrets.push(env::var(trimmed).ok());
            }
            i += 1;
        }
        i += 1;
    }
    secrets.push(env::var(DEFAULT_API_KEY_ENV).ok());
    Redactor::new(secrets)
}

fn build_redactor_from_parsed(parsed: &ParsedArgs) -> Redactor {
    let mut secrets: Vec<Option<String>> = Vec::new();
    if let Some(vals) = parsed.flag_values.get("api-key") {
        for v in vals {
            secrets.push(Some(v.clone()));
        }
    }
    if let Some(env_name) = parsed.last_flag("api-key-env") {
        let trimmed = env_name.trim();
        if !trimmed.is_empty() {
            secrets.push(env::var(trimmed).ok());
        }
    }
    secrets.push(env::var(DEFAULT_API_KEY_ENV).ok());
    Redactor::new(secrets)
}

// ---------------------------------------------------------------------------
// Generic CLI Argument Parser
// ---------------------------------------------------------------------------

struct ParsedArgs {
    positional: Vec<String>,
    flag_values: BTreeMap<String, Vec<String>>,
    bool_flags: BTreeSet<String>,
    bool_values: BTreeMap<String, bool>,
}

impl ParsedArgs {
    fn last_flag(&self, name: &str) -> Option<&str> {
        self.flag_values
            .get(name)
            .and_then(|vals| vals.last())
            .map(String::as_str)
    }

    fn has_bool(&self, name: &str) -> bool {
        self.bool_flags.contains(name)
    }

    fn bool_opt(&self, name: &str) -> Option<bool> {
        self.bool_values.get(name).copied()
    }

    fn has_flag(&self, name: &str) -> bool {
        self.flag_values.contains_key(name) || self.bool_flags.contains(name)
    }
}

fn wants_help(args: &[String]) -> bool {
    for arg in args {
        if arg == "--" {
            break;
        }
        if arg == "--help" || arg == "-h" {
            return true;
        }
    }
    false
}

fn parse_args(
    args: &[String],
    command: &str,
    allowed_value_flags: &[&str],
    allowed_bool_flags: &[&str],
) -> Result<ParsedArgs, String> {
    let mut positional = Vec::new();
    let mut flag_values: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut bool_flags: BTreeSet<String> = BTreeSet::new();
    let mut bool_values: BTreeMap<String, bool> = BTreeMap::new();

    let mut i = 0;
    let mut after_double_dash = false;
    while i < args.len() {
        let token = &args[i];
        if after_double_dash {
            positional.push(token.clone());
            i += 1;
            continue;
        }
        if token == "--" {
            after_double_dash = true;
            i += 1;
            continue;
        }
        if let Some(rest) = token.strip_prefix("--") {
            if let Some((key, val)) = rest.split_once('=') {
                if allowed_bool_flags.contains(&key) {
                    match val {
                        "true" => {
                            bool_flags.insert(key.to_string());
                            bool_values.insert(key.to_string(), true);
                        }
                        "false" => {
                            bool_flags.remove(key);
                            bool_values.insert(key.to_string(), false);
                        }
                        _ => {
                            return Err(format!("Error: --{key} does not accept value {val:?}."));
                        }
                    }
                } else if allowed_value_flags.contains(&key) {
                    flag_values
                        .entry(key.to_string())
                        .or_default()
                        .push(val.to_string());
                } else {
                    return Err(format!("Error: unknown option --{key} for {command}."));
                }
                i += 1;
            } else if allowed_bool_flags.contains(&rest) {
                bool_flags.insert(rest.to_string());
                bool_values.insert(rest.to_string(), true);
                i += 1;
            } else if allowed_value_flags.contains(&rest) {
                if i + 1 >= args.len() || args[i + 1].starts_with("--") {
                    return Err(format!("Error: --{rest} requires a value."));
                }
                flag_values
                    .entry(rest.to_string())
                    .or_default()
                    .push(args[i + 1].clone());
                i += 2;
            } else {
                return Err(format!("Error: unknown option --{rest} for {command}."));
            }
        } else if token.starts_with('-') && token.len() > 1 {
            return Err(format!("Error: unknown option {token} for {command}."));
        } else {
            positional.push(token.clone());
            i += 1;
        }
    }

    Ok(ParsedArgs {
        positional,
        flag_values,
        bool_flags,
        bool_values,
    })
}

// ---------------------------------------------------------------------------
// JSON Pretty-Printer & Builders
// ---------------------------------------------------------------------------

fn to_pretty_json(value: &JsonValue) -> String {
    let mut out = String::new();
    write_pretty_json(value, 0, &mut out);
    out
}

fn write_pretty_json(value: &JsonValue, indent: usize, out: &mut String) {
    match value {
        JsonValue::Null | JsonValue::Bool(_) | JsonValue::Number(_) | JsonValue::String(_) => {
            out.push_str(&value.to_json_string());
        }
        JsonValue::Array(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push_str("[\n");
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    out.push_str(",\n");
                }
                push_indent(out, indent + 2);
                write_pretty_json(item, indent + 2, out);
            }
            out.push('\n');
            push_indent(out, indent);
            out.push(']');
        }
        JsonValue::Object(map) => {
            if map.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push_str("{\n");
            for (idx, (k, v)) in map.iter().enumerate() {
                if idx > 0 {
                    out.push_str(",\n");
                }
                push_indent(out, indent + 2);
                out.push_str(&JsonValue::from(k.as_str()).to_json_string());
                out.push_str(": ");
                write_pretty_json(v, indent + 2, out);
            }
            out.push('\n');
            push_indent(out, indent);
            out.push('}');
        }
    }
}

fn push_indent(out: &mut String, spaces: usize) {
    for _ in 0..spaces {
        out.push(' ');
    }
}

fn json_obj(entries: Vec<(&str, JsonValue)>) -> JsonValue {
    let mut map = BTreeMap::new();
    for (k, v) in entries {
        map.insert(k.to_string(), v);
    }
    JsonValue::Object(map)
}

// ---------------------------------------------------------------------------
// Shared Validation & Key Resolution
// ---------------------------------------------------------------------------

fn resolve_api_key_optional(parsed: &ParsedArgs) -> Result<(Option<String>, String), String> {
    let env_name = match parsed.last_flag("api-key-env") {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(
                    "Error: --api-key-env requires a non-empty environment variable name."
                        .to_string(),
                );
            }
            trimmed.to_string()
        }
        None => DEFAULT_API_KEY_ENV.to_string(),
    };

    if let Some(raw_key) = parsed.last_flag("api-key") {
        let trimmed = raw_key.trim();
        if trimmed.is_empty() {
            return Err("Error: --api-key requires a non-empty API key.".to_string());
        }
        return Ok((Some(trimmed.to_string()), "flag".to_string()));
    }

    if let Ok(env_val) = env::var(&env_name) {
        let trimmed = env_val.trim();
        if !trimmed.is_empty() {
            return Ok((Some(trimmed.to_string()), format!("env:{env_name}")));
        }
    }

    Ok((None, format!("env:{env_name}")))
}

fn require_api_key(parsed: &ParsedArgs) -> Result<String, String> {
    let (key, source) = resolve_api_key_optional(parsed)?;
    match key {
        Some(k) => Ok(k),
        None => {
            let env_name = source.strip_prefix("env:").unwrap_or(DEFAULT_API_KEY_ENV);
            Err(format!(
                "Error: API key is required. Set {env_name} or pass --api-key <key>."
            ))
        }
    }
}

fn parse_int_in_range(raw: &str, min: i64, max: i64, flag: &str) -> Result<i64, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!(
            "Error: --{flag} must be an integer between {min} and {max}."
        ));
    }
    let val = trimmed
        .parse::<i64>()
        .map_err(|_| format!("Error: --{flag} must be an integer between {min} and {max}."))?;
    if val < min || val > max {
        return Err(format!(
            "Error: --{flag} must be an integer between {min} and {max}."
        ));
    }
    Ok(val)
}

fn validate_iso_date(raw: &str, flag: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes[..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || !bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        return Err(format!(
            "Error: --{flag} must be a valid YYYY-MM-DD date (got {raw:?})."
        ));
    }
    let year: u32 = trimmed[..4].parse().unwrap_or(0);
    let month: u32 = trimmed[5..7].parse().unwrap_or(0);
    let day: u32 = trimmed[8..10].parse().unwrap_or(0);
    let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        _ => 0,
    };
    if year < 1900 || max_day == 0 || day == 0 || day > max_day {
        return Err(format!(
            "Error: --{flag} must be a valid YYYY-MM-DD date (got {raw:?})."
        ));
    }
    Ok(trimmed.to_string())
}

fn format_dos_error(command: &str, err: &DosLawError) -> String {
    match err {
        DosLawError::Api(api) => {
            let mut meta = vec![format!("HTTP {}", api.status_code)];
            if let Some(code) = &api.code {
                meta.push(code.clone());
            }
            if let Some(etype) = &api.error_type {
                meta.push(etype.clone());
            }
            let mut suffix = Vec::new();
            if let Some(req_id) = &api.request_id {
                suffix.push(format!("request_id={req_id}"));
            }
            if let Some(retry_after) = api.retry_after_secs {
                suffix.push(format!("retry_after={retry_after}s"));
            }
            let suffix_str = if suffix.is_empty() {
                String::new()
            } else {
                format!(" [{}]", suffix.join(", "))
            };
            format!(
                "Error: {command} failed ({}): {}{suffix_str}",
                meta.join(", "),
                api.message
            )
        }
        other => format!("Error: {command} failed: {other}"),
    }
}

// ---------------------------------------------------------------------------
// Self-Contained Loopback Mock Server (REST /health + MCP 2025-03-26)
// ---------------------------------------------------------------------------

struct MockServer {
    addr: SocketAddr,
    shutdown: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl MockServer {
    fn start() -> io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let addr = listener.local_addr()?;
        let shutdown = Arc::new(AtomicBool::new(false));
        let shutdown_clone = Arc::clone(&shutdown);

        let handle = thread::spawn(move || {
            for stream_res in listener.incoming() {
                if shutdown_clone.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(stream) = stream_res {
                    let _ = handle_mock_connection(stream);
                }
            }
        });

        Ok(Self {
            addr,
            shutdown,
            handle: Some(handle),
        })
    }

    fn base_url(&self) -> String {
        format!("http://{}/v1/law", self.addr)
    }

    fn mcp_url(&self) -> String {
        format!("http://{}/mcp/law", self.addr)
    }
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn handle_mock_connection(mut stream: TcpStream) -> io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return write_http_response(&mut stream, 400, "Bad Request", &[], b"{}");
    }
    let method = parts[0];
    let path = parts[1].split('?').next().unwrap_or(parts[1]);

    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line)?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    let mut body = vec![0u8; content_length.min(1024 * 1024)];
    if !body.is_empty() {
        reader.read_exact(&mut body)?;
    }

    if method == "GET" && (path == "/v1/law/health" || path == "/health") {
        let payload = json_obj(vec![
            ("status", JsonValue::from("ok")),
            ("service", JsonValue::from("dos-law-mock")),
            ("version", JsonValue::from(SDK_VERSION)),
        ])
        .to_json_string();
        return write_http_response(
            &mut stream,
            200,
            "OK",
            &[("Content-Type", "application/json")],
            payload.as_bytes(),
        );
    }

    if method == "POST" && (path == "/mcp/law" || path == "/mcp") {
        return handle_mock_mcp_rpc(&mut stream, &body);
    }

    let err_payload = json_obj(vec![("error", JsonValue::from("not_found"))]).to_json_string();
    write_http_response(
        &mut stream,
        404,
        "Not Found",
        &[("Content-Type", "application/json")],
        err_payload.as_bytes(),
    )
}

fn handle_mock_mcp_rpc(stream: &mut TcpStream, body: &[u8]) -> io::Result<()> {
    let text = match std::str::from_utf8(body) {
        Ok(t) => t,
        Err(_) => {
            let err = json_rpc_error(JsonValue::Null, -32700, "Invalid UTF-8 body");
            return write_http_response(
                stream,
                400,
                "Bad Request",
                &[("Content-Type", "application/json")],
                err.to_json_string().as_bytes(),
            );
        }
    };
    let req = match JsonValue::parse(text) {
        Ok(v) => v,
        Err(_) => {
            let err = json_rpc_error(JsonValue::Null, -32700, "Parse error");
            return write_http_response(
                stream,
                400,
                "Bad Request",
                &[("Content-Type", "application/json")],
                err.to_json_string().as_bytes(),
            );
        }
    };

    let rpc_method = req.get_str("method").unwrap_or("");
    let id = req.get("id").cloned().unwrap_or(JsonValue::Null);

    if rpc_method == "notifications/initialized" {
        return write_http_response(
            stream,
            202,
            "Accepted",
            &[("Mcp-Session-Id", MOCK_SESSION_ID)],
            b"",
        );
    }

    let result_envelope = match rpc_method {
        "initialize" => json_rpc_result(
            id,
            json_obj(vec![
                ("protocolVersion", JsonValue::from(MCP_PROTOCOL_VERSION)),
                (
                    "capabilities",
                    json_obj(vec![("tools", JsonValue::object())]),
                ),
                (
                    "serverInfo",
                    json_obj(vec![
                        ("name", JsonValue::from("dos-law-mock-mcp")),
                        ("version", JsonValue::from(SDK_VERSION)),
                    ]),
                ),
            ]),
        ),
        "ping" => json_rpc_result(id, JsonValue::object()),
        "tools/list" => {
            let tools: Vec<JsonValue> = CANONICAL_MCP_TOOLS
                .iter()
                .map(|name| {
                    json_obj(vec![
                        ("name", JsonValue::from(*name)),
                        (
                            "description",
                            JsonValue::from(format!("DOS Legal Core MCP tool `{name}`")),
                        ),
                        (
                            "inputSchema",
                            json_obj(vec![("type", JsonValue::from("object"))]),
                        ),
                    ])
                })
                .collect();
            json_rpc_result(id, json_obj(vec![("tools", JsonValue::Array(tools))]))
        }
        "tools/call" => {
            let tool_name = req
                .get("params")
                .and_then(|p| p.get_str("name"))
                .unwrap_or("");
            if !CANONICAL_MCP_TOOLS.contains(&tool_name) {
                json_rpc_error(id, -32602, &format!("Unknown tool: {tool_name}"))
            } else {
                let args = req
                    .get("params")
                    .and_then(|p| p.get("arguments"))
                    .cloned()
                    .unwrap_or_else(JsonValue::object);
                let fixture = build_mock_tool_fixture(tool_name, &args);
                let fixture_text = fixture.to_json_string();
                json_rpc_result(
                    id,
                    json_obj(vec![
                        (
                            "content",
                            JsonValue::Array(vec![json_obj(vec![
                                ("type", JsonValue::from("text")),
                                ("text", JsonValue::from(fixture_text)),
                            ])]),
                        ),
                        ("structuredContent", fixture),
                        ("isError", JsonValue::from(false)),
                    ]),
                )
            }
        }
        other => json_rpc_error(id, -32601, &format!("Method not found: {other}")),
    };

    write_http_response(
        stream,
        200,
        "OK",
        &[
            ("Content-Type", "application/json"),
            ("Mcp-Session-Id", MOCK_SESSION_ID),
        ],
        result_envelope.to_json_string().as_bytes(),
    )
}

fn json_rpc_result(id: JsonValue, result: JsonValue) -> JsonValue {
    json_obj(vec![
        ("jsonrpc", JsonValue::from("2.0")),
        ("id", id),
        ("result", result),
    ])
}

fn json_rpc_error(id: JsonValue, code: i64, message: &str) -> JsonValue {
    json_obj(vec![
        ("jsonrpc", JsonValue::from("2.0")),
        ("id", id),
        (
            "error",
            json_obj(vec![
                ("code", JsonValue::from(code)),
                ("message", JsonValue::from(message)),
            ]),
        ),
    ])
}

fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> io::Result<()> {
    let mut head = format!("HTTP/1.1 {status} {reason}\r\n");
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str(&format!(
        "Content-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    ));
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

fn build_mock_tool_fixture(tool_name: &str, args: &JsonValue) -> JsonValue {
    match tool_name {
        "search_laws" => json_obj(vec![
            ("query_as_of_date", JsonValue::from("2026-01-01")),
            ("answer_mode", JsonValue::from("grounded")),
            ("confidence", JsonValue::from("high")),
            (
                "evidence",
                JsonValue::Array(vec![json_obj(vec![
                    ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
                    ("doc_number", JsonValue::from("123/2020/ND-CP")),
                    ("quality_tier", JsonValue::from("gold")),
                    ("effectiveness_at_date", JsonValue::from("effective")),
                    (
                        "excerpt",
                        JsonValue::from(
                            "Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
                        ),
                    ),
                ])]),
            ),
            (
                "echo_query",
                JsonValue::from(args.get_str("query").unwrap_or("")),
            ),
        ]),
        "verify_citation" => json_obj(vec![
            ("verdict", JsonValue::from("supported")),
            ("confidence", JsonValue::from("high")),
            (
                "cited_doc_number",
                JsonValue::from(args.get_str("cited_doc_number").unwrap_or("123/2020/ND-CP")),
            ),
            (
                "matched_node_uri",
                JsonValue::from("vn/nd/2020/123-nd-cp/art-10"),
            ),
            ("as_of_date", JsonValue::from("2026-01-01")),
        ]),
        "check_effectiveness" => json_obj(vec![
            (
                "uri",
                JsonValue::from(
                    args.get_str("doc_uri_or_node_uri")
                        .unwrap_or("vn/nd/2020/123-nd-cp"),
                ),
            ),
            ("as_of_date", JsonValue::from("2026-01-01")),
            ("effectiveness_status", JsonValue::from("effective")),
        ]),
        "assess_regulatory_impact" => json_obj(vec![
            (
                "target_uri",
                JsonValue::from(
                    args.get_str("node_uri")
                        .or_else(|| args.get_str("doc_uri"))
                        .unwrap_or("vn/nd/2020/123-nd-cp/art-10"),
                ),
            ),
            ("impact_level", JsonValue::from("medium")),
            ("human_review_required", JsonValue::from(true)),
            ("affected_obligations", JsonValue::Array(vec![])),
        ]),
        "search_precedents" => json_obj(vec![
            (
                "items",
                JsonValue::Array(vec![json_obj(vec![
                    ("slug", JsonValue::from("an-le-so-01-2016-al")),
                    ("precedent_number", JsonValue::from("Án lệ số 01/2016/AL")),
                    ("status", JsonValue::from("active")),
                    ("domain_slug", JsonValue::from("dan-su")),
                ])]),
            ),
            ("total", JsonValue::from(1i64)),
        ]),
        "search_templates" => json_obj(vec![
            (
                "items",
                JsonValue::Array(vec![json_obj(vec![
                    ("id", JsonValue::from("proc:1.000123-mau-01")),
                    ("title", JsonValue::from("Mẫu hợp đồng dịch vụ")),
                    ("source_type", JsonValue::from("procedure_attachment")),
                    ("effectiveness_status", JsonValue::from("valid")),
                ])]),
            ),
            (
                "pagination",
                json_obj(vec![
                    ("page", JsonValue::from(1i64)),
                    ("limit", JsonValue::from(5i64)),
                    ("total_items", JsonValue::from(1i64)),
                    ("total_pages", JsonValue::from(1i64)),
                ]),
            ),
        ]),
        other => json_obj(vec![
            ("ok", JsonValue::from(true)),
            ("tool", JsonValue::from(other)),
        ]),
    }
}

// ---------------------------------------------------------------------------
// Subcommand 1: doctor
// ---------------------------------------------------------------------------

fn run_doctor(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{DOCTOR_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "doctor",
        &[
            "base-url",
            "mcp-url",
            "mcp-endpoint",
            "api-key",
            "api-key-env",
        ],
        &["mock", "offline", "json"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let io = build_redactor_from_parsed(&parsed);

    if !parsed.positional.is_empty() {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for doctor.",
            parsed.positional[0]
        ));
        return EXIT_USAGE;
    }

    let is_mock = parsed.has_bool("mock");
    let is_offline = parsed.has_bool("offline");
    let as_json = parsed.has_bool("json");

    if is_mock && is_offline {
        io.stderr("Error: --mock and --offline are mutually exclusive.");
        return EXIT_USAGE;
    }

    if parsed.has_flag("mcp-url") && parsed.has_flag("mcp-endpoint") {
        io.stderr("Error: specify either --mcp-url or --mcp-endpoint, not both.");
        return EXIT_USAGE;
    }

    let (resolved_key, key_source) = match resolve_api_key_optional(&parsed) {
        Ok(v) => v,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let _mock_server = if is_mock {
        match MockServer::start() {
            Ok(srv) => Some(srv),
            Err(e) => {
                io.stderr(&format!("Error: failed to start mock server: {e}"));
                return EXIT_FAILURE;
            }
        }
    } else {
        None
    };

    let raw_base_url = if let Some(ref srv) = _mock_server {
        parsed
            .last_flag("base-url")
            .map(ToString::to_string)
            .unwrap_or_else(|| srv.base_url())
    } else {
        parsed
            .last_flag("base-url")
            .unwrap_or(DEFAULT_BASE_URL)
            .to_string()
    };

    let raw_mcp_url = if let Some(ref srv) = _mock_server {
        parsed
            .last_flag("mcp-url")
            .or_else(|| parsed.last_flag("mcp-endpoint"))
            .map(ToString::to_string)
            .unwrap_or_else(|| srv.mcp_url())
    } else {
        parsed
            .last_flag("mcp-url")
            .or_else(|| parsed.last_flag("mcp-endpoint"))
            .unwrap_or(DEFAULT_MCP_URL)
            .to_string()
    };

    let mut checks: Vec<JsonValue> = Vec::new();
    let mut all_ok = true;

    // 1. SDK version
    checks.push(json_obj(vec![
        ("name", JsonValue::from("sdk_version")),
        ("ok", JsonValue::from(true)),
        ("detail", JsonValue::from(SDK_VERSION)),
    ]));

    // 2. Base URL safety
    let valid_base_url = match validate_endpoint_url(&raw_base_url, "base_url") {
        Ok(u) => {
            checks.push(json_obj(vec![
                ("name", JsonValue::from("base_url")),
                ("ok", JsonValue::from(true)),
                ("detail", JsonValue::from(u.as_str())),
            ]));
            Some(u)
        }
        Err(e) => {
            all_ok = false;
            checks.push(json_obj(vec![
                ("name", JsonValue::from("base_url")),
                ("ok", JsonValue::from(false)),
                ("detail", JsonValue::from(e.to_string())),
            ]));
            None
        }
    };

    // 3. MCP URL safety
    let valid_mcp_url = match validate_endpoint_url(&raw_mcp_url, "mcp_url") {
        Ok(u) => {
            checks.push(json_obj(vec![
                ("name", JsonValue::from("mcp_url")),
                ("ok", JsonValue::from(true)),
                ("detail", JsonValue::from(u.as_str())),
            ]));
            Some(u)
        }
        Err(e) => {
            all_ok = false;
            checks.push(json_obj(vec![
                ("name", JsonValue::from("mcp_url")),
                ("ok", JsonValue::from(false)),
                ("detail", JsonValue::from(e.to_string())),
            ]));
            None
        }
    };

    // 4. API key presence & prefix (strictly redacted)
    let (effective_key, effective_source) = if is_mock && resolved_key.is_none() {
        (Some(MOCK_API_KEY.to_string()), "mock".to_string())
    } else {
        (resolved_key, key_source)
    };
    let key_present = effective_key.is_some();
    let key_prefix_ok = effective_key
        .as_deref()
        .is_some_and(|k| k.starts_with("dos_sk_"));

    let key_check_ok = if is_offline { true } else { key_present };
    if !key_check_ok {
        all_ok = false;
    }
    let key_detail = if !key_present {
        format!("missing ({effective_source})")
    } else if key_prefix_ok {
        format!("present, prefix dos_sk_ ok (redacted, source={effective_source})")
    } else {
        format!("present, non-standard prefix (redacted, source={effective_source})")
    };
    checks.push(json_obj(vec![
        ("name", JsonValue::from("api_key")),
        ("ok", JsonValue::from(key_check_ok)),
        ("present", JsonValue::from(key_present)),
        ("prefix_valid", JsonValue::from(key_prefix_ok)),
        ("detail", JsonValue::from(key_detail.as_str())),
    ]));

    // 5. REST /health & MCP checks
    if is_offline {
        for name in ["rest_health", "mcp_initialize", "mcp_tools_list"] {
            checks.push(json_obj(vec![
                ("name", JsonValue::from(name)),
                ("ok", JsonValue::from(true)),
                ("skipped", JsonValue::from(true)),
                ("detail", JsonValue::from("skipped in --offline mode")),
            ]));
        }
    } else if let (Some(base_url), Some(mcp_url), Some(api_key)) = (
        valid_base_url.as_deref(),
        valid_mcp_url.as_deref(),
        effective_key.as_deref(),
    ) {
        // REST /health
        let transport = StdHttpTransport::new();
        let health_url = format!("{base_url}/health");
        let health_req = HttpRequest {
            method: "GET".to_string(),
            url: health_url,
            headers: vec![
                ("Authorization".to_string(), format!("Bearer {api_key}")),
                ("Accept".to_string(), "application/json".to_string()),
                ("User-Agent".to_string(), DEFAULT_USER_AGENT.to_string()),
            ],
            body: None,
            timeout: Duration::from_secs(10),
        };
        match transport.send(&health_req) {
            Ok(resp) if (200..300).contains(&resp.status_code) => {
                checks.push(json_obj(vec![
                    ("name", JsonValue::from("rest_health")),
                    ("ok", JsonValue::from(true)),
                    ("status_code", JsonValue::from(i64::from(resp.status_code))),
                    (
                        "detail",
                        JsonValue::from(format!("HTTP {}", resp.status_code)),
                    ),
                ]));
            }
            Ok(resp) => {
                all_ok = false;
                checks.push(json_obj(vec![
                    ("name", JsonValue::from("rest_health")),
                    ("ok", JsonValue::from(false)),
                    ("status_code", JsonValue::from(i64::from(resp.status_code))),
                    (
                        "detail",
                        JsonValue::from(format!("unexpected HTTP {}", resp.status_code)),
                    ),
                ]));
            }
            Err(e) => {
                all_ok = false;
                checks.push(json_obj(vec![
                    ("name", JsonValue::from("rest_health")),
                    ("ok", JsonValue::from(false)),
                    ("detail", JsonValue::from(e.to_string())),
                ]));
            }
        }

        // MCP initialize + tools/list
        let mcp_cfg = DosLawMcpClientConfig::new(api_key)
            .with_endpoint(mcp_url)
            .with_timeout(Duration::from_secs(10))
            .with_max_retries(0);
        match DosLawMcpClient::with_config(mcp_cfg) {
            Ok(mcp) => match mcp.initialize() {
                Ok(init_res) => {
                    let proto = init_res
                        .get_str("protocolVersion")
                        .unwrap_or("unknown")
                        .to_string();
                    checks.push(json_obj(vec![
                        ("name", JsonValue::from("mcp_initialize")),
                        ("ok", JsonValue::from(true)),
                        ("protocol_version", JsonValue::from(proto.as_str())),
                        (
                            "detail",
                            JsonValue::from(format!("protocolVersion={proto}")),
                        ),
                    ]));

                    match mcp.list_tools() {
                        Ok(list_res) => {
                            let (count, missing) = inspect_mcp_tools(&list_res);
                            let tools_ok = missing.is_empty();
                            if !tools_ok {
                                all_ok = false;
                            }
                            let detail = if tools_ok {
                                format!(
                                    "{count}/{} canonical MCP tools present",
                                    CANONICAL_MCP_TOOLS.len()
                                )
                            } else {
                                format!("missing {} tool(s): {}", missing.len(), missing.join(", "))
                            };
                            checks.push(json_obj(vec![
                                ("name", JsonValue::from("mcp_tools_list")),
                                ("ok", JsonValue::from(tools_ok)),
                                ("tool_count", JsonValue::from(count)),
                                (
                                    "expected_tool_count",
                                    JsonValue::from(CANONICAL_MCP_TOOLS.len()),
                                ),
                                ("missing_tools", JsonValue::from(missing)),
                                ("detail", JsonValue::from(detail)),
                            ]));
                        }
                        Err(e) => {
                            all_ok = false;
                            checks.push(json_obj(vec![
                                ("name", JsonValue::from("mcp_tools_list")),
                                ("ok", JsonValue::from(false)),
                                ("detail", JsonValue::from(e.to_string())),
                            ]));
                        }
                    }
                }
                Err(e) => {
                    all_ok = false;
                    checks.push(json_obj(vec![
                        ("name", JsonValue::from("mcp_initialize")),
                        ("ok", JsonValue::from(false)),
                        ("detail", JsonValue::from(e.to_string())),
                    ]));
                    checks.push(json_obj(vec![
                        ("name", JsonValue::from("mcp_tools_list")),
                        ("ok", JsonValue::from(false)),
                        (
                            "detail",
                            JsonValue::from("skipped after initialize failure"),
                        ),
                    ]));
                }
            },
            Err(e) => {
                all_ok = false;
                checks.push(json_obj(vec![
                    ("name", JsonValue::from("mcp_initialize")),
                    ("ok", JsonValue::from(false)),
                    ("detail", JsonValue::from(e.to_string())),
                ]));
            }
        }
    }

    let mode = if is_mock {
        "mock"
    } else if is_offline {
        "offline"
    } else {
        "live"
    };

    let report = json_obj(vec![
        ("ok", JsonValue::from(all_ok)),
        ("mode", JsonValue::from(mode)),
        ("sdk_version", JsonValue::from(SDK_VERSION)),
        (
            "base_url",
            JsonValue::from(valid_base_url.as_deref().unwrap_or(raw_base_url.as_str())),
        ),
        (
            "mcp_url",
            JsonValue::from(valid_mcp_url.as_deref().unwrap_or(raw_mcp_url.as_str())),
        ),
        (
            "api_key",
            json_obj(vec![
                ("present", JsonValue::from(key_present)),
                ("prefix_valid", JsonValue::from(key_prefix_ok)),
                ("source", JsonValue::from(effective_source)),
            ]),
        ),
        ("checks", JsonValue::Array(checks.clone())),
    ]);

    if as_json {
        io.stdout(&to_pretty_json(&report));
    } else {
        io.stdout(&format!(
            "dos-law-check doctor (mode={mode}, sdk={SDK_VERSION}) — {}",
            if all_ok { "PASS" } else { "FAIL" }
        ));
        for item in &checks {
            let name = item.get_str("name").unwrap_or("check");
            let ok = item.get_bool("ok").unwrap_or(false);
            let skipped = item.get_bool("skipped").unwrap_or(false);
            let detail = item.get_str("detail").unwrap_or("");
            let tag = if skipped {
                "SKIP"
            } else if ok {
                "OK"
            } else {
                "FAIL"
            };
            io.stdout(&format!("  [{tag}] {name}: {detail}"));
        }
    }

    if all_ok {
        EXIT_OK
    } else {
        EXIT_FAILURE
    }
}

fn inspect_mcp_tools(list_result: &JsonValue) -> (usize, Vec<String>) {
    let mut found = BTreeSet::new();
    if let Some(tools) = list_result.get_array("tools") {
        for tool in tools {
            if let Some(name) = tool.get_str("name") {
                found.insert(name.to_string());
            }
        }
    }
    let missing: Vec<String> = CANONICAL_MCP_TOOLS
        .iter()
        .filter(|expected| !found.contains(**expected))
        .map(|s| (*s).to_string())
        .collect();
    (found.len(), missing)
}

// ---------------------------------------------------------------------------
// Subcommand 2: mcp-test
// ---------------------------------------------------------------------------

fn safe_smoke_tools() -> Vec<(&'static str, JsonValue)> {
    vec![
        (
            "search_laws",
            json_obj(vec![
                ("query", JsonValue::from("hóa đơn điện tử")),
                ("limit", JsonValue::from(1i64)),
            ]),
        ),
        (
            "verify_citation",
            json_obj(vec![
                (
                    "claim_text",
                    JsonValue::from(
                        "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
                    ),
                ),
                ("cited_doc_number", JsonValue::from("123/2020/ND-CP")),
                ("cited_article", JsonValue::from("10")),
                ("as_of_date", JsonValue::from("2026-01-01")),
            ]),
        ),
        (
            "check_effectiveness",
            json_obj(vec![
                (
                    "doc_uri_or_node_uri",
                    JsonValue::from("vn/nd/2020/123-nd-cp"),
                ),
                ("as_of_date", JsonValue::from("2026-01-01")),
            ]),
        ),
        (
            "assess_regulatory_impact",
            json_obj(vec![
                ("node_uri", JsonValue::from("vn/nd/2020/123-nd-cp/art-10")),
                ("date_a", JsonValue::from("2024-01-01")),
                ("date_b", JsonValue::from("2025-07-01")),
                (
                    "entity_profile",
                    json_obj(vec![("entity_type", JsonValue::from("sme"))]),
                ),
                (
                    "domains",
                    JsonValue::Array(vec![JsonValue::from("tax"), JsonValue::from("e-invoices")]),
                ),
            ]),
        ),
        (
            "search_precedents",
            json_obj(vec![
                ("domain", JsonValue::from("dan-su")),
                ("status", JsonValue::from("active")),
                ("limit", JsonValue::from(5i64)),
            ]),
        ),
        (
            "search_templates",
            json_obj(vec![
                ("q", JsonValue::from("hợp đồng")),
                ("status", JsonValue::from("valid")),
                ("limit", JsonValue::from(5i64)),
            ]),
        ),
    ]
}

fn run_mcp_test(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{MCP_TEST_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "mcp-test",
        &[
            "endpoint",
            "api-key",
            "api-key-env",
            "tool",
            "args",
            "timeout-ms",
        ],
        &["mock", "all", "json"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let io = build_redactor_from_parsed(&parsed);

    if !parsed.positional.is_empty() {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for mcp-test.",
            parsed.positional[0]
        ));
        return EXIT_USAGE;
    }

    let is_mock = parsed.has_bool("mock");
    let run_all = parsed.has_bool("all");
    let as_json = parsed.has_bool("json");

    if run_all && parsed.has_flag("tool") {
        io.stderr("Error: --all and --tool cannot be combined.");
        return EXIT_USAGE;
    }

    let timeout_ms = match parsed.last_flag("timeout-ms") {
        Some(raw) => match parse_int_in_range(raw, 100, 120_000, "timeout-ms") {
            Ok(v) => v as u64,
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        },
        None => DEFAULT_MCP_TEST_TIMEOUT_MS,
    };

    let custom_tool_plan: Option<(String, JsonValue)> = if let Some(tool_name) =
        parsed.last_flag("tool")
    {
        let clean = tool_name.trim();
        if clean.is_empty() {
            io.stderr("Error: --tool requires a non-empty tool name.");
            return EXIT_USAGE;
        }
        if clean == "subscribe_changes" {
            io.stderr(
                "Error: mutating tool `subscribe_changes` is blocked in mcp-test to prevent unintended side effects.",
            );
            return EXIT_USAGE;
        }
        let args_val = match parsed.last_flag("args") {
            Some(raw_json) => match JsonValue::parse(raw_json) {
                Ok(v) if v.as_object().is_some() => v,
                Ok(_) => {
                    io.stderr("Error: --args must be a JSON object.");
                    return EXIT_USAGE;
                }
                Err(e) => {
                    io.stderr(&format!("Error: invalid --args JSON: {e}"));
                    return EXIT_USAGE;
                }
            },
            None => JsonValue::object(),
        };
        Some((clean.to_string(), args_val))
    } else {
        if parsed.has_flag("args") {
            io.stderr("Error: --args requires --tool <name>.");
            return EXIT_USAGE;
        }
        None
    };

    let _mock_server = if is_mock {
        match MockServer::start() {
            Ok(srv) => Some(srv),
            Err(e) => {
                io.stderr(&format!("Error: failed to start mock MCP server: {e}"));
                return EXIT_FAILURE;
            }
        }
    } else {
        None
    };

    let endpoint_raw = if let Some(ref srv) = _mock_server {
        parsed
            .last_flag("endpoint")
            .map(ToString::to_string)
            .unwrap_or_else(|| srv.mcp_url())
    } else {
        parsed
            .last_flag("endpoint")
            .unwrap_or(DEFAULT_MCP_URL)
            .to_string()
    };

    let endpoint = match validate_endpoint_url(&endpoint_raw, "endpoint") {
        Ok(u) => u,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let api_key = if is_mock {
        match resolve_api_key_optional(&parsed) {
            Ok((Some(k), _)) => k,
            Ok((None, _)) => MOCK_API_KEY.to_string(),
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    } else {
        match require_api_key(&parsed) {
            Ok(k) => k,
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    };

    let mcp = match DosLawMcpClient::with_config(
        DosLawMcpClientConfig::new(&api_key)
            .with_endpoint(&endpoint)
            .with_timeout(Duration::from_millis(timeout_ms))
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let total_start = Instant::now();
    let mut steps: Vec<JsonValue> = Vec::new();
    let mut all_ok = true;
    let mut protocol_version: Option<String> = None;
    let mut tool_count: usize = 0;
    let mut missing_tools: Vec<String> = Vec::new();

    // Step 1: initialize
    let t0 = Instant::now();
    match mcp.initialize() {
        Ok(init_res) => {
            let dur = t0.elapsed().as_millis() as i64;
            let proto = init_res
                .get_str("protocolVersion")
                .unwrap_or("unknown")
                .to_string();
            protocol_version = Some(proto.clone());
            steps.push(json_obj(vec![
                ("name", JsonValue::from("initialize")),
                ("ok", JsonValue::from(true)),
                ("duration_ms", JsonValue::from(dur)),
                (
                    "detail",
                    JsonValue::from(format!("protocolVersion={proto}")),
                ),
            ]));
        }
        Err(e) => {
            all_ok = false;
            let dur = t0.elapsed().as_millis() as i64;
            steps.push(json_obj(vec![
                ("name", JsonValue::from("initialize")),
                ("ok", JsonValue::from(false)),
                ("duration_ms", JsonValue::from(dur)),
                ("detail", JsonValue::from("initialize failed")),
                ("error", JsonValue::from(e.to_string())),
            ]));
        }
    }

    // Step 2: tools/list
    if all_ok {
        let t1 = Instant::now();
        match mcp.list_tools() {
            Ok(list_res) => {
                let dur = t1.elapsed().as_millis() as i64;
                let (count, missing) = inspect_mcp_tools(&list_res);
                tool_count = count;
                missing_tools = missing.clone();
                let list_ok = missing.is_empty();
                if !list_ok {
                    all_ok = false;
                }
                let detail = if list_ok {
                    format!(
                        "{count}/{} canonical MCP tools verified",
                        CANONICAL_MCP_TOOLS.len()
                    )
                } else {
                    format!("missing {} tool(s): {}", missing.len(), missing.join(", "))
                };
                steps.push(json_obj(vec![
                    ("name", JsonValue::from("tools/list")),
                    ("ok", JsonValue::from(list_ok)),
                    ("duration_ms", JsonValue::from(dur)),
                    ("detail", JsonValue::from(detail)),
                ]));
            }
            Err(e) => {
                all_ok = false;
                let dur = t1.elapsed().as_millis() as i64;
                steps.push(json_obj(vec![
                    ("name", JsonValue::from("tools/list")),
                    ("ok", JsonValue::from(false)),
                    ("duration_ms", JsonValue::from(dur)),
                    ("detail", JsonValue::from("tools/list failed")),
                    ("error", JsonValue::from(e.to_string())),
                ]));
            }
        }
    }

    // Step 3: tools/call (6 safe read-only tools by default / --all, or single --tool)
    if all_ok {
        let tool_calls: Vec<(String, JsonValue)> = if let Some((name, args_val)) = custom_tool_plan
        {
            vec![(name, args_val)]
        } else {
            safe_smoke_tools()
                .into_iter()
                .map(|(n, a)| (n.to_string(), a))
                .collect()
        };

        for (tool_name, tool_args) in tool_calls {
            let step_name = format!("tools/call:{tool_name}");
            let t_step = Instant::now();
            match mcp.call_tool(&tool_name, tool_args) {
                Ok(res) => {
                    let dur = t_step.elapsed().as_millis() as i64;
                    let is_err = res.get_bool("isError").unwrap_or(false);
                    if is_err {
                        all_ok = false;
                        steps.push(json_obj(vec![
                            ("name", JsonValue::from(step_name)),
                            ("ok", JsonValue::from(false)),
                            ("duration_ms", JsonValue::from(dur)),
                            ("detail", JsonValue::from("tool returned isError=true")),
                        ]));
                    } else {
                        steps.push(json_obj(vec![
                            ("name", JsonValue::from(step_name)),
                            ("ok", JsonValue::from(true)),
                            ("duration_ms", JsonValue::from(dur)),
                            ("detail", JsonValue::from("ok")),
                        ]));
                    }
                }
                Err(e) => {
                    all_ok = false;
                    let dur = t_step.elapsed().as_millis() as i64;
                    steps.push(json_obj(vec![
                        ("name", JsonValue::from(step_name)),
                        ("ok", JsonValue::from(false)),
                        ("duration_ms", JsonValue::from(dur)),
                        ("detail", JsonValue::from("tool call failed")),
                        ("error", JsonValue::from(e.to_string())),
                    ]));
                }
            }
        }
    }

    let total_duration_ms = total_start.elapsed().as_millis() as i64;
    let mode = if is_mock { "mock" } else { "live" };

    let report = json_obj(vec![
        ("ok", JsonValue::from(all_ok)),
        ("mode", JsonValue::from(mode)),
        ("endpoint", JsonValue::from(endpoint.as_str())),
        (
            "protocol_version",
            protocol_version
                .as_deref()
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        (
            "session_id",
            mcp.session_id()
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        ("tool_count", JsonValue::from(tool_count)),
        (
            "expected_tool_count",
            JsonValue::from(CANONICAL_MCP_TOOLS.len()),
        ),
        ("missing_tools", JsonValue::from(missing_tools)),
        ("steps", JsonValue::Array(steps.clone())),
        ("total_duration_ms", JsonValue::from(total_duration_ms)),
    ]);

    if as_json {
        io.stdout(&to_pretty_json(&report));
    } else {
        io.stdout(&format!(
            "dos-law-check mcp-test (mode={mode}, endpoint={endpoint}) — {} ({total_duration_ms}ms)",
            if all_ok { "PASS" } else { "FAIL" }
        ));
        for step in &steps {
            let name = step.get_str("name").unwrap_or("step");
            let ok = step.get_bool("ok").unwrap_or(false);
            let dur = step.get_i64("duration_ms").unwrap_or(0);
            let detail = step.get_str("detail").unwrap_or("");
            let tag = if ok { "OK" } else { "FAIL" };
            if let Some(err) = step.get_str("error") {
                io.stdout(&format!("  [{tag}] {name} ({dur}ms): {detail} — {err}"));
            } else {
                io.stdout(&format!("  [{tag}] {name} ({dur}ms): {detail}"));
            }
        }
    }

    if all_ok {
        EXIT_OK
    } else {
        EXIT_FAILURE
    }
}

// ---------------------------------------------------------------------------
// Subcommand 3: templates
// ---------------------------------------------------------------------------

fn run_templates(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{TEMPLATES_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "templates",
        &[
            "query",
            "id",
            "docx",
            "out",
            "source-type",
            "status",
            "domain",
            "as-of",
            "page",
            "limit",
            "validate-id",
            "check-url",
            "base-url",
            "api-key",
            "api-key-env",
        ],
        &["force", "json"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let io = build_redactor_from_parsed(&parsed);
    let as_json = parsed.has_bool("json");
    let force = parsed.has_bool("force");

    let has_validate_id = parsed.has_flag("validate-id");
    let has_check_url = parsed.has_flag("check-url");
    let has_id = parsed.has_flag("id");
    let has_docx = parsed.has_flag("docx");

    let mut active_modes = Vec::new();
    if has_validate_id {
        active_modes.push("--validate-id");
    }
    if has_check_url {
        active_modes.push("--check-url");
    }
    if has_id {
        active_modes.push("--id");
    }
    if has_docx {
        active_modes.push("--docx");
    }
    if active_modes.len() > 1 {
        io.stderr(&format!(
            "Error: {} are mutually exclusive; specify only one mode.",
            active_modes.join(" and ")
        ));
        return EXIT_USAGE;
    }

    // Mode A: Offline --validate-id (zero network, no API key required)
    if let Some(raw_id) = parsed.last_flag("validate-id") {
        if !parsed.positional.is_empty() {
            io.stderr(&format!(
                "Error: unexpected argument {:?} with --validate-id.",
                parsed.positional[0]
            ));
            return EXIT_USAGE;
        }
        for key in parsed.flag_values.keys() {
            if key != "validate-id" {
                io.stderr(&format!(
                    "Error: --{key} cannot be combined with --validate-id."
                ));
                return EXIT_USAGE;
            }
        }
        if force {
            io.stderr("Error: --force cannot be combined with --validate-id.");
            return EXIT_USAGE;
        }

        let trimmed = raw_id.trim();
        let valid = is_valid_template_id(raw_id);
        if valid {
            let is_curated = is_valid_curated_template_id(trimmed);
            let prefix = if is_curated {
                "curated"
            } else if trimmed.starts_with("proc:") {
                "proc"
            } else {
                "app"
            };
            let source_type = if is_curated {
                "curated_contract"
            } else if prefix == "proc" {
                "procedure_attachment"
            } else {
                "statutory_appendix"
            };
            if as_json {
                let out = json_obj(vec![
                    ("valid", JsonValue::from(true)),
                    ("id", JsonValue::from(trimmed)),
                    ("prefix", JsonValue::from(prefix)),
                    ("source_type", JsonValue::from(source_type)),
                    ("isCurated", JsonValue::from(is_curated)),
                ]);
                io.stdout(&to_pretty_json(&out));
            } else {
                io.stdout(&format!("VALID template ID: {trimmed} ({source_type})"));
            }
            return EXIT_OK;
        }
        let reason = "Template ID must match ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).";
        if as_json {
            let out = json_obj(vec![
                ("valid", JsonValue::from(false)),
                ("id", JsonValue::from(raw_id)),
                ("isCurated", JsonValue::from(false)),
                ("reason", JsonValue::from(reason)),
            ]);
            io.stdout(&to_pretty_json(&out));
        } else {
            io.stdout(&format!("INVALID template ID: {raw_id:?} — {reason}"));
        }
        return EXIT_FAILURE;
    }

    // Mode B: Offline --check-url (zero network, no API key required)
    if let Some(raw_url) = parsed.last_flag("check-url") {
        if !parsed.positional.is_empty() {
            io.stderr(&format!(
                "Error: unexpected argument {:?} with --check-url.",
                parsed.positional[0]
            ));
            return EXIT_USAGE;
        }
        for key in parsed.flag_values.keys() {
            if key != "check-url" {
                io.stderr(&format!(
                    "Error: --{key} cannot be combined with --check-url."
                ));
                return EXIT_USAGE;
            }
        }
        if force {
            io.stderr("Error: --force cannot be combined with --check-url.");
            return EXIT_USAGE;
        }

        if let Some(normalized) = sanitize_official_gov_download_url(raw_url) {
            let hostname = extract_url_host(&normalized).unwrap_or_default();
            if as_json {
                let out = json_obj(vec![
                    ("valid", JsonValue::from(true)),
                    ("official", JsonValue::from(true)),
                    ("url", JsonValue::from(raw_url)),
                    ("normalized_url", JsonValue::from(normalized.as_str())),
                    ("hostname", JsonValue::from(hostname.as_str())),
                ]);
                io.stdout(&to_pretty_json(&out));
            } else {
                io.stdout(&format!(
                    "SAFE official government URL: {normalized} (host: {hostname})"
                ));
            }
            return EXIT_OK;
        }
        let reason = "URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn.";
        if as_json {
            let out = json_obj(vec![
                ("valid", JsonValue::from(false)),
                ("official", JsonValue::from(false)),
                ("url", JsonValue::from(raw_url)),
                ("normalized_url", JsonValue::Null),
                ("reason", JsonValue::from(reason)),
            ]);
            io.stdout(&to_pretty_json(&out));
        } else {
            io.stdout(&format!("REJECTED URL: {raw_url:?} — {reason}"));
        }
        return EXIT_FAILURE;
    }

    // Network modes require valid --base-url and API key
    let raw_base_url = parsed.last_flag("base-url").unwrap_or(DEFAULT_BASE_URL);
    let base_url = match validate_endpoint_url(raw_base_url, "base_url") {
        Ok(u) => u,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    // Mode C: Binary DOCX download (--docx curated:<slug> [--out PATH] [--force])
    if let Some(raw_docx_id) = parsed.last_flag("docx") {
        if !parsed.positional.is_empty() {
            io.stderr(&format!(
                "Error: unexpected argument {:?} with --docx.",
                parsed.positional[0]
            ));
            return EXIT_USAGE;
        }
        for disallowed in [
            "query",
            "source-type",
            "status",
            "domain",
            "as-of",
            "page",
            "limit",
        ] {
            if parsed.has_flag(disallowed) {
                io.stderr(&format!(
                    "Error: --{disallowed} cannot be combined with --docx."
                ));
                return EXIT_USAGE;
            }
        }
        if !is_valid_curated_template_id(raw_docx_id) {
            io.stderr(&format!(
                "Error: invalid --docx {raw_docx_id:?}. Expected a curated template ID matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$."
            ));
            return EXIT_USAGE;
        }
        let trimmed_id = raw_docx_id.trim();

        let explicit_out = match parsed.last_flag("out") {
            Some(raw_out) => match validate_out_path(raw_out, force) {
                Ok(p) => Some(p),
                Err(msg) => {
                    io.stderr(&msg);
                    return EXIT_USAGE;
                }
            },
            None => None,
        };

        let download = match client.download_template_docx(trimmed_id) {
            Ok(d) => d,
            Err(e) => {
                io.stderr(&format_dos_error("templates", &e));
                return EXIT_FAILURE;
            }
        };

        if download.data.len() < 4 || &download.data[..4] != DOCX_ZIP_MAGIC {
            io.stderr(
                "Error: downloaded payload is not a valid .docx archive (missing PK\\x03\\x04 header).",
            );
            return EXIT_FAILURE;
        }

        let target_path = match explicit_out {
            Some(p) => p,
            None => {
                let default_name = sanitize_docx_filename(
                    download.filename.as_deref(),
                    trimmed_id.strip_prefix("curated:").unwrap_or("template"),
                );
                match validate_out_path(&default_name, force) {
                    Ok(p) => p,
                    Err(msg) => {
                        io.stderr(&msg);
                        return EXIT_FAILURE;
                    }
                }
            }
        };

        if let Err(msg) = write_docx_safely(&target_path, &download.data, force) {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }

        let display_path = target_path.to_string_lossy().to_string();
        if as_json {
            let out = json_obj(vec![
                ("ok", JsonValue::from(true)),
                ("id", JsonValue::from(trimmed_id)),
                ("out", JsonValue::from(display_path.as_str())),
                ("bytes", JsonValue::from(download.data.len())),
                ("content_type", JsonValue::from(download.content_type)),
                (
                    "filename",
                    download
                        .filename
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
            ]);
            io.stdout(&to_pretty_json(&out));
        } else {
            io.stdout(&format!(
                "Downloaded {trimmed_id} ({} bytes) -> {display_path}",
                download.data.len()
            ));
        }
        return EXIT_OK;
    }

    // Mode D: Detail (--id <id> [--as-of YYYY-MM-DD])
    if let Some(raw_id) = parsed.last_flag("id") {
        if !parsed.positional.is_empty() {
            io.stderr(&format!(
                "Error: unexpected argument {:?} with --id.",
                parsed.positional[0]
            ));
            return EXIT_USAGE;
        }
        for disallowed in [
            "query",
            "source-type",
            "status",
            "domain",
            "page",
            "limit",
            "out",
        ] {
            if parsed.has_flag(disallowed) {
                io.stderr(&format!(
                    "Error: --{disallowed} cannot be combined with --id."
                ));
                return EXIT_USAGE;
            }
        }
        if force {
            io.stderr("Error: --force cannot be combined with --id.");
            return EXIT_USAGE;
        }
        if !is_valid_template_id(raw_id) {
            io.stderr(&format!(
                "Error: invalid --id {raw_id:?}. Expected proc:..., app:..., or curated:..."
            ));
            return EXIT_USAGE;
        }
        let as_of = match parsed.last_flag("as-of") {
            Some(d) => match validate_iso_date(d, "as-of") {
                Ok(v) => Some(v),
                Err(msg) => {
                    io.stderr(&msg);
                    return EXIT_USAGE;
                }
            },
            None => None,
        };
        let detail = match client.get_template_by_id(raw_id.trim(), as_of.as_deref()) {
            Ok(d) => d,
            Err(e) => {
                io.stderr(&format_dos_error("templates", &e));
                return EXIT_FAILURE;
            }
        };
        if as_json {
            io.stdout(&to_pretty_json(&detail));
        } else {
            io.stdout(&format_template_detail(&detail));
        }
        return EXIT_OK;
    }

    // Mode E: List templates
    if parsed.has_flag("out") || force {
        io.stderr("Error: --out and --force are only valid with --docx.");
        return EXIT_USAGE;
    }
    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for templates.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let mut params = BTreeMap::new();
    let mut supplied_q = Vec::new();
    if let Some(pos) = parsed.positional.first() {
        supplied_q.push(pos.trim().to_string());
    }
    if let Some(vals) = parsed.flag_values.get("query") {
        for v in vals {
            supplied_q.push(v.trim().to_string());
        }
    }
    if !supplied_q.is_empty() {
        let unique: BTreeSet<&String> = supplied_q.iter().collect();
        if unique.len() > 1 {
            io.stderr(
                "Error: conflicting template query values supplied; pass only one of [query] or --query.",
            );
            return EXIT_USAGE;
        }
        if !supplied_q[0].is_empty() {
            params.insert("q".to_string(), JsonValue::from(supplied_q[0].as_str()));
        }
    }

    if let Some(st) = parsed.last_flag("source-type") {
        if !TEMPLATE_SOURCE_FILTERS.contains(&st) {
            io.stderr(&format!(
                "Error: --source-type must be one of: {}.",
                TEMPLATE_SOURCE_FILTERS.join(", ")
            ));
            return EXIT_USAGE;
        }
        params.insert("source_type".to_string(), JsonValue::from(st));
    }
    if let Some(status) = parsed.last_flag("status") {
        if !TEMPLATE_STATUS_FILTERS.contains(&status) {
            io.stderr(&format!(
                "Error: --status must be one of: {}.",
                TEMPLATE_STATUS_FILTERS.join(", ")
            ));
            return EXIT_USAGE;
        }
        params.insert("status".to_string(), JsonValue::from(status));
    }
    if let Some(domain) = parsed.last_flag("domain") {
        let trimmed = domain.trim();
        if trimmed.is_empty() {
            io.stderr("Error: --domain requires a non-empty value.");
            return EXIT_USAGE;
        }
        params.insert("domain".to_string(), JsonValue::from(trimmed));
    }
    if let Some(as_of) = parsed.last_flag("as-of") {
        match validate_iso_date(as_of, "as-of") {
            Ok(v) => {
                params.insert("as_of_date".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }
    if let Some(page) = parsed.last_flag("page") {
        match parse_int_in_range(page, 1, 10_000, "page") {
            Ok(v) => {
                params.insert("page".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }
    if let Some(limit) = parsed.last_flag("limit") {
        match parse_int_in_range(limit, 1, 100, "limit") {
            Ok(v) => {
                params.insert("limit".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }

    let list_res = match client.list_templates(&JsonValue::Object(params)) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("templates", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&list_res));
    } else {
        io.stdout(&format_templates_list(&list_res));
    }
    EXIT_OK
}

fn extract_url_host(url: &str) -> Option<String> {
    let (_, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    let host = host_port.split(':').next().unwrap_or(host_port);
    Some(host.to_ascii_lowercase())
}

fn sanitize_docx_filename(server_filename: Option<&str>, fallback_slug: &str) -> String {
    let candidate = server_filename
        .and_then(|raw| raw.rsplit(['/', '\\']).next())
        .map(str::trim)
        .unwrap_or("");
    let cleaned: String = candidate
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    let trimmed = cleaned.trim_start_matches('.');
    if !trimmed.is_empty() && !trimmed.contains("..") && trimmed.len() <= 160 {
        if trimmed.to_ascii_lowercase().ends_with(".docx") {
            return trimmed.to_string();
        }
        return format!("{trimmed}.docx");
    }
    let slug_clean: String = fallback_slug
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .collect();
    let base = if slug_clean.is_empty() {
        "template".to_string()
    } else {
        slug_clean
    };
    format!("{base}.docx")
}

fn validate_out_path(raw: &str, force: bool) -> Result<PathBuf, String> {
    if raw.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("Error: --out path must not contain control characters.".to_string());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Error: --out requires a non-empty file path.".to_string());
    }
    let path = PathBuf::from(trimmed);
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Error: refusing to write through symbolic link: {trimmed}."
                ));
            }
            if meta.is_dir() {
                return Err(format!("Error: output path is a directory: {trimmed}."));
            }
            if !force {
                return Err(format!(
                    "Error: output file already exists: {trimmed}. Re-run with --force to overwrite."
                ));
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!(
                "Error: cannot inspect output path {trimmed:?}: {e}"
            ));
        }
    }
    Ok(path)
}

fn write_docx_safely(path: &Path, bytes: &[u8], force: bool) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Error: failed to create directory {}: {e}",
                    parent.display()
                )
            })?;
        }
    }

    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(format!(
                "Error: refusing to write through symbolic link: {}.",
                path.display()
            ));
        }
        if meta.is_dir() {
            return Err(format!(
                "Error: output path is a directory: {}.",
                path.display()
            ));
        }
    }

    let mut opts = OpenOptions::new();
    opts.write(true);
    if force {
        opts.create(true).truncate(true);
    } else {
        opts.create_new(true);
    }

    let mut file = opts.open(path).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            format!(
                "Error: output file already exists: {}. Re-run with --force to overwrite.",
                path.display()
            )
        } else {
            format!("Error: failed to open {}: {e}", path.display())
        }
    })?;
    file.write_all(bytes)
        .and_then(|_| file.flush())
        .map_err(|e| format!("Error: failed to write {}: {e}", path.display()))
}

fn format_templates_list(resp: &JsonValue) -> String {
    let as_of = resp.get_str("as_of_date").unwrap_or("unknown");
    let items = resp.get_array("items").unwrap_or(&[]);
    let pagination = resp.get("pagination");
    let page = pagination.and_then(|p| p.get_i64("page")).unwrap_or(1);
    let total_pages = pagination
        .and_then(|p| p.get_i64("total_pages"))
        .unwrap_or(0);
    let total_items = pagination
        .and_then(|p| p.get_i64("total_items"))
        .unwrap_or(items.len() as i64);

    let mut lines = vec![format!(
        "Official Legal Templates (as of {as_of}) — {total_items} matching template(s) (page {page}/{total_pages})"
    )];
    if items.is_empty() {
        lines.push(String::new());
        lines.push("No matching templates found.".to_string());
    } else {
        lines.push(String::new());
        lines.push("Items:".to_string());
        for (idx, item) in items.iter().enumerate() {
            let src = item.get_str("source_type").unwrap_or("unknown");
            let id = item.get_str("id").unwrap_or("");
            let status = item.get_str("effectiveness_status").unwrap_or("unknown");
            let title = item.get_str("title").unwrap_or("");
            lines.push(format!("  {}. [{src}] {id} | {status} | {title}", idx + 1));
        }
    }
    lines.join("\n")
}

fn format_template_detail(detail: &JsonValue) -> String {
    let id = detail.get_str("id").unwrap_or("");
    let title = detail.get_str("title").unwrap_or("");
    let src = detail.get_str("source_type").unwrap_or("unknown");
    let status = detail.get_str("effectiveness_status").unwrap_or("unknown");
    let domain = detail.get_str("domain").unwrap_or("");
    let mut lines = vec![
        format!("Template: {title}"),
        format!("ID: {id} | Source: {src} | Status: {status} | Domain: {domain}"),
    ];
    if let Some(url) = detail.get_str("download_url") {
        lines.push(format!("Download URL: {url}"));
    }
    if let Some(docx_path) = detail.get_str("docx_download_path") {
        lines.push(format!("DOCX Export: {docx_path}"));
    }
    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Subcommand 4: catalog
// ---------------------------------------------------------------------------

fn run_catalog(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{CATALOG_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "catalog",
        &[
            "q",
            "query",
            "domain",
            "doc-type",
            "scope",
            "province",
            "as-of",
            "status",
            "issuer",
            "year",
            "sort",
            "page",
            "limit",
            "base-url",
            "api-key",
            "api-key-env",
        ],
        &["json"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let io = build_redactor_from_parsed(&parsed);
    let as_json = parsed.has_bool("json");

    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for catalog (quote multi-word queries).",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    // Validate q (positional, --q, --query) strictly BEFORE any HTTP call (exit code 2)
    let mut supplied_queries: Vec<String> = Vec::new();
    if let Some(pos) = parsed.positional.first() {
        supplied_queries.push(pos.trim().to_string());
    }
    if let Some(vals) = parsed.flag_values.get("q") {
        for v in vals {
            supplied_queries.push(v.trim().to_string());
        }
    }
    if let Some(vals) = parsed.flag_values.get("query") {
        for v in vals {
            supplied_queries.push(v.trim().to_string());
        }
    }

    let mut params = BTreeMap::new();
    if !supplied_queries.is_empty() {
        let unique: BTreeSet<&String> = supplied_queries.iter().collect();
        if unique.len() > 1 {
            io.stderr(
                "Error: conflicting catalog query values supplied; pass only one of [query], --q, or --query.",
            );
            return EXIT_USAGE;
        }
        let query_text = &supplied_queries[0];
        if query_text.chars().count() > CATALOG_QUERY_MAX_LENGTH {
            io.stderr(&format!(
                "Error: catalog query must be at most {CATALOG_QUERY_MAX_LENGTH} characters."
            ));
            return EXIT_USAGE;
        }
        if !query_text.is_empty() {
            params.insert("q".to_string(), JsonValue::from(query_text.as_str()));
        }
    }

    if let Some(domain) = parsed.last_flag("domain") {
        let trimmed = domain.trim();
        if trimmed.is_empty() {
            io.stderr("Error: --domain requires a non-empty value.");
            return EXIT_USAGE;
        }
        params.insert("domain".to_string(), JsonValue::from(trimmed));
    }

    if let Some(doc_type) = parsed.last_flag("doc-type") {
        if !CATALOG_DOC_TYPE_INPUTS.contains(&doc_type) {
            io.stderr(&format!(
                "Error: invalid --doc-type {doc_type:?}. Expected a canonical code (e.g. luat, nd, tt, qd) or snake_case alias."
            ));
            return EXIT_USAGE;
        }
        params.insert("doc_type".to_string(), JsonValue::from(doc_type));
    }

    let mut scope_val: Option<&str> = None;
    if let Some(scope) = parsed.last_flag("scope") {
        if !JURISDICTION_SCOPES.contains(&scope) {
            io.stderr(&format!(
                "Error: --scope must be one of: {}.",
                JURISDICTION_SCOPES.join(", ")
            ));
            return EXIT_USAGE;
        }
        scope_val = Some(scope);
        params.insert("scope".to_string(), JsonValue::from(scope));
    }

    if let Some(province) = parsed.last_flag("province") {
        let trimmed = province.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 120 {
            io.stderr("Error: --province must be between 1 and 120 characters.");
            return EXIT_USAGE;
        }
        if scope_val == Some("central") {
            io.stderr("Error: --scope central cannot be combined with --province.");
            return EXIT_USAGE;
        }
        params.insert("province".to_string(), JsonValue::from(trimmed));
    }

    if let Some(as_of) = parsed.last_flag("as-of") {
        match validate_iso_date(as_of, "as-of") {
            Ok(v) => {
                params.insert("as_of_date".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }

    if let Some(status) = parsed.last_flag("status") {
        if !EFFECTIVENESS_STATUSES.contains(&status) {
            io.stderr(&format!(
                "Error: --status must be one of: {}.",
                EFFECTIVENESS_STATUSES.join(", ")
            ));
            return EXIT_USAGE;
        }
        params.insert("status".to_string(), JsonValue::from(status));
    }

    if let Some(issuer) = parsed.last_flag("issuer") {
        let trimmed = issuer.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 120 {
            io.stderr("Error: --issuer must be between 1 and 120 characters.");
            return EXIT_USAGE;
        }
        params.insert("issuer".to_string(), JsonValue::from(trimmed));
    }

    if let Some(year) = parsed.last_flag("year") {
        match parse_int_in_range(year, 1945, 2100, "year") {
            Ok(v) => {
                params.insert("year".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }

    if let Some(sort) = parsed.last_flag("sort") {
        if !BROWSE_CATALOG_SORTS.contains(&sort) {
            io.stderr(&format!(
                "Error: --sort must be one of: {}.",
                BROWSE_CATALOG_SORTS.join(", ")
            ));
            return EXIT_USAGE;
        }
        params.insert("sort".to_string(), JsonValue::from(sort));
    }

    if let Some(page) = parsed.last_flag("page") {
        match parse_int_in_range(page, 1, 10_000, "page") {
            Ok(v) => {
                params.insert("page".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }

    if let Some(limit) = parsed.last_flag("limit") {
        match parse_int_in_range(limit, 1, 50, "limit") {
            Ok(v) => {
                params.insert("limit".to_string(), JsonValue::from(v));
            }
            Err(msg) => {
                io.stderr(&msg);
                return EXIT_USAGE;
            }
        }
    }

    let raw_base_url = parsed.last_flag("base-url").unwrap_or(DEFAULT_BASE_URL);
    let base_url = match validate_endpoint_url(raw_base_url, "base_url") {
        Ok(u) => u,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let resp = match client.browse_catalog(&JsonValue::Object(params)) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("catalog", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&resp));
    } else {
        io.stdout(&format_catalog_summary(&resp));
    }
    EXIT_OK
}

fn format_catalog_summary(resp: &JsonValue) -> String {
    let as_of = resp.get_str("as_of_date").unwrap_or("unknown");
    let items = resp.get_array("items").unwrap_or(&[]);
    let pagination = resp.get("pagination");
    let page = pagination.and_then(|p| p.get_i64("page")).unwrap_or(1);
    let limit = pagination
        .and_then(|p| p.get_i64("limit"))
        .unwrap_or(items.len() as i64);
    let total_items = pagination
        .and_then(|p| p.get_i64("total_items"))
        .unwrap_or(items.len() as i64);
    let total_pages = pagination
        .and_then(|p| p.get_i64("total_pages"))
        .unwrap_or(0);
    let total_docs = resp
        .get("facets")
        .and_then(|f| f.get_i64("total_documents"))
        .unwrap_or(total_items);

    let mut lines = vec![format!(
        "Legal Catalog (as of {as_of}) — {total_docs} total document(s) (page {page}/{total_pages}, limit {limit}, matching {total_items})"
    )];

    if resp.get_bool("degraded") == Some(true) {
        lines.push(
            "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."
                .to_string(),
        );
    }

    if items.is_empty() {
        lines.push(String::new());
        lines.push("No matching documents found.".to_string());
    } else {
        lines.push(String::new());
        lines.push("Items:".to_string());
        for (idx, item) in items.iter().enumerate() {
            let doc_type = item
                .get_str("doc_type_label")
                .or_else(|| item.get_str("doc_type"))
                .unwrap_or("doc");
            let doc_number = item.get_str("doc_number").unwrap_or("");
            let status = item.get_str("effectiveness_status").unwrap_or("unknown");
            let title = item.get_str("title").unwrap_or("");
            lines.push(format!(
                "  {}. [{doc_type}] {doc_number} | {status} | {title}",
                idx + 1
            ));
            let uri = item.get_str("doc_uri").unwrap_or("");
            let issuer = item.get_str("issuer").unwrap_or("");
            let tier = item.get_str("quality_tier").unwrap_or("");
            lines.push(format!("     URI: {uri} | Issuer: {issuer} | Tier: {tier}"));
        }
    }

    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Subcommand: hs
// ---------------------------------------------------------------------------

const HS_MOCK_AS_OF: &str = "2026-12-21";
const HS_MOCK_UPDATED_AT: &str = "2026-12-20T00:00:00.000Z";
const HS_INVALID_CODE_REASON: &str = "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..').";

fn format_hs_code_digits(code: &str) -> String {
    match code.len() {
        2 => code.to_string(),
        4 => format!("{}.{}", &code[..2], &code[2..4]),
        6 => format!("{}.{}", &code[..4], &code[4..6]),
        8 => format!("{}.{}.{}", &code[..4], &code[4..6], &code[6..8]),
        _ => code.to_string(),
    }
}

fn normalize_hs_code_cli(raw: &str) -> Option<String> {
    if raw.contains("..") {
        return None;
    }
    normalize_hs_code_input(raw).ok()
}

fn format_hs_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

fn parse_finite_f64(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let val = trimmed.parse::<f64>().ok()?;
    if val.is_finite() {
        Some(val)
    } else {
        None
    }
}

fn has_normalize_flag(args: &[String]) -> bool {
    for tok in args {
        if tok == "--" {
            break;
        }
        if tok == "--normalize" || tok.starts_with("--normalize=") {
            return true;
        }
    }
    false
}

fn resolve_hs_base_url(parsed: &ParsedArgs) -> Result<String, String> {
    let base_flag = parsed.last_flag("base-url");
    let endpoint_flag = parsed.last_flag("endpoint");
    if let (Some(b), Some(e)) = (base_flag, endpoint_flag) {
        if b.trim() != e.trim() {
            return Err(
                "Error: conflicting --base-url and --endpoint values supplied; pass only one."
                    .to_string(),
            );
        }
    }
    let raw = base_flag.or(endpoint_flag).unwrap_or(DEFAULT_BASE_URL);
    validate_endpoint_url(raw, "base_url").map_err(|e| format!("Error: {e}"))
}

fn run_hs(args: &[String]) -> i32 {
    if args.is_empty() || wants_help(args) || args[0] == "help" {
        println!("{HS_HELP}");
        return EXIT_OK;
    }

    if has_normalize_flag(args) {
        return run_hs_normalize(args);
    }

    let subcommand = args[0].as_str();
    if subcommand.starts_with('-') {
        build_redactor_from_raw_args(args).stderr(
            "Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>.",
        );
        return EXIT_USAGE;
    }

    match subcommand {
        "search" => run_hs_search(&args[1..]),
        "detail" => run_hs_detail(&args[1..]),
        "calc" => run_hs_calc(&args[1..]),
        other => {
            build_redactor_from_raw_args(args).stderr(&format!(
                "Error: unknown hs subcommand {other:?}. Expected search, detail, calc, or --normalize <raw_code>."
            ));
            EXIT_USAGE
        }
    }
}

fn run_hs_normalize(args: &[String]) -> i32 {
    let parsed = match parse_args(args, "hs --normalize", &["normalize"], &["json"]) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_raw_args(args);
    if !parsed.positional.is_empty() {
        io.stderr(&format!(
            "Error: --normalize cannot be combined with subcommand {:?}.",
            parsed.positional[0]
        ));
        return EXIT_USAGE;
    }
    let raw_code = parsed.last_flag("normalize").unwrap_or("");
    let as_json = parsed.has_bool("json");

    match normalize_hs_code_cli(raw_code) {
        Some(normalized) => {
            if as_json {
                let payload = json_obj(vec![
                    ("valid", JsonValue::Bool(true)),
                    ("input", JsonValue::from(raw_code)),
                    ("code", JsonValue::from(normalized.as_str())),
                    (
                        "code_formatted",
                        JsonValue::from(format_hs_code_digits(&normalized)),
                    ),
                    ("level", JsonValue::from(normalized.len() as i64)),
                    ("chapter", JsonValue::from(&normalized[..2])),
                ]);
                io.stdout(&to_pretty_json(&payload));
            } else {
                io.stdout(&normalized);
            }
            EXIT_OK
        }
        None => {
            if as_json {
                let payload = json_obj(vec![
                    ("valid", JsonValue::Bool(false)),
                    ("input", JsonValue::from(raw_code)),
                    ("code", JsonValue::Null),
                    ("reason", JsonValue::from(HS_INVALID_CODE_REASON)),
                ]);
                io.stdout(&to_pretty_json(&payload));
            } else {
                io.stderr(&format!(
                    "Error: invalid HS code {raw_code:?}. {HS_INVALID_CODE_REASON}"
                ));
            }
            EXIT_FAILURE
        }
    }
}

fn run_hs_search(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{HS_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "hs search",
        &[
            "query",
            "chapter",
            "level",
            "regime",
            "as-of",
            "page",
            "limit",
            "base-url",
            "endpoint",
            "api-key",
            "api-key-env",
        ],
        &["json", "mock"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_parsed(&parsed);

    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for hs search.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let pos_query = parsed.positional.first().map(String::as_str);
    let flag_query = parsed.last_flag("query");
    if pos_query.is_some() && flag_query.is_some() {
        io.stderr("Error: specify search query either positionally or with --query, not both.");
        return EXIT_USAGE;
    }

    let mut query = HsCodeSearchQuery::default();
    if let Some(raw_q) = pos_query.or(flag_query) {
        let trimmed = raw_q.trim();
        let count = trimmed.chars().count();
        if count == 0 || count > 200 {
            io.stderr("Error: search query must be between 1 and 200 non-whitespace characters.");
            return EXIT_USAGE;
        }
        query.q = Some(trimmed.to_string());
    }

    if let Some(raw_chapter) = parsed.last_flag("chapter") {
        let trimmed = raw_chapter.trim();
        if !is_valid_hs_chapter(trimmed) {
            io.stderr("Error: --chapter must be a 2-digit ASCII HS chapter (00..99).");
            return EXIT_USAGE;
        }
        query.chapter = Some(trimmed.to_string());
    }

    if let Some(raw_level) = parsed.last_flag("level") {
        match parse_int_in_range(raw_level, 2, 8, "level") {
            Ok(v) if HS_CODE_LEVELS.contains(&(v as u8)) => {
                query.level = Some(v as u8);
            }
            _ => {
                io.stderr("Error: --level must be one of 2, 4, 6, 8.");
                return EXIT_USAGE;
            }
        }
    }

    if let Some(raw_regime) = parsed.last_flag("regime") {
        if !HS_TARIFF_REGIMES.contains(&raw_regime) {
            io.stderr(&format!(
                "Error: invalid --regime {raw_regime:?}. Expected one of: {}.",
                HS_TARIFF_REGIMES.join(", ")
            ));
            return EXIT_USAGE;
        }
        query.regime = Some(raw_regime.to_string());
    }

    if let Some(raw_as_of) = parsed.last_flag("as-of") {
        match validate_iso_date(raw_as_of, "as-of") {
            Ok(v) => query.as_of = Some(v),
            Err(_) => {
                io.stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return EXIT_USAGE;
            }
        }
    }

    if let Some(raw_page) = parsed.last_flag("page") {
        match parse_int_in_range(raw_page, 1, 200, "page") {
            Ok(v) => query.page = Some(v as u32),
            Err(_) => {
                io.stderr("Error: --page must be an integer between 1 and 200.");
                return EXIT_USAGE;
            }
        }
    }

    if let Some(raw_limit) = parsed.last_flag("limit") {
        match parse_int_in_range(raw_limit, 1, 50, "limit") {
            Ok(v) => query.limit = Some(v as u32),
            Err(_) => {
                io.stderr("Error: --limit must be an integer between 1 and 50.");
                return EXIT_USAGE;
            }
        }
    }

    let as_json = parsed.has_bool("json");
    if parsed.has_bool("mock") {
        let resp = build_mock_hs_search(&query);
        if as_json {
            io.stdout(&to_pretty_json(&resp));
        } else {
            io.stdout(&format_hs_search_summary(&resp));
        }
        return EXIT_OK;
    }

    let base_url = match resolve_hs_base_url(&parsed) {
        Ok(u) => u,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let resp = match client.search_hs_codes(&query.to_json_value()) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("hs search", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&resp));
    } else {
        io.stdout(&format_hs_search_summary(&resp));
    }
    EXIT_OK
}

fn run_hs_detail(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{HS_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "hs detail",
        &[
            "regime",
            "as-of",
            "base-url",
            "endpoint",
            "api-key",
            "api-key-env",
        ],
        &["json", "mock"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_parsed(&parsed);

    let Some(raw_code) = parsed.positional.first() else {
        io.stderr("Error: hs detail requires a <code> argument (e.g., 8471.30.20).");
        return EXIT_USAGE;
    };
    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for hs detail.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let normalized_code = match normalize_hs_code_cli(raw_code) {
        Some(c) => c,
        None => {
            io.stderr(&format!(
                "Error: invalid HS code {raw_code:?}. Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators)."
            ));
            return EXIT_USAGE;
        }
    };

    let mut opts = HsCodeDetailOptions::default();
    if let Some(raw_regime) = parsed.last_flag("regime") {
        if !HS_TARIFF_REGIMES.contains(&raw_regime) {
            io.stderr(&format!(
                "Error: invalid --regime {raw_regime:?}. Expected one of: {}.",
                HS_TARIFF_REGIMES.join(", ")
            ));
            return EXIT_USAGE;
        }
        opts.regime = Some(raw_regime.to_string());
    }

    if let Some(raw_as_of) = parsed.last_flag("as-of") {
        match validate_iso_date(raw_as_of, "as-of") {
            Ok(v) => opts.as_of = Some(v),
            Err(_) => {
                io.stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return EXIT_USAGE;
            }
        }
    }

    let as_json = parsed.has_bool("json");
    if parsed.has_bool("mock") {
        let resp = build_mock_hs_detail(&normalized_code, &opts);
        if as_json {
            io.stdout(&to_pretty_json(&resp));
        } else {
            io.stdout(&format_hs_detail_summary(&resp));
        }
        return EXIT_OK;
    }

    let base_url = match resolve_hs_base_url(&parsed) {
        Ok(u) => u,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let resp = match client.get_hs_code_detail(&normalized_code, Some(&opts)) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("hs detail", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&resp));
    } else {
        io.stdout(&format_hs_detail_summary(&resp));
    }
    EXIT_OK
}

fn run_hs_calc(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{HS_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "hs calc",
        &[
            "cif",
            "currency",
            "exchange-rate",
            "regime",
            "vat",
            "sct",
            "as-of",
            "base-url",
            "endpoint",
            "api-key",
            "api-key-env",
        ],
        &["json", "mock"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_parsed(&parsed);

    let Some(raw_code) = parsed.positional.first() else {
        io.stderr("Error: hs calc requires a <code> argument (e.g., 8471.30.20).");
        return EXIT_USAGE;
    };
    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for hs calc.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let normalized_code = match normalize_hs_code_cli(raw_code) {
        Some(c) => c,
        None => {
            io.stderr(&format!(
                "Error: invalid HS code {raw_code:?}. Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators)."
            ));
            return EXIT_USAGE;
        }
    };

    let Some(raw_cif) = parsed.last_flag("cif") else {
        io.stderr("Error: hs calc requires --cif <amount>.");
        return EXIT_USAGE;
    };
    let cif_value = match parse_finite_f64(raw_cif) {
        Some(v) if v > 0.0 && v <= 1e15 => v,
        _ => {
            io.stderr("Error: --cif must be a finite positive number less than or equal to 1e15.");
            return EXIT_USAGE;
        }
    };

    let mut currency = "VND".to_string();
    if let Some(raw_cur) = parsed.last_flag("currency") {
        if !HS_TARIFF_CURRENCIES.contains(&raw_cur) {
            io.stderr(&format!(
                "Error: invalid --currency {raw_cur:?}. Expected one of: {}.",
                HS_TARIFF_CURRENCIES.join(", ")
            ));
            return EXIT_USAGE;
        }
        currency = raw_cur.to_string();
    }

    let mut exchange_rate_vnd: Option<f64> = None;
    if let Some(raw_rate) = parsed.last_flag("exchange-rate") {
        match parse_finite_f64(raw_rate) {
            Some(v) if v > 0.0 && v <= 1e9 => exchange_rate_vnd = Some(v),
            _ => {
                io.stderr("Error: --exchange-rate must be a finite positive number less than or equal to 1e9.");
                return EXIT_USAGE;
            }
        }
    }
    if currency == "USD" && exchange_rate_vnd.is_none() {
        io.stderr("Error: --exchange-rate is required when --currency is 'USD'.");
        return EXIT_USAGE;
    }

    let mut regime = "MFN".to_string();
    if let Some(raw_regime) = parsed.last_flag("regime") {
        if !HS_TARIFF_REGIMES.contains(&raw_regime) {
            io.stderr(&format!(
                "Error: invalid --regime {raw_regime:?}. Expected one of: {}.",
                HS_TARIFF_REGIMES.join(", ")
            ));
            return EXIT_USAGE;
        }
        regime = raw_regime.to_string();
    }

    let mut vat_rate_pct: Option<f64> = None;
    if let Some(raw_vat) = parsed.last_flag("vat") {
        match parse_finite_f64(raw_vat) {
            Some(v) if (0.0..=100.0).contains(&v) => vat_rate_pct = Some(v),
            _ => {
                io.stderr("Error: --vat must be a finite number between 0 and 100.");
                return EXIT_USAGE;
            }
        }
    }

    let mut sct_rate_pct: Option<f64> = None;
    if let Some(raw_sct) = parsed.last_flag("sct") {
        match parse_finite_f64(raw_sct) {
            Some(v) if (0.0..=500.0).contains(&v) => sct_rate_pct = Some(v),
            _ => {
                io.stderr("Error: --sct must be a finite number between 0 and 500.");
                return EXIT_USAGE;
            }
        }
    }

    let mut as_of: Option<String> = None;
    if let Some(raw_as_of) = parsed.last_flag("as-of") {
        match validate_iso_date(raw_as_of, "as-of") {
            Ok(v) => as_of = Some(v),
            Err(_) => {
                io.stderr("Error: --as-of must be a valid ISO date (YYYY-MM-DD).");
                return EXIT_USAGE;
            }
        }
    }

    let mut req = HsTariffCalculateRequest::new(normalized_code, cif_value);
    req.currency = Some(currency);
    req.exchange_rate_vnd = exchange_rate_vnd;
    req.regime = Some(regime);
    req.vat_rate_pct = vat_rate_pct;
    req.sct_rate_pct = sct_rate_pct;
    req.as_of = as_of;

    let as_json = parsed.has_bool("json");
    if parsed.has_bool("mock") {
        let resp = build_mock_hs_calc(&req);
        if as_json {
            io.stdout(&to_pretty_json(&resp));
        } else {
            io.stdout(&format_hs_calc_summary(&resp));
        }
        return EXIT_OK;
    }

    let base_url = match resolve_hs_base_url(&parsed) {
        Ok(u) => u,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let resp = match client.calculate_hs_tariff(&req.to_json_value()) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("hs calc", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&resp));
    } else {
        io.stdout(&format_hs_calc_summary(&resp));
    }
    EXIT_OK
}

struct MockHsItem {
    code: &'static str,
    code_formatted: &'static str,
    parent_code: &'static str,
    level: u8,
    chapter: &'static str,
    description_vi: &'static str,
    description_en: &'static str,
    unit_vi: &'static str,
    unit_en: &'static str,
    mfn_rate_pct: f64,
    best_fta_regime: &'static str,
    best_fta_co_form: &'static str,
}

const MOCK_HS_CATALOG: &[MockHsItem] = &[
    MockHsItem {
        code: "84713020",
        code_formatted: "8471.30.20",
        parent_code: "847130",
        level: 8,
        chapter: "84",
        description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
        description_en: "Laptops including notebooks and subnotebooks",
        unit_vi: "Cái/chiếc",
        unit_en: "Unit",
        mfn_rate_pct: 0.0,
        best_fta_regime: "ATIGA",
        best_fta_co_form: "Form D",
    },
    MockHsItem {
        code: "09012110",
        code_formatted: "0901.21.10",
        parent_code: "090121",
        level: 8,
        chapter: "09",
        description_vi: "Cà phê đã rang, chưa khử chất caffein, chưa xay",
        description_en: "Coffee, roasted, not decaffeinated, unground",
        unit_vi: "Kg",
        unit_en: "Kg",
        mfn_rate_pct: 30.0,
        best_fta_regime: "EVFTA",
        best_fta_co_form: "EUR.1 / REX",
    },
    MockHsItem {
        code: "87032351",
        code_formatted: "8703.23.51",
        parent_code: "870323",
        level: 8,
        chapter: "87",
        description_vi:
            "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc",
        description_en: "Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc",
        unit_vi: "Chiếc",
        unit_en: "Unit",
        mfn_rate_pct: 45.0,
        best_fta_regime: "ATIGA",
        best_fta_co_form: "Form D",
    },
];

fn mock_hs_item_to_json(item: &MockHsItem) -> JsonValue {
    json_obj(vec![
        ("code", JsonValue::from(item.code)),
        ("code_formatted", JsonValue::from(item.code_formatted)),
        ("parent_code", JsonValue::from(item.parent_code)),
        ("level", JsonValue::from(i64::from(item.level))),
        ("chapter", JsonValue::from(item.chapter)),
        ("description_vi", JsonValue::from(item.description_vi)),
        ("description_en", JsonValue::from(item.description_en)),
        ("unit_vi", JsonValue::from(item.unit_vi)),
        ("unit_en", JsonValue::from(item.unit_en)),
        (
            "source_doc_uri",
            JsonValue::from("vn/nd/2023/26-2023-nd-cp"),
        ),
        (
            "source_url",
            JsonValue::from("https://customs.gov.vn/index.jsp?pageId=5281"),
        ),
        (
            "valid_range",
            JsonValue::Array(vec![JsonValue::from("2023-07-15"), JsonValue::Null]),
        ),
        ("mfn_rate_pct", JsonValue::Number(item.mfn_rate_pct)),
        (
            "mfn_rate_text",
            JsonValue::from(format!("{}%", format_hs_num(item.mfn_rate_pct))),
        ),
        ("best_fta_regime", JsonValue::from(item.best_fta_regime)),
        ("best_fta_rate_pct", JsonValue::Number(0.0)),
        ("best_fta_rate_text", JsonValue::from("0%")),
        ("best_fta_co_form", JsonValue::from(item.best_fta_co_form)),
        ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
    ])
}

fn build_mock_hs_search(query: &HsCodeSearchQuery) -> JsonValue {
    let q_lower = query.q.as_deref().map(str::to_lowercase);
    let q_digits = query.q.as_deref().map(|s| s.replace(['.', ' '], ""));

    let filtered: Vec<&MockHsItem> = MOCK_HS_CATALOG
        .iter()
        .filter(|item| {
            if let Some(ref ch) = query.chapter {
                if item.chapter != ch {
                    return false;
                }
            }
            if let Some(lvl) = query.level {
                if item.level != lvl {
                    return false;
                }
            }
            if let Some(ref ql) = q_lower {
                let hay = format!(
                    "{} {} {} {}",
                    item.code, item.code_formatted, item.description_vi, item.description_en
                )
                .to_lowercase();
                let digits_match = q_digits
                    .as_deref()
                    .map(|d| !d.is_empty() && item.code.contains(d))
                    .unwrap_or(false);
                if !hay.contains(ql.as_str()) && !digits_match {
                    return false;
                }
            }
            true
        })
        .collect();

    let page = query.page.unwrap_or(1) as usize;
    let limit = query.limit.unwrap_or(20) as usize;
    let start = page.saturating_sub(1).saturating_mul(limit);
    let items: Vec<JsonValue> = if start >= filtered.len() {
        Vec::new()
    } else {
        filtered[start..(start + limit).min(filtered.len())]
            .iter()
            .map(|i| mock_hs_item_to_json(i))
            .collect()
    };

    json_obj(vec![
        ("items", JsonValue::Array(items)),
        ("total", JsonValue::from(filtered.len() as i64)),
        ("page", JsonValue::from(page as i64)),
        ("limit", JsonValue::from(limit as i64)),
        (
            "as_of",
            JsonValue::from(query.as_of.as_deref().unwrap_or(HS_MOCK_AS_OF)),
        ),
    ])
}

fn build_mock_hs_rates(
    code: &str,
    mfn_rate_pct: f64,
    regime_filter: Option<&str>,
) -> Vec<JsonValue> {
    let all = vec![
        json_obj(vec![
            ("id", JsonValue::from(format!("rate-{code}-mfn"))),
            ("hs_code", JsonValue::from(code)),
            ("regime", JsonValue::from("MFN")),
            ("rate_pct", JsonValue::Number(mfn_rate_pct)),
            (
                "rate_text",
                JsonValue::from(format!("{}%", format_hs_num(mfn_rate_pct))),
            ),
            ("in_quota_rate_pct", JsonValue::Null),
            ("out_quota_rate_pct", JsonValue::Null),
            ("co_form", JsonValue::Null),
            (
                "source_doc_uri",
                JsonValue::from("vn/nd/2023/26-2023-nd-cp"),
            ),
            (
                "source_url",
                JsonValue::from("https://customs.gov.vn/index.jsp?pageId=5281"),
            ),
            (
                "notes",
                JsonValue::from("Preferential import tariff (MFN)."),
            ),
            ("effective_year", JsonValue::from(2026_i64)),
            ("is_overlay", JsonValue::Bool(false)),
            (
                "valid_range",
                JsonValue::Array(vec![JsonValue::from("2023-07-15"), JsonValue::Null]),
            ),
            ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
        ]),
        json_obj(vec![
            ("id", JsonValue::from(format!("rate-{code}-evfta"))),
            ("hs_code", JsonValue::from(code)),
            ("regime", JsonValue::from("EVFTA")),
            ("rate_pct", JsonValue::Number(0.0)),
            ("rate_text", JsonValue::from("0%")),
            ("in_quota_rate_pct", JsonValue::Null),
            ("out_quota_rate_pct", JsonValue::Null),
            ("co_form", JsonValue::from("EUR.1 / REX")),
            (
                "source_doc_uri",
                JsonValue::from("vn/nd/2022/116-2022-nd-cp"),
            ),
            (
                "source_url",
                JsonValue::from("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612"),
            ),
            (
                "notes",
                JsonValue::from("Requires valid EUR.1 or REX self-certification."),
            ),
            ("effective_year", JsonValue::from(2026_i64)),
            ("is_overlay", JsonValue::Bool(false)),
            (
                "valid_range",
                JsonValue::Array(vec![
                    JsonValue::from("2026-01-01"),
                    JsonValue::from("2026-12-31"),
                ]),
            ),
            ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
        ]),
        json_obj(vec![
            ("id", JsonValue::from(format!("rate-{code}-atiga"))),
            ("hs_code", JsonValue::from(code)),
            ("regime", JsonValue::from("ATIGA")),
            ("rate_pct", JsonValue::Number(0.0)),
            ("rate_text", JsonValue::from("0%")),
            ("in_quota_rate_pct", JsonValue::Null),
            ("out_quota_rate_pct", JsonValue::Null),
            ("co_form", JsonValue::from("Form D")),
            (
                "source_doc_uri",
                JsonValue::from("vn/nd/2022/126-2022-nd-cp"),
            ),
            (
                "source_url",
                JsonValue::from("https://customs.gov.vn/index.jsp?pageId=5281"),
            ),
            ("notes", JsonValue::from("Requires valid ASEAN C/O Form D.")),
            ("effective_year", JsonValue::from(2026_i64)),
            ("is_overlay", JsonValue::Bool(false)),
            (
                "valid_range",
                JsonValue::Array(vec![
                    JsonValue::from("2026-01-01"),
                    JsonValue::from("2026-12-31"),
                ]),
            ),
            ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
        ]),
    ];

    let Some(rf) = regime_filter else {
        return all;
    };
    let matched: Vec<JsonValue> = all
        .into_iter()
        .filter(|r| r.get_str("regime") == Some(rf))
        .collect();
    if !matched.is_empty() {
        return matched;
    }

    let rate_pct = match rf {
        "VAT" => 10.0,
        "NORMAL" => (mfn_rate_pct * 1.5).round(),
        _ => 0.0,
    };
    let co_form = if is_hs_fta_regime(rf) {
        JsonValue::from(format!("C/O {rf}"))
    } else {
        JsonValue::Null
    };
    vec![json_obj(vec![
        (
            "id",
            JsonValue::from(format!("rate-{code}-{}", rf.to_lowercase())),
        ),
        ("hs_code", JsonValue::from(code)),
        ("regime", JsonValue::from(rf)),
        ("rate_pct", JsonValue::Number(rate_pct)),
        (
            "rate_text",
            JsonValue::from(format!("{}%", format_hs_num(rate_pct))),
        ),
        ("in_quota_rate_pct", JsonValue::Null),
        ("out_quota_rate_pct", JsonValue::Null),
        ("co_form", co_form),
        (
            "source_doc_uri",
            JsonValue::from("vn/nd/2023/26-2023-nd-cp"),
        ),
        (
            "source_url",
            JsonValue::from("https://customs.gov.vn/index.jsp?pageId=5281"),
        ),
        ("notes", JsonValue::Null),
        ("effective_year", JsonValue::from(2026_i64)),
        ("is_overlay", JsonValue::Bool(false)),
        (
            "valid_range",
            JsonValue::Array(vec![
                JsonValue::from("2026-01-01"),
                JsonValue::from("2026-12-31"),
            ]),
        ),
        ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
    ])]
}

fn build_mock_hs_detail(code: &str, opts: &HsCodeDetailOptions) -> JsonValue {
    let existing = MOCK_HS_CATALOG.iter().find(|i| i.code == code);
    let level = code.len();
    let chapter = &code[..2];
    let formatted = format_hs_code_digits(code);
    let mfn_rate_pct = existing.map(|e| e.mfn_rate_pct).unwrap_or(10.0);

    let mut base_map = if let Some(item) = existing {
        match mock_hs_item_to_json(item) {
            JsonValue::Object(m) => m,
            _ => BTreeMap::new(),
        }
    } else {
        let parent = if level > 2 {
            JsonValue::from(&code[..level - 2])
        } else {
            JsonValue::Null
        };
        match json_obj(vec![
            ("code", JsonValue::from(code)),
            ("code_formatted", JsonValue::from(formatted.as_str())),
            ("parent_code", parent),
            ("level", JsonValue::from(level as i64)),
            ("chapter", JsonValue::from(chapter)),
            (
                "description_vi",
                JsonValue::from(format!("Hàng hóa thuộc mã HS {formatted} (mock fixture)")),
            ),
            (
                "description_en",
                JsonValue::from(format!(
                    "Goods classified under HS {formatted} (mock fixture)"
                )),
            ),
            ("unit_vi", JsonValue::from("Cái/chiếc")),
            ("unit_en", JsonValue::from("Unit")),
            (
                "source_doc_uri",
                JsonValue::from("vn/nd/2023/26-2023-nd-cp"),
            ),
            (
                "source_url",
                JsonValue::from("https://customs.gov.vn/index.jsp?pageId=5281"),
            ),
            (
                "valid_range",
                JsonValue::Array(vec![JsonValue::from("2023-07-15"), JsonValue::Null]),
            ),
            ("mfn_rate_pct", JsonValue::Number(10.0)),
            ("mfn_rate_text", JsonValue::from("10%")),
            ("best_fta_regime", JsonValue::from("EVFTA")),
            ("best_fta_rate_pct", JsonValue::Number(0.0)),
            ("best_fta_rate_text", JsonValue::from("0%")),
            ("best_fta_co_form", JsonValue::from("EUR.1 / REX")),
            ("updated_at", JsonValue::from(HS_MOCK_UPDATED_AT)),
        ]) {
            JsonValue::Object(m) => m,
            _ => BTreeMap::new(),
        }
    };

    let rates = build_mock_hs_rates(code, mfn_rate_pct, opts.regime.as_deref());
    let best_pref = rates
        .iter()
        .find(|r| r.get_str("regime") == Some("EVFTA"))
        .or_else(|| {
            rates
                .iter()
                .find(|r| r.get_str("regime").map(is_hs_fta_regime).unwrap_or(false))
        })
        .cloned()
        .unwrap_or(JsonValue::Null);

    let mut breadcrumb = vec![json_obj(vec![
        ("code", JsonValue::from(chapter)),
        ("code_formatted", JsonValue::from(chapter)),
        ("level", JsonValue::from(2_i64)),
        (
            "description_vi",
            JsonValue::from(format!("Chương {chapter}")),
        ),
        (
            "description_en",
            JsonValue::from(format!("Chapter {chapter}")),
        ),
    ])];
    if level >= 4 {
        let code4 = &code[..4];
        let fmt4 = format_hs_code_digits(code4);
        breadcrumb.push(json_obj(vec![
            ("code", JsonValue::from(code4)),
            ("code_formatted", JsonValue::from(fmt4.as_str())),
            ("level", JsonValue::from(4_i64)),
            ("description_vi", JsonValue::from(format!("Nhóm {fmt4}"))),
            ("description_en", JsonValue::from(format!("Heading {fmt4}"))),
        ]));
    }

    base_map.insert(
        "as_of".to_string(),
        JsonValue::from(opts.as_of.as_deref().unwrap_or(HS_MOCK_AS_OF)),
    );
    base_map.insert("breadcrumb".to_string(), JsonValue::Array(breadcrumb));
    base_map.insert("children".to_string(), JsonValue::Array(Vec::new()));
    base_map.insert("rates".to_string(), JsonValue::Array(rates));
    base_map.insert("best_preferential_rate".to_string(), best_pref);
    JsonValue::Object(base_map)
}

fn build_mock_hs_calc(req: &HsTariffCalculateRequest) -> JsonValue {
    let existing = MOCK_HS_CATALOG.iter().find(|i| i.code == req.hs_code);
    let currency = req.currency.as_deref().unwrap_or("VND");
    let regime = req.regime.as_deref().unwrap_or("MFN");
    let cif_value_vnd = if currency == "USD" {
        if let Some(er) = req.exchange_rate_vnd {
            (req.cif_value * er).round()
        } else {
            req.cif_value.round()
        }
    } else {
        req.cif_value.round()
    };

    let base_mfn = existing.map(|e| e.mfn_rate_pct).unwrap_or(10.0);
    let import_duty_rate_pct = match regime {
        "MFN" => base_mfn,
        "NORMAL" => (base_mfn * 1.5).round(),
        _ => 0.0,
    };
    let import_duty_vnd = ((cif_value_vnd * import_duty_rate_pct) / 100.0).round();
    let sct_rate_pct = req.sct_rate_pct.unwrap_or(0.0);
    let sct_vnd = (((cif_value_vnd + import_duty_vnd) * sct_rate_pct) / 100.0).round();
    let vat_rate_pct = req.vat_rate_pct.unwrap_or(10.0);
    let vat_vnd = (((cif_value_vnd + import_duty_vnd + sct_vnd) * vat_rate_pct) / 100.0).round();
    let total_tax_vnd = import_duty_vnd + sct_vnd + vat_vnd;
    let landed_cost_vnd = cif_value_vnd + total_tax_vnd;

    let co_form: Option<String> = match regime {
        "EVFTA" => Some("EUR.1 / REX".to_string()),
        "ATIGA" => Some("Form D".to_string()),
        "MFN" | "NORMAL" | "EXPORT" | "VAT" | "SCT" => None,
        other => Some(format!("C/O {other}")),
    };

    let formatted = format_hs_code_digits(&req.hs_code);
    let desc_vi = existing
        .map(|e| e.description_vi.to_string())
        .unwrap_or_else(|| format!("Hàng hóa thuộc mã HS {formatted} (mock fixture)"));
    let source_doc_uri = if regime == "EVFTA" {
        "vn/nd/2022/116-2022-nd-cp"
    } else {
        "vn/nd/2023/26-2023-nd-cp"
    };
    let notes = match &co_form {
        Some(co) => format!("Offline mock calculation. Preferential rate requires valid {co}."),
        None => "Offline mock calculation.".to_string(),
    };

    json_obj(vec![
        ("hs_code", JsonValue::from(req.hs_code.as_str())),
        ("code_formatted", JsonValue::from(formatted.as_str())),
        ("description_vi", JsonValue::from(desc_vi.as_str())),
        ("regime", JsonValue::from(regime)),
        (
            "co_form",
            co_form
                .as_deref()
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        (
            "as_of",
            JsonValue::from(req.as_of.as_deref().unwrap_or(HS_MOCK_AS_OF)),
        ),
        ("cif_value", JsonValue::Number(req.cif_value)),
        ("currency", JsonValue::from(currency)),
        (
            "exchange_rate_vnd",
            req.exchange_rate_vnd
                .map(JsonValue::Number)
                .unwrap_or(JsonValue::Null),
        ),
        ("cif_value_vnd", JsonValue::Number(cif_value_vnd)),
        (
            "import_duty_rate_pct",
            JsonValue::Number(import_duty_rate_pct),
        ),
        (
            "import_duty_rate_text",
            JsonValue::from(format!("{}%", format_hs_num(import_duty_rate_pct))),
        ),
        ("import_duty_vnd", JsonValue::Number(import_duty_vnd)),
        ("sct_rate_pct", JsonValue::Number(sct_rate_pct)),
        ("sct_vnd", JsonValue::Number(sct_vnd)),
        ("vat_rate_pct", JsonValue::Number(vat_rate_pct)),
        (
            "vat_rate_text",
            JsonValue::from(format!("{}%", format_hs_num(vat_rate_pct))),
        ),
        ("vat_vnd", JsonValue::Number(vat_vnd)),
        ("total_tax_vnd", JsonValue::Number(total_tax_vnd)),
        ("landed_cost_vnd", JsonValue::Number(landed_cost_vnd)),
        ("source_doc_uri", JsonValue::from(source_doc_uri)),
        ("notes", JsonValue::from(notes.as_str())),
    ])
}

fn json_num_display(obj: &JsonValue, key: &str) -> String {
    match obj.get(key) {
        Some(JsonValue::Number(n)) => format_hs_num(*n),
        _ => "0".to_string(),
    }
}

fn format_hs_search_summary(resp: &JsonValue) -> String {
    let as_of = resp.get_str("as_of").unwrap_or("latest");
    let total = resp.get_i64("total").unwrap_or(0);
    let page = resp.get_i64("page").unwrap_or(1);
    let limit = resp.get_i64("limit").unwrap_or(20);
    let items = resp.get_array("items").unwrap_or(&[]);

    let mut lines = vec![format!(
        "Vietnam HS Codes (as of {as_of}) — {total} matching item(s) (page {page}, limit {limit})"
    )];
    if items.is_empty() {
        lines.push(String::new());
        lines.push("No matching HS codes found.".to_string());
        return lines.join("\n");
    }
    lines.push(String::new());
    lines.push("Items:".to_string());
    for (idx, item) in items.iter().enumerate() {
        let code = item.get_str("code").unwrap_or("");
        let code_fmt = item.get_str("code_formatted").unwrap_or(code);
        let level = item.get_i64("level").unwrap_or(0);
        let chapter = item.get_str("chapter").unwrap_or("");
        let desc = item.get_str("description_vi").unwrap_or("");
        let mfn = item
            .get_str("mfn_rate_text")
            .map(ToString::to_string)
            .or_else(|| match item.get("mfn_rate_pct") {
                Some(JsonValue::Number(n)) => Some(format!("{}%", format_hs_num(*n))),
                _ => None,
            })
            .unwrap_or_else(|| "n/a".to_string());
        let fta = if let Some(reg) = item.get_str("best_fta_regime") {
            let rate = item
                .get_str("best_fta_rate_text")
                .map(ToString::to_string)
                .or_else(|| match item.get("best_fta_rate_pct") {
                    Some(JsonValue::Number(n)) => Some(format!("{}%", format_hs_num(*n))),
                    _ => None,
                })
                .unwrap_or_else(|| "n/a".to_string());
            let co = item
                .get_str("best_fta_co_form")
                .map(|c| format!(" ({c})"))
                .unwrap_or_default();
            format!("{reg} {rate}{co}")
        } else {
            "none".to_string()
        };
        lines.push(format!(
            "  {}. {code_fmt} ({code}, level {level}, ch.{chapter}) — {desc}",
            idx + 1
        ));
        lines.push(format!("     MFN: {mfn} | Best FTA: {fta}"));
    }
    lines.join("\n")
}

fn format_hs_detail_summary(detail: &JsonValue) -> String {
    let code = detail.get_str("code").unwrap_or("");
    let code_fmt = detail.get_str("code_formatted").unwrap_or(code);
    let level = detail.get_i64("level").unwrap_or(0);
    let chapter = detail.get_str("chapter").unwrap_or("");
    let desc_vi = detail.get_str("description_vi").unwrap_or("");

    let mut lines = vec![
        format!("HS Code: {code_fmt} ({code}) — Level {level}, Chapter {chapter}"),
        format!("Description (VI): {desc_vi}"),
    ];
    if let Some(desc_en) = detail.get_str("description_en") {
        lines.push(format!("Description (EN): {desc_en}"));
    }
    if let Some(as_of) = detail.get_str("as_of") {
        lines.push(format!("As of: {as_of}"));
    }
    if let Some(uri) = detail.get_str("source_doc_uri") {
        lines.push(format!("Source URI: {uri}"));
    }
    if let Some(rates) = detail.get_array("rates") {
        if !rates.is_empty() {
            lines.push(String::new());
            lines.push("Tariff Rates:".to_string());
            for rate in rates {
                let reg = rate.get_str("regime").unwrap_or("");
                let label = rate
                    .get_str("rate_text")
                    .map(ToString::to_string)
                    .or_else(|| match rate.get("rate_pct") {
                        Some(JsonValue::Number(n)) => Some(format!("{}%", format_hs_num(*n))),
                        _ => None,
                    })
                    .unwrap_or_else(|| "n/a".to_string());
                let co = rate
                    .get_str("co_form")
                    .map(|c| format!(" | C/O: {c}"))
                    .unwrap_or_default();
                lines.push(format!("  - {reg}: {label}{co}"));
            }
        }
    }
    lines.join("\n")
}

fn format_hs_calc_summary(res: &JsonValue) -> String {
    let code = res.get_str("hs_code").unwrap_or("");
    let code_fmt = res.get_str("code_formatted").unwrap_or(code);
    let regime = res.get_str("regime").unwrap_or("");
    let desc = res.get_str("description_vi").unwrap_or("");
    let currency = res.get_str("currency").unwrap_or("VND");
    let duty_label = res
        .get_str("import_duty_rate_text")
        .map(ToString::to_string)
        .or_else(|| match res.get("import_duty_rate_pct") {
            Some(JsonValue::Number(n)) => Some(format!("{}%", format_hs_num(*n))),
            _ => None,
        })
        .unwrap_or_else(|| "0%".to_string());
    let sct_label = match res.get("sct_rate_pct") {
        Some(JsonValue::Number(n)) => format!("{}%", format_hs_num(*n)),
        _ => "n/a".to_string(),
    };
    let vat_label = res
        .get_str("vat_rate_text")
        .map(ToString::to_string)
        .or_else(|| match res.get("vat_rate_pct") {
            Some(JsonValue::Number(n)) => Some(format!("{}%", format_hs_num(*n))),
            _ => None,
        })
        .unwrap_or_else(|| "n/a".to_string());

    let mut lines = vec![
        format!("HS Tariff Calculation: {code_fmt} ({code}) — Regime: {regime}"),
        format!("Description: {desc}"),
        format!(
            "CIF: {} {currency} ({} VND)",
            json_num_display(res, "cif_value"),
            json_num_display(res, "cif_value_vnd")
        ),
        format!(
            "Import Duty ({duty_label}): {} VND",
            json_num_display(res, "import_duty_vnd")
        ),
        format!(
            "SCT ({sct_label}): {} VND",
            json_num_display(res, "sct_vnd")
        ),
        format!(
            "VAT ({vat_label}): {} VND",
            json_num_display(res, "vat_vnd")
        ),
        format!("Total Tax: {} VND", json_num_display(res, "total_tax_vnd")),
        format!(
            "Landed Cost: {} VND",
            json_num_display(res, "landed_cost_vnd")
        ),
    ];
    if let Some(co) = res.get_str("co_form") {
        lines.push(format!("C/O Form: {co}"));
    }
    if let Some(uri) = res.get_str("source_doc_uri") {
        lines.push(format!("Legal Basis: {uri}"));
    }
    if let Some(notes) = res.get_str("notes") {
        lines.push(format!("Notes: {notes}"));
    }
    lines.join("\n")
}

// ---------------------------------------------------------------------------
// Subcommand: procedures
// ---------------------------------------------------------------------------

const PROCEDURES_MOCK_AS_OF: &str = "2026-12-23";
const PROCEDURES_MOCK_UPDATED_AT: &str = "2026-12-20T00:00:00.000Z";
const PROCEDURES_MOCK_SHA256: &str =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const PROCEDURE_INVALID_CODE_REASON: &str = "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (starting with an alphanumeric), rejecting '..' and slashes.";

const PROCEDURES_HELP: &str = r#"dos-law-check procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)

Usage:
  dos-law-check procedures --validate-code <code_or_slug> [--json]
  dos-law-check procedures search [query] [--query <text> | --q <text>] [--level <ministry|province|ward>] [--agency-code <code>] [--category <text>] [--full-process[=true|false]] [--page <n>] [--page-size <1..50>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check procedures detail <code_or_slug> [--as-of <YYYY-MM-DD>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]

Offline Modes (zero network, no API key required):
  --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline TTHC fixtures for search or detail

Levels:
  ministry, province, ward

Security:
  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key)."#;

fn has_validate_code_flag(args: &[String]) -> bool {
    for arg in args {
        if arg == "--" {
            break;
        }
        if arg == "--validate-code" || arg.starts_with("--validate-code=") {
            return true;
        }
    }
    false
}

fn run_procedures(args: &[String]) -> i32 {
    if args.is_empty() || wants_help(args) || args[0] == "help" {
        println!("{PROCEDURES_HELP}");
        return EXIT_OK;
    }

    if has_validate_code_flag(args) {
        return run_procedures_validate_code(args);
    }

    let subcommand = args[0].as_str();
    if subcommand.starts_with('-') {
        build_redactor_from_raw_args(args).stderr(
            "Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>.",
        );
        return EXIT_USAGE;
    }

    match subcommand {
        "search" => run_procedures_search(&args[1..]),
        "detail" => run_procedures_detail(&args[1..]),
        other => {
            build_redactor_from_raw_args(args).stderr(&format!(
                "Error: unknown procedures subcommand {other:?}. Expected search, detail, or --validate-code <code_or_slug>."
            ));
            EXIT_USAGE
        }
    }
}

fn run_procedures_validate_code(args: &[String]) -> i32 {
    let parsed = match parse_args(
        args,
        "procedures --validate-code",
        &["validate-code"],
        &["json"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_raw_args(args);
    if !parsed.positional.is_empty() {
        io.stderr(&format!(
            "Error: --validate-code cannot be combined with subcommand {:?}.",
            parsed.positional[0]
        ));
        return EXIT_USAGE;
    }
    let raw_code = parsed.last_flag("validate-code").unwrap_or("");
    let as_json = parsed.has_bool("json");

    if !is_valid_procedure_code_or_slug(raw_code) {
        if as_json {
            let payload = json_obj(vec![
                ("valid", JsonValue::Bool(false)),
                ("input", JsonValue::from(raw_code)),
                ("normalized", JsonValue::Null),
                ("reason", JsonValue::from(PROCEDURE_INVALID_CODE_REASON)),
            ]);
            io.stdout(&to_pretty_json(&payload));
        } else {
            io.stderr(&format!(
                "Error: invalid procedure code or slug {raw_code:?}. {PROCEDURE_INVALID_CODE_REASON}"
            ));
        }
        return EXIT_FAILURE;
    }

    let normalized = raw_code.trim();
    if as_json {
        let payload = json_obj(vec![
            ("valid", JsonValue::Bool(true)),
            ("input", JsonValue::from(raw_code)),
            ("normalized", JsonValue::from(normalized)),
        ]);
        io.stdout(&to_pretty_json(&payload));
    } else {
        io.stdout(normalized);
    }
    EXIT_OK
}

fn run_procedures_search(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{PROCEDURES_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "procedures search",
        &[
            "query",
            "q",
            "level",
            "agency-code",
            "category",
            "page",
            "page-size",
            "limit",
            "base-url",
            "endpoint",
            "api-key",
            "api-key-env",
        ],
        &["json", "mock", "full-process"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_parsed(&parsed);

    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for procedures search.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let pos_query = parsed.positional.first().map(String::as_str);
    let flag_query = parsed.last_flag("query");
    let flag_q = parsed.last_flag("q");
    if flag_query.is_some() && flag_q.is_some() {
        io.stderr("Error: specify either --query or --q, not both.");
        return EXIT_USAGE;
    }
    if pos_query.is_some() && (flag_query.is_some() || flag_q.is_some()) {
        io.stderr("Error: specify search query either positionally or via --query/--q, not both.");
        return EXIT_USAGE;
    }

    let mut query = ProcedureSearchQuery::default();
    if let Some(raw_q) = pos_query.or(flag_query).or(flag_q) {
        let trimmed = raw_q.trim();
        let count = trimmed.chars().count();
        if count == 0 || count > 200 {
            io.stderr("Error: query must be between 1 and 200 non-whitespace characters.");
            return EXIT_USAGE;
        }
        query.q = Some(trimmed.to_string());
    }

    if let Some(raw_level) = parsed.last_flag("level") {
        let normalized = raw_level.trim().to_ascii_lowercase();
        if !PROCEDURE_LEVELS.contains(&normalized.as_str()) {
            io.stderr("Error: --level must be one of ministry, province, ward.");
            return EXIT_USAGE;
        }
        query.level = Some(normalized);
    }

    if let Some(raw_agency) = parsed.last_flag("agency-code") {
        let trimmed = raw_agency.trim();
        let count = trimmed.chars().count();
        if count == 0 || count > 64 {
            io.stderr("Error: --agency-code must be between 1 and 64 non-whitespace characters.");
            return EXIT_USAGE;
        }
        query.agency_code = Some(trimmed.to_string());
    }

    if let Some(raw_category) = parsed.last_flag("category") {
        let trimmed = raw_category.trim();
        let count = trimmed.chars().count();
        if count == 0 || count > 200 {
            io.stderr("Error: --category must be between 1 and 200 non-whitespace characters.");
            return EXIT_USAGE;
        }
        query.category = Some(trimmed.to_string());
    }

    query.full_process = parsed.bool_opt("full-process");

    if let Some(raw_page) = parsed.last_flag("page") {
        match parse_int_in_range(raw_page, 1, 1000, "page") {
            Ok(v) => query.page = Some(v as u32),
            Err(_) => {
                io.stderr("Error: --page must be an integer between 1 and 1000.");
                return EXIT_USAGE;
            }
        }
    }

    let flag_ps = parsed.last_flag("page-size");
    let flag_limit = parsed.last_flag("limit");
    if flag_ps.is_some() && flag_limit.is_some() {
        io.stderr("Error: specify either --page-size or --limit, not both.");
        return EXIT_USAGE;
    }
    if let Some(raw_size) = flag_ps.or(flag_limit) {
        let flag_name = if flag_ps.is_some() {
            "page-size"
        } else {
            "limit"
        };
        match parse_int_in_range(raw_size, 1, 50, flag_name) {
            Ok(v) => query.page_size = Some(v as u32),
            Err(_) => {
                io.stderr(&format!(
                    "Error: --{flag_name} must be an integer between 1 and 50."
                ));
                return EXIT_USAGE;
            }
        }
    }

    let as_json = parsed.has_bool("json");
    if parsed.has_bool("mock") {
        let resp = build_mock_procedures_search(&query);
        if as_json {
            io.stdout(&to_pretty_json(&resp));
        } else {
            io.stdout(&format_procedures_search_summary(&resp));
        }
        return EXIT_OK;
    }

    let base_url = match resolve_hs_base_url(&parsed) {
        Ok(u) => u,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let resp = match client.search_procedures(&query.to_json_value()) {
        Ok(r) => r,
        Err(e) => {
            io.stderr(&format_dos_error("procedures search", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&resp));
    } else {
        io.stdout(&format_procedures_search_summary(&resp));
    }
    EXIT_OK
}

fn run_procedures_detail(args: &[String]) -> i32 {
    if wants_help(args) {
        println!("{PROCEDURES_HELP}");
        return EXIT_OK;
    }

    let parsed = match parse_args(
        args,
        "procedures detail",
        &[
            "as-of",
            "as-of-date",
            "base-url",
            "endpoint",
            "api-key",
            "api-key-env",
        ],
        &["json", "mock"],
    ) {
        Ok(p) => p,
        Err(msg) => {
            build_redactor_from_raw_args(args).stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let io = build_redactor_from_parsed(&parsed);

    if parsed.positional.is_empty() {
        io.stderr("Error: procedures detail requires a <code_or_slug> argument.");
        return EXIT_USAGE;
    }
    if parsed.positional.len() > 1 {
        io.stderr(&format!(
            "Error: unexpected argument {:?} for procedures detail.",
            parsed.positional[1]
        ));
        return EXIT_USAGE;
    }

    let raw_code = &parsed.positional[0];
    if !is_valid_procedure_code_or_slug(raw_code) {
        io.stderr(&format!(
            "Error: invalid procedure code or slug {raw_code:?}. {PROCEDURE_INVALID_CODE_REASON}"
        ));
        return EXIT_USAGE;
    }
    let code_or_slug = raw_code.trim();

    let flag_as_of = parsed.last_flag("as-of");
    let flag_as_of_date = parsed.last_flag("as-of-date");
    if flag_as_of.is_some() && flag_as_of_date.is_some() {
        io.stderr("Error: specify either --as-of or --as-of-date, not both.");
        return EXIT_USAGE;
    }
    let as_of_date = if let Some(raw_date) = flag_as_of.or(flag_as_of_date) {
        match validate_iso_date(raw_date, "as-of") {
            Ok(v) => Some(v),
            Err(_) => {
                io.stderr("Error: --as-of must be a valid YYYY-MM-DD date.");
                return EXIT_USAGE;
            }
        }
    } else {
        None
    };

    let as_json = parsed.has_bool("json");
    if parsed.has_bool("mock") {
        let detail = build_mock_procedure_detail(code_or_slug, as_of_date.as_deref());
        if as_json {
            io.stdout(&to_pretty_json(&detail));
        } else {
            io.stdout(&format_procedure_detail_summary(&detail));
        }
        return EXIT_OK;
    }

    let base_url = match resolve_hs_base_url(&parsed) {
        Ok(u) => u,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_USAGE;
        }
    };
    let api_key = match require_api_key(&parsed) {
        Ok(k) => k,
        Err(msg) => {
            io.stderr(&msg);
            return EXIT_FAILURE;
        }
    };

    let client = match DosLawClient::with_config(
        DosLawClientConfig::new(&api_key)
            .with_base_url(&base_url)
            .with_max_retries(0),
    ) {
        Ok(c) => c,
        Err(e) => {
            io.stderr(&format!("Error: {e}"));
            return EXIT_USAGE;
        }
    };

    let detail = match client.get_procedure(code_or_slug, as_of_date.as_deref()) {
        Ok(d) => d,
        Err(e) => {
            io.stderr(&format_dos_error("procedures detail", &e));
            return EXIT_FAILURE;
        }
    };

    if as_json {
        io.stdout(&to_pretty_json(&detail));
    } else {
        io.stdout(&format_procedure_detail_summary(&detail));
    }
    EXIT_OK
}

fn mock_procedures_catalog() -> Vec<JsonValue> {
    vec![
        json_obj(vec![
            ("id", JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b150")),
            (
                "dvcqg_id",
                JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b150"),
            ),
            ("procedure_code", JsonValue::from("2.002043")),
            (
                "slug",
                JsonValue::from("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"),
            ),
            (
                "name",
                JsonValue::from("Đăng ký thành lập công ty cổ phần"),
            ),
            ("formality_type", JsonValue::from("STANDARD")),
            ("state", JsonValue::from("UPDATED")),
            ("decision_number", JsonValue::from("2370/BTC-QĐ")),
            ("decision_date", JsonValue::from("2026-08-24")),
            ("publication_date", JsonValue::from("2026-08-27")),
            ("promulgating_agency_code", JsonValue::from("G12")),
            ("promulgating_agency_name", JsonValue::from("Bộ Tài chính")),
            (
                "executing_agencies",
                JsonValue::from("Sở Tài chính các tỉnh, thành phố"),
            ),
            ("is_ministry", JsonValue::Bool(false)),
            ("is_province", JsonValue::Bool(true)),
            ("is_ward", JsonValue::Bool(false)),
            ("is_other_agency", JsonValue::Bool(false)),
            ("is_full_process", JsonValue::Bool(true)),
            ("is_non_territorial", JsonValue::Bool(false)),
            ("is_offline_only", JsonValue::Bool(false)),
            (
                "categories",
                JsonValue::Array(vec![JsonValue::from(
                    "Thành lập và hoạt động của doanh nghiệp",
                )]),
            ),
            (
                "source_url",
                JsonValue::from("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"),
            ),
            ("source_updated_at", JsonValue::from(PROCEDURES_MOCK_UPDATED_AT)),
            ("legal_basis_count", JsonValue::from(2_i64)),
            ("linked_legal_basis_count", JsonValue::from(2_i64)),
            ("has_drift_alert", JsonValue::Bool(true)),
            (
                "executing_agencies_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("G12.SO")),
                    (
                        "name",
                        JsonValue::from("Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)"),
                    ),
                ])]),
            ),
            (
                "categories_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("DN-01")),
                    (
                        "name",
                        JsonValue::from("Thành lập và hoạt động của doanh nghiệp"),
                    ),
                ])]),
            ),
            (
                "subject_types",
                JsonValue::Array(vec![
                    json_obj(vec![
                        ("code", JsonValue::from("DT1")),
                        ("name", JsonValue::from("Công dân Việt Nam")),
                    ]),
                    json_obj(vec![
                        ("code", JsonValue::from("DT2")),
                        (
                            "name",
                            JsonValue::from("Tổ chức, cá nhân trong nước và nước ngoài"),
                        ),
                    ]),
                ]),
            ),
            (
                "results",
                JsonValue::Array(vec![json_obj(vec![(
                    "name",
                    JsonValue::from("Giấy chứng nhận đăng ký doanh nghiệp"),
                )])]),
            ),
            (
                "execution_methods",
                JsonValue::Array(vec![json_obj(vec![
                    ("submission_method", JsonValue::from("ONLINE")),
                    ("processing_time", JsonValue::from(3_i64)),
                    ("processing_time_unit", JsonValue::from("WORKING_DAY")),
                    (
                        "description",
                        JsonValue::from("Nộp hồ sơ qua Cổng Dịch vụ công quốc gia."),
                    ),
                    (
                        "fees",
                        JsonValue::Array(vec![json_obj(vec![
                            ("type", JsonValue::from("FEE")),
                            ("value", JsonValue::from(0_i64)),
                            ("currency_name", JsonValue::from("VNĐ")),
                            (
                                "description",
                                JsonValue::from(
                                    "Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử.",
                                ),
                            ),
                        ])]),
                    ),
                ])]),
            ),
            (
                "execution_steps",
                JsonValue::Array(vec![
                    json_obj(vec![
                        ("step_order", JsonValue::from(1_i64)),
                        (
                            "name",
                            JsonValue::from("Chuẩn bị và nộp hồ sơ đăng ký thành lập"),
                        ),
                        (
                            "description",
                            JsonValue::from("Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp."),
                        ),
                    ]),
                    json_obj(vec![
                        ("step_order", JsonValue::from(2_i64)),
                        ("name", JsonValue::from("Tiếp nhận và trả kết quả")),
                        (
                            "description",
                            JsonValue::from(
                                "Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.",
                            ),
                        ),
                    ]),
                ]),
            ),
            (
                "execution_cases",
                JsonValue::Array(vec![json_obj(vec![
                    ("name", JsonValue::from("Hồ sơ đăng ký thành lập mới")),
                    (
                        "profile_components",
                        JsonValue::Array(vec![json_obj(vec![
                            (
                                "profile_component_id",
                                JsonValue::from("019fa6ef-0001-7000-8000-000000000001"),
                            ),
                            ("code", JsonValue::from("000.00.00.G12-001")),
                            (
                                "name",
                                JsonValue::from(
                                    "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
                                ),
                            ),
                            ("original_qty", JsonValue::from(1_i64)),
                            ("copy_qty", JsonValue::from(0_i64)),
                            ("required", JsonValue::Bool(true)),
                            (
                                "attachments",
                                JsonValue::Array(vec![json_obj(vec![
                                    (
                                        "id",
                                        JsonValue::from("019fa6f1-b43a-701e-8301-216a97fa1935"),
                                    ),
                                    (
                                        "file_name",
                                        JsonValue::from("Mau-giay-de-nghi-DKDN.docx"),
                                    ),
                                ])]),
                            ),
                        ])]),
                    ),
                ])]),
            ),
            (
                "requirements_and_conditions",
                JsonValue::from(
                    "Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm.",
                ),
            ),
            (
                "legal_bases",
                JsonValue::Array(vec![
                    json_obj(vec![
                        ("id", JsonValue::from("019fa6f0-0001-7000-8000-000000000001")),
                        ("raw_code", JsonValue::from("59/2020/QH14")),
                        ("doc_number", JsonValue::from("59/2020/QH14")),
                        ("title", JsonValue::from("Luật Doanh nghiệp")),
                        ("ordinal", JsonValue::from(1_i64)),
                        ("doc_uri", JsonValue::from("vn/luat/2020/59-2020-qh14")),
                        ("linked_doc_title", JsonValue::from("Luật Doanh nghiệp 2020")),
                        ("effectiveness_status", JsonValue::from("amended")),
                        ("is_partially_repealed", JsonValue::Bool(false)),
                        ("drift_alert", JsonValue::Bool(true)),
                        ("drift_severity", JsonValue::from("amended")),
                        (
                            "drift_message",
                            JsonValue::from("Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung."),
                        ),
                    ]),
                    json_obj(vec![
                        ("id", JsonValue::from("019fa6f0-0001-7000-8000-000000000002")),
                        ("raw_code", JsonValue::from("01/2021/NĐ-CP")),
                        ("doc_number", JsonValue::from("01/2021/NĐ-CP")),
                        (
                            "title",
                            JsonValue::from("Nghị định về đăng ký doanh nghiệp"),
                        ),
                        ("ordinal", JsonValue::from(2_i64)),
                        ("doc_uri", JsonValue::from("vn/nd/2021/01-2021-nd-cp")),
                        (
                            "linked_doc_title",
                            JsonValue::from("Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp"),
                        ),
                        ("effectiveness_status", JsonValue::from("expired")),
                        ("is_partially_repealed", JsonValue::Bool(false)),
                        ("drift_alert", JsonValue::Bool(true)),
                        ("drift_severity", JsonValue::from("expired")),
                        (
                            "drift_message",
                            JsonValue::from(
                                "Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
                            ),
                        ),
                    ]),
                ]),
            ),
            (
                "attachments",
                JsonValue::Array(vec![json_obj(vec![
                    ("id", JsonValue::from("019fa6f1-b43a-701e-8301-216a97fa1935")),
                    ("dvcqg_file_id", JsonValue::from("file-2002043-01")),
                    ("file_name", JsonValue::from("Mau-giay-de-nghi-DKDN.docx")),
                    (
                        "component_name",
                        JsonValue::from("Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định."),
                    ),
                    ("case_name", JsonValue::from("Hồ sơ đăng ký thành lập mới")),
                    ("storage_uri", JsonValue::Null),
                    (
                        "mime_type",
                        JsonValue::from(
                            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                        ),
                    ),
                    ("byte_size", JsonValue::from(48120_i64)),
                    ("ordinal", JsonValue::from(1_i64)),
                ])]),
            ),
            ("as_of_date", JsonValue::from(PROCEDURES_MOCK_AS_OF)),
            ("content_sha256", JsonValue::from(PROCEDURES_MOCK_SHA256)),
        ]),
        json_obj(vec![
            ("id", JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b151")),
            (
                "dvcqg_id",
                JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b151"),
            ),
            ("procedure_code", JsonValue::from("1.004602")),
            (
                "slug",
                JsonValue::from("1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te"),
            ),
            (
                "name",
                JsonValue::from("Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"),
            ),
            ("formality_type", JsonValue::from("STANDARD")),
            ("state", JsonValue::from("PUBLISHED")),
            ("decision_number", JsonValue::from("1200/QĐ-BVHTTDL")),
            ("decision_date", JsonValue::from("2025-05-12")),
            ("publication_date", JsonValue::from("2025-05-15")),
            ("promulgating_agency_code", JsonValue::from("G16")),
            (
                "promulgating_agency_name",
                JsonValue::from("Bộ Văn hóa, Thể thao và Du lịch"),
            ),
            (
                "executing_agencies",
                JsonValue::from("Cục Du lịch Quốc gia Việt Nam"),
            ),
            ("is_ministry", JsonValue::Bool(true)),
            ("is_province", JsonValue::Bool(false)),
            ("is_ward", JsonValue::Bool(false)),
            ("is_other_agency", JsonValue::Bool(false)),
            ("is_full_process", JsonValue::Bool(true)),
            ("is_non_territorial", JsonValue::Bool(false)),
            ("is_offline_only", JsonValue::Bool(false)),
            (
                "categories",
                JsonValue::Array(vec![JsonValue::from("Du lịch")]),
            ),
            (
                "source_url",
                JsonValue::from("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602"),
            ),
            ("source_updated_at", JsonValue::from(PROCEDURES_MOCK_UPDATED_AT)),
            ("legal_basis_count", JsonValue::from(1_i64)),
            ("linked_legal_basis_count", JsonValue::from(1_i64)),
            ("has_drift_alert", JsonValue::Bool(false)),
            (
                "executing_agencies_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("G16.CDL")),
                    ("name", JsonValue::from("Cục Du lịch Quốc gia Việt Nam")),
                ])]),
            ),
            (
                "categories_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("DL-01")),
                    ("name", JsonValue::from("Du lịch")),
                ])]),
            ),
            (
                "subject_types",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("DT2")),
                    ("name", JsonValue::from("Doanh nghiệp")),
                ])]),
            ),
            (
                "results",
                JsonValue::Array(vec![json_obj(vec![(
                    "name",
                    JsonValue::from("Giấy phép kinh doanh dịch vụ lữ hành quốc tế"),
                )])]),
            ),
            (
                "execution_methods",
                JsonValue::Array(vec![json_obj(vec![
                    ("submission_method", JsonValue::from("ONLINE")),
                    ("processing_time", JsonValue::from(10_i64)),
                    ("processing_time_unit", JsonValue::from("WORKING_DAY")),
                    (
                        "description",
                        JsonValue::from("Nộp trực tuyến qua Cổng Dịch vụ công quốc gia."),
                    ),
                    (
                        "fees",
                        JsonValue::Array(vec![json_obj(vec![
                            ("type", JsonValue::from("FEE")),
                            ("value", JsonValue::from(3_000_000_i64)),
                            ("currency_name", JsonValue::from("VNĐ")),
                            (
                                "description",
                                JsonValue::from(
                                    "Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế.",
                                ),
                            ),
                        ])]),
                    ),
                ])]),
            ),
            (
                "execution_steps",
                JsonValue::Array(vec![json_obj(vec![
                    ("step_order", JsonValue::from(1_i64)),
                    ("name", JsonValue::from("Nộp hồ sơ đề nghị cấp phép")),
                    (
                        "description",
                        JsonValue::from(
                            "Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.",
                        ),
                    ),
                ])]),
            ),
            ("execution_cases", JsonValue::Array(Vec::new())),
            (
                "requirements_and_conditions",
                JsonValue::from(
                    "Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định.",
                ),
            ),
            (
                "legal_bases",
                JsonValue::Array(vec![json_obj(vec![
                    ("id", JsonValue::from("019fa6f0-0002-7000-8000-000000000001")),
                    ("raw_code", JsonValue::from("09/2017/QH14")),
                    ("doc_number", JsonValue::from("09/2017/QH14")),
                    ("title", JsonValue::from("Luật Du lịch")),
                    ("ordinal", JsonValue::from(1_i64)),
                    ("doc_uri", JsonValue::from("vn/luat/2017/09-2017-qh14")),
                    ("linked_doc_title", JsonValue::from("Luật Du lịch 2017")),
                    ("effectiveness_status", JsonValue::from("effective")),
                    ("is_partially_repealed", JsonValue::Bool(false)),
                    ("drift_alert", JsonValue::Bool(false)),
                    ("drift_severity", JsonValue::Null),
                    ("drift_message", JsonValue::Null),
                ])]),
            ),
            ("attachments", JsonValue::Array(Vec::new())),
            ("as_of_date", JsonValue::from(PROCEDURES_MOCK_AS_OF)),
            ("content_sha256", JsonValue::from(PROCEDURES_MOCK_SHA256)),
        ]),
        json_obj(vec![
            ("id", JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b152")),
            (
                "dvcqg_id",
                JsonValue::from("019d2bfc-e1a1-723a-9dd8-0513fa05b152"),
            ),
            ("procedure_code", JsonValue::from("1.001193")),
            ("slug", JsonValue::from("1-001193-dang-ky-khai-sinh")),
            ("name", JsonValue::from("Đăng ký khai sinh")),
            ("formality_type", JsonValue::from("STANDARD")),
            ("state", JsonValue::from("PUBLISHED")),
            ("decision_number", JsonValue::from("1872/QĐ-BTP")),
            ("decision_date", JsonValue::from("2024-09-04")),
            ("publication_date", JsonValue::from("2024-09-05")),
            ("promulgating_agency_code", JsonValue::from("G18")),
            ("promulgating_agency_name", JsonValue::from("Bộ Tư pháp")),
            ("executing_agencies", JsonValue::from("Ủy ban nhân dân cấp xã")),
            ("is_ministry", JsonValue::Bool(false)),
            ("is_province", JsonValue::Bool(false)),
            ("is_ward", JsonValue::Bool(true)),
            ("is_other_agency", JsonValue::Bool(false)),
            ("is_full_process", JsonValue::Bool(false)),
            ("is_non_territorial", JsonValue::Bool(false)),
            ("is_offline_only", JsonValue::Bool(false)),
            (
                "categories",
                JsonValue::Array(vec![JsonValue::from("Hộ tịch")]),
            ),
            (
                "source_url",
                JsonValue::from("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
            ),
            ("source_updated_at", JsonValue::from(PROCEDURES_MOCK_UPDATED_AT)),
            ("legal_basis_count", JsonValue::from(1_i64)),
            ("linked_legal_basis_count", JsonValue::from(1_i64)),
            ("has_drift_alert", JsonValue::Bool(false)),
            (
                "executing_agencies_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("G18.XA")),
                    ("name", JsonValue::from("Ủy ban nhân dân cấp xã")),
                ])]),
            ),
            (
                "categories_details",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("HT-01")),
                    ("name", JsonValue::from("Hộ tịch")),
                ])]),
            ),
            (
                "subject_types",
                JsonValue::Array(vec![json_obj(vec![
                    ("code", JsonValue::from("DT1")),
                    ("name", JsonValue::from("Công dân Việt Nam")),
                ])]),
            ),
            (
                "results",
                JsonValue::Array(vec![json_obj(vec![(
                    "name",
                    JsonValue::from("Giấy khai sinh"),
                )])]),
            ),
            (
                "execution_methods",
                JsonValue::Array(vec![json_obj(vec![
                    ("submission_method", JsonValue::from("DIRECT")),
                    ("processing_time", JsonValue::from(1_i64)),
                    ("processing_time_unit", JsonValue::from("WORKING_DAY")),
                    (
                        "description",
                        JsonValue::from("Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến."),
                    ),
                    (
                        "fees",
                        JsonValue::Array(vec![json_obj(vec![
                            ("type", JsonValue::from("FEE")),
                            ("value", JsonValue::from(0_i64)),
                            ("currency_name", JsonValue::from("VNĐ")),
                            (
                                "description",
                                JsonValue::from("Miễn lệ phí đăng ký khai sinh đúng hạn."),
                            ),
                        ])]),
                    ),
                ])]),
            ),
            (
                "execution_steps",
                JsonValue::Array(vec![json_obj(vec![
                    ("step_order", JsonValue::from(1_i64)),
                    ("name", JsonValue::from("Nộp tờ khai đăng ký khai sinh")),
                    (
                        "description",
                        JsonValue::from("Người đi đăng ký nộp tờ khai và giấy chứng sinh."),
                    ),
                ])]),
            ),
            ("execution_cases", JsonValue::Array(Vec::new())),
            ("requirements_and_conditions", JsonValue::Null),
            (
                "legal_bases",
                JsonValue::Array(vec![json_obj(vec![
                    ("id", JsonValue::from("019fa6f0-0003-7000-8000-000000000001")),
                    ("raw_code", JsonValue::from("60/2014/QH13")),
                    ("doc_number", JsonValue::from("60/2014/QH13")),
                    ("title", JsonValue::from("Luật Hộ tịch")),
                    ("ordinal", JsonValue::from(1_i64)),
                    ("doc_uri", JsonValue::from("vn/luat/2014/60-2014-qh13")),
                    ("linked_doc_title", JsonValue::from("Luật Hộ tịch 2014")),
                    ("effectiveness_status", JsonValue::from("effective")),
                    ("is_partially_repealed", JsonValue::Bool(false)),
                    ("drift_alert", JsonValue::Bool(false)),
                    ("drift_severity", JsonValue::Null),
                    ("drift_message", JsonValue::Null),
                ])]),
            ),
            ("attachments", JsonValue::Array(Vec::new())),
            ("as_of_date", JsonValue::from(PROCEDURES_MOCK_AS_OF)),
            ("content_sha256", JsonValue::from(PROCEDURES_MOCK_SHA256)),
        ]),
    ]
}

fn procedure_detail_to_summary(detail: &JsonValue) -> JsonValue {
    let detail_only = [
        "executing_agencies_details",
        "categories_details",
        "subject_types",
        "results",
        "execution_methods",
        "execution_steps",
        "execution_cases",
        "requirements_and_conditions",
        "legal_bases",
        "attachments",
        "as_of_date",
        "content_sha256",
    ];
    let mut out = BTreeMap::new();
    if let Some(map) = detail.as_object() {
        for (k, v) in map {
            if !detail_only.contains(&k.as_str()) {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    JsonValue::Object(out)
}

fn build_mock_procedures_search(query: &ProcedureSearchQuery) -> JsonValue {
    let q_lower = query.q.as_deref().map(str::to_lowercase);
    let agency_upper = query.agency_code.as_deref().map(str::to_uppercase);
    let category_lower = query.category.as_deref().map(str::to_lowercase);

    let catalog = mock_procedures_catalog();
    let filtered: Vec<JsonValue> = catalog
        .iter()
        .filter(|item| {
            if let Some(lvl) = query.level.as_deref() {
                if lvl == "ministry" && item.get_bool("is_ministry") != Some(true) {
                    return false;
                }
                if lvl == "province" && item.get_bool("is_province") != Some(true) {
                    return false;
                }
                if lvl == "ward" && item.get_bool("is_ward") != Some(true) {
                    return false;
                }
            }
            if let Some(ref ag) = agency_upper {
                let code = item
                    .get_str("promulgating_agency_code")
                    .unwrap_or("")
                    .to_uppercase();
                if &code != ag {
                    return false;
                }
            }
            if let Some(ref cat) = category_lower {
                let matched = item
                    .get_array("categories")
                    .map(|arr| {
                        arr.iter().any(|c| {
                            c.as_str()
                                .map(|s| s.to_lowercase().contains(cat.as_str()))
                                .unwrap_or(false)
                        })
                    })
                    .unwrap_or(false);
                if !matched {
                    return false;
                }
            }
            if let Some(fp) = query.full_process {
                if item.get_bool("is_full_process") != Some(fp) {
                    return false;
                }
            }
            if let Some(ref q) = q_lower {
                let mut hay = String::new();
                for k in ["procedure_code", "slug", "name", "promulgating_agency_name"] {
                    if let Some(s) = item.get_str(k) {
                        hay.push_str(s);
                        hay.push(' ');
                    }
                }
                if let Some(arr) = item.get_array("categories") {
                    for c in arr {
                        if let Some(s) = c.as_str() {
                            hay.push_str(s);
                            hay.push(' ');
                        }
                    }
                }
                if !hay.to_lowercase().contains(q.as_str()) {
                    return false;
                }
            }
            true
        })
        .map(procedure_detail_to_summary)
        .collect();

    let page = query.page.unwrap_or(1) as usize;
    let page_size = query.page_size.unwrap_or(20) as usize;
    let total_items = filtered.len();
    let total_pages = if total_items == 0 {
        0
    } else {
        total_items.div_ceil(page_size)
    };
    let start = (page - 1).saturating_mul(page_size);
    let items = if start < total_items {
        filtered[start..(start + page_size).min(total_items)].to_vec()
    } else {
        Vec::new()
    };

    json_obj(vec![
        ("items", JsonValue::Array(items)),
        (
            "pagination",
            json_obj(vec![
                ("page", JsonValue::from(page as i64)),
                ("page_size", JsonValue::from(page_size as i64)),
                ("total_items", JsonValue::from(total_items as i64)),
                ("total_pages", JsonValue::from(total_pages as i64)),
            ]),
        ),
        (
            "filters",
            json_obj(vec![
                (
                    "q",
                    query
                        .q
                        .as_deref()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                (
                    "level",
                    query
                        .level
                        .as_deref()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                (
                    "agency_code",
                    query
                        .agency_code
                        .as_deref()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                (
                    "category",
                    query
                        .category
                        .as_deref()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                (
                    "full_process",
                    query
                        .full_process
                        .map(JsonValue::Bool)
                        .unwrap_or(JsonValue::Null),
                ),
            ]),
        ),
    ])
}

fn build_mock_procedure_detail(code_or_slug: &str, as_of_date: Option<&str>) -> JsonValue {
    let target = code_or_slug.to_lowercase();
    let effective_as_of = as_of_date.unwrap_or(PROCEDURES_MOCK_AS_OF);
    let catalog = mock_procedures_catalog();
    for item in &catalog {
        let code_match = item
            .get_str("procedure_code")
            .map(|s| s.to_lowercase() == target)
            .unwrap_or(false);
        let slug_match = item
            .get_str("slug")
            .map(|s| s.to_lowercase() == target)
            .unwrap_or(false);
        if code_match || slug_match {
            if let JsonValue::Object(mut map) = item.clone() {
                map.insert("as_of_date".to_string(), JsonValue::from(effective_as_of));
                return JsonValue::Object(map);
            }
        }
    }
    let mut map = match catalog.into_iter().next() {
        Some(JsonValue::Object(m)) => m,
        _ => BTreeMap::new(),
    };
    let mut slug = String::new();
    let mut prev_dash = false;
    for c in target.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    map.insert("procedure_code".to_string(), JsonValue::from(code_or_slug));
    map.insert("slug".to_string(), JsonValue::from(slug));
    map.insert(
        "name".to_string(),
        JsonValue::from(format!("Thủ tục hành chính {code_or_slug} (mock fixture)")),
    );
    map.insert(
        "source_url".to_string(),
        JsonValue::from(format!(
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc={}",
            percent_encode(code_or_slug)
        )),
    );
    map.insert("as_of_date".to_string(), JsonValue::from(effective_as_of));
    JsonValue::Object(map)
}

fn format_procedures_search_summary(resp: &JsonValue) -> String {
    let items = resp.get_array("items").unwrap_or(&[]);
    let pagination = resp.get("pagination");
    let total_items = pagination
        .and_then(|p| p.get_i64("total_items"))
        .unwrap_or(items.len() as i64);
    let page = pagination.and_then(|p| p.get_i64("page")).unwrap_or(1);
    let page_size = pagination
        .and_then(|p| p.get_i64("page_size"))
        .unwrap_or(20);
    let total_pages = pagination
        .and_then(|p| p.get_i64("total_pages"))
        .unwrap_or(1)
        .max(1);

    let mut lines = vec![format!(
        "Vietnam Administrative Procedures (TTHC) — {total_items} matching item(s) (page {page}/{total_pages}, page_size {page_size})"
    )];
    if items.is_empty() {
        lines.push(String::new());
        lines.push("No matching administrative procedures found.".to_string());
        return lines.join("\n");
    }
    lines.push(String::new());
    lines.push("Items:".to_string());
    for (idx, item) in items.iter().enumerate() {
        let mut levels = Vec::new();
        if item.get_bool("is_ministry") == Some(true) {
            levels.push("ministry");
        }
        if item.get_bool("is_province") == Some(true) {
            levels.push("province");
        }
        if item.get_bool("is_ward") == Some(true) {
            levels.push("ward");
        }
        let level_label = if levels.is_empty() {
            "other".to_string()
        } else {
            levels.join("/")
        };
        let drift = if item.get_bool("has_drift_alert") == Some(true) {
            " [DRIFT ALERT]"
        } else {
            ""
        };
        let code = item.get_str("procedure_code").unwrap_or("");
        let name = item.get_str("name").unwrap_or("");
        let agency = item.get_str("promulgating_agency_name").unwrap_or("n/a");
        let full_proc = if item.get_bool("is_full_process") == Some(true) {
            "yes"
        } else {
            "no"
        };
        let linked = item.get_i64("linked_legal_basis_count").unwrap_or(0);
        let total = item.get_i64("legal_basis_count").unwrap_or(0);
        lines.push(format!("  {}. {code} — {name}{drift}", idx + 1));
        lines.push(format!(
            "     Agency: {agency} | Level: {level_label} | Full-process: {full_proc} | Legal bases: {linked}/{total}"
        ));
    }
    lines.join("\n")
}

fn format_procedure_detail_summary(detail: &JsonValue) -> String {
    let code = detail.get_str("procedure_code").unwrap_or("");
    let name = detail.get_str("name").unwrap_or("");
    let slug = detail.get_str("slug").unwrap_or("");
    let agency_name = detail.get_str("promulgating_agency_name").unwrap_or("n/a");
    let agency_code = detail
        .get_str("promulgating_agency_code")
        .map(|c| format!(" ({c})"))
        .unwrap_or_default();
    let as_of = detail.get_str("as_of_date").unwrap_or("");
    let full_proc = if detail.get_bool("is_full_process") == Some(true) {
        "yes"
    } else {
        "no"
    };
    let drift_alert = if detail.get_bool("has_drift_alert") == Some(true) {
        "YES"
    } else {
        "no"
    };
    let source_url = detail.get_str("source_url").unwrap_or("");

    let mut lines = vec![
        format!("Procedure: {code} — {name}"),
        format!("Slug: {slug}"),
        format!("Agency: {agency_name}{agency_code}"),
        format!("As of: {as_of}"),
        format!("Full-process online: {full_proc} | Drift alert: {drift_alert}"),
        format!("Source URL: {source_url}"),
    ];
    if let Some(bases) = detail.get_array("legal_bases") {
        if !bases.is_empty() {
            lines.push(String::new());
            lines.push("Legal Bases:".to_string());
            for basis in bases {
                let doc_num = basis.get_str("doc_number").unwrap_or("");
                let title = basis.get_str("title").unwrap_or("");
                let uri = basis
                    .get_str("doc_uri")
                    .map(|u| format!(" ({u})"))
                    .unwrap_or_default();
                let drift = if basis.get_bool("drift_alert") == Some(true) {
                    let sev = basis.get_str("drift_severity").unwrap_or("alert");
                    format!(" [DRIFT: {sev}]")
                } else {
                    String::new()
                };
                lines.push(format!("  - {doc_num}: {title}{uri}{drift}"));
            }
        }
    }
    if let Some(steps) = detail.get_array("execution_steps") {
        if !steps.is_empty() {
            lines.push(String::new());
            lines.push("Execution Steps:".to_string());
            for step in steps {
                let order = step.get_i64("step_order").unwrap_or(0);
                let title = step
                    .get_str("name")
                    .map(|n| format!("{n}: "))
                    .unwrap_or_default();
                let desc = step.get_str("description").unwrap_or("");
                lines.push(format!("  {order}. {title}{desc}"));
            }
        }
    }
    lines.join("\n")
}
