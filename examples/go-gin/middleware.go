package doslawguard

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	// DefaultMaxWebhookBodyBytes limits incoming webhook payloads to 1 MiB.
	DefaultMaxWebhookBodyBytes int64 = 1 << 20
)

type verifiedWebhookContextKey struct{}

// VerifiedWebhook carries the verified signature metadata, parsed Legal Watch
// event, and raw payload bytes attached to the request context by
// DosLawWebhookMiddleware.
type VerifiedWebhook struct {
	Verification *doslaw.WebhookVerificationResult
	Event        *doslaw.WebhookEvent
	RawBody      []byte
}

// VerifiedWebhookFromContext extracts the VerifiedWebhook attached by
// DosLawWebhookMiddleware.
func VerifiedWebhookFromContext(ctx context.Context) (*VerifiedWebhook, bool) {
	v, ok := ctx.Value(verifiedWebhookContextKey{}).(*VerifiedWebhook)
	return v, ok && v != nil
}

// WebhookMiddlewareConfig configures DosLawWebhookMiddleware.
type WebhookMiddlewareConfig struct {
	// Secret is the Legal Watch webhook signing secret (minimum 16 characters).
	Secret string

	// MaxBodyBytes caps the request body size via http.MaxBytesReader.
	// Non-positive values default to DefaultMaxWebhookBodyBytes (1 MiB).
	MaxBodyBytes int64

	// Tolerance configures the maximum allowed timestamp skew.
	// Zero defaults to doslaw.DefaultWebhookTolerance (300s).
	// Negative values fail closed.
	Tolerance time.Duration

	// ReplayCache deduplicates X-DOS-Legal-Delivery-Id values.
	// If nil, a bounded default ReplayCache is created automatically.
	ReplayCache *ReplayCache

	// Now overrides time.Now() for deterministic tests.
	Now func() time.Time
}

type apiErrorBody struct {
	Error apiErrorDetail `json:"error"`
}

type apiErrorDetail struct {
	Code       string `json:"code"`
	Message    string `json:"message"`
	DeliveryID string `json:"delivery_id,omitempty"`
}

func writeJSON(w http.ResponseWriter, statusCode int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErrorJSON(w http.ResponseWriter, statusCode int, code, message, deliveryID string) {
	writeJSON(w, statusCode, apiErrorBody{
		Error: apiErrorDetail{
			Code:       code,
			Message:    message,
			DeliveryID: deliveryID,
		},
	})
}

type statusRecorder struct {
	http.ResponseWriter
	statusCode int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.statusCode = code
	sr.ResponseWriter.WriteHeader(code)
}

// DosLawWebhookMiddleware returns standard net/http middleware that enforces:
//   - HTTP POST method check (405)
//   - Bounded request body reading via http.MaxBytesReader (413)
//   - Constant-time v1 HMAC-SHA256 verification of X-DOS-Legal-Timestamp,
//     X-DOS-Legal-Delivery-Id, and X-DOS-Legal-Signature via
//     doslaw.VerifyWebhookSignature (401)
//   - Valid JSON WebhookEvent parsing & delivery_id consistency check (400/401)
//   - Bounded TTL delivery_id deduplication for idempotency / replay defense (409)
//
// Verified metadata and the parsed event are stored on the request context via
// VerifiedWebhookFromContext, and r.Body is restored for downstream handlers.
func DosLawWebhookMiddleware(cfg WebhookMiddlewareConfig) func(http.Handler) http.Handler {
	maxBytes := cfg.MaxBodyBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxWebhookBodyBytes
	}

	cache := cfg.ReplayCache
	if cache == nil {
		ttl := DefaultReplayCacheTTL
		if cfg.Tolerance > 0 && cfg.Tolerance*2 > ttl {
			ttl = cfg.Tolerance * 2
		}
		cache = NewReplayCache(ttl, DefaultReplayCacheMaxEntries, cfg.Now)
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				writeErrorJSON(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "webhook endpoint requires HTTP POST", "")
				return
			}

			r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
			rawBody, err := io.ReadAll(r.Body)
			if err != nil {
				var maxBytesErr *http.MaxBytesError
				if errors.As(err, &maxBytesErr) {
					writeErrorJSON(w, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "webhook payload exceeds maximum allowed size", "")
					return
				}
				writeErrorJSON(w, http.StatusBadRequest, "INVALID_BODY", "failed to read webhook request body", "")
				return
			}

			verifyOpts := doslaw.VerifyWebhookOptions{
				Tolerance: cfg.Tolerance,
			}
			if cfg.Now != nil {
				verifyOpts.Now = cfg.Now()
			}

			result, err := doslaw.VerifyWebhookSignature(cfg.Secret, rawBody, r.Header, verifyOpts)
			if err != nil {
				code := string(doslaw.ErrCodeWebhookSignatureInvalid)
				deliveryID := ""
				var verifyErr *doslaw.WebhookVerificationError
				if errors.As(err, &verifyErr) {
					code = string(verifyErr.Code)
					deliveryID = verifyErr.DeliveryID
				}
				writeErrorJSON(w, http.StatusUnauthorized, code, err.Error(), deliveryID)
				return
			}

			event, err := doslaw.ParseWebhookEvent(rawBody)
			if err != nil {
				writeErrorJSON(w, http.StatusBadRequest, "INVALID_WEBHOOK_PAYLOAD", "verified webhook payload is not valid JSON", result.DeliveryID)
				return
			}
			if strings.TrimSpace(string(event.EventType)) == "" {
				writeErrorJSON(w, http.StatusBadRequest, "INVALID_WEBHOOK_PAYLOAD", "webhook payload is missing event_type", result.DeliveryID)
				return
			}
			// X-DOS-Legal-Delivery-Id is not part of the HMAC input "<ts>.<body>", so
			// require a non-empty signed payload delivery_id matching the header to
			// prevent replay bypass via header UUID substitution.
			bodyDeliveryID := strings.TrimSpace(event.DeliveryID)
			if bodyDeliveryID == "" || !strings.EqualFold(bodyDeliveryID, result.DeliveryID) {
				writeErrorJSON(w, http.StatusUnauthorized, string(doslaw.ErrCodeWebhookSignatureInvalid), "signed payload delivery_id is missing or does not match X-DOS-Legal-Delivery-Id header", result.DeliveryID)
				return
			}

			// Record delivery_id atomically only after cryptographic verification succeeds
			// so unauthenticated requests cannot pollute the replay cache and concurrent
			// duplicates cannot race through. Forget the key if the downstream handler
			// panics or returns 5xx so upstream retries can succeed.
			if cache.MarkSeen(result.DeliveryID) {
				writeErrorJSON(w, http.StatusConflict, "WEBHOOK_DUPLICATE_DELIVERY", "webhook delivery_id was already processed", result.DeliveryID)
				return
			}

			r.Body = io.NopCloser(bytes.NewReader(rawBody))
			ctx := context.WithValue(r.Context(), verifiedWebhookContextKey{}, &VerifiedWebhook{
				Verification: result,
				Event:        event,
				RawBody:      rawBody,
			})

			rec := &statusRecorder{ResponseWriter: w, statusCode: http.StatusOK}
			completed := false
			defer func() {
				if !completed || rec.statusCode >= http.StatusInternalServerError {
					cache.Forget(result.DeliveryID)
				}
			}()
			next.ServeHTTP(rec, r.WithContext(ctx))
			completed = true
		})
	}
}
