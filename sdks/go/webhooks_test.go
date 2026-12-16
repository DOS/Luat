package doslaw

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

type hmacVectorFixture struct {
	Name              string `json:"name"`
	Secret            string `json:"secret"`
	TimestampSec      int64  `json:"timestampSec"`
	DeliveryID        string `json:"deliveryId"`
	RawBody           string `json:"rawBody"`
	ExpectedSignature string `json:"expectedSignature"`
}

func TestCrossSDKWebhookVectors(t *testing.T) {
	fixturePath := filepath.Join("..", "..", "tests", "conformance", "fixtures", "hmac-vectors.json")
	data, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("read %s: %v", fixturePath, err)
	}

	var vectors []hmacVectorFixture
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatalf("unmarshal hmac vectors: %v", err)
	}
	if len(vectors) == 0 {
		t.Fatal("expected at least 1 HMAC golden vector")
	}

	for _, vec := range vectors {
		t.Run(vec.Name, func(t *testing.T) {
			rawBody := []byte(vec.RawBody)
			sig := ComputeWebhookSignature(vec.Secret, vec.TimestampSec, rawBody)
			if sig != vec.ExpectedSignature {
				t.Fatalf("ComputeWebhookSignature mismatch: got %s, want %s", sig, vec.ExpectedSignature)
			}

			signed, err := SignWebhookPayload(vec.Secret, rawBody, SignWebhookOptions{
				TimestampSec: vec.TimestampSec,
				DeliveryID:   vec.DeliveryID,
			})
			if err != nil {
				t.Fatalf("SignWebhookPayload failed: %v", err)
			}
			if signed.Signature != vec.ExpectedSignature {
				t.Fatalf("SignedWebhookPayload.Signature = %s, want %s", signed.Signature, vec.ExpectedSignature)
			}

			res, err := VerifyWebhookSignature(vec.Secret, rawBody, signed.Headers, VerifyWebhookOptions{
				Now: time.Unix(vec.TimestampSec+5, 0),
			})
			if err != nil {
				t.Fatalf("VerifyWebhookSignature failed: %v", err)
			}
			if !res.Valid || res.DeliveryID != vec.DeliveryID || res.Timestamp != vec.TimestampSec {
				t.Fatalf("unexpected verification result: %+v", res)
			}
		})
	}
}

func TestParseWebhookEventConformanceFixtures(t *testing.T) {
	fixturePath := filepath.Join("..", "..", "tests", "conformance", "fixtures", "webhook-events.valid.json")
	data, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("read %s: %v", fixturePath, err)
	}

	var rawEvents []json.RawMessage
	if err := json.Unmarshal(data, &rawEvents); err != nil {
		t.Fatalf("unmarshal webhook-events fixture: %v", err)
	}
	if len(rawEvents) != 5 {
		t.Fatalf("expected 5 webhook event types, got %d", len(rawEvents))
	}

	seenTypes := make(map[WebhookEventType]bool)
	for _, raw := range rawEvents {
		ev, err := ParseWebhookEvent(raw)
		if err != nil {
			t.Fatalf("ParseWebhookEvent failed: %v", err)
		}
		seenTypes[ev.EventType] = true
		if ev.EventType == WebhookEventObligationImpacted {
			if ev.GoldVerified == nil || !*ev.GoldVerified {
				t.Errorf("expected gold_verified=true for obligation impacted event")
			}
			if len(ev.AffectedEntityProfiles) == 0 {
				t.Errorf("expected affected_entity_profiles on obligation impacted event")
			}
		}
	}
	if len(seenTypes) != 5 {
		t.Fatalf("expected 5 distinct event types, got %d", len(seenTypes))
	}
}

func TestVerifyWebhookSignatureEdgeCases(t *testing.T) {
	secret := "whsec_test_secret_high_entropy_1234567890"
	nowSec := int64(1765000000)
	deliveryID := "01950000-0000-7000-8000-000000000002"
	rawBody := []byte(`{"event_type":"legal.document.published","delivery_id":"01950000-0000-7000-8000-000000000002"}`)

	signed, err := SignWebhookPayload(secret, rawBody, SignWebhookOptions{
		TimestampSec: nowSec,
		DeliveryID:   deliveryID,
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload: %v", err)
	}

	// Case-insensitive raw http.Header map literal (not canonicalized via .Set)
	ciHeaders := http.Header{
		"x-dos-legal-timestamp":   {strconv.FormatInt(nowSec, 10)},
		"x-dos-legal-delivery-id": {deliveryID},
		"x-dos-legal-signature":   {signed.Signature},
	}
	if _, err := VerifyWebhookSignature(secret, rawBody, ciHeaders, VerifyWebhookOptions{Now: time.Unix(nowSec+10, 0)}); err != nil {
		t.Fatalf("case-insensitive header verification failed: %v", err)
	}

	// Auto-generated UUIDv4 and current timestamp when options omitted
	autoSigned, err := SignWebhookPayload(secret, rawBody)
	if err != nil {
		t.Fatalf("SignWebhookPayload default opts failed: %v", err)
	}
	if _, err := VerifyWebhookSignature(secret, rawBody, autoSigned.Headers); err != nil {
		t.Fatalf("VerifyWebhookSignature for auto-signed failed: %v", err)
	}

	// Tampered body -> WEBHOOK_SIGNATURE_INVALID
	_, err = VerifyWebhookSignature(secret, append(rawBody, ' '), signed.Headers, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)})
	var verErr *WebhookVerificationError
	if !errors.As(err, &verErr) || verErr.Code != ErrCodeWebhookSignatureInvalid || verErr.Reason != "signature_mismatch" {
		t.Fatalf("expected signature_mismatch error, got %#v", err)
	}

	// Replay expired (> 300s past and future) -> WEBHOOK_REPLAY_EXPIRED
	for _, ts := range []int64{nowSec - 301, nowSec + 301} {
		sig := ComputeWebhookSignature(secret, ts, rawBody)
		h := make(http.Header)
		h.Set(HeaderWebhookTimestamp, strconv.FormatInt(ts, 10))
		h.Set(HeaderWebhookDeliveryID, deliveryID)
		h.Set(HeaderWebhookSignature, sig)
		_, err := VerifyWebhookSignature(secret, rawBody, h, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)})
		if !errors.As(err, &verErr) || verErr.Code != ErrCodeWebhookReplayExpired {
			t.Fatalf("ts=%d expected WEBHOOK_REPLAY_EXPIRED, got %#v", ts, err)
		}
	}

	// Custom tolerance override
	oldTS := nowSec - 120
	oldSig := ComputeWebhookSignature(secret, oldTS, rawBody)
	oldH := make(http.Header)
	oldH.Set(HeaderWebhookTimestamp, strconv.FormatInt(oldTS, 10))
	oldH.Set(HeaderWebhookDeliveryID, deliveryID)
	oldH.Set(HeaderWebhookSignature, oldSig)
	_, err = VerifyWebhookSignature(secret, rawBody, oldH, VerifyWebhookOptions{
		Tolerance: 60 * time.Second,
		Now:       time.Unix(nowSec, 0),
	})
	if !errors.As(err, &verErr) || verErr.Code != ErrCodeWebhookReplayExpired {
		t.Fatalf("expected custom tolerance rejection, got %#v", err)
	}

	// Duplicate headers, short secret, invalid UUID, bad signature formats
	dupHeaders := http.Header{
		"X-DOS-Legal-Timestamp":   {strconv.FormatInt(nowSec, 10), strconv.FormatInt(nowSec, 10)},
		"X-DOS-Legal-Delivery-Id": {deliveryID},
		"X-DOS-Legal-Signature":   {signed.Signature},
	}
	if _, err := VerifyWebhookSignature(secret, rawBody, dupHeaders, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)}); !errors.As(err, &verErr) || verErr.Code != ErrCodeWebhookSignatureInvalid {
		t.Fatalf("expected duplicate header rejection, got %#v", err)
	}

	commaHeaders := http.Header{
		"X-DOS-Legal-Timestamp":   {strconv.FormatInt(nowSec, 10) + "," + strconv.FormatInt(nowSec, 10)},
		"X-DOS-Legal-Delivery-Id": {deliveryID},
		"X-DOS-Legal-Signature":   {signed.Signature},
	}
	if _, err := VerifyWebhookSignature(secret, rawBody, commaHeaders, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)}); !errors.As(err, &verErr) || verErr.Code != ErrCodeWebhookSignatureInvalid {
		t.Fatalf("expected comma-joined duplicate header rejection, got %#v", err)
	}

	if _, err := VerifyWebhookSignature("too-short", rawBody, signed.Headers); !errors.As(err, &verErr) || verErr.Reason != "invalid_or_missing_secret" {
		t.Fatalf("expected short secret error, got %#v", err)
	}

	badUUIDH := signed.Headers.Clone()
	badUUIDH.Set(HeaderWebhookDeliveryID, "not-a-uuid")
	if _, err := VerifyWebhookSignature(secret, rawBody, badUUIDH, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)}); !errors.As(err, &verErr) || verErr.Reason != "invalid_delivery_id_uuid" {
		t.Fatalf("expected invalid UUID error, got %#v", err)
	}

	badSigH := signed.Headers.Clone()
	badSigH.Set(HeaderWebhookSignature, "v1=not-hex")
	if _, err := VerifyWebhookSignature(secret, rawBody, badSigH, VerifyWebhookOptions{Now: time.Unix(nowSec, 0)}); !errors.As(err, &verErr) || verErr.Reason != "invalid_signature_format" {
		t.Fatalf("expected invalid signature format error, got %#v", err)
	}

	// Real HTTP handler test with net/http/httptest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, readErr := io.ReadAll(r.Body)
		if readErr != nil {
			http.Error(w, "read error", http.StatusBadRequest)
			return
		}
		if _, verErr := VerifyWebhookSignature(secret, body, r.Header); verErr != nil {
			http.Error(w, verErr.Error(), http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	req, err := http.NewRequest(http.MethodPost, srv.URL, bytes.NewReader(rawBody))
	if err != nil {
		t.Fatal(err)
	}
	for k, vals := range autoSigned.Headers {
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("webhook HTTP E2E status = %d, want 200", resp.StatusCode)
	}
}
