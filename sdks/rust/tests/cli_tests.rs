//! Integration tests for the zero-dependency `dos-law-check` CLI binary.

#![forbid(unsafe_code)]

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dos_law::{JsonValue, SDK_VERSION};

fn bin_path() -> &'static str {
    env!("CARGO_BIN_EXE_dos-law-check")
}

fn run_cmd(args: &[&str], envs: &[(&str, &str)]) -> Output {
    let mut cmd = Command::new(bin_path());
    cmd.args(args);
    cmd.env_remove("DOS_API_KEY");
    for (k, v) in envs {
        cmd.env(k, v);
    }
    cmd.output().expect("failed to spawn dos-law-check")
}

fn stdout_str(out: &Output) -> String {
    String::from_utf8_lossy(&out.stdout).to_string()
}

fn stderr_str(out: &Output) -> String {
    String::from_utf8_lossy(&out.stderr).to_string()
}

fn unique_temp_dir(prefix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "dos-law-cli-test-{prefix}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

struct StubHttpServer {
    addr: SocketAddr,
    shutdown: Arc<AtomicBool>,
    hit_count: Arc<AtomicUsize>,
    last_target: Arc<Mutex<Option<String>>>,
    handle: Option<JoinHandle<()>>,
}

impl StubHttpServer {
    fn start<F>(handler: F) -> Self
    where
        F: Fn(&str, &str) -> (u16, &'static str, Vec<(&'static str, String)>, Vec<u8>)
            + Send
            + Sync
            + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind stub server");
        let addr = listener.local_addr().expect("local_addr");
        let shutdown = Arc::new(AtomicBool::new(false));
        let shutdown_clone = Arc::clone(&shutdown);
        let hit_count = Arc::new(AtomicUsize::new(0));
        let hit_clone = Arc::clone(&hit_count);
        let last_target = Arc::new(Mutex::new(None));
        let target_clone = Arc::clone(&last_target);
        let handler = Arc::new(handler);

        let handle = thread::spawn(move || {
            for stream_res in listener.incoming() {
                if shutdown_clone.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(mut stream) = stream_res else {
                    continue;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
                let Ok(cloned) = stream.try_clone() else {
                    continue;
                };
                let mut reader = BufReader::new(cloned);
                let mut req_line = String::new();
                if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
                    continue;
                }
                let parts: Vec<&str> = req_line.split_whitespace().collect();
                if parts.len() < 2 {
                    continue;
                }
                let method = parts[0].to_string();
                let target = parts[1].to_string();

                let mut content_len = 0usize;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0
                        || line == "\r\n"
                        || line == "\n"
                    {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                if content_len > 0 {
                    let mut discard = vec![0u8; content_len.min(1024 * 1024)];
                    let _ = reader.read_exact(&mut discard);
                }

                hit_clone.fetch_add(1, Ordering::SeqCst);
                if let Ok(mut guard) = target_clone.lock() {
                    *guard = Some(target.clone());
                }

                let (status, reason, headers, body) = handler(&method, &target);
                let mut head = format!("HTTP/1.1 {status} {reason}\r\n");
                for (k, v) in headers {
                    head.push_str(&format!("{k}: {v}\r\n"));
                }
                head.push_str(&format!(
                    "Content-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                ));
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
                let _ = stream.flush();
            }
        });

        Self {
            addr,
            shutdown,
            hit_count,
            last_target,
            handle: Some(handle),
        }
    }

    fn base_url(&self) -> String {
        format!("http://{}/v1/law", self.addr)
    }

    fn hits(&self) -> usize {
        self.hit_count.load(Ordering::SeqCst)
    }

    fn last_target(&self) -> Option<String> {
        self.last_target.lock().ok().and_then(|g| g.clone())
    }
}

impl Drop for StubHttpServer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[test]
fn version_and_help_flags_work() {
    let ver = run_cmd(&["--version"], &[]);
    assert_eq!(ver.status.code(), Some(0));
    assert_eq!(
        stdout_str(&ver).trim(),
        format!("dos-law-check {SDK_VERSION}")
    );

    let help = run_cmd(&["--help"], &[]);
    assert_eq!(help.status.code(), Some(0));
    let text = stdout_str(&help);
    assert!(text.contains("doctor"));
    assert!(text.contains("mcp-test"));
    assert!(text.contains("templates"));
    assert!(text.contains("catalog"));

    let unknown = run_cmd(&["does-not-exist"], &[]);
    assert_eq!(unknown.status.code(), Some(2));

    // Secret redaction on unknown command & parse errors
    let secret = "dos_sk_parse_error_secret_999";
    let leak_cmd = run_cmd(&[secret], &[]);
    assert_eq!(leak_cmd.status.code(), Some(2));
    assert!(!stderr_str(&leak_cmd).contains(secret));
    assert!(stderr_str(&leak_cmd).contains("dos_sk_[REDACTED]"));

    let leak_flag = run_cmd(&["doctor", &format!("--json={secret}")], &[]);
    assert_eq!(leak_flag.status.code(), Some(2));
    assert!(!stderr_str(&leak_flag).contains(secret));
    assert!(stderr_str(&leak_flag).contains("dos_sk_[REDACTED]"));
}

#[test]
fn doctor_mock_and_offline_and_redaction() {
    let secret = "dos_sk_super_secret_key_987654321";

    let out = run_cmd(&["doctor", "--mock", "--json", "--api-key", secret], &[]);
    assert_eq!(out.status.code(), Some(0), "stderr: {}", stderr_str(&out));
    let stdout = stdout_str(&out);
    assert!(!stdout.contains(secret), "raw API key leaked in stdout!");
    assert!(
        !stderr_str(&out).contains(secret),
        "raw API key leaked in stderr!"
    );

    let parsed = JsonValue::parse(&stdout).expect("doctor --json must emit valid JSON");
    assert_eq!(parsed.get_bool("ok"), Some(true));
    assert_eq!(parsed.get_str("mode"), Some("mock"));
    assert_eq!(parsed.get_str("sdk_version"), Some(SDK_VERSION));

    let checks = parsed.get_array("checks").expect("checks array");
    let mcp_tools = checks
        .iter()
        .find(|c| c.get_str("name") == Some("mcp_tools_list"))
        .expect("mcp_tools_list check");
    assert_eq!(mcp_tools.get_bool("ok"), Some(true));
    assert_eq!(mcp_tools.get_i64("tool_count"), Some(18));
    assert_eq!(mcp_tools.get_i64("expected_tool_count"), Some(18));

    // Offline mode (zero network)
    let offline = run_cmd(&["doctor", "--offline", "--json"], &[]);
    assert_eq!(offline.status.code(), Some(0));
    let offline_json = JsonValue::parse(&stdout_str(&offline)).expect("valid JSON");
    assert_eq!(offline_json.get_bool("ok"), Some(true));
    assert_eq!(offline_json.get_str("mode"), Some("offline"));

    // Non-loopback http:// rejected
    let bad_url = run_cmd(
        &[
            "doctor",
            "--offline",
            "--base-url",
            "http://api.dos.ai/v1/law",
            "--json",
        ],
        &[],
    );
    assert_eq!(bad_url.status.code(), Some(1));
    let bad_json = JsonValue::parse(&stdout_str(&bad_url)).expect("valid JSON");
    assert_eq!(bad_json.get_bool("ok"), Some(false));
}

#[test]
fn mcp_test_mock_runs_initialize_list_18_tools_and_6_safe_calls() {
    let out = run_cmd(&["mcp-test", "--mock", "--all", "--json"], &[]);
    assert_eq!(out.status.code(), Some(0), "stderr: {}", stderr_str(&out));

    let parsed = JsonValue::parse(&stdout_str(&out)).expect("mcp-test --json must be valid JSON");
    assert_eq!(parsed.get_bool("ok"), Some(true));
    assert_eq!(parsed.get_str("mode"), Some("mock"));
    assert_eq!(parsed.get_str("protocol_version"), Some("2025-03-26"));
    assert_eq!(parsed.get_i64("tool_count"), Some(18));
    assert_eq!(parsed.get_i64("expected_tool_count"), Some(18));
    assert_eq!(parsed.get_array("missing_tools").map(|a| a.len()), Some(0));

    let steps = parsed.get_array("steps").expect("steps array");
    let step_names: Vec<&str> = steps.iter().filter_map(|s| s.get_str("name")).collect();
    assert_eq!(
        step_names,
        vec![
            "initialize",
            "tools/list",
            "tools/call:search_laws",
            "tools/call:verify_citation",
            "tools/call:check_effectiveness",
            "tools/call:assess_regulatory_impact",
            "tools/call:search_precedents",
            "tools/call:search_templates",
        ]
    );
    assert!(!step_names.iter().any(|n| n.contains("subscribe_changes")));

    // Explicitly blocking subscribe_changes
    let blocked = run_cmd(&["mcp-test", "--mock", "--tool", "subscribe_changes"], &[]);
    assert_eq!(blocked.status.code(), Some(2));

    // Rejects non-loopback http:// endpoint
    let bad_ep = run_cmd(
        &[
            "mcp-test",
            "--endpoint",
            "http://example.com/mcp/law",
            "--api-key",
            "dos_sk_test_123456",
        ],
        &[],
    );
    assert_eq!(bad_ep.status.code(), Some(2));
}

#[test]
fn templates_offline_validate_id_and_check_url() {
    // Valid IDs
    for (id, expected_curated) in [
        ("proc:1.000123-01", false),
        ("app:vn_tt_2021_80-app-1", false),
        ("curated:hop-dong-lao-dong", true),
    ] {
        let out = run_cmd(&["templates", "--validate-id", id, "--json"], &[]);
        assert_eq!(out.status.code(), Some(0), "id={id}");
        let json = JsonValue::parse(&stdout_str(&out)).expect("valid JSON");
        assert_eq!(json.get_bool("valid"), Some(true));
        assert_eq!(json.get_bool("isCurated"), Some(expected_curated));
    }

    // Invalid IDs
    for bad in ["other:123", "curated:UPPER", "proc:../escape", ""] {
        let out = run_cmd(&["templates", "--validate-id", bad, "--json"], &[]);
        assert_eq!(out.status.code(), Some(1), "bad id={bad:?}");
        let json = JsonValue::parse(&stdout_str(&out)).expect("valid JSON");
        assert_eq!(json.get_bool("valid"), Some(false));
    }

    // Safe official gov URLs
    for safe in [
        "https://dichvucong.gov.vn/files/mau-01.docx",
        "https://vbpl.vn/FileData/mau.doc",
        "https://quochoi.vn/content/mau.pdf",
    ] {
        let out = run_cmd(&["templates", "--check-url", safe, "--json"], &[]);
        assert_eq!(out.status.code(), Some(0), "url={safe}");
        let json = JsonValue::parse(&stdout_str(&out)).expect("valid JSON");
        assert_eq!(json.get_bool("valid"), Some(true));
        assert_eq!(json.get_bool("official"), Some(true));
    }

    // Unsafe URLs rejected
    for unsafe_url in [
        "http://dichvucong.gov.vn/files/mau.docx",
        "javascript:alert(1)",
        "https://user:pass@dichvucong.gov.vn/files/mau.docx",
        "https://evil.com/mau.docx",
    ] {
        let out = run_cmd(&["templates", "--check-url", unsafe_url, "--json"], &[]);
        assert_eq!(out.status.code(), Some(1), "url={unsafe_url}");
        let json = JsonValue::parse(&stdout_str(&out)).expect("valid JSON");
        assert_eq!(json.get_bool("valid"), Some(false));
    }
}

#[test]
fn templates_docx_download_magic_and_overwrite_guard() {
    let docx_bytes: Vec<u8> = vec![b'P', b'K', 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00];
    let docx_clone = docx_bytes.clone();

    let server = StubHttpServer::start(move |_method, target| {
        if target.contains("/templates/curated%3Abad-docx/docx")
            || target.contains("/templates/curated:bad-docx/docx")
        {
            return (
                200,
                "OK",
                vec![("Content-Type", "application/octet-stream".to_string())],
                b"NOT_A_ZIP_FILE".to_vec(),
            );
        }
        (
            200,
            "OK",
            vec![
                (
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        .to_string(),
                ),
                (
                    "Content-Disposition",
                    "attachment; filename=\"../../evil/hop-dong.docx\"".to_string(),
                ),
            ],
            docx_clone.clone(),
        )
    });

    let tmp = unique_temp_dir("docx");
    let out_file = tmp.join("contract.docx");
    let out_str = out_file.to_string_lossy().to_string();

    let res = run_cmd(
        &[
            "templates",
            "--docx",
            "curated:hop-dong-dich-vu",
            "--out",
            &out_str,
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_docx_secret",
            "--json",
        ],
        &[],
    );
    assert_eq!(res.status.code(), Some(0), "stderr: {}", stderr_str(&res));
    let written = fs::read(&out_file).expect("read downloaded docx");
    assert_eq!(written, docx_bytes);

    let json = JsonValue::parse(&stdout_str(&res)).expect("valid JSON");
    assert_eq!(json.get_bool("ok"), Some(true));
    assert_eq!(json.get_i64("bytes"), Some(docx_bytes.len() as i64));

    // Existing file without --force must fail
    let no_force = run_cmd(
        &[
            "templates",
            "--docx",
            "curated:hop-dong-dich-vu",
            "--out",
            &out_str,
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_docx_secret",
        ],
        &[],
    );
    assert_ne!(no_force.status.code(), Some(0));

    // With --force succeeds
    let with_force = run_cmd(
        &[
            "templates",
            "--docx",
            "curated:hop-dong-dich-vu",
            "--out",
            &out_str,
            "--force",
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_docx_secret",
        ],
        &[],
    );
    assert_eq!(with_force.status.code(), Some(0));

    // Non-PK\x03\x04 payload must fail
    let bad_out = tmp.join("bad.docx");
    let bad_res = run_cmd(
        &[
            "templates",
            "--docx",
            "curated:bad-docx",
            "--out",
            &bad_out.to_string_lossy(),
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_docx_secret",
        ],
        &[],
    );
    assert_eq!(bad_res.status.code(), Some(1));
    assert!(!bad_out.exists());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn catalog_pre_http_validation_q_forwarding_and_degraded_warning() {
    let server = StubHttpServer::start(|_method, _target| {
        let body = r#"{
            "as_of_date": "2026-01-01",
            "degraded": true,
            "items": [
                {
                    "doc_uri": "vn/nd/2020/123-nd-cp",
                    "doc_type": "nd",
                    "doc_number": "123/2020/NĐ-CP",
                    "title": "Nghị định về hóa đơn, chứng từ",
                    "issuer": "Chính phủ",
                    "effectiveness_status": "effective",
                    "quality_tier": "gold"
                }
            ],
            "pagination": {"page": 1, "limit": 10, "total_items": 1, "total_pages": 1},
            "facets": {"total_documents": 1}
        }"#;
        (
            200,
            "OK",
            vec![("Content-Type", "application/json".to_string())],
            body.as_bytes().to_vec(),
        )
    });

    // 1. Conflicting positional and --q rejected BEFORE HTTP call with exit code 2
    let conflict = run_cmd(
        &[
            "catalog",
            "hóa đơn",
            "--q",
            "thuế GTGT",
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_catalog_1",
        ],
        &[],
    );
    assert_eq!(conflict.status.code(), Some(2));
    assert_eq!(server.hits(), 0, "must not make HTTP call on conflict");

    // 2. > 160 chars rejected BEFORE HTTP call with exit code 2
    let too_long = "a".repeat(161);
    let over_limit = run_cmd(
        &[
            "catalog",
            "--q",
            &too_long,
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_catalog_1",
        ],
        &[],
    );
    assert_eq!(over_limit.status.code(), Some(2));
    assert_eq!(server.hits(), 0, "must not make HTTP call when q > 160");

    // 3. Human output forwards q and displays degraded warning
    let human = run_cmd(
        &[
            "catalog",
            "--q",
            "  hóa đơn  ",
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_catalog_1",
        ],
        &[],
    );
    assert_eq!(
        human.status.code(),
        Some(0),
        "stderr: {}",
        stderr_str(&human)
    );
    assert_eq!(server.hits(), 1);
    let last_target = server.last_target().expect("recorded target");
    assert!(
        last_target.contains("q=h%C3%B3a%20%C4%91%C6%A1n"),
        "expected trimmed q forwarded, got: {last_target}"
    );
    let human_out = stdout_str(&human);
    assert!(human_out.contains(
        "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."
    ));

    // 4. --json output stays pure JSON (no warning line mixed in)
    let json_out = run_cmd(
        &[
            "catalog",
            "--q",
            "hóa đơn",
            "--base-url",
            &server.base_url(),
            "--api-key",
            "dos_sk_test_catalog_1",
            "--json",
        ],
        &[],
    );
    assert_eq!(json_out.status.code(), Some(0));
    let raw_json = stdout_str(&json_out);
    assert!(!raw_json.contains("Warning: catalog response is degraded"));
    let parsed = JsonValue::parse(&raw_json).expect("catalog --json must be pure JSON");
    assert_eq!(parsed.get_bool("degraded"), Some(true));
}
