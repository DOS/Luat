package ai.dos.law;

import java.util.Map;

/**
 * Unchecked exception thrown by {@link DosLawClient}, {@link DosLawMcpClient}, and
 * {@link WebhookVerifier} when a DOS Legal Core API, MCP JSON-RPC, webhook, or client-side
 * contract validation error occurs.
 */
public class DosLawException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final int statusCode;
    private final String code;
    private final String requestId;
    private final int rpcCode;
    private final transient Object details;

    /**
     * Constructs a REST / API exception.
     *
     * @param statusCode HTTP status code (0 for client-side or non-HTTP errors)
     * @param code       canonical DOS Legal error code (e.g., {@code INVALID_URI}, {@code UNAUTHORIZED})
     * @param message    human-readable error message
     * @param requestId  optional {@code X-Request-Id} response header
     * @param details    optional structured error details
     */
    public DosLawException(int statusCode, String code, String message, String requestId, Object details) {
        super(formatMessage(statusCode, code, message));
        this.statusCode = statusCode;
        this.code = code != null ? code : LawConstants.ERR_INTERNAL_ERROR;
        this.requestId = requestId;
        this.rpcCode = 0;
        this.details = details;
    }

    /**
     * Constructs an exception wrapping an underlying cause (e.g., I/O or timeout error).
     */
    public DosLawException(String code, String message, Throwable cause) {
        super(formatMessage(0, code, message), cause);
        this.statusCode = 0;
        this.code = code != null ? code : LawConstants.ERR_INTERNAL_ERROR;
        this.requestId = null;
        this.rpcCode = 0;
        this.details = null;
    }

    private DosLawException(int statusCode, String code, int rpcCode, String message, String requestId, Object details) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.requestId = requestId;
        this.rpcCode = rpcCode;
        this.details = details;
    }

    /**
     * Creates an exception representing an MCP JSON-RPC 2.0 error response.
     */
    public static DosLawException mcpRpcError(int rpcCode, String message, Object errorData) {
        return new DosLawException(
            0,
            "MCP_JSONRPC_ERROR",
            rpcCode,
            "MCP JSON-RPC error " + rpcCode + ": " + (message != null ? message : "unknown error"),
            null,
            errorData
        );
    }

    /**
     * Creates an exception representing a failed webhook signature or replay check.
     */
    public static DosLawException webhookError(String code, String reason, String deliveryId, Long timestamp) {
        Map<String, Object> info = new java.util.LinkedHashMap<>();
        info.put("reason", reason);
        if (deliveryId != null) {
            info.put("delivery_id", deliveryId);
        }
        if (timestamp != null) {
            info.put("timestamp", timestamp);
        }
        return new DosLawException(
            0,
            code != null ? code : LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID,
            0,
            "Webhook signature verification failed (" + code + "): " + reason,
            null,
            info
        );
    }

    private static String formatMessage(int statusCode, String code, String message) {
        StringBuilder sb = new StringBuilder("doslaw");
        if (statusCode > 0) {
            sb.append(" HTTP ").append(statusCode);
        }
        if (code != null && !code.isEmpty()) {
            sb.append(" [").append(code).append(']');
        }
        if (message != null && !message.isEmpty()) {
            sb.append(": ").append(message);
        }
        return sb.toString();
    }

    /** HTTP status code, or {@code 0} for non-HTTP errors. */
    public int getStatusCode() {
        return statusCode;
    }

    /** Canonical DOS Legal error code (e.g., {@code RATE_LIMITED}, {@code WEBHOOK_REPLAY_EXPIRED}). */
    public String getCode() {
        return code;
    }

    /** Optional server {@code X-Request-Id} header value, or {@code null}. */
    public String getRequestId() {
        return requestId;
    }

    /** JSON-RPC 2.0 error code when thrown from {@link DosLawMcpClient}, or {@code 0}. */
    public int getRpcCode() {
        return rpcCode;
    }

    /** Optional structured error details map/object, or {@code null}. */
    public Object getDetails() {
        return details;
    }
}
