//! Strict ASCII Vietnamese tax code (MST / HKD) validator and classifier.

use crate::error::{DosLawError, Result};

/// Reports whether `code` is a syntactically valid strict-ASCII Vietnamese tax code:
/// - 10-digit enterprise MST (`0100109106`)
/// - 10-3 branch MST (`0100109106-001`)
/// - 12-digit CCCD household/individual HKD (`001099012345`)
pub fn is_valid_tax_code(code: &str) -> bool {
    let bytes = code.as_bytes();
    match bytes.len() {
        10 | 12 => bytes.iter().all(|b| b.is_ascii_digit()),
        14 => {
            bytes[10] == b'-'
                && bytes[..10].iter().all(|b| b.is_ascii_digit())
                && bytes[11..].iter().all(|b| b.is_ascii_digit())
        }
        _ => false,
    }
}

/// Classifies a strict-ASCII Vietnamese tax code into `"enterprise"`, `"branch"`, or `"household"`.
pub fn classify_tax_code_kind(code: &str) -> Result<&'static str> {
    if !is_valid_tax_code(code) {
        return Err(DosLawError::Validation(format!(
            "invalid Vietnamese tax code {code:?} (expected 10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)"
        )));
    }
    match code.len() {
        12 => Ok("household"),
        14 => Ok("branch"),
        _ => Ok("enterprise"),
    }
}

/// Trims whitespace and validates a Vietnamese tax code.
pub fn normalize_tax_code(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if !is_valid_tax_code(trimmed) {
        return Err(DosLawError::Validation(format!(
            "invalid Vietnamese tax code {raw:?} (expected 10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)"
        )));
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_classifies_strict_ascii_codes() {
        assert!(is_valid_tax_code("0100109106"));
        assert!(is_valid_tax_code("0100109106-001"));
        assert!(is_valid_tax_code("001099012345"));

        assert_eq!(classify_tax_code_kind("0100109106").unwrap(), "enterprise");
        assert_eq!(classify_tax_code_kind("0100109106-001").unwrap(), "branch");
        assert_eq!(classify_tax_code_kind("001099012345").unwrap(), "household");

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
            assert!(!is_valid_tax_code(bad), "expected invalid: {bad:?}");
            assert!(classify_tax_code_kind(bad).is_err());
        }
    }
}
