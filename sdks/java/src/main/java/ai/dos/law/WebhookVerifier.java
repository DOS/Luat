package ai.dos.law;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Constant-time HMAC-SHA256 Legal Watch webhook signing, verification, and event parsing utilities.
 *
 * <p>Signature scheme: {@code v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>}
 * with {@code +/-300s} default replay window, UUID {@code X-DOS-Legal-Delivery-Id} validation,
 * and case-insensitive single-header enforcement rejecting duplicate headers.
 */
public final class WebhookVerifier {

    /** Header carrying the Unix timestamp in seconds. */
    public static final String HEADER_TIMESTAMP = "X-DOS-Legal-Timestamp";

    /** Header carrying the unique delivery UUID. */
    public static final String HEADER_DELIVERY_ID = "X-DOS-Legal-Delivery-Id";

    /** Header carrying the v1 HMAC-SHA256 signature. */
    public static final String HEADER_SIGNATURE = "X-DOS-Legal-Signature";

    /** Default +/-5-minute (300s) replay tolerance window. */
    public static final Duration DEFAULT_TOLERANCE =
        Duration.ofSeconds(LawConstants.DEFAULT_WEBHOOK_TOLERANCE_SECONDS);

    private static final String SIGNATURE_PREFIX = "v1=";

    private static final Pattern HEX64_PATTERN = Pattern.compile("\\A[0-9a-f]{64}\\z");
    private static final Pattern INTEGER_PATTERN = Pattern.compile("\\A[0-9]+\\z");
    private static final Pattern UUID_PATTERN = Pattern.compile(
        "\\A[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\z"
    );

    /**
     * Result returned by {@link #verifySignature}.
     */
    public record VerificationResult(
        boolean valid,
        String deliveryId,
        Long timestamp,
        String code,
        String reason
    ) {
    }

    /**
     * Signed webhook payload containing computed HMAC signature and canonical delivery headers.
     */
    public record SignedPayload(
        long timestampSec,
        String deliveryId,
        String signature,
        Map<String, String> headers
    ) {
    }

    private WebhookVerifier() {
    }

    /**
     * Computes {@code v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>}.
     */
    public static String computeSignature(String secret, long timestampSec, byte[] rawBody) {
        Objects.requireNonNull(secret, "secret must not be null");
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        byte[] mac = computeRawHmac(secret, timestampSec, rawBody);
        return SIGNATURE_PREFIX + toLowerHex(mac);
    }

    /**
     * Computes {@code v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>} for a UTF-8 string body.
     */
    public static String computeSignature(String secret, long timestampSec, String rawBody) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        return computeSignature(secret, timestampSec, rawBody.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Signs raw webhook bytes using the DOS Legal Watch v1 HMAC-SHA256 scheme.
     *
     * @param secret       signing secret (minimum 16 characters)
     * @param rawBody      exact raw HTTP body bytes
     * @param timestampSec optional Unix timestamp in seconds (defaults to current UTC time)
     * @param deliveryId   optional UUID delivery identifier (auto-generated if null/empty)
     */
    public static SignedPayload signPayload(
        String secret,
        byte[] rawBody,
        Long timestampSec,
        String deliveryId
    ) {
        if (secret == null || secret.length() < LawConstants.MIN_WEBHOOK_SECRET_LENGTH) {
            throw new IllegalArgumentException(
                "Webhook signing secret must be at least " + LawConstants.MIN_WEBHOOK_SECRET_LENGTH + " characters."
            );
        }
        Objects.requireNonNull(rawBody, "rawBody must not be null");

        long ts = timestampSec != null ? timestampSec : Instant.now().getEpochSecond();
        if (ts <= 0) {
            throw new IllegalArgumentException("Invalid webhook timestamp: " + ts);
        }

        String resolvedDeliveryId;
        if (deliveryId == null || deliveryId.isEmpty()) {
            resolvedDeliveryId = UUID.randomUUID().toString();
        } else {
            if (!UUID_PATTERN.matcher(deliveryId).matches()) {
                throw new IllegalArgumentException("Webhook deliveryId must be a valid UUID.");
            }
            resolvedDeliveryId = deliveryId;
        }

        String sig = computeSignature(secret, ts, rawBody);
        Map<String, String> headers = new LinkedHashMap<>(3);
        headers.put(HEADER_TIMESTAMP, Long.toString(ts));
        headers.put(HEADER_DELIVERY_ID, resolvedDeliveryId);
        headers.put(HEADER_SIGNATURE, sig);

        return new SignedPayload(ts, resolvedDeliveryId, sig, Collections.unmodifiableMap(headers));
    }

    /**
     * Signs a UTF-8 string webhook payload.
     */
    public static SignedPayload signPayload(
        String secret,
        String rawBody,
        Long timestampSec,
        String deliveryId
    ) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        return signPayload(secret, rawBody.getBytes(StandardCharsets.UTF_8), timestampSec, deliveryId);
    }

    /**
     * Verifies webhook headers ({@code Map<String, String>}) and HMAC-SHA256 signature.
     */
    public static VerificationResult verifySignature(
        String secret,
        byte[] rawBody,
        Map<String, String> headers,
        Duration tolerance,
        Instant now
    ) {
        Objects.requireNonNull(headers, "headers must not be null");
        List<Map.Entry<String, String>> entries = new ArrayList<>(headers.size());
        entries.addAll(headers.entrySet());
        return verifySignatureEntries(secret, rawBody, entries, tolerance, now);
    }

    /**
     * Verifies webhook headers ({@code Map<String, String>}) with default tolerance and current clock.
     */
    public static VerificationResult verifySignature(
        String secret,
        byte[] rawBody,
        Map<String, String> headers
    ) {
        return verifySignature(secret, rawBody, headers, null, null);
    }

    /**
     * Verifies webhook headers ({@code Map<String, String>}) for a UTF-8 string body.
     */
    public static VerificationResult verifySignature(
        String secret,
        String rawBody,
        Map<String, String> headers,
        Duration tolerance,
        Instant now
    ) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        return verifySignature(secret, rawBody.getBytes(StandardCharsets.UTF_8), headers, tolerance, now);
    }

    /**
     * Verifies multi-value webhook headers (such as {@code java.net.http.HttpHeaders.map()}
     * or Servlet/Spring header maps) and rejects duplicate headers.
     */
    public static VerificationResult verifyMultiValueHeaders(
        String secret,
        byte[] rawBody,
        Map<String, ? extends Collection<String>> headers,
        Duration tolerance,
        Instant now
    ) {
        Objects.requireNonNull(headers, "headers must not be null");
        List<Map.Entry<String, String>> entries = new ArrayList<>();
        for (Map.Entry<String, ? extends Collection<String>> e : headers.entrySet()) {
            if (e.getValue() == null) {
                continue;
            }
            for (String v : e.getValue()) {
                entries.add(Map.entry(e.getKey(), v != null ? v : ""));
            }
        }
        return verifySignatureEntries(secret, rawBody, entries, tolerance, now);
    }

    /**
     * Verifies a list of header name-value entries (preserving duplicate keys for strict rejection).
     */
    public static VerificationResult verifySignatureEntries(
        String secret,
        byte[] rawBody,
        Collection<Map.Entry<String, String>> headers,
        Duration tolerance,
        Instant now
    ) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        Objects.requireNonNull(headers, "headers must not be null");

        if (secret == null || secret.length() < LawConstants.MIN_WEBHOOK_SECRET_LENGTH) {
            return invalid("invalid_or_missing_secret", null, null);
        }

        HeaderLookup tsLookup = lookupSingleHeader(headers, HEADER_TIMESTAMP);
        if (!tsLookup.single) {
            return invalid("duplicate_x-dos-legal-timestamp_header", null, null);
        }

        HeaderLookup delivLookup = lookupSingleHeader(headers, HEADER_DELIVERY_ID);
        if (!delivLookup.single) {
            return invalid("duplicate_x-dos-legal-delivery-id_header", null, null);
        }

        HeaderLookup sigLookup = lookupSingleHeader(headers, HEADER_SIGNATURE);
        if (!sigLookup.single) {
            return invalid("duplicate_x-dos-legal-signature_header", null, null);
        }

        String tsStr = tsLookup.value != null ? tsLookup.value.trim() : "";
        String deliveryId = delivLookup.value != null ? delivLookup.value.trim() : "";
        String signature = sigLookup.value != null ? sigLookup.value.trim() : "";

        if (tsStr.isEmpty()) {
            return invalid("missing_timestamp_header", null, null);
        }
        if (deliveryId.isEmpty()) {
            return invalid("missing_delivery_id_header", null, null);
        }
        if (!UUID_PATTERN.matcher(deliveryId).matches()) {
            return invalid("invalid_delivery_id_uuid", null, null);
        }
        if (signature.isEmpty()) {
            return invalid("missing_signature_header", null, null);
        }
        if (!INTEGER_PATTERN.matcher(tsStr).matches()) {
            return invalid("invalid_timestamp_format", null, null);
        }

        long timestamp;
        try {
            timestamp = Long.parseLong(tsStr);
        } catch (NumberFormatException ex) {
            return invalid("invalid_timestamp_value", null, null);
        }
        if (timestamp <= 0) {
            return invalid("invalid_timestamp_value", null, null);
        }

        Duration effectiveTolerance = tolerance != null ? tolerance : DEFAULT_TOLERANCE;
        if (effectiveTolerance.isNegative()) {
            return invalid("invalid_tolerance_parameters", deliveryId, timestamp);
        }

        long nowSec = (now != null ? now : Instant.now()).getEpochSecond();
        long toleranceSec = effectiveTolerance.getSeconds();
        // Overflow-safe skew check using BigInteger-free comparison
        long diff = nowSec >= timestamp ? (nowSec - timestamp) : (timestamp - nowSec);
        if (diff < 0 || diff > toleranceSec) {
            return new VerificationResult(
                false,
                deliveryId,
                timestamp,
                LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED,
                "timestamp_outside_tolerance"
            );
        }

        if (!signature.startsWith(SIGNATURE_PREFIX)) {
            return invalid("invalid_signature_version", deliveryId, timestamp);
        }
        String providedHex = signature.substring(SIGNATURE_PREFIX.length());
        if (!HEX64_PATTERN.matcher(providedHex).matches()) {
            return invalid("invalid_signature_format", deliveryId, timestamp);
        }

        byte[] providedMac = fromLowerHex(providedHex);
        byte[] expectedMac = computeRawHmac(secret, timestamp, rawBody);

        if (!MessageDigest.isEqual(expectedMac, providedMac)) {
            return invalid("signature_mismatch", deliveryId, timestamp);
        }

        return new VerificationResult(true, deliveryId, timestamp, null, null);
    }

    /**
     * Verifies webhook signature and throws {@link DosLawException} on failure.
     */
    public static VerificationResult assertValidSignature(
        String secret,
        byte[] rawBody,
        Map<String, String> headers,
        Duration tolerance,
        Instant now
    ) {
        VerificationResult res = verifySignature(secret, rawBody, headers, tolerance, now);
        if (!res.valid()) {
            throw DosLawException.webhookError(res.code(), res.reason(), res.deliveryId(), res.timestamp());
        }
        return res;
    }

    /**
     * Parses a verified Legal Watch webhook JSON payload into a map and validates
     * required {@code event_type} and {@code delivery_id} fields.
     */
    public static Map<String, Object> parseWebhookEvent(String rawBody) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        Map<String, Object> event = Json.parseObject(rawBody);
        String eventType = Json.asString(event.get("event_type"));
        String deliveryId = Json.asString(event.get("delivery_id"));
        if (eventType == null || eventType.isEmpty()) {
            throw new IllegalArgumentException("Webhook event missing non-empty event_type");
        }
        if (deliveryId == null || deliveryId.isEmpty()) {
            throw new IllegalArgumentException("Webhook event missing non-empty delivery_id");
        }
        return event;
    }

    /**
     * Parses a verified Legal Watch webhook UTF-8 byte payload.
     */
    public static Map<String, Object> parseWebhookEvent(byte[] rawBody) {
        Objects.requireNonNull(rawBody, "rawBody must not be null");
        return parseWebhookEvent(new String(rawBody, StandardCharsets.UTF_8));
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    private record HeaderLookup(boolean single, String value) {
    }

    private static HeaderLookup lookupSingleHeader(
        Collection<Map.Entry<String, String>> headers,
        String targetName
    ) {
        String found = null;
        int count = 0;
        for (Map.Entry<String, String> entry : headers) {
            if (entry.getKey() == null || !entry.getKey().equalsIgnoreCase(targetName)) {
                continue;
            }
            String val = entry.getValue();
            if (val == null) {
                continue;
            }
            count++;
            if (count > 1 || val.indexOf(',') >= 0) {
                return new HeaderLookup(false, null);
            }
            found = val;
        }
        return new HeaderLookup(true, found);
    }

    private static VerificationResult invalid(String reason, String deliveryId, Long timestamp) {
        return new VerificationResult(
            false,
            deliveryId,
            timestamp,
            LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID,
            reason
        );
    }

    private static byte[] computeRawHmac(String secret, long timestampSec, byte[] rawBody) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update((Long.toString(timestampSec) + ".").getBytes(StandardCharsets.UTF_8));
            mac.update(rawBody);
            return mac.doFinal();
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HmacSHA256 unavailable in JDK", ex);
        }
    }

    private static String toLowerHex(byte[] bytes) {
        char[] hex = new char[bytes.length * 2];
        final char[] digits = "0123456789abcdef".toCharArray();
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            hex[i * 2] = digits[v >>> 4];
            hex[i * 2 + 1] = digits[v & 0x0F];
        }
        return new String(hex);
    }

    private static byte[] fromLowerHex(String hex) {
        int len = hex.length();
        byte[] out = new byte[len / 2];
        for (int i = 0; i < out.length; i++) {
            int hi = Character.digit(hex.charAt(i * 2), 16);
            int lo = Character.digit(hex.charAt(i * 2 + 1), 16);
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }
}
