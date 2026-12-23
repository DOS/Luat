//! Canonical Vietnamese Legal URI (ELI / AKN-inspired) parser, validator, and builder.

use crate::constants::{DVCQG_SOURCE_URL_PREFIX, HS_FTA_REGIMES, LEGAL_DOC_TYPES};
use crate::error::{DosLawError, Result};

/// A single structural segment inside a Canonical Legal URI (e.g. `art-10`, `cl-2`, `pt-a`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StructuralSegment {
    /// Segment prefix (`part`, `ch`, `sec`, `art`, `cl`, `pt`, or `app`).
    pub prefix: String,
    /// Normalized lowercase ASCII segment identifier.
    pub id: String,
}

/// Parsed Canonical Vietnamese Legal URI (`specs/canonical-uri.md`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CanonicalUri {
    /// Original validated URI string.
    pub raw: String,
    /// Jurisdiction code (always `"vn"`).
    pub country: String,
    /// Canonical 15-value document type code (`nd`, `luat`, `tt`, etc.).
    pub doc_type: String,
    /// Promulgation year (`1900..=2199`).
    pub year: u16,
    /// Lowercase ASCII normalized document number slug (`1..=64` chars).
    pub normalized_number: String,
    /// Parent document URI (`vn/{doc_type}/{year}/{normalized_number}`).
    pub doc_uri: String,
    /// Ordered structural segments (empty for document URIs).
    pub segments: Vec<StructuralSegment>,
    /// Mapped node type (`document`, `chapter`, `section`, `article`, `clause`, `point`, `appendix`).
    pub node_type: String,
    /// `true` when this URI addresses a document without structural segments.
    pub is_document_uri: bool,
}

fn segment_info(prefix: &str) -> Option<(u8, &'static str)> {
    match prefix {
        "part" => Some((1, "chapter")),
        "app" => Some((1, "appendix")),
        "ch" => Some((2, "chapter")),
        "sec" => Some((3, "section")),
        "art" => Some((4, "article")),
        "cl" => Some((5, "clause")),
        "pt" => Some((6, "point")),
        _ => None,
    }
}

fn is_valid_year(raw: &str) -> Option<u16> {
    let bytes = raw.as_bytes();
    if bytes.len() != 4 || !bytes.iter().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let year: u16 = raw.parse().ok()?;
    if (1900..=2199).contains(&year) {
        Some(year)
    } else {
        None
    }
}

fn is_valid_doc_number_slug(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !is_alnum(bytes[0]) || !is_alnum(bytes[bytes.len() - 1]) {
        return false;
    }
    bytes.iter().all(|&b| is_alnum(b) || b == b'-')
}

fn is_valid_segment_id(raw: &str) -> bool {
    if raw.is_empty() {
        return false;
    }
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    for part in raw.split('-') {
        if part.is_empty() || !part.as_bytes().iter().all(|&b| is_alnum(b)) {
            return false;
        }
    }
    true
}

/// Normalizes a raw Vietnamese legal document number (e.g. `"123/2020/NĐ-CP"`)
/// into a canonical lowercase ASCII hyphenated slug (`"123-2020-nd-cp"`).
pub fn normalize_doc_number(raw_number: &str) -> String {
    let mut out = String::with_capacity(raw_number.len());
    let mut last_hyphen = true;

    for ch in raw_number.chars() {
        if is_combining_mark(ch) {
            continue;
        }
        let folded = fold_latin_char(ch);
        if folded.is_ascii_lowercase() || folded.is_ascii_digit() {
            out.push(folded);
            last_hyphen = false;
        } else if !last_hyphen {
            out.push('-');
            last_hyphen = true;
        }
    }

    out.trim_matches('-').to_string()
}

fn is_combining_mark(ch: char) -> bool {
    let cp = ch as u32;
    (0x0300..=0x036F).contains(&cp)
        || (0x1AB0..=0x1AFF).contains(&cp)
        || (0x1DC0..=0x1DFF).contains(&cp)
        || (0x20D0..=0x20FF).contains(&cp)
        || (0xFE20..=0xFE2F).contains(&cp)
}

fn fold_latin_char(ch: char) -> char {
    match ch {
        'A'..='Z' => ((ch as u8) + (b'a' - b'A')) as char,
        'a'..='z' | '0'..='9' => ch,
        'đ' | 'Đ' => 'd',
        'á' | 'à' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ắ' | 'ằ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ấ' | 'ầ' | 'ẩ'
        | 'ẫ' | 'ậ' | 'ä' | 'å' | 'Á' | 'À' | 'Ả' | 'Ã' | 'Ạ' | 'Ă' | 'Ắ' | 'Ằ' | 'Ẳ' | 'Ẵ'
        | 'Ặ' | 'Â' | 'Ấ' | 'Ầ' | 'Ẩ' | 'Ẫ' | 'Ậ' | 'Ä' | 'Å' => 'a',
        'é' | 'è' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ế' | 'ề' | 'ể' | 'ễ' | 'ệ' | 'ë' | 'É' | 'È' | 'Ẻ'
        | 'Ẽ' | 'Ẹ' | 'Ê' | 'Ế' | 'Ề' | 'Ể' | 'Ễ' | 'Ệ' | 'Ë' => 'e',
        'í' | 'ì' | 'ỉ' | 'ĩ' | 'ị' | 'î' | 'ï' | 'Í' | 'Ì' | 'Ỉ' | 'Ĩ' | 'Ị' | 'Î' | 'Ï' => {
            'i'
        }
        'ó' | 'ò' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ố' | 'ồ' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ớ' | 'ờ' | 'ở'
        | 'ỡ' | 'ợ' | 'ö' | 'ø' | 'Ó' | 'Ò' | 'Ỏ' | 'Õ' | 'Ọ' | 'Ô' | 'Ố' | 'Ồ' | 'Ổ' | 'Ỗ'
        | 'Ộ' | 'Ơ' | 'Ớ' | 'Ờ' | 'Ở' | 'Ỡ' | 'Ợ' | 'Ö' | 'Ø' => 'o',
        'ú' | 'ù' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ứ' | 'ừ' | 'ử' | 'ữ' | 'ự' | 'û' | 'ü' | 'Ú' | 'Ù'
        | 'Ủ' | 'Ũ' | 'Ụ' | 'Ư' | 'Ứ' | 'Ừ' | 'Ử' | 'Ữ' | 'Ự' | 'Û' | 'Ü' => 'u',
        'ý' | 'ỳ' | 'ỷ' | 'ỹ' | 'ỵ' | 'ÿ' | 'Ý' | 'Ỳ' | 'Ỷ' | 'Ỹ' | 'Ỵ' | 'Ÿ' => {
            'y'
        }
        'ç' | 'Ç' => 'c',
        'ñ' | 'Ñ' => 'n',
        other => other,
    }
}

/// Parses and validates a Canonical Vietnamese Legal URI (`specs/canonical-uri.md`).
pub fn parse_canonical_uri(uri: &str) -> Result<CanonicalUri> {
    if uri.len() < 8 || uri.len() > 256 {
        return Err(DosLawError::Validation(format!(
            "invalid canonical URI length {} (must be 8..=256)",
            uri.len()
        )));
    }
    if uri != uri.trim() || uri.contains("..") || uri.contains("//") || uri.contains('\\') {
        return Err(DosLawError::Validation(
            "invalid canonical URI: unsafe whitespace, path traversal, or slashes".to_string(),
        ));
    }

    let parts: Vec<&str> = uri.split('/').collect();
    if parts.len() < 4 {
        return Err(DosLawError::Validation(
            "invalid canonical URI: expected at least 4 path segments".to_string(),
        ));
    }

    let (country, raw_doc_type, raw_year, normalized_number) =
        (parts[0], parts[1], parts[2], parts[3]);

    if country != "vn" {
        return Err(DosLawError::Validation(format!(
            "invalid canonical URI jurisdiction {country:?} (expected \"vn\")"
        )));
    }
    if !LEGAL_DOC_TYPES.contains(&raw_doc_type) {
        return Err(DosLawError::Validation(format!(
            "invalid canonical URI doc_type {raw_doc_type:?}"
        )));
    }
    let year = is_valid_year(raw_year).ok_or_else(|| {
        DosLawError::Validation(format!("invalid canonical URI year {raw_year:?}"))
    })?;
    if !is_valid_doc_number_slug(normalized_number) {
        return Err(DosLawError::Validation(format!(
            "invalid canonical URI normalized_number {normalized_number:?}"
        )));
    }

    let mut segments = Vec::with_capacity(parts.len() - 4);
    let mut last_depth: u8 = 0;
    let mut node_type = "document";

    for &raw_seg in &parts[4..] {
        let Some((prefix, id)) = raw_seg.split_once('-') else {
            return Err(DosLawError::Validation(format!(
                "invalid canonical URI structural segment {raw_seg:?}"
            )));
        };
        let Some((depth, mapped_node_type)) = segment_info(prefix) else {
            return Err(DosLawError::Validation(format!(
                "invalid canonical URI structural prefix {prefix:?}"
            )));
        };
        if !is_valid_segment_id(id) {
            return Err(DosLawError::Validation(format!(
                "invalid canonical URI structural segment id {raw_seg:?}"
            )));
        }
        if depth <= last_depth {
            return Err(DosLawError::Validation(format!(
                "invalid canonical URI hierarchy order at segment {raw_seg:?}"
            )));
        }
        last_depth = depth;
        node_type = mapped_node_type;
        segments.push(StructuralSegment {
            prefix: prefix.to_string(),
            id: id.to_string(),
        });
    }

    let doc_uri = format!("vn/{raw_doc_type}/{raw_year}/{normalized_number}");
    let is_document_uri = segments.is_empty();

    Ok(CanonicalUri {
        raw: uri.to_string(),
        country: "vn".to_string(),
        doc_type: raw_doc_type.to_string(),
        year,
        normalized_number: normalized_number.to_string(),
        doc_uri,
        segments,
        node_type: node_type.to_string(),
        is_document_uri,
    })
}

/// Validates a Canonical Vietnamese Legal URI, returning `Ok(())` if valid.
pub fn validate_canonical_uri(uri: &str) -> Result<()> {
    parse_canonical_uri(uri).map(|_| ())
}

/// Reports whether `uri` is a valid Canonical document or structural node URI.
pub fn is_valid_canonical_uri(uri: &str) -> bool {
    parse_canonical_uri(uri).is_ok()
}

/// Reports whether `uri` is a valid Canonical document URI (without structural segments).
pub fn is_valid_document_uri(uri: &str) -> bool {
    parse_canonical_uri(uri).is_ok_and(|p| p.is_document_uri)
}

/// Reports whether `uri` is a valid Canonical node URI.
pub fn is_valid_node_uri(uri: &str) -> bool {
    is_valid_canonical_uri(uri)
}

/// Extracts the parent document URI (`vn/{doc_type}/{year}/{normalized_number}`) from any valid URI.
pub fn extract_document_uri(uri: &str) -> Result<String> {
    parse_canonical_uri(uri).map(|p| p.doc_uri)
}

/// Builds and validates a Canonical document URI from its components.
pub fn build_document_uri(doc_type: &str, year: u16, normalized_number: &str) -> Result<String> {
    let candidate = format!(
        "vn/{}/{}/{}",
        doc_type.trim().to_ascii_lowercase(),
        year,
        normalized_number.trim().to_ascii_lowercase()
    );
    let parsed = parse_canonical_uri(&candidate)?;
    if !parsed.is_document_uri {
        return Err(DosLawError::Validation(format!(
            "invalid canonical document URI components: {candidate}"
        )));
    }
    Ok(parsed.doc_uri)
}

/// Builds and validates a structural node URI under a Canonical document URI.
pub fn build_node_uri(doc_uri: &str, segments: &[StructuralSegment]) -> Result<String> {
    let parsed_doc = parse_canonical_uri(doc_uri)?;
    if !parsed_doc.is_document_uri {
        return Err(DosLawError::Validation(format!(
            "invalid canonical document URI: {doc_uri}"
        )));
    }
    if segments.is_empty() {
        return Ok(parsed_doc.doc_uri);
    }
    let mut candidate = parsed_doc.doc_uri;
    for seg in segments {
        candidate.push('/');
        candidate.push_str(&seg.prefix);
        candidate.push('-');
        candidate.push_str(&seg.id.trim().to_ascii_lowercase());
    }
    parse_canonical_uri(&candidate).map(|p| p.raw)
}

fn is_vbhn_boundary(ch: char) -> bool {
    ch == '/' || ch == '-' || ch.is_whitespace()
}

fn contains_vbhn_token(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    if bytes.len() < 4 {
        return false;
    }
    for i in 0..=bytes.len() - 4 {
        if bytes[i..i + 4].eq_ignore_ascii_case(b"vbhn") {
            let prev_ok = match raw[..i].chars().next_back() {
                None => true,
                Some(ch) => is_vbhn_boundary(ch),
            };
            let next_ok = match raw[i + 4..].chars().next() {
                None => true,
                Some(ch) => is_vbhn_boundary(ch),
            };
            if prev_ok && next_ok {
                return true;
            }
        }
    }
    false
}

/// Reports whether a legal document reference (`doc_uri` and/or `doc_number`)
/// identifies a Vietnamese consolidated legal document (Văn bản hợp nhất / VBHN).
///
/// Semantics match upstream `DOS/DOS.AI#11148`:
/// 1. If trimmed `doc_uri` is non-empty: returns `true` if it starts with ASCII
///    case-insensitive `"vn/vbhn/"` or `parse_canonical_uri(trimmed)` succeeds
///    with `doc_type == "vbhn"` (parse errors are ignored and fall through to `doc_number`).
/// 2. If trimmed `doc_number` is non-empty: returns `true` if the ASCII
///    case-insensitive token `"vbhn"` appears bounded on both sides by start/end
///    of string, `'/'`, `'-'`, or Unicode whitespace (`char::is_whitespace`).
/// 3. Otherwise returns `false`.
pub fn is_consolidated_legal_doc_ref(doc_uri: Option<&str>, doc_number: Option<&str>) -> bool {
    if let Some(raw_uri) = doc_uri {
        let trimmed = raw_uri.trim();
        if !trimmed.is_empty() {
            let has_vbhn_prefix =
                trimmed.len() >= 8 && trimmed.as_bytes()[..8].eq_ignore_ascii_case(b"vn/vbhn/");
            if has_vbhn_prefix || parse_canonical_uri(trimmed).is_ok_and(|p| p.doc_type == "vbhn") {
                return true;
            }
        }
    }

    if let Some(raw_number) = doc_number {
        let trimmed = raw_number.trim();
        if !trimmed.is_empty() && contains_vbhn_token(trimmed) {
            return true;
        }
    }

    false
}

/// Reports whether `slug` is a valid Supreme Court Precedent (Án lệ TANDTC) slug.
///
/// After trimming leading and trailing whitespace, a valid slug has length `1..=160`
/// and consists of lowercase ASCII `[a-z0-9]` segments separated by single `'-'`
/// characters (no leading, trailing, or consecutive `'-'`).
pub fn is_valid_case_law_slug(slug: &str) -> bool {
    let trimmed = slug.trim();
    let bytes = trimmed.as_bytes();
    if bytes.is_empty() || bytes.len() > 160 {
        return false;
    }
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    for part in trimmed.split('-') {
        if part.is_empty() || !part.as_bytes().iter().all(|&b| is_alnum(b)) {
            return false;
        }
    }
    true
}

/// Reports whether `id` is a valid Curated Contract Template identifier (`DOS/DOS.AI#11357`).
///
/// After trimming leading and trailing whitespace, a valid curated template ID has length
/// `9..=128` and matches `^curated:[a-z0-9]+(?:-[a-z0-9]+)*$`.
pub fn is_valid_curated_template_id(id: &str) -> bool {
    let trimmed = id.trim();
    if trimmed.len() < 9 || trimmed.len() > 128 {
        return false;
    }
    let Some(slug) = trimmed.strip_prefix("curated:") else {
        return false;
    };
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    for part in slug.split('-') {
        if part.is_empty() || !part.as_bytes().iter().all(|&b| is_alnum(b)) {
            return false;
        }
    }
    true
}

/// Reports whether `id` is a valid Official or Curated Legal Template identifier
/// (`DOS/DOS.AI#11333`, `DOS/DOS.AI#11357`).
///
/// After trimming leading and trailing whitespace, accepts either:
/// - `proc:<id>` or `app:<version_id>` (length `5..=200`, `^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$`), or
/// - `curated:<slug>` (length `9..=128`, `^curated:[a-z0-9]+(?:-[a-z0-9]+)*$`).
pub fn is_valid_template_id(id: &str) -> bool {
    let trimmed = id.trim();
    if trimmed.starts_with("curated:") {
        return is_valid_curated_template_id(trimmed);
    }
    if trimmed.len() < 5 || trimmed.len() > 200 {
        return false;
    }
    let Some(rest) = trimmed
        .strip_prefix("proc:")
        .or_else(|| trimmed.strip_prefix("app:"))
    else {
        return false;
    };
    let suffix = rest.as_bytes();
    if suffix.is_empty() || suffix.len() > 191 {
        return false;
    }
    if !suffix[0].is_ascii_alphanumeric() {
        return false;
    }
    suffix[1..]
        .iter()
        .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Reports whether `path` is a valid relative `.docx` download path for a curated contract
/// template (`DOS/DOS.AI#11357`).
///
/// Strictly matches `^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$` with length
/// at most `160` bytes (no leading/trailing whitespace).
pub fn is_valid_docx_download_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 160 {
        return false;
    }
    let Some(rest) = path.strip_prefix("/v1/law/templates/") else {
        return false;
    };
    let Some(id) = rest.strip_suffix("/docx") else {
        return false;
    };
    if id != id.trim() {
        return false;
    }
    is_valid_curated_template_id(id)
}

fn is_valid_dns_label(label: &str) -> bool {
    let bytes = label.as_bytes();
    if bytes.is_empty() || bytes.len() > 63 {
        return false;
    }
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !is_alnum(bytes[0]) || !is_alnum(bytes[bytes.len() - 1]) {
        return false;
    }
    bytes.iter().all(|&b| is_alnum(b) || b == b'-')
}

/// Validates and sanitizes an Official Vietnamese Government template download URL
/// (`DOS/DOS.AI#11333`).
///
/// Returns `Some(sanitized_url)` only when `raw` (after trimming outer whitespace):
/// - is non-empty and at most 2048 bytes,
/// - contains no ASCII control characters (`0x00..=0x1F`, `0x7F`) or whitespace,
/// - uses `https://` only,
/// - has no embedded username/password (`@`) and no backslash in the authority,
/// - uses the default HTTPS port (omitted or `:443`),
/// - targets a valid DNS hostname matching `*.gov.vn`, `vbpl.vn` (or `*.vbpl.vn`),
///   or `quochoi.vn` (or `*.quochoi.vn`).
pub fn sanitize_official_gov_download_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || (c as u32) <= 0x1F || (c as u32) == 0x7F)
    {
        return None;
    }

    let (scheme_raw, rest) = trimmed.split_once("://")?;
    if !scheme_raw.eq_ignore_ascii_case("https") {
        return None;
    }

    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains('\\')
        || authority.starts_with('[')
    {
        return None;
    }

    let host_raw = if let Some((h, port_str)) = authority.split_once(':') {
        if port_str != "443" {
            return None;
        }
        h
    } else {
        authority
    };

    if host_raw.is_empty() || host_raw.starts_with('.') || host_raw.ends_with('.') {
        return None;
    }
    let host = host_raw.to_ascii_lowercase();
    if !host.split('.').all(is_valid_dns_label) {
        return None;
    }

    let is_allowed_host = (host.ends_with(".gov.vn") && host.len() > ".gov.vn".len())
        || host == "vbpl.vn"
        || host.ends_with(".vbpl.vn")
        || host == "quochoi.vn"
        || host.ends_with(".quochoi.vn");
    if !is_allowed_host {
        return None;
    }

    if scheme_raw == "https" {
        Some(trimmed.to_string())
    } else {
        Some(format!("https://{rest}"))
    }
}

/// Normalizes and strictly validates a Vietnam HS Tariff code (`DOS/DOS.AI#11576`).
///
/// Accepts 2-, 4-, 6-, or 8-digit HS codes with optional ASCII `.` or space (`0x20`)
/// formatting separators (e.g. `"8471.30.20"`, `"8471 30 20"`, `" 0101 "`), strips
/// dots and spaces, and returns the canonical compact ASCII digit string (e.g. `"84713020"`).
///
/// Rejects empty input, non-ASCII characters (including Unicode digits or NBSP),
/// letters, slashes, path traversal, ASCII control characters (`\r`, `\n`, `\t`, `\0`, etc.),
/// and any digit count not in `{2, 4, 6, 8}`.
pub fn normalize_hs_code_input(raw: &str) -> Result<String> {
    if raw.is_empty() {
        return Err(DosLawError::Validation(
            "HS code must not be empty".to_string(),
        ));
    }
    if !raw
        .bytes()
        .all(|b| b.is_ascii_digit() || b == b'.' || b == b' ')
    {
        return Err(DosLawError::Validation(format!(
            "HS code contains invalid characters (only ASCII digits, '.', and spaces allowed): {raw:?}"
        )));
    }
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if !matches!(digits.len(), 2 | 4 | 6 | 8) {
        return Err(DosLawError::Validation(format!(
            "HS code must contain 2, 4, 6, or 8 ASCII digits after normalization, got {} digits from {raw:?}",
            digits.len()
        )));
    }
    Ok(digits)
}

/// Reports whether `regime` is one of the 16 canonical Vietnam preferential FTA regimes
/// (`HS_FTA_REGIMES`). Returns `false` for non-FTA regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`)
/// and unknown values.
pub fn is_hs_fta_regime(regime: &str) -> bool {
    HS_FTA_REGIMES.contains(&regime)
}

/// Reports whether `raw` is a valid 2-, 4-, 6-, or 8-digit HS code (with optional ASCII `.` or space separators).
pub fn is_valid_hs_code(raw: &str) -> bool {
    normalize_hs_code_input(raw).is_ok()
}

/// Reports whether `raw` is a strict 2-ASCII-digit HS chapter code (e.g. `"01"`, `"84"`).
pub fn is_valid_hs_chapter(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    bytes.len() == 2 && bytes.iter().all(|b| b.is_ascii_digit())
}

/// Reports whether `raw` is a safe `https://` source URL for HS tariff schedules (`DOS/DOS.AI#11576`).
///
/// Strictly requires `https://` (rejects `http://`, `javascript:`, `data:`, etc.),
/// rejects embedded credentials/userinfo (`@`), control characters, whitespace,
/// backslashes in the authority, invalid ports, and malformed hostnames.
pub fn is_safe_hs_source_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || (c as u32) <= 0x1F || (c as u32) == 0x7F)
    {
        return false;
    }
    let Some((scheme_raw, rest)) = trimmed.split_once("://") else {
        return false;
    };
    if !scheme_raw.eq_ignore_ascii_case("https") {
        return false;
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains('\\')
        || authority.starts_with('[')
    {
        return false;
    }
    let host_raw = if let Some((h, port_str)) = authority.split_once(':') {
        if port_str.is_empty()
            || !port_str.bytes().all(|b| b.is_ascii_digit())
            || !matches!(port_str.parse::<u16>(), Ok(p) if p > 0)
        {
            return false;
        }
        h
    } else {
        authority
    };
    if host_raw.is_empty() || host_raw.starts_with('.') || host_raw.ends_with('.') {
        return false;
    }
    let host = host_raw.to_ascii_lowercase();
    host.split('.').all(is_valid_dns_label)
}

/// Reports whether `raw` is a valid Administrative Procedure (TTHC) code or slug
/// (`ProcedureCodeOrSlugSchema`, `DOS/DOS.AI#11643`).
///
/// After trimming outer whitespace, strictly matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$`
/// (1..=200 ASCII bytes) and rejects any occurrence of `".."` (preventing path traversal).
pub fn is_valid_procedure_code_or_slug(raw: &str) -> bool {
    if raw.bytes().any(|b| b <= 0x1F || b == 0x7F) {
        return false;
    }
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.is_empty() || bytes.len() > 200 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    if !bytes[1..]
        .iter()
        .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return false;
    }
    !trimmed.contains("..")
}

/// Reports whether `raw` is a canonical National Public Service Portal (DVCQG) source URL
/// (`DvcqgSourceUrlSchema`, `DOS/DOS.AI#11643`).
///
/// After rejecting ASCII control characters (`0x00..=0x1F`, `0x7F`) and trimming outer spaces,
/// strictly requires:
/// - non-empty and at most 2048 bytes,
/// - no whitespace or backslashes,
/// - exact canonical prefix `"https://dichvucong.gov.vn/"` (`DVCQG_SOURCE_URL_PREFIX`).
pub fn is_valid_dvcqg_source_url(raw: &str) -> bool {
    if raw.bytes().any(|b| b <= 0x1F || b == 0x7F) {
        return false;
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c == '\\') {
        return false;
    }
    trimmed.starts_with(DVCQG_SOURCE_URL_PREFIX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passes_all_23_golden_vectors() {
        let valid_docs = [
            "vn/luat/2019/38-2019-qh14",
            "vn/nq/2025/01-2025-nq-hdnd",
            "vn/hp/2013/hien-phap-2013",
        ];
        for u in valid_docs {
            assert!(is_valid_canonical_uri(u), "expected canonical: {u}");
            assert!(is_valid_document_uri(u), "expected doc: {u}");
            let p = parse_canonical_uri(u).unwrap();
            assert_eq!(p.node_type, "document");
            assert_eq!(extract_document_uri(u).unwrap(), u);
        }

        let valid_nodes = [
            ("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a", "point", 3),
            (
                "vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15",
                "article",
                4,
            ),
            ("vn/tt/2021/78-2021-tt-btc/app-1", "appendix", 1),
            ("vn/luat/2019/38-2019-qh14/art-10a/cl-2", "clause", 2),
        ];
        for (u, expected_type, seg_len) in valid_nodes {
            assert!(is_valid_canonical_uri(u), "expected canonical: {u}");
            assert!(!is_valid_document_uri(u), "expected non-doc: {u}");
            let p = parse_canonical_uri(u).unwrap();
            assert_eq!(p.node_type, expected_type);
            assert_eq!(p.segments.len(), seg_len);
        }

        let long_slug = format!("vn/nd/2020/{}", "a".repeat(65));
        let long_uri = format!("vn/nd/2020/123-nd-cp/art-{}", "a".repeat(250));
        let invalid = [
            "",
            "vn/nd",
            "us/nd/2020/123-nd-cp",
            "vn/unknown/2020/123-nd-cp",
            "vn/nd/1899/123-nd-cp",
            "vn/nd/2200/123-nd-cp",
            "vn/ND/2020/123-nd-cp",
            "vn/nd/2020/123-nd-cp/cl-2/art-10",
            "vn/nd/2020/123-nd-cp/part-1/app-1",
            "vn/nd/2020/123-nd-cp/art-1/art-2",
            " vn/nd/2020/123-nd-cp",
            "vn/nd/2020/../123-nd-cp",
            "vn/nd/2020//123-nd-cp",
            "vn/nd/2020\\123-nd-cp",
            long_slug.as_str(),
            long_uri.as_str(),
        ];
        assert_eq!(valid_docs.len() + valid_nodes.len() + invalid.len(), 23);
        for u in invalid {
            assert!(!is_valid_canonical_uri(u), "expected invalid: {u:?}");
            assert!(!is_valid_document_uri(u), "expected invalid doc: {u:?}");
        }
    }

    #[test]
    fn normalizes_vietnamese_doc_number() {
        assert_eq!(normalize_doc_number("123/2020/NĐ-CP"), "123-2020-nd-cp");
        assert_eq!(normalize_doc_number("  78/2021/TT-BTC  "), "78-2021-tt-btc");
    }

    #[test]
    fn detects_consolidated_legal_doc_refs() {
        // Positive cases via doc_uri
        assert!(is_consolidated_legal_doc_ref(
            Some("vn/vbhn/2025/01-vbhn-vpqh"),
            None
        ));
        assert!(is_consolidated_legal_doc_ref(
            Some("VN/VBHN/2025/01-vbhn-vpqh"),
            None
        ));
        assert!(is_consolidated_legal_doc_ref(
            Some("  Vn/VbHn/2025/01-vbhn-vpqh/art-10  "),
            None
        ));
        assert!(is_consolidated_legal_doc_ref(
            Some("vn/vbhn/non-canonical-trailing-segment"),
            None
        ));
        assert!(is_consolidated_legal_doc_ref(Some("vn/vbhn/điều-1"), None));

        // Positive cases via doc_number
        assert!(is_consolidated_legal_doc_ref(None, Some("01/VBHN-VPQH")));
        assert!(is_consolidated_legal_doc_ref(None, Some("VBHN 02/2025")));
        assert!(is_consolidated_legal_doc_ref(None, Some("2025-vbhn-btc")));
        assert!(is_consolidated_legal_doc_ref(None, Some("VBHN")));
        assert!(is_consolidated_legal_doc_ref(None, Some("  vbhn  ")));
        assert!(is_consolidated_legal_doc_ref(
            None,
            Some("Số\u{00A0}VBHN\u{2003}01")
        ));
        assert!(is_consolidated_legal_doc_ref(None, Some("Số/VBHN/Độc")));
        assert!(is_consolidated_legal_doc_ref(
            None,
            Some("abcVBHN/01/VBHN-VPQH")
        ));

        // Fallback from non-vbhn or invalid doc_uri to doc_number
        assert!(is_consolidated_legal_doc_ref(
            Some("vn/nd/2020/123-nd-cp"),
            Some("01/VBHN-VPQH")
        ));
        assert!(is_consolidated_legal_doc_ref(
            Some("invalid-uri"),
            Some("VBHN 02/2025")
        ));
        assert!(is_consolidated_legal_doc_ref(
            Some("vn/vbhn"),
            Some("2025-vbhn-btc")
        ));

        // Negative cases
        assert!(!is_consolidated_legal_doc_ref(None, None));
        assert!(!is_consolidated_legal_doc_ref(Some(""), Some("")));
        assert!(!is_consolidated_legal_doc_ref(Some("   "), Some("   ")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("abcVBHNdef")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("abcVBHN")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("VBHNdef")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("VBHN_01")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("01.VBHN.2025")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("SốVBHNĐộc")));
        assert!(!is_consolidated_legal_doc_ref(None, Some("vbh")));
        assert!(!is_consolidated_legal_doc_ref(
            Some("vn/nd/2020/123-nd-cp"),
            Some("123/2020/NĐ-CP")
        ));
        assert!(!is_consolidated_legal_doc_ref(
            Some("vn/vbhn"),
            Some("123/2020/NĐ-CP")
        ));
    }

    #[test]
    fn validates_case_law_slugs() {
        let max_len_slug = "a".repeat(160);
        let too_long_slug = "a".repeat(161);

        for valid in [
            "a",
            "0",
            "an-le-01-2016-al",
            "  an-le-01-2016-al  ",
            "an-le-72-2024-al",
            "abc123",
            max_len_slug.as_str(),
        ] {
            assert!(is_valid_case_law_slug(valid), "expected valid: {valid:?}");
        }

        for invalid in [
            "",
            "   ",
            "-an-le-01",
            "an-le-01-",
            "an--le-01",
            "An-Le-01",
            "AN-LE-01",
            "an_le_01",
            "an.le.01",
            "an le 01",
            "an-lệ-01",
            "../an-le-01",
            "an-le-01/extra",
            "an-le-01?x=1",
            too_long_slug.as_str(),
        ] {
            assert!(
                !is_valid_case_law_slug(invalid),
                "expected invalid: {invalid:?}"
            );
        }
    }

    #[test]
    fn validates_template_ids() {
        let max_proc = format!("proc:{}", "a".repeat(191));
        let max_app = format!("app:{}", "Z".repeat(191));
        let too_long_proc = format!("proc:{}", "a".repeat(192));
        let too_long_app = format!("app:{}", "a".repeat(192));

        for valid in [
            "app:1",
            "proc:1",
            "proc:1.000123-01",
            "  proc:1.000123_01-A  ",
            "app:vn_tt_2021_80-app-1.docx",
            "curated:a",
            "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
            "  curated:nda-song-ngu-01  ",
            max_proc.as_str(),
            max_app.as_str(),
        ] {
            assert!(is_valid_template_id(valid), "expected valid: {valid:?}");
        }

        let max_curated = format!("curated:{}", "a".repeat(120));
        let too_long_curated = format!("curated:{}", "a".repeat(121));
        assert!(is_valid_curated_template_id("curated:a"));
        assert!(is_valid_curated_template_id(
            "  curated:hop-dong-dich-vu-2026  "
        ));
        assert!(is_valid_curated_template_id(&max_curated));
        assert!(is_valid_template_id(&max_curated));
        assert!(!is_valid_curated_template_id(&too_long_curated));
        assert!(!is_valid_template_id(&too_long_curated));

        for bad_curated in [
            "",
            "   ",
            "curated:",
            "curated:-abc",
            "curated:abc-",
            "curated:a--b",
            "curated:ABC",
            "curated:a_b",
            "curated:a.b",
            "curated:a/b",
            "CURATED:abc",
            "proc:1.000123-01",
            "app:1",
            too_long_curated.as_str(),
        ] {
            assert!(
                !is_valid_curated_template_id(bad_curated),
                "expected invalid curated id: {bad_curated:?}"
            );
        }

        for invalid in [
            "",
            "   ",
            "app:",
            "proc:",
            "curated:",
            "curated:-abc",
            "curated:abc-",
            "curated:a--b",
            "curated:ABC",
            "curated:a_b",
            "proc:.abc",
            "proc:-abc",
            "proc:_abc",
            "PROC:123",
            "APP:123",
            "other:123",
            "proc:123/456",
            "proc:123\\456",
            "proc:123 456",
            "proc:123?x=1",
            "proc:tờ-khai",
            "../proc:123",
            too_long_proc.as_str(),
            too_long_app.as_str(),
        ] {
            assert!(
                !is_valid_template_id(invalid),
                "expected invalid: {invalid:?}"
            );
        }
    }

    #[test]
    fn validates_docx_download_paths() {
        let max_id_path = format!("/v1/law/templates/curated:{}/docx", "a".repeat(120));
        let too_long_id_path = format!("/v1/law/templates/curated:{}/docx", "a".repeat(121));
        let too_long_path = format!("/v1/law/templates/curated:{}/docx", "a".repeat(130));
        assert!(max_id_path.len() <= 160);
        assert!(too_long_path.len() > 160);

        for valid in [
            "/v1/law/templates/curated:a/docx",
            "/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
            max_id_path.as_str(),
        ] {
            assert!(
                is_valid_docx_download_path(valid),
                "expected valid docx path: {valid:?}"
            );
        }

        for invalid in [
            "",
            " /v1/law/templates/curated:a/docx",
            "/v1/law/templates/curated:a/docx ",
            "/v1/law/templates/ curated:a /docx",
            "/v1/law/templates/proc:1.000123-01/docx",
            "/v1/law/templates/app:1/docx",
            "/v1/law/templates/curated:/docx",
            "/v1/law/templates/curated:ABC/docx",
            "/v1/law/templates/curated:a--b/docx",
            "/v1/law/templates/curated:a/pdf",
            "/v1/law/templates/curated:a/docx?foo=1",
            "https://api.dos.ai/v1/law/templates/curated:a/docx",
            "//api.dos.ai/v1/law/templates/curated:a/docx",
            too_long_id_path.as_str(),
            too_long_path.as_str(),
        ] {
            assert!(
                !is_valid_docx_download_path(invalid),
                "expected invalid docx path: {invalid:?}"
            );
        }
    }

    #[test]
    fn sanitizes_official_gov_download_urls() {
        for (input, expected) in [
            (
                "https://dichvucong.gov.vn/files/mau-01.docx",
                "https://dichvucong.gov.vn/files/mau-01.docx",
            ),
            (
                "  https://thuedientu.gdt.gov.vn:443/downloads/01-gtgt.pdf?v=2  ",
                "https://thuedientu.gdt.gov.vn:443/downloads/01-gtgt.pdf?v=2",
            ),
            (
                "HTTPS://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/12345/mau.doc",
                "https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/12345/mau.doc",
            ),
            (
                "https://www.vbpl.vn/tw/Pages/vbpq-toanvan.aspx?ItemID=1",
                "https://www.vbpl.vn/tw/Pages/vbpq-toanvan.aspx?ItemID=1",
            ),
            (
                "https://quochoi.vn/content/vanban/mau-bieu.html",
                "https://quochoi.vn/content/vanban/mau-bieu.html",
            ),
            (
                "https://datafiles.quochoi.vn/file.pdf",
                "https://datafiles.quochoi.vn/file.pdf",
            ),
        ] {
            assert_eq!(
                sanitize_official_gov_download_url(input).as_deref(),
                Some(expected),
                "expected valid URL for {input:?}"
            );
        }

        let too_long = format!("https://dichvucong.gov.vn/{}", "a".repeat(2040));
        for bad in [
            "",
            "   ",
            "http://dichvucong.gov.vn/mau.docx",
            "ftp://dichvucong.gov.vn/mau.docx",
            "javascript:alert(1)",
            "https://gov.vn/mau.docx",
            "https://evilgov.vn/mau.docx",
            "https://gov.vn.evil.com/mau.docx",
            "https://vbpl.vn.evil.com/mau.docx",
            "https://evil.com/mau.docx",
            "https://user:pass@dichvucong.gov.vn/mau.docx",
            "https://dichvucong.gov.vn:8443/mau.docx",
            "https://dichvucong.gov.vn:80/mau.docx",
            "https://dichvucong.gov.vn:/mau.docx",
            "https://dichvucong.gov.vn/mau 01.docx",
            "https://dichvucong.gov.vn/mau\n01.docx",
            "https://dichvucong.gov.vn/mau\x00.docx",
            "https://evil.com\\.gov.vn/mau.docx",
            "https://.gov.vn/mau.docx",
            "https://a..gov.vn/mau.docx",
            "https://[::1]/mau.docx",
            too_long.as_str(),
        ] {
            assert_eq!(
                sanitize_official_gov_download_url(bad),
                None,
                "expected None for {bad:?}"
            );
        }
    }

    #[test]
    fn validates_and_normalizes_hs_codes_chapters_regimes_and_urls() {
        for (raw, want) in [
            ("01", "01"),
            ("84", "84"),
            ("8471", "8471"),
            ("8471.30", "847130"),
            ("8471.30.20", "84713020"),
            ("  8471.30.20  ", "84713020"),
            ("8471 30 20", "84713020"),
            ("01012100", "01012100"),
        ] {
            assert_eq!(
                normalize_hs_code_input(raw).as_deref(),
                Ok(want),
                "expected normalized {want:?} for {raw:?}"
            );
            assert!(is_valid_hs_code(raw), "expected valid HS code: {raw:?}");
        }

        for bad in [
            "",
            "   ",
            "....",
            "8",
            "847",
            "84713",
            "8471302",
            "847130200",
            "8471302000",
            "8471-30-20",
            "8471A020",
            "8471/3020",
            "../8471",
            "8471\n30",
            "8471\r30",
            "8471\t30",
            "8471\x0030",
            "８４７１",
            "8471\u{00A0}30",
            "\u{0668}\u{0664}",
        ] {
            assert!(
                normalize_hs_code_input(bad).is_err(),
                "expected Err for {bad:?}"
            );
            assert!(!is_valid_hs_code(bad), "expected invalid HS code: {bad:?}");
        }

        assert!(is_valid_hs_chapter("01"));
        assert!(is_valid_hs_chapter("84"));
        assert!(is_valid_hs_chapter("99"));
        for bad_ch in ["", "8", "847", " 84", "84 ", "84\n", "ab", "８４"] {
            assert!(
                !is_valid_hs_chapter(bad_ch),
                "expected invalid HS chapter: {bad_ch:?}"
            );
        }

        for fta in [
            "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA", "VKFTA", "VCFTA",
            "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA",
        ] {
            assert!(is_hs_fta_regime(fta), "expected FTA regime: {fta}");
        }
        for non_fta in [
            "MFN", "NORMAL", "EXPORT", "VAT", "SCT", "", "evfta", "UNKNOWN",
        ] {
            assert!(!is_hs_fta_regime(non_fta), "expected non-FTA: {non_fta:?}");
        }

        for good_url in [
            "https://customs.gov.vn/bieu-thue/2026",
            "https://vbpl.vn/tw/Pages/vbpq-toanvan.aspx?ItemID=123",
            "HTTPS://mof.gov.vn:443/docs/hs.pdf",
            "https://wtocenter.vn:8443/tariff",
            "  https://thuvienphapluat.vn/bieu-thue  ",
        ] {
            assert!(
                is_safe_hs_source_url(good_url),
                "expected safe URL: {good_url:?}"
            );
        }
        let too_long = format!("https://customs.gov.vn/{}", "a".repeat(2040));
        for bad_url in [
            "",
            "   ",
            "http://customs.gov.vn/bieu-thue",
            "ftp://customs.gov.vn/bieu-thue",
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "https://user:pass@customs.gov.vn/bieu-thue",
            "https://user@customs.gov.vn/bieu-thue",
            "https://customs.gov.vn:0/bieu-thue",
            "https://customs.gov.vn:99999/bieu-thue",
            "https://customs.gov.vn:/bieu-thue",
            "https://customs.gov.vn/path with space",
            "https://customs.gov.vn/path\nnewline",
            "https://customs.gov.vn/path\x00null",
            "https://evil.com\\customs.gov.vn/bieu-thue",
            "https://[::1]/bieu-thue",
            "https://.customs.gov.vn/bieu-thue",
            too_long.as_str(),
        ] {
            assert!(
                !is_safe_hs_source_url(bad_url),
                "expected unsafe URL: {bad_url:?}"
            );
        }
    }

    #[test]
    fn validates_procedure_codes_slugs_and_dvcqg_source_urls() {
        let max_len = "a".repeat(200);
        let too_long = "a".repeat(201);

        for valid in [
            "1.002044",
            "2.002043.H26",
            "2.002043.h26",
            "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
            "  1.002044  ",
            "A_1-2.3",
            "a",
            "0",
            max_len.as_str(),
        ] {
            assert!(
                is_valid_procedure_code_or_slug(valid),
                "expected valid procedure code/slug: {valid:?}"
            );
        }

        for invalid in [
            "",
            "   ",
            ".",
            "..",
            "...",
            ".1.002044",
            "-1.002044",
            "_1.002044",
            "1..002044",
            "abc..def",
            "abc..",
            "../1.002044",
            "1.002044/extra",
            "1.002044\\extra",
            "1.002044?as_of_date=2026-01-01",
            "1.002044#frag",
            "1.002044 extra",
            "1.002044\n",
            "1.002044\x00",
            "thủ-tục-01",
            too_long.as_str(),
        ] {
            assert!(
                !is_valid_procedure_code_or_slug(invalid),
                "expected invalid procedure code/slug: {invalid:?}"
            );
        }

        for good_url in [
            "https://dichvucong.gov.vn/",
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
            "  https://dichvucong.gov.vn/p/home/dvc-tthc-thu-tuc-hanh-chinh.html  ",
        ] {
            assert!(
                is_valid_dvcqg_source_url(good_url),
                "expected valid DVCQG URL: {good_url:?}"
            );
        }

        let too_long_url = format!("https://dichvucong.gov.vn/{}", "a".repeat(2040));
        for bad_url in [
            "",
            "   ",
            "https://dichvucong.gov.vn",
            "http://dichvucong.gov.vn/p/home",
            "HTTPS://dichvucong.gov.vn/p/home",
            "https://DICHVUCONG.GOV.VN/p/home",
            "https://dichvucong.gov.vn:443/p/home",
            "https://dichvucong.gov.vn.evil.com/p/home",
            "https://user:pass@dichvucong.gov.vn/p/home",
            "https://dichvucong.gov.vn/p/home with space",
            "https://dichvucong.gov.vn/p/home\nnewline",
            "https://dichvucong.gov.vn/p/home\x00null",
            "https://dichvucong.gov.vn/p\\home",
            "javascript:alert(1)",
            too_long_url.as_str(),
        ] {
            assert!(
                !is_valid_dvcqg_source_url(bad_url),
                "expected invalid DVCQG URL: {bad_url:?}"
            );
        }
    }
}
