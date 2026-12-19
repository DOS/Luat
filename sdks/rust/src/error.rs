//! Error types returned by the DOS Legal Core Rust SDK.

use std::fmt;

use crate::json::JsonValue;

/// Structured HTTP error returned by the DOS Legal Core REST v1 or MCP gateway.
#[derive(Debug, Clone, PartialEq)]
pub struct ApiError {
    /// HTTP status code (e.g. 400, 401, 404, 429, 503).
    pub status_code: u16,
    /// Optional gateway error category (`invalid_request_error`, `rate_limit_error`, etc.).
    pub error_type: Option<String>,
    /// Optional canonical `LawErrorCode` (`INVALID_URI`, `RATE_LIMITED`, etc.).
    pub code: Option<String>,
    /// Human-readable error message.
    pub message: String,
    /// Optional `X-Request-Id` or envelope `request_id`.
    pub request_id: Option<String>,
    /// Optional parsed `Retry-After` delay in seconds.
    pub retry_after_secs: Option<u64>,
    /// Raw response body bytes.
    pub raw_body: Vec<u8>,
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.code {
            Some(code) => write!(f, "HTTP {} ({}): {}", self.status_code, code, self.message),
            None => write!(f, "HTTP {}: {}", self.status_code, self.message),
        }
    }
}

impl std::error::Error for ApiError {}

/// JSON-RPC 2.0 error returned by the Streamable HTTP MCP 2025-03-26 server.
#[derive(Debug, Clone, PartialEq)]
pub struct McpError {
    /// JSON-RPC error code.
    pub code: i64,
    /// JSON-RPC error message.
    pub message: String,
    /// Optional structured error data.
    pub data: Option<JsonValue>,
}

impl fmt::Display for McpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "MCP JSON-RPC error {}: {}", self.code, self.message)
    }
}

impl std::error::Error for McpError {}

/// Error returned when Legal Watch webhook HMAC-SHA256 signature or replay verification fails.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebhookVerificationError {
    /// Canonical `LawErrorCode` (`WEBHOOK_SIGNATURE_INVALID` or `WEBHOOK_REPLAY_EXPIRED`).
    pub code: String,
    /// Machine-readable reason identifier.
    pub reason: String,
    /// Delivery UUID extracted from the header, if available.
    pub delivery_id: Option<String>,
    /// Unix timestamp extracted from the header, if available.
    pub timestamp: Option<i64>,
}

impl fmt::Display for WebhookVerificationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "webhook signature verification failed ({}): {}",
            self.code, self.reason
        )
    }
}

impl std::error::Error for WebhookVerificationError {}

/// Unified error enum for all `dos-law` SDK operations.
#[derive(Debug, Clone, PartialEq)]
pub enum DosLawError {
    /// Client-side validation or configuration error.
    Validation(String),
    /// Pure-Rust JSON parsing or serialization error.
    Json(String),
    /// Underlying HTTP transport error (socket, DNS, timeout, TLS/curl).
    Transport(String),
    /// Non-2xx HTTP error response from the gateway.
    Api(Box<ApiError>),
    /// JSON-RPC 2.0 error returned by the MCP server.
    Mcp(Box<McpError>),
    /// Webhook signature or replay verification failure.
    Webhook(Box<WebhookVerificationError>),
}

impl fmt::Display for DosLawError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Validation(msg) => write!(f, "dos-law validation error: {msg}"),
            Self::Json(msg) => write!(f, "dos-law JSON error: {msg}"),
            Self::Transport(msg) => write!(f, "dos-law transport error: {msg}"),
            Self::Api(err) => write!(f, "{err}"),
            Self::Mcp(err) => write!(f, "{err}"),
            Self::Webhook(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for DosLawError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Api(err) => Some(err.as_ref()),
            Self::Mcp(err) => Some(err.as_ref()),
            Self::Webhook(err) => Some(err.as_ref()),
            _ => None,
        }
    }
}

impl From<ApiError> for DosLawError {
    fn from(value: ApiError) -> Self {
        Self::Api(Box::new(value))
    }
}

impl From<McpError> for DosLawError {
    fn from(value: McpError) -> Self {
        Self::Mcp(Box::new(value))
    }
}

impl From<WebhookVerificationError> for DosLawError {
    fn from(value: WebhookVerificationError) -> Self {
        Self::Webhook(Box::new(value))
    }
}

/// Convenience `Result` alias for `dos-law` operations.
pub type Result<T> = std::result::Result<T, DosLawError>;
