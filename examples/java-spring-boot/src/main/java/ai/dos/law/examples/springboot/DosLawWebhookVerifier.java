package ai.dos.law.examples.springboot;

import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import ai.dos.law.WebhookVerifier;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * Enterprise Legal Watch webhook verifier wrapping {@link WebhookVerifier} with bounded payload
 * size enforcement, constant-time HMAC-SHA256 verification, replay-window validation,
 * {@code delivery_id} idempotency deduplication, and typed event classification.
 *
 * <p>Returns deterministic HTTP decisions:
 * <ul>
 *   <li>{@code 200 OK} — signature valid, fresh, well-formed, and first-seen {@code delivery_id}</li>
 *   <li>{@code 400 Bad Request} — cryptographically signed payload failed JSON or event contract validation</li>
 *   <li>{@code 401 Unauthorized} — missing/duplicate/invalid headers, bad signature, or stale timestamp</li>
 *   <li>{@code 409 Conflict} — verified duplicate {@code delivery_id} already processed within TTL</li>
 *   <li>{@code 413 Payload Too Large} — raw HTTP body exceeds {@code maxBodyBytes}</li>
 * </ul>
 */
public final class DosLawWebhookVerifier {

    /** Default maximum accepted webhook request body size (1 MiB). */
    public static final int DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

    /**
     * Normalized enterprise webhook event kinds covering both high-level starter event names
     * ({@code law.changed}, {@code compliance.rule.updated}, {@code business.risk.detected},
     * {@code business.status.changed}) and all 7 canonical {@link LawConstants#WEBHOOK_EVENT_TYPES}.
     */
    public enum EventKind {
        LAW_CHANGED,
        COMPLIANCE_RULE_UPDATED,
        BUSINESS_RISK_DETECTED,
        BUSINESS_STATUS_CHANGED
    }

    /**
     * Verified and parsed Legal Watch webhook event.
     */
    public record WebhookEvent(
        String deliveryId,
        String eventType,
        EventKind kind,
        long timestampSec,
        Map<String, Object> payload
    ) {
        public WebhookEvent {
            Objects.requireNonNull(deliveryId, "deliveryId must not be null");
            Objects.requireNonNull(eventType, "eventType must not be null");
            Objects.requireNonNull(kind, "kind must not be null");
            payload = Collections.unmodifiableMap(new LinkedHashMap<>(
                Objects.requireNonNull(payload, "payload must not be null")
            ));
        }
    }

    /**
     * Structured verification decision suitable for Spring Boot filters, controllers, or raw HTTP servers.
     */
    public record VerificationDecision(
        int httpStatus,
        boolean accepted,
        boolean duplicate,
        String code,
        String reason,
        WebhookEvent event
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", accepted);
            out.put("status", httpStatus);
            out.put("duplicate", duplicate);
            if (code != null) {
                out.put("code", code);
            }
            if (reason != null) {
                out.put("reason", reason);
            }
            if (event != null) {
                out.put("delivery_id", event.deliveryId());
                out.put("event_type", event.eventType());
                out.put("event_kind", event.kind().name());
                out.put("timestamp", event.timestampSec());
            }
            return out;
        }
    }

    /**
     * Callback invoked for verified, non-duplicate webhook events.
     */
    @FunctionalInterface
    public interface EventHandler {
        void onEvent(WebhookEvent event);
    }

    private final String signingSecret;
    private final WebhookReplayCache replayCache;
    private final Duration tolerance;
    private final int maxBodyBytes;
    private final Clock clock;

    /**
     * Creates a verifier with default replay cache, +/-300s tolerance, 1 MiB cap, and UTC clock.
     */
    public DosLawWebhookVerifier(String signingSecret) {
        this(
            signingSecret,
            new WebhookReplayCache(),
            WebhookVerifier.DEFAULT_TOLERANCE,
            DEFAULT_MAX_BODY_BYTES,
            Clock.systemUTC()
        );
    }

    /**
     * Creates a verifier with explicit replay cache, tolerance, body cap, and clock.
     */
    public DosLawWebhookVerifier(
        String signingSecret,
        WebhookReplayCache replayCache,
        Duration tolerance,
        int maxBodyBytes,
        Clock clock
    ) {
        if (signingSecret == null || signingSecret.length() < LawConstants.MIN_WEBHOOK_SECRET_LENGTH) {
            throw new IllegalArgumentException(
                "Webhook signing secret must be at least " + LawConstants.MIN_WEBHOOK_SECRET_LENGTH + " characters."
            );
        }
        Objects.requireNonNull(replayCache, "replayCache must not be null");
        Objects.requireNonNull(tolerance, "tolerance must not be null");
        if (tolerance.isNegative()) {
            throw new IllegalArgumentException("tolerance must not be negative");
        }
        if (maxBodyBytes <= 0) {
            throw new IllegalArgumentException("maxBodyBytes must be positive (got " + maxBodyBytes + ")");
        }
        this.signingSecret = signingSecret;
        this.replayCache = replayCache;
        this.tolerance = tolerance;
        this.maxBodyBytes = maxBodyBytes;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    /** Returns the configured maximum accepted raw body size in bytes. */
    public int getMaxBodyBytes() {
        return maxBodyBytes;
    }

    /** Returns the configured replay timestamp tolerance window. */
    public Duration getTolerance() {
        return tolerance;
    }

    /**
     * Verifies a webhook delivery using single-value HTTP headers.
     */
    public VerificationDecision verify(byte[] rawBody, Map<String, String> headers) {
        Objects.requireNonNull(headers, "headers must not be null");
        Map<String, List<String>> multi = new LinkedHashMap<>(headers.size());
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (entry.getKey() != null) {
                multi.put(entry.getKey(), Collections.singletonList(entry.getValue()));
            }
        }
        return verifyMultiValueHeaders(rawBody, multi);
    }

    /**
     * Verifies a webhook delivery using multi-value HTTP headers (such as Servlet, Spring
     * {@code HttpHeaders}, or {@code com.sun.net.httpserver.Headers}), rejecting duplicate headers.
     */
    public VerificationDecision verifyMultiValueHeaders(
        byte[] rawBody,
        Map<String, ? extends Collection<String>> headers
    ) {
        if (rawBody == null) {
            return new VerificationDecision(
                400, false, false, "INVALID_PAYLOAD", "raw_body_missing", null
            );
        }
        if (rawBody.length > maxBodyBytes) {
            return new VerificationDecision(
                413,
                false,
                false,
                "PAYLOAD_TOO_LARGE",
                "Body size " + rawBody.length + " exceeds maxBodyBytes " + maxBodyBytes,
                null
            );
        }
        if (headers == null) {
            return new VerificationDecision(
                401, false, false, LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID, "missing_headers", null
            );
        }

        Instant now = clock.instant();
        WebhookVerifier.VerificationResult sigResult = WebhookVerifier.verifyMultiValueHeaders(
            signingSecret,
            rawBody,
            headers,
            tolerance,
            now
        );
        if (!sigResult.valid()) {
            return new VerificationDecision(
                401,
                false,
                false,
                sigResult.code() != null ? sigResult.code() : LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID,
                sigResult.reason(),
                null
            );
        }

        // Parse JSON payload before mutating the replay cache so malformed inputs cannot consume slots.
        Map<String, Object> parsed;
        try {
            parsed = WebhookVerifier.parseWebhookEvent(rawBody);
        } catch (IllegalArgumentException ex) {
            return new VerificationDecision(
                400, false, false, "INVALID_WEBHOOK_PAYLOAD", ex.getMessage(), null
            );
        }

        String headerDeliveryId = sigResult.deliveryId();
        String bodyDeliveryId = Json.asString(parsed.get("delivery_id"));
        if (bodyDeliveryId == null || !headerDeliveryId.equalsIgnoreCase(bodyDeliveryId.trim())) {
            return new VerificationDecision(
                401,
                false,
                false,
                LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID,
                "delivery_id_header_body_mismatch",
                null
            );
        }

        String eventType = Json.asString(parsed.get("event_type"));
        EventKind kind = classifyEventKind(eventType);
        if (kind == null) {
            return new VerificationDecision(
                400,
                false,
                false,
                "UNSUPPORTED_EVENT_TYPE",
                "Unsupported webhook event_type: " + eventType,
                null
            );
        }

        // Record delivery_id only after cryptographic and schema checks succeed.
        if (!replayCache.markIfNew(headerDeliveryId)) {
            return new VerificationDecision(
                409,
                false,
                true,
                "DUPLICATE_DELIVERY",
                "Duplicate delivery_id already processed within replay cache TTL",
                null
            );
        }

        WebhookEvent event = new WebhookEvent(
            headerDeliveryId,
            eventType.trim(),
            kind,
            sigResult.timestamp(),
            parsed
        );
        return new VerificationDecision(200, true, false, "OK", null, event);
    }

    /**
     * Verifies the delivery and invokes {@code handler} only if the decision is {@code 200 OK}.
     *
     * <p>If {@code handler} throws an unchecked exception, the {@code delivery_id} is removed from
     * the replay cache so subsequent webhook retries are not rejected as {@code 409 Conflict}.
     */
    public VerificationDecision verifyAndDispatch(
        byte[] rawBody,
        Map<String, ? extends Collection<String>> headers,
        EventHandler handler
    ) {
        Objects.requireNonNull(handler, "handler must not be null");
        VerificationDecision decision = verifyMultiValueHeaders(rawBody, headers);
        if (decision.accepted() && decision.event() != null) {
            try {
                handler.onEvent(decision.event());
            } catch (RuntimeException ex) {
                replayCache.forget(decision.event().deliveryId());
                throw ex;
            }
        }
        return decision;
    }

    /**
     * Releases a previously recorded {@code delivery_id} from the replay cache when downstream
     * processing fails and the caller wants to allow webhook redelivery.
     */
    public void releaseDelivery(String deliveryId) {
        replayCache.forget(deliveryId);
    }

    /**
     * Classifies a webhook {@code event_type} string into one of the 4 enterprise {@link EventKind}
     * categories, supporting both starter event names and all 7 canonical
     * {@link LawConstants#WEBHOOK_EVENT_TYPES}.
     *
     * @return matching {@link EventKind}, or {@code null} if unknown
     */
    public static EventKind classifyEventKind(String eventType) {
        if (eventType == null || eventType.isBlank()) {
            return null;
        }
        String normalized = eventType.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "law.changed",
                 "legal.document.published",
                 "legal.document.amended",
                 "legal.document.repealed" -> EventKind.LAW_CHANGED;
            case "compliance.rule.updated",
                 "legal.obligation.impacted",
                 "legal.wiki.stale" -> EventKind.COMPLIANCE_RULE_UPDATED;
            case "business.risk.detected" -> EventKind.BUSINESS_RISK_DETECTED;
            case "business.status.changed" -> EventKind.BUSINESS_STATUS_CHANGED;
            default -> null;
        };
    }

    /**
     * Convenience helper for UTF-8 string payloads.
     */
    public VerificationDecision verifyStringBody(String rawBody, Map<String, String> headers) {
        if (rawBody == null) {
            return verify((byte[]) null, headers);
        }
        return verify(rawBody.getBytes(StandardCharsets.UTF_8), headers);
    }
}
