#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use dos_law::{
    headers_map_to_pairs, sign_webhook_payload, DosLawClient, DosLawClientConfig, JsonValue,
    SignWebhookOptions, HEADER_WEBHOOK_TIMESTAMP,
};
use dos_law_axum_starter::{
    CitationVerdict, LegalComplianceService, LegalWatchEvent, PaymentDecision, ReplayCache,
    WebhookGuard, WebhookGuardConfig, WebhookOutcome,
};

const TEST_SECRET: &str = "whsec_test_starter_secret_0123456789";
const TEST_API_KEY: &str = "dos_sk_test_mock";

#[derive(Debug, Clone)]
struct RecordedRequest {
    method: String,
    path: String,
    authorization: Option<String>,
    body: String,
}

fn read_http_request(stream: &mut std::net::TcpStream) -> Option<RecordedRequest> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).ok()? == 0 {
        return None;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.split('?').next()?.to_string();

    let mut content_length: usize = 0;
    let mut authorization = None;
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
            } else if kl == "authorization" {
                authorization = Some(val);
            }
        }
    }

    let mut body_bytes = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body_bytes).ok()?;
    }

    Some(RecordedRequest {
        method,
        path,
        authorization,
        body: String::from_utf8_lossy(&body_bytes).to_string(),
    })
}

fn spawn_loopback_api<F>(
    expected_requests: usize,
    handler: F,
) -> (String, thread::JoinHandle<Vec<RecordedRequest>>)
where
    F: Fn(&RecordedRequest) -> (u16, String) + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback TcpListener");
    let addr = listener.local_addr().expect("loopback local_addr");
    let base_url = format!("http://{addr}/v1/law");

    let handle = thread::spawn(move || {
        let mut recorded = Vec::with_capacity(expected_requests);
        for _ in 0..expected_requests {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let Some(req) = read_http_request(&mut stream) else {
                continue;
            };
            let (status, body) = handler(&req);
            recorded.push(req);

            let reason = match status {
                200 => "OK",
                404 => "Not Found",
                422 => "Unprocessable Entity",
                _ => "Error",
            };
            let resp = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
        }
        recorded
    });

    (base_url, handle)
}

fn make_service(base_url: String) -> LegalComplianceService {
    let client = Arc::new(
        DosLawClient::with_config(
            DosLawClientConfig::new(TEST_API_KEY)
                .with_base_url(base_url)
                .with_max_retries(0)
                .with_timeout(Duration::from_secs(5)),
        )
        .expect("build DosLawClient"),
    );
    LegalComplianceService::new(client)
}

fn sign_test_webhook(delivery_id: &str, ts: i64, body: &[u8]) -> Vec<(String, String)> {
    let signed = sign_webhook_payload(
        TEST_SECRET,
        body,
        Some(SignWebhookOptions {
            timestamp_sec: Some(ts),
            delivery_id: Some(delivery_id.to_string()),
        }),
    )
    .expect("sign_webhook_payload");
    headers_map_to_pairs(&signed.headers)
}

#[test]
fn webhook_guard_accepts_all_four_canonical_event_branches() {
    let guard = WebhookGuard::new(WebhookGuardConfig::new(TEST_SECRET)).expect("guard");
    let ts = 1_750_000_000_i64;

    // 1. StandardLegalWebhookEvent
    let id1 = "01950000-0000-7000-8000-000000000001";
    let body1 = format!(
        r#"{{"event_type":"legal.document.amended","delivery_id":"{id1}","occurred_at":"2026-07-01T00:00:00Z","doc_uri":"vn/nd/2020/123-nd-cp","doc_number":"123/2020/NĐ-CP","domains":["e-invoices"],"preliminary":false,"summary":"Amended by 70/2025/NĐ-CP"}}"#
    );
    let h1 = sign_test_webhook(id1, ts, body1.as_bytes());
    let out1 = guard.verify_and_dispatch_at(body1.as_bytes(), &h1, ts + 1);
    assert_eq!(out1.http_status(), 200);
    assert!(matches!(
        out1,
        WebhookOutcome::Accepted(ref a)
            if matches!(a.typed_event, LegalWatchEvent::StandardLegal { preliminary: false, .. })
    ));

    // 2. ObligationImpactedWebhookEvent
    let id2 = "01950000-0000-7000-8000-000000000002";
    let body2 = format!(
        r#"{{"event_type":"legal.obligation.impacted","delivery_id":"{id2}","occurred_at":"2026-07-01T00:00:00Z","doc_uri":"vn/nd/2025/70-nd-cp","domains":["e-invoices"],"effective_from":"2025-06-01","affected_entity_profiles":["sme","hkd"],"gold_verified":true}}"#
    );
    let h2 = sign_test_webhook(id2, ts, body2.as_bytes());
    let out2 = guard.verify_and_dispatch_at(body2.as_bytes(), &h2, ts + 2);
    assert_eq!(out2.http_status(), 200);
    assert!(matches!(
        out2,
        WebhookOutcome::Accepted(ref a)
            if matches!(a.typed_event, LegalWatchEvent::ObligationImpacted { gold_verified: true, .. })
    ));

    // 3. BusinessRiskDetectedWebhookEvent
    let id3 = "01950000-0000-7000-8000-000000000003";
    let body3 = format!(
        r#"{{"event_type":"business.risk.detected","delivery_id":"{id3}","occurred_at":"2026-07-01T00:00:00Z","tax_code":"0101234567","tax_status_code":"06","provenance":{{"record_id":"01950000-0000-7000-8000-000000000999","notice_type":"tax_high_risk_invoice","source_name":"GDT","notice_number":"TB-123/TB-CCT","issuing_authority":"Chi cục Thuế Cầu Giấy","notice_date":"2026-06-20","effective_from":"2026-06-20","effective_to":null,"status_summary_verbatim":"Doanh nghiệp thuộc diện rủi ro cao về hóa đơn","amount_vnd":null,"source_url":"https://tracuunnt.gdt.gov.vn/","synced_at":"2026-07-01T00:00:00Z","match_confidence":"exact_mst","is_active":true}}}}"#
    );
    let h3 = sign_test_webhook(id3, ts, body3.as_bytes());
    let out3 = guard.verify_and_dispatch_at(body3.as_bytes(), &h3, ts + 3);
    assert_eq!(out3.http_status(), 200);
    assert!(matches!(
        out3,
        WebhookOutcome::Accepted(ref a)
            if matches!(a.typed_event, LegalWatchEvent::BusinessRiskDetected { provenance_is_active: true, .. })
    ));

    // 4. BusinessStatusChangedWebhookEvent
    let id4 = "01950000-0000-7000-8000-000000000004";
    let body4 = format!(
        r#"{{"event_type":"business.status.changed","delivery_id":"{id4}","occurred_at":"2026-07-01T00:00:00Z","tax_code":"0101234567","tax_status_code":"03","previous_tax_status_code":"00","summary":"Ceased operations"}}"#
    );
    let h4 = sign_test_webhook(id4, ts, body4.as_bytes());
    let out4 = guard.verify_and_dispatch_at(body4.as_bytes(), &h4, ts + 4);
    assert_eq!(out4.http_status(), 200);
    assert!(matches!(
        out4,
        WebhookOutcome::Accepted(ref a)
            if matches!(a.typed_event, LegalWatchEvent::BusinessStatusChanged { .. })
    ));
}

#[test]
fn webhook_guard_rejects_tampered_stale_replayed_oversized_and_mismatched_deliveries() {
    let guard = WebhookGuard::new(
        WebhookGuardConfig::new(TEST_SECRET)
            .with_max_payload_bytes(512)
            .with_tolerance_seconds(300)
            .with_cache_ttl_seconds(600),
    )
    .expect("guard");

    let ts = 1_750_000_000_i64;
    let id = "01950000-0000-7000-8000-000000000010";
    let body = format!(
        r#"{{"event_type":"legal.document.published","delivery_id":"{id}","occurred_at":"2026-07-01T00:00:00Z"}}"#
    );
    let headers = sign_test_webhook(id, ts, body.as_bytes());

    // Tampered payload -> Unauthorized (401)
    let tampered_body = body.replace("published", "repealed");
    let tampered = guard.verify_and_dispatch_at(tampered_body.as_bytes(), &headers, ts + 1);
    assert_eq!(tampered.http_status(), 401);
    assert!(matches!(
        tampered,
        WebhookOutcome::Unauthorized { ref code, ref reason, .. }
            if code == "WEBHOOK_SIGNATURE_INVALID" && reason == "signature_mismatch"
    ));

    // Stale timestamp (> 300s skew) -> Unauthorized (401, WEBHOOK_REPLAY_EXPIRED)
    let stale = guard.verify_and_dispatch_at(body.as_bytes(), &headers, ts + 301);
    assert_eq!(stale.http_status(), 401);
    assert!(matches!(
        stale,
        WebhookOutcome::Unauthorized { ref code, .. } if code == "WEBHOOK_REPLAY_EXPIRED"
    ));

    // Duplicate case-insensitive header -> Unauthorized (401)
    let mut dup_headers = headers.clone();
    dup_headers.push((
        HEADER_WEBHOOK_TIMESTAMP.to_ascii_lowercase(),
        ts.to_string(),
    ));
    let dup_hdr_res = guard.verify_and_dispatch_at(body.as_bytes(), &dup_headers, ts + 1);
    assert_eq!(dup_hdr_res.http_status(), 401);
    assert!(matches!(dup_hdr_res, WebhookOutcome::Unauthorized { .. }));

    // Valid first delivery -> Accepted (200), immediate replay -> Duplicate (200)
    let first = guard.verify_and_dispatch_at(body.as_bytes(), &headers, ts + 2);
    assert!(matches!(first, WebhookOutcome::Accepted(_)));
    let replay = guard.verify_and_dispatch_at(body.as_bytes(), &headers, ts + 5);
    assert_eq!(replay.http_status(), 200);
    assert!(matches!(
        replay,
        WebhookOutcome::Duplicate { ref delivery_id, .. } if delivery_id == id
    ));

    // Oversized payload (> 512 bytes) -> PayloadTooLarge (413)
    let oversized = vec![b'x'; 513];
    let too_big = guard.verify_and_dispatch_at(&oversized, &headers, ts + 6);
    assert_eq!(too_big.http_status(), 413);
    assert!(matches!(
        too_big,
        WebhookOutcome::PayloadTooLarge {
            max_bytes: 512,
            actual_bytes: 513
        }
    ));

    // Header vs body delivery_id mismatch -> Unauthorized (401)
    let header_id = "01950000-0000-7000-8000-000000000011";
    let body_id = "01950000-0000-7000-8000-000000000012";
    let mismatch_body = format!(
        r#"{{"event_type":"legal.document.published","delivery_id":"{body_id}","occurred_at":"2026-07-01T00:00:00Z"}}"#
    );
    let mismatch_headers = sign_test_webhook(header_id, ts, mismatch_body.as_bytes());
    let mismatch =
        guard.verify_and_dispatch_at(mismatch_body.as_bytes(), &mismatch_headers, ts + 1);
    assert_eq!(mismatch.http_status(), 401);
    assert!(matches!(
        mismatch,
        WebhookOutcome::Unauthorized { ref reason, .. } if reason == "delivery_id_body_mismatch"
    ));
}

#[test]
fn replay_cache_enforces_capacity_bound_and_ttl_eviction() {
    let cache = ReplayCache::new(2, 60);
    assert!(cache.check_and_record("ID-1", 1000));
    assert!(!cache.check_and_record("id-1", 1010)); // case-insensitive duplicate
    assert!(cache.check_and_record("id-2", 1020));
    assert_eq!(cache.len(), 2);

    // Adding a 3rd entry evicts the oldest ("id-1")
    assert!(cache.check_and_record("id-3", 1030));
    assert_eq!(cache.len(), 2);
    assert!(cache.check_and_record("id-1", 1035)); // evicted earlier, accepted again

    // After TTL (60s), all entries expire
    let removed = cache.prune(1200);
    assert_eq!(removed, 2);
    assert!(cache.is_empty());
}

#[test]
fn webhook_guard_redacts_secret_in_debug_and_validates_config() {
    let cfg = WebhookGuardConfig::new(TEST_SECRET);
    let cfg_debug = format!("{cfg:?}");
    assert!(!cfg_debug.contains(TEST_SECRET));
    assert!(cfg_debug.contains("[REDACTED]"));

    let guard = WebhookGuard::new(cfg).expect("guard");
    let guard_debug = format!("{guard:?}");
    assert!(!guard_debug.contains(TEST_SECRET));
    assert!(guard_debug.contains("[REDACTED]"));

    // Cache TTL < 2 * tolerance_seconds rejected fail-closed
    let bad_ttl = WebhookGuard::new(
        WebhookGuardConfig::new(TEST_SECRET)
            .with_tolerance_seconds(300)
            .with_cache_ttl_seconds(599),
    );
    assert!(bad_ttl.is_err());

    // Short secret rejected fail-closed
    let short_secret = WebhookGuard::new(WebhookGuardConfig::new("too_short"));
    assert!(short_secret.is_err());
}

#[test]
fn webhook_guard_blocks_replay_across_full_two_times_tolerance_window() {
    let guard = WebhookGuard::new(WebhookGuardConfig::new(TEST_SECRET)).expect("guard");
    let ts = 1_750_000_000_i64;
    let id = "01950000-0000-7000-8000-000000000099";
    let body = format!(
        r#"{{"event_type":"legal.document.published","delivery_id":"{id}","occurred_at":"2026-07-01T00:00:00Z"}}"#
    );
    let headers = sign_test_webhook(id, ts, body.as_bytes());

    // Accepted at earliest valid boundary (ts - 300)
    let first = guard.verify_and_dispatch_at(body.as_bytes(), &headers, ts - 300);
    assert!(matches!(first, WebhookOutcome::Accepted(_)));

    // Replayed at latest valid boundary (ts + 300, elapsed = 600s = 2 * tolerance) -> still Duplicate!
    let replay = guard.verify_and_dispatch_at(body.as_bytes(), &headers, ts + 300);
    assert_eq!(replay.http_status(), 200);
    assert!(matches!(
        replay,
        WebhookOutcome::Duplicate { ref delivery_id, .. } if delivery_id == id
    ));
}

#[test]
fn invoice_vendor_risk_enforces_fail_closed_payment_holds_and_clean_release() {
    let (base_url, handle) = spawn_loopback_api(4, |req| {
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/v1/law/risk/invoice-check");
        assert_eq!(
            req.authorization.as_deref(),
            Some("Bearer dos_sk_test_mock")
        );

        if req.body.contains("\"0101111111\"") {
            // Case 1: Gateway EXECUTION_GATE_BLOCKED error -> fail-closed hold
            (
                422,
                r#"{"error":{"type":"execution_gate_error","code":"EXECUTION_GATE_BLOCKED","message":"Gate 4 unapproved cashless threshold rule"}}"#.to_string(),
            )
        } else if req.body.contains("\"2021-12-15\"") {
            // Case 2: Pre-2022-07-01 modern e-invoice window -> fail-closed hold
            (
                200,
                r#"{"tax_code":"0102222222","invoice_date":"2021-12-15","temporal_verdict":"no_notice_recorded_verify_directly","applicable_regime":null,"triggering_notices":[],"warnings":["OUT_OF_MODERN_EINVOICE_WINDOW"]}"#.to_string(),
            )
        } else if req.body.contains("\"0103333333\"") {
            // Case 3: Adverse notice during invoice window -> fail-closed hold
            (
                200,
                r#"{"tax_code":"0103333333","invoice_date":"2026-03-15","temporal_verdict":"issued_during_adverse_notice_window","applicable_regime":{"regime_label":"ND 70/2025","gate4_approved":true,"cashless_threshold_vnd":5000000,"cashless_proof_required":"mandatory"},"triggering_notices":[{"notice_type":"tax_high_risk_invoice"}],"warnings":[]}"#.to_string(),
            )
        } else {
            // Case 4: Clean Gate 4 approved seller with zero adverse notices -> Release
            (
                200,
                r#"{"tax_code":"0104444444","invoice_date":"2026-03-15","temporal_verdict":"no_notice_recorded_verify_directly","applicable_regime":{"regime_label":"ND 70/2025","gate4_approved":true,"cashless_threshold_vnd":5000000,"cashless_proof_required":"mandatory"},"triggering_notices":[],"warnings":[]}"#.to_string(),
            )
        }
    });

    let service = make_service(base_url);

    // 1. EXECUTION_GATE_BLOCKED -> Hold
    let gate_blocked = service
        .evaluate_invoice_payment(
            "0101111111",
            "2026-03-15",
            Some(10_000_000.0),
            None,
            Some("vat_einvoice"),
        )
        .expect("gate_blocked audit");
    assert!(gate_blocked.fail_closed);
    assert!(matches!(
        gate_blocked.decision,
        PaymentDecision::Hold { ref code, .. } if code == "EXECUTION_GATE_BLOCKED"
    ));

    // 2. Pre-2022-07-01 -> Hold
    let out_of_window = service
        .evaluate_invoice_payment("0102222222", "2021-12-15", Some(5_000_000.0), None, None)
        .expect("out_of_window audit");
    assert!(out_of_window.fail_closed);
    assert!(matches!(
        out_of_window.decision,
        PaymentDecision::Hold { ref code, .. } if code == "OUT_OF_MODERN_EINVOICE_WINDOW"
    ));

    // 3. Adverse notice active -> Hold
    let adverse = service
        .evaluate_invoice_payment("0103333333", "2026-03-15", Some(12_000_000.0), None, None)
        .expect("adverse audit");
    assert!(adverse.fail_closed);
    assert_eq!(adverse.triggering_notice_count, 1);
    assert!(matches!(
        adverse.decision,
        PaymentDecision::Hold { ref code, .. } if code == "ADVERSE_NOTICE_ACTIVE"
    ));

    // 4. Clean Gate 4 approved -> Release
    let clean = service
        .evaluate_invoice_payment(
            "0104444444",
            "2026-03-15",
            Some(12_000_000.0),
            None,
            Some("vat_einvoice"),
        )
        .expect("clean audit");
    assert!(!clean.fail_closed);
    assert!(clean.gate4_approved);
    assert_eq!(clean.decision, PaymentDecision::Release);

    let recorded = handle.join().expect("join mock server");
    assert_eq!(recorded.len(), 4);
}

#[test]
fn citation_audit_separates_vbhn_fail_closed_from_operative_acts() {
    let (base_url, handle) = spawn_loopback_api(3, |req| {
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/v1/law/citations/verify");

        if req.body.contains("01/VBHN-BTC") {
            (
                200,
                r#"{"status":"verified","verified":true,"doc_uri":"vn/vbhn/2025/01-vbhn-btc","doc_number":"01/VBHN-BTC","warnings":[]}"#.to_string(),
            )
        } else if req.body.contains("999/2099/NĐ-CP") {
            (
                422,
                r#"{"error":{"type":"evidence_error","code":"INSUFFICIENT_EVIDENCE","message":"Document not found in corpus"}}"#.to_string(),
            )
        } else {
            (
                200,
                r#"{"status":"verified","verified":true,"doc_uri":"vn/nd/2020/123-nd-cp","doc_number":"123/2020/NĐ-CP","warnings":[]}"#.to_string(),
            )
        }
    });

    let service = make_service(base_url);

    // 1. VBHN citation is flagged and downgraded fail-closed to NeedsHumanReview
    let vbhn = service
        .audit_citation(
            "Quy định hóa đơn điện tử theo 01/VBHN-BTC",
            "01/VBHN-BTC",
            Some("Điều 10"),
            Some("2026-07-01"),
        )
        .expect("vbhn audit");
    assert!(vbhn.is_consolidated_vbhn);
    assert_eq!(vbhn.verdict, CitationVerdict::NeedsHumanReview);
    assert!(!vbhn.warnings.is_empty());

    // 2. Operative decree citation is Verified
    let operative = service
        .audit_citation(
            "Hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP",
            "123/2020/NĐ-CP",
            Some("Điều 10"),
            Some("2026-07-01"),
        )
        .expect("operative audit");
    assert!(!operative.is_consolidated_vbhn);
    assert_eq!(operative.verdict, CitationVerdict::Verified);

    // 3. INSUFFICIENT_EVIDENCE -> Rejected fail-closed
    let rejected = service
        .audit_citation("Tài liệu không tồn tại", "999/2099/NĐ-CP", None, None)
        .expect("rejected audit");
    assert_eq!(rejected.verdict, CitationVerdict::Rejected);

    let recorded = handle.join().expect("join mock server");
    assert_eq!(recorded.len(), 3);
}

#[test]
fn regulatory_impact_audits_impact_basis_and_separates_vbhn_from_operative_acts() {
    let (base_url, handle) = spawn_loopback_api(3, |req| {
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/v1/law/compliance/impact");

        if req.body.contains("vn/nd/2020/123-nd-cp/art-10/cl-2") {
            // Mapped obligations + stray VBHN inside operative_amending_acts (must be separated!)
            (
                200,
                r#"{"target_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","date_a":"2025-01-01","date_b":"2026-07-01","impact_level":"high","impact_basis":"mapped_obligations","affected_rule_codes":["EINVOICE_POS_SYNC_2025"],"human_review_required":true,"warnings":[],"diff_summary":{"operative_amending_acts":[{"doc_uri":"vn/nd/2025/70-nd-cp","doc_number":"70/2025/NĐ-CP","effective_date":"2025-06-01","relation_type":"amends"},{"doc_uri":"vn/vbhn/2025/01-vbhn-btc","doc_number":"01/VBHN-BTC","effective_date":"2025-06-15","relation_type":"consolidates"}],"consolidated_source_doc_uri":"vn/vbhn/2025/01-vbhn-btc","consolidated_source_doc_number":"01/VBHN-BTC","consolidated_source_effective_date":"2025-06-15"}}"#.to_string(),
            )
        } else if req.body.contains("vn/luat/2019/38-2019-qh14") {
            // unmapped_text_change -> recognized but forces human_review_required=true
            (
                200,
                r#"{"target_uri":"vn/luat/2019/38-2019-qh14","date_a":"2025-01-01","date_b":"2026-07-01","impact_level":"medium","impact_basis":"unmapped_text_change","affected_rule_codes":[],"human_review_required":false,"warnings":[],"diff_summary":{"operative_amending_acts":[]}}"#.to_string(),
            )
        } else {
            // Unrecognized future impact_basis -> fails closed to human_review_required=true
            (
                200,
                r#"{"target_uri":"vn/tt/2021/78-2021-tt-btc","date_a":"2025-01-01","date_b":"2026-07-01","impact_level":"low","impact_basis":"experimental_future_basis","affected_rule_codes":[],"human_review_required":false,"warnings":[],"diff_summary":{"operative_amending_acts":[]}}"#.to_string(),
            )
        }
    });

    let service = make_service(base_url);
    let mut profile = BTreeMap::new();
    profile.insert(
        "entity_type".to_string(),
        JsonValue::String("sme".to_string()),
    );
    let profile_val = JsonValue::Object(profile);

    // 1. mapped_obligations + VBHN separation
    let mapped = service
        .audit_regulatory_impact(
            "vn/nd/2020/123-nd-cp/art-10/cl-2",
            false,
            "2025-01-01",
            "2026-07-01",
            &profile_val,
            &["e-invoices"],
        )
        .expect("mapped impact");
    assert_eq!(mapped.impact_basis, "mapped_obligations");
    assert!(mapped.impact_basis_recognized);
    assert!(mapped.human_review_required);
    assert_eq!(mapped.operative_amending_acts.len(), 1);
    assert_eq!(
        mapped.operative_amending_acts[0].doc_number.as_deref(),
        Some("70/2025/NĐ-CP")
    );
    // Deduplicated VBHN ref (stray entry from operative_amending_acts + consolidated_source_doc_*)
    assert_eq!(mapped.consolidated_refs.len(), 1);
    assert_eq!(
        mapped.consolidated_refs[0].doc_uri.as_deref(),
        Some("vn/vbhn/2025/01-vbhn-btc")
    );

    // 2. unmapped_text_change -> forces human_review_required even when API says false
    let unmapped = service
        .audit_regulatory_impact(
            "vn/luat/2019/38-2019-qh14",
            true,
            "2025-01-01",
            "2026-07-01",
            &profile_val,
            &[],
        )
        .expect("unmapped impact");
    assert_eq!(unmapped.impact_basis, "unmapped_text_change");
    assert!(unmapped.impact_basis_recognized);
    assert!(unmapped.human_review_required);
    assert!(unmapped
        .warnings
        .iter()
        .any(|w| w.contains("unmapped_text_change")));

    // 3. Unrecognized impact_basis -> fails closed to human_review_required
    let unknown = service
        .audit_regulatory_impact(
            "vn/tt/2021/78-2021-tt-btc",
            true,
            "2025-01-01",
            "2026-07-01",
            &profile_val,
            &[],
        )
        .expect("unknown impact");
    assert!(!unknown.impact_basis_recognized);
    assert!(unknown.human_review_required);

    let recorded = handle.join().expect("join mock server");
    assert_eq!(recorded.len(), 3);
}

#[test]
fn hs_fta_and_procedure_drift_guards_enforce_pre_http_validation_and_dvcqg_allowlist() {
    let (base_url, handle) = spawn_loopback_api(18, |req| {
        assert_eq!(req.method, "GET");
        if req.path.starts_with("/v1/law/hs-codes/85171300") {
            (
                200,
                r#"{"code":"85171300","code_formatted":"8517.13.00","best_fta_regime":"EVFTA","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/hs/85171300","rates":[{"regime":"EVFTA","rate_pct":0,"co_form":"EUR.1"},{"regime":"ATIGA","rate_pct":0,"co_form":"Form D"},{"regime":"MFN","rate_pct":10}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/hs-codes/09012110") {
            (
                200,
                r#"{"code":"09012110","source_doc_uri":"vn/vbhn/2024/01-vbhn-btc","source_url":"javascript:alert(1)"}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/hs-codes/84713020") {
            (
                200,
                r#"{"code":"84713020","best_fta_regime":"EVFTA","best_fta_co_form":"EUR.1","source_url":"https://customs.gov.vn/hs/84713020","rates":[{"regime":"MFN","rate_pct":0}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/hs-codes/84713090") {
            (
                200,
                r#"{"code":"84713090","source_url":"https://customs.gov.vn/hs/84713090","rates":[]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/hs-codes") {
            (
                200,
                r#"{"total":2,"items":[{"code":"85171300","code_formatted":"8517.13.00","description_vi":"Dien thoai","best_fta_regime":"EVFTA","source_url":"https://customs.gov.vn/hs/85171300"},{"code":"09012110","code_formatted":"0901.21.10","description_vi":"Ca phe","best_fta_regime":"ATIGA","source_url":"http://evil.example/hs/09012110"}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/1.002044") {
            (
                200,
                r#"{"procedure_code":"1.002044","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044","has_drift_alert":false,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"01/2021/ND-CP","doc_uri":"vn/nd/2021/01-2021-nd-cp","title":"Nghi dinh dang ky doanh nghiep","effectiveness_status":"effective","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/2.002043") {
            (
                200,
                r#"{"procedure_code":"2.002043","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043","has_drift_alert":true,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"78/2015/ND-CP","doc_uri":"vn/nd/2015/78-2015-nd-cp","title":"Nghi dinh het hieu luc","effectiveness_status":"expired","drift_alert":true,"drift_severity":"expired","drift_message":"Expired on 2021-01-04"}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/3.000100") {
            (
                200,
                r#"{"procedure_code":"3.000100","source_url":"http://dichvucong.gov.vn/insecure","has_drift_alert":false,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"10/2023/ND-CP","doc_uri":"vn/nd/2023/10-2023-nd-cp","effectiveness_status":"effective","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/4.000000") {
            (
                200,
                r#"{"procedure_code":"4.000000","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000000","has_drift_alert":false,"legal_basis_count":0,"linked_legal_basis_count":0,"legal_bases":[]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/4.000001") {
            (
                200,
                r#"{"procedure_code":"4.000001","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000001","has_drift_alert":false,"legal_basis_count":2,"linked_legal_basis_count":2,"legal_bases":[{"doc_number":"10/2023/ND-CP","doc_uri":"vn/nd/2023/10-2023-nd-cp","effectiveness_status":"effective","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/4.000002") {
            (
                200,
                r#"{"procedure_code":"4.000002","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000002","has_drift_alert":false,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"10/2023/ND-CP","doc_uri":"vn/nd/2023/10-2023-nd-cp","effectiveness_status":"amended","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/4.000003") {
            (
                200,
                r#"{"procedure_code":"4.000003","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000003","has_drift_alert":false,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"10/2023/ND-CP","doc_uri":"vn/nd/2023/10-2023-nd-cp","effectiveness_status":"future_unknown_status","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures/4.000004") {
            (
                200,
                r#"{"procedure_code":"4.000004","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000004","has_drift_alert":false,"legal_basis_count":1,"linked_legal_basis_count":1,"legal_bases":[{"doc_number":"01/VBHN-BTC","doc_uri":"vn/vbhn/2024/01-vbhn-btc","effectiveness_status":"effective","drift_alert":false}]}"#.to_string(),
            )
        } else if req.path.starts_with("/v1/law/procedures") {
            (
                200,
                r#"{"items":[{"procedure_code":"1.002044","slug":"dang-ky-doanh-nghiep","name":"Dang ky doanh nghiep","source_url":"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044","has_drift_alert":false},{"procedure_code":"2.002043","slug":"thu-tuc-drift","name":"Thu tuc drift","source_url":"https://dichvucong.gov.vn.evil.com/phish","has_drift_alert":true}]}"#.to_string(),
            )
        } else {
            (404, r#"{"error":{"code":"NOT_FOUND"}}"#.to_string())
        }
    });

    let service = make_service(base_url);

    // 1. Pre-HTTP rejections must NOT consume any of the 7 expected mock server requests
    let bad_hs = service
        .audit_hs_tariff("../85171300", Some("EVFTA"), None)
        .expect("bad hs");
    assert!(!bad_hs.allowed);
    assert_eq!(bad_hs.error_code.as_deref(), Some("INVALID_HS_CODE"));

    let bad_regime = service
        .audit_hs_tariff("8517.13.00", Some("FAKE_FTA"), None)
        .expect("bad regime");
    assert!(!bad_regime.allowed);
    assert_eq!(bad_regime.error_code.as_deref(), Some("INVALID_HS_REGIME"));

    let bad_chapter = service
        .search_hs_codes(None, Some("8"), None, None, None)
        .expect("bad chapter");
    assert!(!bad_chapter.allowed);
    assert_eq!(
        bad_chapter.error_code.as_deref(),
        Some("INVALID_HS_CHAPTER")
    );

    let bad_proc = service
        .audit_procedure_legal_basis_drift("../1.002044", None)
        .expect("bad proc");
    assert!(!bad_proc.allowed);
    assert_eq!(
        bad_proc.error_code.as_deref(),
        Some("INVALID_PROCEDURE_CODE_OR_SLUG")
    );

    let bad_level = service
        .search_procedures(None, Some("galaxy"), None, None)
        .expect("bad level");
    assert!(!bad_level.allowed);
    assert_eq!(
        bad_level.error_code.as_deref(),
        Some("INVALID_PROCEDURE_LEVEL")
    );

    // 2. Valid HS + EVFTA lookup
    let ok_hs = service
        .audit_hs_tariff("8517.13.00", Some("evfta"), Some("2026-12-20"))
        .expect("ok hs");
    assert!(ok_hs.allowed);
    assert_eq!(ok_hs.normalized_hs_code.as_deref(), Some("85171300"));
    assert!(ok_hs.is_fta_regime);
    assert!(ok_hs.fta_co_verification_required);
    assert_eq!(ok_hs.co_form.as_deref(), Some("EUR.1"));
    assert!(ok_hs.source_url_verified);

    // 2b. Requested ATIGA resolves Form D (not best_fta_co_form EUR.1) & MFN returns None co_form
    let atiga_hs = service
        .audit_hs_tariff("8517.13.00", Some("ATIGA"), Some("2026-12-20"))
        .expect("atiga hs");
    assert!(atiga_hs.allowed);
    assert_eq!(atiga_hs.co_form.as_deref(), Some("Form D"));

    let mfn_hs = service
        .audit_hs_tariff("8517.13.00", Some("MFN"), Some("2026-12-20"))
        .expect("mfn hs");
    assert!(mfn_hs.allowed);
    assert!(!mfn_hs.is_fta_regime);
    assert!(mfn_hs.co_form.is_none());

    // 2c. Explicit requested FTA regime with MFN-only or empty rates fails closed
    let mfn_only_hs = service
        .audit_hs_tariff("84713020", Some("EVFTA"), None)
        .expect("mfn only hs");
    assert!(!mfn_only_hs.allowed);
    assert_eq!(
        mfn_only_hs.error_code.as_deref(),
        Some("HS_REGIME_RATE_NOT_FOUND")
    );

    let omitted_regime_mismatch = service
        .audit_hs_tariff("84713020", None, None)
        .expect("omitted regime mismatch");
    assert!(!omitted_regime_mismatch.allowed);
    assert_eq!(
        omitted_regime_mismatch.error_code.as_deref(),
        Some("HS_REGIME_RATE_NOT_FOUND")
    );

    let empty_rates_hs = service
        .audit_hs_tariff("84713090", Some("EVFTA"), None)
        .expect("empty rates hs");
    assert!(!empty_rates_hs.allowed);
    assert_eq!(
        empty_rates_hs.error_code.as_deref(),
        Some("HS_REGIME_RATE_NOT_FOUND")
    );

    let empty_no_regime_hs = service
        .audit_hs_tariff("84713090", None, None)
        .expect("empty no regime hs");
    assert!(!empty_no_regime_hs.allowed);
    assert_eq!(
        empty_no_regime_hs.error_code.as_deref(),
        Some("HS_RATES_NOT_FOUND")
    );

    // 3. Unsafe HS source_url fails closed
    let unsafe_hs = service
        .audit_hs_tariff("09012110", None, None)
        .expect("unsafe hs");
    assert!(!unsafe_hs.allowed);
    assert_eq!(
        unsafe_hs.error_code.as_deref(),
        Some("UNSAFE_HS_SOURCE_URL")
    );
    assert!(unsafe_hs.source_url.is_none());

    // 4. HS search strips unsafe URL
    let hs_search = service
        .search_hs_codes(Some("phone"), None, None, Some("EVFTA"), None)
        .expect("hs search");
    assert!(hs_search.allowed);
    assert_eq!(hs_search.unverified_source_url_count, 1);
    assert!(hs_search.items[1].source_url.is_none());

    // 5. Clean TTHC procedure passes
    let clean_proc = service
        .audit_procedure_legal_basis_drift("1.002044", Some("2026-12-23"))
        .expect("clean proc");
    assert!(clean_proc.allowed);
    assert_eq!(clean_proc.decision, "ALLOW_WITH_PORTAL_VERIFICATION");
    assert!(clean_proc.source_url_verified);
    assert!(!clean_proc.has_drift_alert);

    // 6. Expired legal basis triggers fail-closed drift hold
    let drifted = service
        .audit_procedure_legal_basis_drift("2.002043", Some("2026-12-23"))
        .expect("drifted proc");
    assert!(!drifted.allowed);
    assert_eq!(drifted.decision, "HOLD_DRIFT_DETECTED");
    assert!(drifted.has_drift_alert);
    assert!(drifted.human_review_required);
    assert_eq!(drifted.drift_alerts.len(), 1);
    assert_eq!(drifted.drift_alerts[0].drift_severity, "expired");

    // 7. Non-HTTPS dichvucong.gov.vn URL fails closed
    let insecure = service
        .audit_procedure_legal_basis_drift("3.000100", None)
        .expect("insecure proc");
    assert!(!insecure.allowed);
    assert_eq!(insecure.decision, "HOLD_UNVERIFIED_SOURCE");
    assert!(!insecure.source_url_verified);
    assert!(insecure.source_url.is_none());

    // 7b. Empty legal_bases and mismatched legal_basis_count fail closed
    let empty_bases = service
        .audit_procedure_legal_basis_drift("4.000000", None)
        .expect("empty bases");
    assert!(!empty_bases.allowed);
    assert_eq!(empty_bases.decision, "HOLD_NO_LEGAL_BASIS");
    assert!(empty_bases.human_review_required);

    let mismatched = service
        .audit_procedure_legal_basis_drift("4.000001", None)
        .expect("mismatched");
    assert!(!mismatched.allowed);
    assert_eq!(mismatched.decision, "HOLD_UNLINKED_LEGAL_BASIS");
    assert_eq!(mismatched.unlinked_legal_basis_count, 1);

    let amended_basis = service
        .audit_procedure_legal_basis_drift("4.000002", None)
        .expect("amended basis");
    assert!(!amended_basis.allowed);
    assert_eq!(amended_basis.decision, "HOLD_DRIFT_DETECTED");

    let unknown_status = service
        .audit_procedure_legal_basis_drift("4.000003", None)
        .expect("unknown status");
    assert!(!unknown_status.allowed);
    assert_eq!(unknown_status.decision, "HOLD_DRIFT_DETECTED");

    let vbhn_only = service
        .audit_procedure_legal_basis_drift("4.000004", None)
        .expect("vbhn only");
    assert!(!vbhn_only.allowed);
    assert_eq!(vbhn_only.decision, "HOLD_CONSOLIDATED_BASIS_ONLY");
    assert_eq!(
        vbhn_only.error_code.as_deref(),
        Some("TTHC_CONSOLIDATED_VBHN_ONLY")
    );

    // 8. TTHC search blocks spoofed dichvucong.gov.vn.evil.com host & aggregates drift
    let proc_search = service
        .search_procedures(Some("doanh nghiep"), Some("ministry"), None, None)
        .expect("proc search");
    assert!(proc_search.allowed);
    assert!(proc_search.has_any_drift_alert);
    assert_eq!(proc_search.unverified_source_url_count, 1);
    assert!(proc_search.items[1].source_url.is_none());

    let recorded = handle.join().expect("join mock server");
    assert_eq!(recorded.len(), 18);
}
