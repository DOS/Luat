//! Pluggable HTTP transport trait and zero-dependency `StdHttpTransport`.
//!
//! - `http://` (including loopback `127.0.0.1` / `localhost` / `[::1]` tests & conformance) uses
//!   pure-Rust `std::net::TcpStream` HTTP/1.1 with zero subprocesses.
//! - `https://` uses a secret-safe `curl --config -` stdin fallback so `Authorization: Bearer ...`
//!   never appears in process `argv` / `ps`. Production applications can also plug in any custom
//!   `HttpTransport` (such as `reqwest` or `ureq`).

use std::fmt;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::error::{DosLawError, Result};

const MAX_RESPONSE_BODY_BYTES: usize = 32 * 1024 * 1024;

/// Outbound HTTP request passed to [`HttpTransport::send`].
#[derive(Clone)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub timeout: Duration,
}

impl fmt::Debug for HttpRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_headers: Vec<(&str, &str)> = self
            .headers
            .iter()
            .map(|(k, v)| {
                if k.eq_ignore_ascii_case("authorization") {
                    (k.as_str(), "<redacted>")
                } else {
                    (k.as_str(), v.as_str())
                }
            })
            .collect();
        f.debug_struct("HttpRequest")
            .field("method", &self.method)
            .field("url", &self.url)
            .field("headers", &redacted_headers)
            .field("body_len", &self.body.as_ref().map(Vec::len))
            .field("timeout", &self.timeout)
            .finish()
    }
}

/// Inbound HTTP response returned by [`HttpTransport::send`].
#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status_code: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    /// Returns the first header value matching `name` case-insensitively.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// Pluggable synchronous HTTP transport used by `DosLawClient` and `DosLawMcpClient`.
pub trait HttpTransport: Send + Sync {
    fn send(&self, request: &HttpRequest) -> Result<HttpResponse>;
}

/// Zero-dependency HTTP transport backed by `std::net::TcpStream` for `http://`
/// and secret-safe `curl --config -` stdin for `https://`.
#[derive(Debug, Clone, Default)]
pub struct StdHttpTransport;

impl StdHttpTransport {
    pub fn new() -> Self {
        Self
    }
}

impl HttpTransport for StdHttpTransport {
    fn send(&self, request: &HttpRequest) -> Result<HttpResponse> {
        validate_method(&request.method)?;
        validate_headers(&request.headers)?;
        let parsed = parse_url(&request.url)?;
        match parsed.scheme.as_str() {
            "http" => send_http_tcp(&parsed, request),
            "https" => send_https_curl(request),
            other => Err(DosLawError::Transport(format!(
                "unsupported URL scheme {other:?}"
            ))),
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedUrl {
    pub scheme: String,
    pub host: String,
    pub host_header: String,
    pub port: u16,
    pub path_and_query: String,
}

pub(crate) fn parse_url(raw: &str) -> Result<ParsedUrl> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DosLawError::Validation("URL must not be empty".to_string()));
    }
    if trimmed
        .bytes()
        .any(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'\0'))
    {
        return Err(DosLawError::Validation(
            "URL must not contain whitespace or NUL bytes".to_string(),
        ));
    }

    let (scheme_raw, rest) = trimmed
        .split_once("://")
        .ok_or_else(|| DosLawError::Validation(format!("URL missing scheme: {trimmed:?}")))?;
    let scheme = scheme_raw.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(DosLawError::Validation(format!(
            "URL must use http:// or https:// (got {scheme_raw:?})"
        )));
    }

    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => match rest.find('?') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        },
    };
    if authority.contains('@') {
        return Err(DosLawError::Validation(
            "URL must not include embedded credentials".to_string(),
        ));
    }

    let default_port = if scheme == "https" { 443 } else { 80 };
    let (host, port, host_header) = if let Some(after_bracket) = authority.strip_prefix('[') {
        let end = after_bracket
            .find(']')
            .ok_or_else(|| DosLawError::Validation("invalid IPv6 host in URL".to_string()))?;
        let ipv6 = &after_bracket[..end];
        let rem = &after_bracket[end + 1..];
        if rem.is_empty() {
            (ipv6.to_string(), default_port, format!("[{ipv6}]"))
        } else if let Some(port_str) = rem.strip_prefix(':') {
            let port = parse_port(port_str)?;
            (ipv6.to_string(), port, format!("[{ipv6}]:{port}"))
        } else {
            return Err(DosLawError::Validation(
                "invalid authority after IPv6 literal".to_string(),
            ));
        }
    } else if let Some((h, port_str)) = authority.rsplit_once(':') {
        let port = parse_port(port_str)?;
        (h.to_string(), port, format!("{h}:{port}"))
    } else {
        (authority.to_string(), default_port, authority.to_string())
    };

    if host.is_empty() {
        return Err(DosLawError::Validation(
            "URL must include a non-empty host".to_string(),
        ));
    }

    let path_and_query = if path_and_query.starts_with('?') {
        format!("/{path_and_query}")
    } else {
        path_and_query.to_string()
    };

    Ok(ParsedUrl {
        scheme,
        host,
        host_header,
        port,
        path_and_query,
    })
}

fn parse_port(raw: &str) -> Result<u16> {
    let port: u16 = raw
        .parse()
        .map_err(|_| DosLawError::Validation(format!("invalid port {raw:?}")))?;
    if port == 0 {
        return Err(DosLawError::Validation(
            "port must be 1..=65535".to_string(),
        ));
    }
    Ok(port)
}

/// Reports whether `host` is a loopback host (`localhost`, `127.0.0.0/8`, `::1`).
pub fn is_loopback_host(host: &str) -> bool {
    let clean = host.trim_start_matches('[').trim_end_matches(']');
    if clean.eq_ignore_ascii_case("localhost") {
        return true;
    }
    clean.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// Validates a REST or MCP endpoint URL: requires `https://` for non-loopback hosts,
/// disallows embedded credentials, query parameters, fragments, and whitespace.
pub fn validate_endpoint_url(raw_url: &str, field_name: &str) -> Result<String> {
    let trimmed = raw_url.trim();
    if trimmed.contains('?') || trimmed.contains('#') {
        return Err(DosLawError::Validation(format!(
            "{field_name} must not include query parameters or fragments"
        )));
    }
    let parsed = parse_url(trimmed)?;
    if parsed.scheme == "http" && !is_loopback_host(&parsed.host) {
        return Err(DosLawError::Validation(format!(
            "{field_name} must use https:// for non-loopback hosts (got {})",
            parsed.host_header
        )));
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

/// Percent-encodes a single URI component (RFC 3986 unreserved characters kept literal).
pub fn percent_encode(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0f) as usize] as char);
        }
    }
    out
}

/// Encodes `(key, value)` pairs into a query string (`k1=v1&k2=v2`).
pub fn encode_query(params: &[(String, String)]) -> String {
    params
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn validate_method(method: &str) -> Result<()> {
    if method.is_empty() || !method.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err(DosLawError::Validation(format!(
            "invalid HTTP method {method:?}"
        )));
    }
    Ok(())
}

fn validate_headers(headers: &[(String, String)]) -> Result<()> {
    for (name, value) in headers {
        if name.is_empty()
            || name
                .bytes()
                .any(|b| matches!(b, b'\r' | b'\n' | b':' | b' ' | b'\t' | b'\0'))
        {
            return Err(DosLawError::Validation(format!(
                "invalid HTTP header name {name:?}"
            )));
        }
        if value.bytes().any(|b| matches!(b, b'\r' | b'\n' | b'\0')) {
            return Err(DosLawError::Validation(format!(
                "invalid CRLF or NUL byte in HTTP header {name:?}"
            )));
        }
    }
    Ok(())
}

fn connect_with_timeout(host: &str, port: u16, timeout: Duration) -> Result<TcpStream> {
    let addrs: Vec<SocketAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|e| DosLawError::Transport(format!("DNS resolve {host}:{port}: {e}")))?
        .collect();
    if addrs.is_empty() {
        return Err(DosLawError::Transport(format!(
            "no socket addresses resolved for {host}:{port}"
        )));
    }
    let mut last_err = None;
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, timeout) {
            Ok(stream) => return Ok(stream),
            Err(e) => last_err = Some(e),
        }
    }
    Err(DosLawError::Transport(format!(
        "connect {host}:{port}: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    )))
}

fn send_http_tcp(parsed: &ParsedUrl, request: &HttpRequest) -> Result<HttpResponse> {
    let mut stream = connect_with_timeout(&parsed.host, parsed.port, request.timeout)?;
    let _ = stream.set_read_timeout(Some(request.timeout));
    let _ = stream.set_write_timeout(Some(request.timeout));

    let body_bytes = request.body.as_deref().unwrap_or(&[]);
    let mut wire = Vec::with_capacity(256 + body_bytes.len());
    let _ = write!(
        wire,
        "{} {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n",
        request.method, parsed.path_and_query, parsed.host_header
    );

    let mut has_content_length = false;
    for (k, v) in &request.headers {
        if k.eq_ignore_ascii_case("host") || k.eq_ignore_ascii_case("connection") {
            continue;
        }
        if k.eq_ignore_ascii_case("content-length") {
            has_content_length = true;
        }
        let _ = write!(wire, "{k}: {v}\r\n");
    }
    if !has_content_length
        && (request.body.is_some() || matches!(request.method.as_str(), "POST" | "PUT" | "PATCH"))
    {
        let _ = write!(wire, "Content-Length: {}\r\n", body_bytes.len());
    }
    wire.extend_from_slice(b"\r\n");
    wire.extend_from_slice(body_bytes);

    stream
        .write_all(&wire)
        .map_err(|e| DosLawError::Transport(format!("write HTTP request: {e}")))?;
    stream
        .flush()
        .map_err(|e| DosLawError::Transport(format!("flush HTTP request: {e}")))?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    let n = reader
        .read_line(&mut status_line)
        .map_err(|e| DosLawError::Transport(format!("read HTTP status line: {e}")))?;
    if n == 0 {
        return Err(DosLawError::Transport(
            "unexpected EOF reading HTTP status line".to_string(),
        ));
    }
    let status_code = parse_status_code(&status_line)?;

    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| DosLawError::Transport(format!("read HTTP header line: {e}")))?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }

    let is_chunked = headers.iter().any(|(k, v)| {
        k.eq_ignore_ascii_case("transfer-encoding") && v.to_ascii_lowercase().contains("chunked")
    });
    let content_length: Option<usize> = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.parse::<usize>().ok());

    let body = if request.method.eq_ignore_ascii_case("HEAD") || matches!(status_code, 204 | 304) {
        Vec::new()
    } else if is_chunked {
        read_chunked_body(&mut reader)?
    } else if let Some(len) = content_length {
        if len > MAX_RESPONSE_BODY_BYTES {
            return Err(DosLawError::Transport(format!(
                "HTTP response body length {len} exceeds maximum {MAX_RESPONSE_BODY_BYTES} bytes"
            )));
        }
        let mut buf = vec![0u8; len];
        reader
            .read_exact(&mut buf)
            .map_err(|e| DosLawError::Transport(format!("read HTTP body ({len} bytes): {e}")))?;
        buf
    } else {
        let mut buf = Vec::new();
        reader
            .take((MAX_RESPONSE_BODY_BYTES + 1) as u64)
            .read_to_end(&mut buf)
            .map_err(|e| DosLawError::Transport(format!("read HTTP body to EOF: {e}")))?;
        if buf.len() > MAX_RESPONSE_BODY_BYTES {
            return Err(DosLawError::Transport(format!(
                "HTTP response body exceeds maximum {MAX_RESPONSE_BODY_BYTES} bytes"
            )));
        }
        buf
    };

    Ok(HttpResponse {
        status_code,
        headers,
        body,
    })
}

fn parse_status_code(status_line: &str) -> Result<u16> {
    let mut parts = status_line.split_whitespace();
    let version = parts.next().unwrap_or("");
    if !version.starts_with("HTTP/") {
        return Err(DosLawError::Transport(format!(
            "invalid HTTP status line: {status_line:?}"
        )));
    }
    let code_str = parts.next().ok_or_else(|| {
        DosLawError::Transport(format!("missing HTTP status code in {status_line:?}"))
    })?;
    code_str
        .parse::<u16>()
        .map_err(|_| DosLawError::Transport(format!("invalid HTTP status code {code_str:?}")))
}

fn read_chunked_body<R: BufRead>(reader: &mut R) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let mut size_line = String::new();
        let n = reader
            .read_line(&mut size_line)
            .map_err(|e| DosLawError::Transport(format!("read chunk size line: {e}")))?;
        if n == 0 {
            return Err(DosLawError::Transport(
                "unexpected EOF in chunked HTTP response".to_string(),
            ));
        }
        let hex_size = size_line.trim().split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_size, 16)
            .map_err(|_| DosLawError::Transport(format!("invalid chunk size {hex_size:?}")))?;
        if chunk_len == 0 {
            // Drain trailing headers until empty line.
            loop {
                let mut trailer = String::new();
                let t = reader
                    .read_line(&mut trailer)
                    .map_err(|e| DosLawError::Transport(format!("read chunk trailer: {e}")))?;
                if t == 0 || trailer.trim_end_matches(['\r', '\n']).is_empty() {
                    break;
                }
            }
            break;
        }
        if out.len().saturating_add(chunk_len) > MAX_RESPONSE_BODY_BYTES {
            return Err(DosLawError::Transport(format!(
                "chunked HTTP response exceeds maximum {MAX_RESPONSE_BODY_BYTES} bytes"
            )));
        }
        let mut chunk = vec![0u8; chunk_len];
        reader
            .read_exact(&mut chunk)
            .map_err(|e| DosLawError::Transport(format!("read chunk data: {e}")))?;
        out.extend_from_slice(&chunk);

        let mut crlf = [0u8; 2];
        reader
            .read_exact(&mut crlf)
            .map_err(|e| DosLawError::Transport(format!("read chunk CRLF: {e}")))?;
    }
    Ok(out)
}

fn escape_curl_config_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push('"');
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Secret-safe HTTPS fallback using `curl -q --config -` over stdin so that
/// `~/.curlrc` is ignored, `Authorization: Bearer ...` and request bodies NEVER
/// appear in `argv` / `ps`, and proxy `CONNECT` headers are suppressed.
fn send_https_curl(request: &HttpRequest) -> Result<HttpResponse> {
    let mut config = String::new();
    config.push_str("silent\n");
    config.push_str("show-error\n");
    config.push_str("include\n");
    config.push_str("no-progress-meter\n");
    config.push_str("suppress-connect-headers\n");
    config.push_str("proto = \"=https\"\n");
    config.push_str("max-redirs = 0\n");
    config.push_str(&format!(
        "max-time = {}\n",
        request.timeout.as_secs().max(1)
    ));
    config.push_str(&format!(
        "request = {}\n",
        escape_curl_config_value(&request.method)
    ));
    config.push_str(&format!(
        "url = {}\n",
        escape_curl_config_value(&request.url)
    ));
    for (k, v) in &request.headers {
        let header_line = format!("{k}: {v}");
        config.push_str(&format!(
            "header = {}\n",
            escape_curl_config_value(&header_line)
        ));
    }
    if let Some(body) = &request.body {
        if body.contains(&0) {
            return Err(DosLawError::Transport(
                "HTTPS curl fallback does not allow NUL bytes in request body".to_string(),
            ));
        }
        let body_str = std::str::from_utf8(body).map_err(|e| {
            DosLawError::Transport(format!("HTTPS curl fallback requires UTF-8 body: {e}"))
        })?;
        config.push_str(&format!(
            "data-raw = {}\n",
            escape_curl_config_value(body_str)
        ));
    }

    let mut child = Command::new("curl")
        .arg("-q")
        .arg("--config")
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            DosLawError::Transport(format!(
                "failed to spawn system `curl` for https:// request (plug in a custom HttpTransport if curl is unavailable): {e}"
            ))
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        if let Err(e) = stdin.write_all(config.as_bytes()) {
            let _ = child.wait();
            return Err(DosLawError::Transport(format!(
                "write curl stdin config: {e}"
            )));
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| DosLawError::Transport(format!("wait for curl process: {e}")))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(DosLawError::Transport(format!(
            "curl https:// request failed (exit {:?}): {}",
            output.status.code(),
            stderr.trim()
        )));
    }

    parse_raw_http_response(&output.stdout)
}

fn parse_raw_http_response(raw: &[u8]) -> Result<HttpResponse> {
    let mut offset = 0;
    loop {
        let slice = &raw[offset..];
        let (sep_pos, sep_len) = find_header_end(slice).ok_or_else(|| {
            DosLawError::Transport(
                "malformed HTTP response from curl (missing header separator)".to_string(),
            )
        })?;
        let header_block = std::str::from_utf8(&slice[..sep_pos])
            .map_err(|e| DosLawError::Transport(format!("non-UTF-8 HTTP headers: {e}")))?;
        let mut lines = header_block.lines();
        let status_line = lines.next().unwrap_or("");
        let status_code = parse_status_code(status_line)?;

        let body_start = offset + sep_pos + sep_len;
        // Skip intermediate 1xx responses (e.g. 100 Continue) if another HTTP header block follows.
        if (100..200).contains(&status_code) && raw[body_start..].starts_with(b"HTTP/") {
            offset = body_start;
            continue;
        }

        let mut headers = Vec::new();
        for line in lines {
            let trimmed = line.trim_end_matches('\r');
            if let Some((k, v)) = trimmed.split_once(':') {
                headers.push((k.trim().to_string(), v.trim().to_string()));
            }
        }
        return Ok(HttpResponse {
            status_code,
            headers,
            body: raw[body_start..].to_vec(),
        });
    }
}

fn find_header_end(slice: &[u8]) -> Option<(usize, usize)> {
    for i in 0..slice.len() {
        if slice.get(i..i + 4) == Some(b"\r\n\r\n") {
            return Some((i, 4));
        }
        if slice.get(i..i + 2) == Some(b"\n\n") {
            return Some((i, 2));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_endpoint_urls_and_loopback() {
        assert!(
            validate_endpoint_url("https://api.dos.ai/v1/law/", "BaseURL").unwrap()
                == "https://api.dos.ai/v1/law"
        );
        assert!(validate_endpoint_url("http://127.0.0.1:8080/v1/law", "BaseURL").is_ok());
        assert!(validate_endpoint_url("http://localhost:8080/v1/law", "BaseURL").is_ok());
        assert!(validate_endpoint_url("http://[::1]:8080/v1/law", "BaseURL").is_ok());
        assert!(validate_endpoint_url("http://api.dos.ai/v1/law", "BaseURL").is_err());
        assert!(validate_endpoint_url("https://user:pass@api.dos.ai/v1/law", "BaseURL").is_err());
        assert!(validate_endpoint_url("https://api.dos.ai/v1/law?x=1", "BaseURL").is_err());
    }
}
