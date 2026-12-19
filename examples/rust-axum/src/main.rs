//! CLI demo runner for `dos-law-axum-starter`.
//!
//! Run offline with `--mock`:
//! ```bash
//! cargo run -- --mock
//! ```
//!
//! Or run live against `https://api.dos.ai/v1/law`:
//! ```bash
//! DOS_API_KEY="dos_sk_..." cargo run
//! ```

#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::process::ExitCode;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use dos_law::{
    headers_map_to_pairs, sign_webhook_payload, DosLawClient, DosLawClientConfig, JsonValue,
    SignWebhookOptions, DEFAULT_BASE_URL,
};
use dos_law_axum_starter::{
    LegalComplianceService, PaymentDecision, WebhookGuard, WebhookGuardConfig, WebhookOutcome,
};

const MOCK_DEMO_API_KEY: &str = "dos_sk_mock_demo";
const MOCK_DEMO_WEBHOOK_SECRET: &str = "whsec_mock_demo_secret_0123456789";

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    let mock_mode = args.iter().any(|arg| arg == "--mock");

    if mock_mode {
        match run_mock_demo() {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[ERROR] Mock demo failed: {err}");
                ExitCode::FAILURE
            }
        }
    } else {
        match run_live_demo() {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[ERROR] {err}");
                ExitCode::FAILURE
            }
        }
    }
}

fn run_mock_demo() -> Result<(), Box<dyn std::error::Error>> {
    println!("=== DOS Legal Core Rust & Axum Enterprise Starter (--mock offline mode) ===");

    // 1. Demonstrate HMAC-SHA256 Legal Watch WebhookGuard + replay deduplication
    let guard = WebhookGuard::new(WebhookGuardConfig::new(MOCK_DEMO_WEBHOOK_SECRET))?;
    let demo_ts = 1_750_000_000_i64;
    let delivery_id = "01950000-0000-7000-8000-000000000101";
    let body = format!(
        r#"{{"event_type":"legal.obligation.impacted","delivery_id":"{delivery_id}","occurred_at":"2026-07-01T00:00:00Z","doc_uri":"vn/nd/2025/70-nd-cp","doc_number":"70/2025/NĐ-CP","domains":["e-invoices"],"effective_from":"2025-06-01","affected_entity_profiles":["sme"],"gold_verified":true}}"#
    );

    let signed = sign_webhook_payload(
        MOCK_DEMO_WEBHOOK_SECRET,
        body.as_bytes(),
        Some(SignWebhookOptions {
            timestamp_sec: Some(demo_ts),
            delivery_id: Some(delivery_id.to_string()),
        }),
    )?;
    let headers = headers_map_to_pairs(&signed.headers);

    let first = guard.verify_and_dispatch_at(body.as_bytes(), &headers, demo_ts + 2);
    let replay = guard.verify_and_dispatch_at(body.as_bytes(), &headers, demo_ts + 5);
    println!(
        "\n[1/4] WebhookGuard:\n  - First delivery  -> HTTP {} ({})",
        first.http_status(),
        match &first {
            WebhookOutcome::Accepted(ev) => format!("Accepted: {}", ev.typed_event.event_type()),
            other => format!("{other:?}"),
        }
    );
    println!(
        "  - Replay delivery -> HTTP {} ({})",
        replay.http_status(),
        match &replay {
            WebhookOutcome::Duplicate { delivery_id, .. } => {
                format!("Duplicate: {delivery_id}")
            }
            other => format!("{other:?}"),
        }
    );

    // 2. Spin up a local loopback mock api.dos.ai server for the 3 compliance workflows
    let (base_url, server_handle) = spawn_mock_api_server(3)?;
    let client = Arc::new(DosLawClient::with_config(
        DosLawClientConfig::new(MOCK_DEMO_API_KEY)
            .with_base_url(base_url)
            .with_max_retries(0)
            .with_timeout(Duration::from_secs(5)),
    )?);
    let compliance = LegalComplianceService::new(client);

    // 2a. Citation & VBHN audit
    let citation = compliance.audit_citation(
        "Hóa đơn điện tử áp dụng theo văn bản hợp nhất 01/VBHN-BTC.",
        "01/VBHN-BTC",
        Some("Điều 10"),
        Some("2026-07-01"),
    )?;
    println!(
        "\n[2/4] Citation & VBHN Audit:\n  - Cited: {} | is_consolidated_vbhn={} | verdict={:?}",
        citation.cited_doc_number, citation.is_consolidated_vbhn, citation.verdict
    );

    // 2b. E-Invoice Vendor Risk fail-closed payment gate
    let invoice = compliance.evaluate_invoice_payment(
        "0101234567",
        "2026-03-15",
        Some(15_000_000.0),
        None,
        Some("vat_einvoice"),
    )?;
    println!(
        "\n[3/4] E-Invoice Vendor Risk Gate:\n  - MST: {} | date={} | fail_closed={} | decision={:?}",
        invoice.tax_code, invoice.invoice_date, invoice.fail_closed, invoice.decision
    );

    // 2c. Regulatory Impact Assessment & impact_basis / VBHN separation
    let mut profile = BTreeMap::new();
    profile.insert(
        "entity_type".to_string(),
        JsonValue::String("sme".to_string()),
    );
    profile.insert(
        "tax_method".to_string(),
        JsonValue::String("deduction".to_string()),
    );
    let impact = compliance.audit_regulatory_impact(
        "vn/nd/2020/123-nd-cp/art-10/cl-2",
        false,
        "2025-01-01",
        "2026-07-01",
        &JsonValue::Object(profile),
        &["e-invoices"],
    )?;
    println!(
        "\n[4/4] Regulatory Impact Audit:\n  - Target: {} | impact_level={} | impact_basis={} (recognized={})",
        impact.target_uri, impact.impact_level, impact.impact_basis, impact.impact_basis_recognized
    );
    println!(
        "  - Operative amending acts: {} | Consolidated VBHN refs: {} | human_review_required={}",
        impact.operative_amending_acts.len(),
        impact.consolidated_refs.len(),
        impact.human_review_required
    );

    let _ = server_handle.join();
    println!("\nMock demo completed cleanly with zero external network calls.");
    Ok(())
}

fn run_live_demo() -> Result<(), Box<dyn std::error::Error>> {
    let api_key = match env::var("DOS_API_KEY") {
        Ok(val) if !val.trim().is_empty() => val,
        _ => {
            println!("DOS_API_KEY is not set.");
            println!("Run offline without credentials using:");
            println!("  cargo run -- --mock");
            println!("Or set DOS_API_KEY=\"dos_sk_...\" to query {DEFAULT_BASE_URL} live.");
            return Ok(());
        }
    };

    let base_url = env::var("DOS_LAW_BASE_URL").unwrap_or_else(|_| DEFAULT_BASE_URL.to_string());
    let client = Arc::new(DosLawClient::with_config(
        DosLawClientConfig::new(api_key).with_base_url(base_url),
    )?);
    let compliance = LegalComplianceService::new(client);

    let tax_code = env::var("DOS_TAX_CODE").unwrap_or_else(|_| "0101234567".to_string());
    let invoice_date = env::var("DOS_INVOICE_DATE").unwrap_or_else(|_| "2026-03-15".to_string());

    let audit = compliance.evaluate_invoice_payment(
        &tax_code,
        &invoice_date,
        Some(15_000_000.0),
        None,
        Some("vat_einvoice"),
    )?;
    match &audit.decision {
        PaymentDecision::Release => {
            println!(
                "[RELEASE] Seller MST {} on {} cleared Gate 4 e-invoice vendor risk check.",
                audit.tax_code, audit.invoice_date
            );
        }
        PaymentDecision::Hold { code, reason } => {
            println!(
                "[HOLD:{code}] Seller MST {} on {} held fail-closed: {reason}",
                audit.tax_code, audit.invoice_date
            );
        }
    }
    Ok(())
}

fn spawn_mock_api_server(
    expected_requests: usize,
) -> Result<(String, thread::JoinHandle<()>), std::io::Error> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let addr = listener.local_addr()?;
    let base_url = format!("http://{addr}/v1/law");

    let handle = thread::spawn(move || {
        for _ in 0..expected_requests {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let Some(path) = read_request_path(&mut stream) else {
                continue;
            };

            let (status, body) = match path.as_str() {
                "/v1/law/citations/verify" => (
                    200,
                    r#"{"status":"verified","verified":true,"doc_uri":"vn/vbhn/2025/01-vbhn-btc","doc_number":"01/VBHN-BTC","warnings":[]}"#,
                ),
                "/v1/law/risk/invoice-check" => (
                    422,
                    r#"{"error":{"type":"execution_gate_error","code":"EXECUTION_GATE_BLOCKED","message":"Gate 4 human-approved cashless threshold rule required before automated payment release"}}"#,
                ),
                "/v1/law/compliance/impact" => (
                    200,
                    r#"{"target_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","date_a":"2025-01-01","date_b":"2026-07-01","impact_level":"high","impact_basis":"mapped_obligations","affected_rule_codes":["EINVOICE_POS_SYNC_2025"],"human_review_required":true,"warnings":[],"diff_summary":{"operative_amending_acts":[{"doc_uri":"vn/nd/2025/70-nd-cp","doc_number":"70/2025/NĐ-CP","effective_date":"2025-06-01","relation_type":"amends"},{"doc_uri":"vn/vbhn/2025/01-vbhn-btc","doc_number":"01/VBHN-BTC","effective_date":"2025-06-15","relation_type":"consolidates"}],"consolidated_source_doc_uri":"vn/vbhn/2025/01-vbhn-btc","consolidated_source_doc_number":"01/VBHN-BTC","consolidated_source_effective_date":"2025-06-15"}}"#,
                ),
                _ => (
                    404,
                    r#"{"error":{"type":"not_found_error","code":"NOT_FOUND","message":"Unknown mock route"}}"#,
                ),
            };

            let reason = match status {
                200 => "OK",
                422 => "Unprocessable Entity",
                _ => "Not Found",
            };
            let response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        }
    });

    Ok((base_url, handle))
}

fn read_request_path(stream: &mut std::net::TcpStream) -> Option<String> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).ok()? == 0 {
        return None;
    }
    let path = request_line
        .split_whitespace()
        .nth(1)?
        .split('?')
        .next()?
        .to_string();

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
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse().unwrap_or(0);
            }
        }
    }
    if content_length > 0 {
        let mut body = vec![0u8; content_length];
        let _ = reader.read_exact(&mut body);
    }
    Some(path)
}
