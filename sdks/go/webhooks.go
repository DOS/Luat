package doslaw

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	// HeaderWebhookTimestamp carries the Unix timestamp in seconds for Legal Watch webhook requests.
	HeaderWebhookTimestamp = "X-DOS-Legal-Timestamp"

	// HeaderWebhookDeliveryID carries the unique delivery UUID for idempotent webhook processing.
	HeaderWebhookDeliveryID = "X-DOS-Legal-Delivery-Id"

	// HeaderWebhookSignature carries the v1 HMAC-SHA256 signature header.
	HeaderWebhookSignature = "X-DOS-Legal-Signature"

	// DefaultWebhookTolerance is the default ±5-minute replay tolerance window.
	DefaultWebhookTolerance = 300 * time.Second

	// DefaultWebhookToleranceSeconds is DefaultWebhookTolerance expressed in integer seconds.
	DefaultWebhookToleranceSeconds = 300

	// MinWebhookSecretLength is the minimum accepted length for a Legal Watch signing secret.
	MinWebhookSecretLength = 16

	webhookSignaturePrefix = "v1="
)

var (
	webhookHex64Pattern   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	webhookIntegerPattern = regexp.MustCompile(`^[0-9]+$`)
	webhookUUIDPattern    = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
)

// WebhookVerificationError is returned when webhook signature or replay verification fails.
type WebhookVerificationError struct {
	Code       LawErrorCode
	Reason     string
	DeliveryID string
	Timestamp  int64
}

func (e *WebhookVerificationError) Error() string {
	return fmt.Sprintf("webhook signature verification failed (%s): %s", e.Code, e.Reason)
}

// WebhookVerificationResult holds verified metadata extracted from a valid webhook delivery.
type WebhookVerificationResult struct {
	Valid      bool
	DeliveryID string
	Timestamp  int64
}

// SignWebhookOptions customizes timestamp and delivery ID for SignWebhookPayload.
type SignWebhookOptions struct {
	TimestampSec int64
	DeliveryID   string
}

// SignedWebhookPayload contains the computed signature and canonical delivery headers.
type SignedWebhookPayload struct {
	TimestampSec int64
	DeliveryID   string
	Signature    string
	Headers      http.Header
}

// VerifyWebhookOptions configures replay tolerance and clock override for VerifyWebhookSignature.
type VerifyWebhookOptions struct {
	// Tolerance sets the maximum allowed absolute clock skew. Zero defaults to DefaultWebhookTolerance (300s).
	// Negative values are rejected as invalid_tolerance_parameters.
	Tolerance time.Duration

	// Now overrides time.Now() for deterministic testing.
	Now time.Time
}

// ComputeWebhookSignature computes v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>.
func ComputeWebhookSignature(secret string, timestampSec int64, rawBody []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestampSec, 10)))
	mac.Write([]byte("."))
	mac.Write(rawBody)
	return webhookSignaturePrefix + hex.EncodeToString(mac.Sum(nil))
}

func generateUUIDv4() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("generate webhook delivery UUID: %w", err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

// SignWebhookPayload signs a raw webhook JSON payload using the DOS Legal Watch v1 HMAC-SHA256 scheme.
func SignWebhookPayload(secret string, rawBody []byte, opts ...SignWebhookOptions) (*SignedWebhookPayload, error) {
	if len(secret) < MinWebhookSecretLength {
		return nil, fmt.Errorf("webhook signing secret must be at least %d characters", MinWebhookSecretLength)
	}

	var opt SignWebhookOptions
	if len(opts) > 0 {
		opt = opts[0]
	}

	ts := opt.TimestampSec
	if ts == 0 {
		ts = time.Now().Unix()
	}
	if ts <= 0 {
		return nil, fmt.Errorf("invalid webhook timestamp: %d", ts)
	}

	deliveryID := opt.DeliveryID
	if deliveryID == "" {
		var err error
		deliveryID, err = generateUUIDv4()
		if err != nil {
			return nil, err
		}
	} else if !webhookUUIDPattern.MatchString(deliveryID) {
		return nil, fmt.Errorf("webhook delivery_id must be a valid UUID")
	}

	sig := ComputeWebhookSignature(secret, ts, rawBody)
	headers := make(http.Header)
	headers.Set(HeaderWebhookTimestamp, strconv.FormatInt(ts, 10))
	headers.Set(HeaderWebhookDeliveryID, deliveryID)
	headers.Set(HeaderWebhookSignature, sig)

	return &SignedWebhookPayload{
		TimestampSec: ts,
		DeliveryID:   deliveryID,
		Signature:    sig,
		Headers:      headers,
	}, nil
}

func getSingleHeaderCI(headers http.Header, targetName string) (string, bool) {
	var values []string
	for k, vals := range headers {
		if !strings.EqualFold(k, targetName) {
			continue
		}
		values = append(values, vals...)
	}
	if len(values) > 1 {
		return "", false
	}
	if len(values) == 0 {
		return "", true
	}
	if strings.Contains(values[0], ",") {
		return "", false
	}
	return values[0], true
}

// VerifyWebhookSignature verifies X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, and
// X-DOS-Legal-Signature (v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>) using
// constant-time comparison and configurable replay tolerance (default 300s).
func VerifyWebhookSignature(
	secret string,
	rawBody []byte,
	headers http.Header,
	opts ...VerifyWebhookOptions,
) (*WebhookVerificationResult, error) {
	if len(secret) < MinWebhookSecretLength {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "invalid_or_missing_secret",
		}
	}

	rawTS, tsSingle := getSingleHeaderCI(headers, HeaderWebhookTimestamp)
	if !tsSingle {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "duplicate_x-dos-legal-timestamp_header",
		}
	}
	rawDeliveryID, delivSingle := getSingleHeaderCI(headers, HeaderWebhookDeliveryID)
	if !delivSingle {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "duplicate_x-dos-legal-delivery-id_header",
		}
	}
	rawSig, sigSingle := getSingleHeaderCI(headers, HeaderWebhookSignature)
	if !sigSingle {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "duplicate_x-dos-legal-signature_header",
		}
	}

	tsStr := strings.TrimSpace(rawTS)
	deliveryID := strings.TrimSpace(rawDeliveryID)
	signature := strings.TrimSpace(rawSig)

	if tsStr == "" {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "missing_timestamp_header",
		}
	}
	if deliveryID == "" {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "missing_delivery_id_header",
		}
	}
	if !webhookUUIDPattern.MatchString(deliveryID) {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "invalid_delivery_id_uuid",
		}
	}
	if signature == "" {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "missing_signature_header",
		}
	}

	if !webhookIntegerPattern.MatchString(tsStr) {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "invalid_timestamp_format",
		}
	}
	timestamp, err := strconv.ParseInt(tsStr, 10, 64)
	if err != nil || timestamp <= 0 {
		return nil, &WebhookVerificationError{
			Code:   ErrCodeWebhookSignatureInvalid,
			Reason: "invalid_timestamp_value",
		}
	}

	tolerance := DefaultWebhookTolerance
	now := time.Now()
	if len(opts) > 0 {
		if opts[0].Tolerance < 0 {
			return nil, &WebhookVerificationError{
				Code:       ErrCodeWebhookSignatureInvalid,
				Reason:     "invalid_tolerance_parameters",
				DeliveryID: deliveryID,
				Timestamp:  timestamp,
			}
		}
		if opts[0].Tolerance > 0 {
			tolerance = opts[0].Tolerance
		}
		if !opts[0].Now.IsZero() {
			now = opts[0].Now
		}
	}

	nowSec := now.Unix()
	skewSec := nowSec - timestamp
	if skewSec < 0 {
		skewSec = -skewSec
	}
	if time.Duration(skewSec)*time.Second > tolerance {
		return nil, &WebhookVerificationError{
			Code:       ErrCodeWebhookReplayExpired,
			Reason:     "timestamp_outside_tolerance",
			DeliveryID: deliveryID,
			Timestamp:  timestamp,
		}
	}

	if !strings.HasPrefix(signature, webhookSignaturePrefix) {
		return nil, &WebhookVerificationError{
			Code:       ErrCodeWebhookSignatureInvalid,
			Reason:     "invalid_signature_version",
			DeliveryID: deliveryID,
			Timestamp:  timestamp,
		}
	}

	providedHex := strings.TrimPrefix(signature, webhookSignaturePrefix)
	if !webhookHex64Pattern.MatchString(providedHex) {
		return nil, &WebhookVerificationError{
			Code:       ErrCodeWebhookSignatureInvalid,
			Reason:     "invalid_signature_format",
			DeliveryID: deliveryID,
			Timestamp:  timestamp,
		}
	}

	providedMAC, err := hex.DecodeString(providedHex)
	if err != nil {
		return nil, &WebhookVerificationError{
			Code:       ErrCodeWebhookSignatureInvalid,
			Reason:     "invalid_signature_format",
			DeliveryID: deliveryID,
			Timestamp:  timestamp,
		}
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10)))
	mac.Write([]byte("."))
	mac.Write(rawBody)
	expectedMAC := mac.Sum(nil)

	if !hmac.Equal(expectedMAC, providedMAC) {
		return nil, &WebhookVerificationError{
			Code:       ErrCodeWebhookSignatureInvalid,
			Reason:     "signature_mismatch",
			DeliveryID: deliveryID,
			Timestamp:  timestamp,
		}
	}

	return &WebhookVerificationResult{
		Valid:      true,
		DeliveryID: deliveryID,
		Timestamp:  timestamp,
	}, nil
}

// ParseWebhookEvent unmarshals a verified Legal Watch webhook payload into a WebhookEvent.
func ParseWebhookEvent(rawBody []byte) (*WebhookEvent, error) {
	var ev WebhookEvent
	if err := json.Unmarshal(rawBody, &ev); err != nil {
		return nil, fmt.Errorf("parse webhook event: %w", err)
	}
	return &ev, nil
}
