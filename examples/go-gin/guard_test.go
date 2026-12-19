package doslawguard

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	testWebhookSecret = "whsec_test_local_signing_secret_0123456789"
	testAPIKey        = "dos_sk_test_offline_placeholder"
)

func strPtr(s string) *string     { return &s }
func boolPtr(b bool) *bool        { return &b }
func floatPtr(f float64) *float64 { return &f }

func newTestGuard(t *testing.T, upstreamHandler http.HandlerFunc, nowFn func() time.Time, maxWebhookBytes int64, onWebhook func(context.Context, *doslaw.WebhookEvent) error) (*LegalGuardHandler, *httptest.Server) {
	t.Helper()
	upstream := httptest.NewServer(upstreamHandler)
	t.Cleanup(upstream.Close)

	client, err := doslaw.NewClient(
		testAPIKey,
		doslaw.WithBaseURL(upstream.URL),
		doslaw.WithMaxRetries(0),
	)
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}

	guard, err := NewLegalGuardHandler(LegalGuardConfig{
		Client:              client,
		WebhookSecret:       testWebhookSecret,
		WebhookMaxBodyBytes: maxWebhookBytes,
		Now:                 nowFn,
		OnWebhook:           onWebhook,
	})
	if err != nil {
		t.Fatalf("NewLegalGuardHandler failed: %v", err)
	}
	return guard, upstream
}

func TestReplayCacheBoundedAndTTLEviction(t *testing.T) {
	t.Parallel()

	current := time.Date(2026, 7, 1, 10, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	nowFn := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return current
	}
	advance := func(d time.Duration) {
		mu.Lock()
		current = current.Add(d)
		mu.Unlock()
	}

	cache := NewReplayCache(5*time.Minute, 2, nowFn)

	if dup := cache.MarkSeen("01950000-0000-7000-8000-000000000001"); dup {
		t.Fatal("expected first insert to return false")
	}
	// Case-insensitive UUID duplicate detection.
	if dup := cache.MarkSeen("01950000-0000-7000-8000-000000000001"); !dup {
		t.Fatal("expected exact duplicate to return true")
	}
	if dup := cache.MarkSeen("  01950000-0000-7000-8000-000000000001  "); !dup {
		t.Fatal("expected trimmed duplicate to return true")
	}

	// Fill to capacity (2), then insert a 3rd entry to trigger FIFO eviction of oldest.
	if dup := cache.MarkSeen("01950000-0000-7000-8000-000000000002"); dup {
		t.Fatal("expected second distinct insert to return false")
	}
	if dup := cache.MarkSeen("01950000-0000-7000-8000-000000000003"); dup {
		t.Fatal("expected third distinct insert to return false")
	}
	if got := cache.Len(); got != 2 {
		t.Fatalf("expected bounded Len()=2, got %d", got)
	}
	if cache.Contains("01950000-0000-7000-8000-000000000001") {
		t.Fatal("expected oldest entry to be evicted when capacity exceeded")
	}

	// Advance past TTL and verify expiry.
	advance(6 * time.Minute)
	if cache.Contains("01950000-0000-7000-8000-000000000003") {
		t.Fatal("expected entry to expire after TTL")
	}
	if got := cache.Len(); got != 0 {
		t.Fatalf("expected Len()=0 after TTL expiry, got %d", got)
	}
}

func TestWebhookMiddlewareValidTamperedStaleReplayedOversized(t *testing.T) {
	t.Parallel()

	fixedNow := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	var received []*doslaw.WebhookEvent
	var mu sync.Mutex

	guard, _ := newTestGuard(
		t,
		func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		},
		func() time.Time { return fixedNow },
		512,
		func(_ context.Context, ev *doslaw.WebhookEvent) error {
			mu.Lock()
			received = append(received, ev)
			mu.Unlock()
			return nil
		},
	)

	deliveryID := "01950000-0000-7000-8000-0000000000aa"
	payload := []byte(`{"event_type":"legal.document.amended","delivery_id":"01950000-0000-7000-8000-0000000000aa","occurred_at":"2026-07-01T12:00:00Z","doc_uri":"vn/nd/2025/70-nd-cp","doc_number":"70/2025/NĐ-CP"}`)

	signed, err := doslaw.SignWebhookPayload(testWebhookSecret, payload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Unix(),
		DeliveryID:   deliveryID,
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload failed: %v", err)
	}

	// 1. Valid signed webhook -> 200 OK
	req := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	req.Header = signed.Headers.Clone()
	rec := httptest.NewRecorder()
	guard.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid webhook, got %d: %s", rec.Code, rec.Body.String())
	}
	var ack WebhookAckResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &ack); err != nil {
		t.Fatalf("decode ack: %v", err)
	}
	if ack.Status != "accepted" || ack.DeliveryID != deliveryID || ack.IsConsolidatedVBHN {
		t.Fatalf("unexpected ack: %+v", ack)
	}

	// 2. Replayed delivery_id (including uppercase variant) -> 409 Conflict
	replayReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	replayReq.Header = signed.Headers.Clone()
	replayReq.Header.Set(doslaw.HeaderWebhookDeliveryID, strings.ToUpper(deliveryID))
	replayRec := httptest.NewRecorder()
	guard.ServeHTTP(replayRec, replayReq)
	if replayRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 for replayed delivery_id, got %d: %s", replayRec.Code, replayRec.Body.String())
	}

	// 3. Tampered payload -> 401 Unauthorized (WEBHOOK_SIGNATURE_INVALID)
	tampered := bytes.Replace(payload, []byte("70/2025/NĐ-CP"), []byte("99/2025/NĐ-CP"), 1)
	tamperedReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(tampered))
	tamperedReq.Header = signed.Headers.Clone()
	tamperedRec := httptest.NewRecorder()
	guard.ServeHTTP(tamperedRec, tamperedReq)
	if tamperedRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for tampered payload, got %d: %s", tamperedRec.Code, tamperedRec.Body.String())
	}
	if !strings.Contains(tamperedRec.Body.String(), string(doslaw.ErrCodeWebhookSignatureInvalid)) {
		t.Fatalf("expected WEBHOOK_SIGNATURE_INVALID, got: %s", tamperedRec.Body.String())
	}

	// 4. Stale timestamp (> 5m old) -> 401 Unauthorized (WEBHOOK_REPLAY_EXPIRED)
	staleSigned, err := doslaw.SignWebhookPayload(testWebhookSecret, payload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Add(-10 * time.Minute).Unix(),
		DeliveryID:   "01950000-0000-7000-8000-0000000000bb",
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload stale failed: %v", err)
	}
	staleReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	staleReq.Header = staleSigned.Headers.Clone()
	staleRec := httptest.NewRecorder()
	guard.ServeHTTP(staleRec, staleReq)
	if staleRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for stale timestamp, got %d: %s", staleRec.Code, staleRec.Body.String())
	}
	if !strings.Contains(staleRec.Body.String(), string(doslaw.ErrCodeWebhookReplayExpired)) {
		t.Fatalf("expected WEBHOOK_REPLAY_EXPIRED, got: %s", staleRec.Body.String())
	}

	// 5. Oversized payload (> 512 bytes) -> 413 Request Entity Too Large
	oversized := bytes.Repeat([]byte("a"), 1024)
	overReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(oversized))
	overReq.Header = signed.Headers.Clone()
	overRec := httptest.NewRecorder()
	guard.ServeHTTP(overRec, overReq)
	if overRec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized payload, got %d: %s", overRec.Code, overRec.Body.String())
	}

	// 6. Body delivery_id mismatch with X-DOS-Legal-Delivery-Id header -> 401 Unauthorized
	mismatchID := "01950000-0000-7000-8000-0000000000cc"
	mismatchSigned, err := doslaw.SignWebhookPayload(testWebhookSecret, payload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Unix(),
		DeliveryID:   mismatchID,
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload mismatch failed: %v", err)
	}
	mismatchReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	mismatchReq.Header = mismatchSigned.Headers.Clone()
	mismatchRec := httptest.NewRecorder()
	guard.ServeHTTP(mismatchRec, mismatchReq)
	if mismatchRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for delivery_id header/body mismatch, got %d: %s", mismatchRec.Code, mismatchRec.Body.String())
	}

	// 6b. Missing body delivery_id (header UUID substitution replay defense) -> 401 Unauthorized
	noIDPayload := []byte(`{"event_type":"legal.document.amended","occurred_at":"2026-07-01T12:00:00Z","doc_uri":"vn/nd/2025/70-nd-cp"}`)
	noIDSigned, err := doslaw.SignWebhookPayload(testWebhookSecret, noIDPayload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Unix(),
		DeliveryID:   "01950000-0000-7000-8000-0000000000ee",
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload no-id failed: %v", err)
	}
	noIDReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(noIDPayload))
	noIDReq.Header = noIDSigned.Headers.Clone()
	noIDRec := httptest.NewRecorder()
	guard.ServeHTTP(noIDRec, noIDReq)
	if noIDRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 when signed payload omits delivery_id, got %d: %s", noIDRec.Code, noIDRec.Body.String())
	}

	// 7. VBHN webhook payload -> accepted with is_consolidated_vbhn=true
	vbhnID := "01950000-0000-7000-8000-0000000000dd"
	vbhnPayload := []byte(`{"event_type":"legal.document.published","delivery_id":"01950000-0000-7000-8000-0000000000dd","occurred_at":"2026-07-01T12:00:00Z","doc_uri":"vn/vbhn/2025/01-vbhn-btc","doc_number":"01/VBHN-BTC"}`)
	vbhnSigned, err := doslaw.SignWebhookPayload(testWebhookSecret, vbhnPayload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Unix(),
		DeliveryID:   vbhnID,
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload VBHN failed: %v", err)
	}
	vbhnReq := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(vbhnPayload))
	vbhnReq.Header = vbhnSigned.Headers.Clone()
	vbhnRec := httptest.NewRecorder()
	guard.ServeHTTP(vbhnRec, vbhnReq)
	if vbhnRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for VBHN webhook, got %d: %s", vbhnRec.Code, vbhnRec.Body.String())
	}
	var vbhnAck WebhookAckResponse
	if err := json.Unmarshal(vbhnRec.Body.Bytes(), &vbhnAck); err != nil {
		t.Fatalf("decode VBHN ack: %v", err)
	}
	if !vbhnAck.IsConsolidatedVBHN {
		t.Fatalf("expected is_consolidated_vbhn=true for VBHN webhook, got %+v", vbhnAck)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(received) != 2 {
		t.Fatalf("expected exactly 2 verified callbacks, got %d", len(received))
	}
}

func TestInvoiceRiskGuardFailClosedAndPass(t *testing.T) {
	t.Parallel()

	proof := doslaw.CashlessProofMandatory
	tests := []struct {
		name              string
		upstreamStatus    int
		upstreamBody      any
		reqBody           string
		wantHTTP          int
		wantDecision      string
		wantBlocked       bool
		wantReasonContain string
	}{
		{
			name:           "upstream EXECUTION_GATE_BLOCKED fails closed with 422",
			upstreamStatus: http.StatusUnprocessableEntity,
			upstreamBody: map[string]any{
				"error": map[string]any{
					"type":    "invalid_request_error",
					"code":    "EXECUTION_GATE_BLOCKED",
					"message": "Unapproved Gate 4 rule for requested tax period",
				},
			},
			reqBody:           `{"tax_code":"0101234567","invoice_date":"2026-03-15","invoice_amount_vnd":15000000}`,
			wantHTTP:          http.StatusUnprocessableEntity,
			wantDecision:      "hold",
			wantBlocked:       true,
			wantReasonContain: "upstream_execution_gate_blocked",
		},
		{
			name:           "adverse notice window holds invoice",
			upstreamStatus: http.StatusOK,
			upstreamBody: doslaw.CheckInvoiceVendorRiskResponse{
				TaxCode:         "0101234567",
				InvoiceDate:     "2026-03-15",
				TemporalVerdict: doslaw.InvoiceVerdictIssuedDuringAdverseNoticeWindow,
				ApplicableRegime: &doslaw.ApplicableInvoiceRegime{
					RegimeLabel:           "post_2025_07_01_5m_vnd",
					Gate4Approved:         true,
					CashlessThresholdVND:  floatPtr(5000000),
					CashlessProofRequired: &proof,
				},
				TriggeringNotices: []doslaw.RiskEvidenceSignal{
					{
						RecordID:         "rec-1",
						NoticeType:       doslaw.BusinessRiskNoticeTaxAbandonedAddress,
						NoticeNumber:     "TB-123/CCT",
						IssuingAuthority: "Chi cục Thuế khu vực I",
					},
				},
				BusinessRiskSummary: doslaw.CheckBusinessRiskResponse{
					OfficialDeepLinks: doslaw.OfficialDeepLinks{
						GDTTaxpayerLookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
					},
				},
			},
			reqBody:           `{"tax_code":"0101234567","invoice_date":"2026-03-15","invoice_amount_vnd":15000000}`,
			wantHTTP:          http.StatusOK,
			wantDecision:      "hold",
			wantBlocked:       true,
			wantReasonContain: "temporal_verdict_issued_during_adverse_notice_window",
		},
		{
			name:           "unapproved Gate 4 rule holds invoice",
			upstreamStatus: http.StatusOK,
			upstreamBody: doslaw.CheckInvoiceVendorRiskResponse{
				TaxCode:         "0101234567",
				InvoiceDate:     "2026-03-15",
				TemporalVerdict: doslaw.InvoiceVerdictVerificationRequiredUnapproved,
				ApplicableRegime: &doslaw.ApplicableInvoiceRegime{
					RegimeLabel:   "pending_review",
					Gate4Approved: false,
				},
			},
			reqBody:           `{"tax_code":"0101234567","invoice_date":"2026-03-15"}`,
			wantHTTP:          http.StatusOK,
			wantDecision:      "hold",
			wantBlocked:       true,
			wantReasonContain: "gate4_rule_unapproved_or_missing",
		},
		{
			name:           "pre-2022-07-01 OUT_OF_MODERN_EINVOICE_WINDOW holds invoice",
			upstreamStatus: http.StatusOK,
			upstreamBody: doslaw.CheckInvoiceVendorRiskResponse{
				TaxCode:         "0101234567",
				InvoiceDate:     "2021-12-01",
				TemporalVerdict: doslaw.InvoiceVerdictNoNoticeRecordedVerifyDirectly,
				ApplicableRegime: &doslaw.ApplicableInvoiceRegime{
					RegimeLabel:   "legacy_pre_2022",
					Gate4Approved: true,
				},
				Warnings: []string{"OUT_OF_MODERN_EINVOICE_WINDOW"},
			},
			reqBody:           `{"tax_code":"0101234567","invoice_date":"2021-12-01"}`,
			wantHTTP:          http.StatusOK,
			wantDecision:      "hold",
			wantBlocked:       true,
			wantReasonContain: "out_of_modern_einvoice_window",
		},
		{
			name:           "clean Gate 4 approved invoice passes with verification",
			upstreamStatus: http.StatusOK,
			upstreamBody: doslaw.CheckInvoiceVendorRiskResponse{
				TaxCode:         "0101234567",
				InvoiceDate:     "2026-03-15",
				TemporalVerdict: doslaw.InvoiceVerdictNoNoticeRecordedVerifyDirectly,
				ApplicableRegime: &doslaw.ApplicableInvoiceRegime{
					RegimeLabel:           "post_2025_07_01_5m_vnd",
					Gate4Approved:         true,
					CashlessThresholdVND:  floatPtr(5000000),
					CashlessProofRequired: &proof,
				},
				BusinessRiskSummary: doslaw.CheckBusinessRiskResponse{
					OfficialDeepLinks: doslaw.OfficialDeepLinks{
						GDTTaxpayerLookup:    "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
						GDTInvoiceRiskLookup: "https://hoadondientu.gdt.gov.vn/",
					},
				},
			},
			reqBody:      `{"tax_code":"0101234567","invoice_date":"2026-03-15","invoice_amount_vnd":15000000,"invoice_type":"vat_einvoice"}`,
			wantHTTP:     http.StatusOK,
			wantDecision: "allow_with_verification",
			wantBlocked:  false,
		},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			guard, _ := newTestGuard(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/risk/invoice-check" {
					t.Errorf("unexpected path: %s", r.URL.Path)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.upstreamStatus)
				_ = json.NewEncoder(w).Encode(tc.upstreamBody)
			}, nil, 0, nil)

			req := httptest.NewRequest(http.MethodPost, "/guard/invoice-risk", strings.NewReader(tc.reqBody))
			rec := httptest.NewRecorder()
			guard.ServeHTTP(rec, req)

			if rec.Code != tc.wantHTTP {
				t.Fatalf("expected HTTP %d, got %d: %s", tc.wantHTTP, rec.Code, rec.Body.String())
			}
			var dec InvoiceRiskGuardDecision
			if err := json.Unmarshal(rec.Body.Bytes(), &dec); err != nil {
				t.Fatalf("decode decision: %v", err)
			}
			if dec.Decision != tc.wantDecision || dec.ExecutionGateBlocked != tc.wantBlocked {
				t.Fatalf("unexpected decision: %+v", dec)
			}
			if tc.wantReasonContain != "" {
				found := false
				for _, r := range dec.Reasons {
					if strings.Contains(r, tc.wantReasonContain) {
						found = true
						break
					}
				}
				if !found {
					t.Fatalf("expected reason containing %q, got %v", tc.wantReasonContain, dec.Reasons)
				}
			}
		})
	}
}

func TestCitationAuditVBHNSeparationAndImpactBasis(t *testing.T) {
	t.Parallel()

	t.Run("separates VBHN from operative amending acts and holds on unmapped_text_change", func(t *testing.T) {
		t.Parallel()
		guard, _ := newTestGuard(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/citations/verify":
				_ = json.NewEncoder(w).Encode(doslaw.VerifyCitationResponse{
					Verdict:         doslaw.CitationVerdictSupported,
					CitationExists:  true,
					EffectiveOnDate: boolPtr(true),
					EvidencePack: doslaw.EvidencePack{
						Evidence: []doslaw.EvidenceItem{
							{
								NodeURI:   "vn/nd/2025/70-nd-cp/art-1",
								DocNumber: "70/2025/NĐ-CP",
							},
							{
								NodeURI:   "vn/vbhn/2025/01-vbhn-btc/art-10",
								DocNumber: "01/VBHN-BTC",
							},
						},
					},
				})
			case "/compliance/impact":
				_ = json.NewEncoder(w).Encode(doslaw.AssessRegulatoryImpactResponse{
					TargetURI:           "vn/nd/2020/123-nd-cp/art-10/cl-2",
					DateA:               "2025-01-01",
					DateB:               "2026-07-01",
					ImpactLevel:         doslaw.RegulatoryImpactLevelMedium,
					ImpactBasis:         doslaw.RegulatoryImpactBasisUnmappedTextChange,
					HumanReviewRequired: false, // Even if upstream sets false, guard must fail closed on unmapped_text_change.
					DiffSummary: doslaw.RegulatoryImpactDiffSummary{
						NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
						Changed: true,
						OperativeAmendingActs: []doslaw.OperativeAmendingAct{
							{
								DocURI:        "vn/nd/2025/70-nd-cp",
								DocNumber:     strPtr("70/2025/NĐ-CP"),
								EffectiveDate: strPtr("2025-06-01"),
								RelationType:  "amends",
							},
							{
								// Misclassified VBHN in operative_amending_acts must be separated out.
								DocURI:        "vn/vbhn/2025/01-vbhn-btc",
								DocNumber:     strPtr("01/VBHN-BTC"),
								EffectiveDate: strPtr("2025-06-15"),
								RelationType:  "consolidates",
							},
						},
						ConsolidatedSourceDocURI:        strPtr("vn/vbhn/2025/01-vbhn-btc"),
						ConsolidatedSourceDocNumber:     strPtr("01/VBHN-BTC"),
						ConsolidatedSourceEffectiveDate: strPtr("2025-06-15"),
					},
				})
			default:
				http.NotFound(w, r)
			}
		}, nil, 0, nil)

		body := `{
			"claim_text": "Hóa đơn điện tử từ máy tính tiền áp dụng theo Nghị định 70/2025/NĐ-CP",
			"cited_doc_number": "70/2025/NĐ-CP",
			"cited_article": "Điều 1",
			"as_of_date": "2026-07-01",
			"impact": {
				"node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
				"date_a": "2025-01-01",
				"date_b": "2026-07-01",
				"entity_profile": {"entity_type": "sme", "tax_method": "deduction"}
			}
		}`

		req := httptest.NewRequest(http.MethodPost, "/guard/citation-audit", strings.NewReader(body))
		rec := httptest.NewRecorder()
		guard.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
		}
		var dec CitationAuditDecision
		if err := json.Unmarshal(rec.Body.Bytes(), &dec); err != nil {
			t.Fatalf("decode decision: %v", err)
		}
		if dec.Decision != "hold" || !dec.HumanReviewRequired {
			t.Fatalf("expected fail-closed hold on unmapped_text_change, got %+v", dec)
		}
		if len(dec.OperativeEvidence) != 1 || len(dec.ConsolidatedVBHNEvidence) != 1 {
			t.Fatalf("expected 1 operative + 1 VBHN evidence item, got %d operative / %d VBHN", len(dec.OperativeEvidence), len(dec.ConsolidatedVBHNEvidence))
		}
		if dec.ImpactAudit == nil {
			t.Fatal("expected non-nil ImpactAudit")
		}
		if len(dec.ImpactAudit.OperativeAmendingActs) != 1 || dec.ImpactAudit.OperativeAmendingActs[0].DocURI != "vn/nd/2025/70-nd-cp" {
			t.Fatalf("expected VBHN filtered out of operative_amending_acts, got %+v", dec.ImpactAudit.OperativeAmendingActs)
		}
		if len(dec.ImpactAudit.ConsolidatedVBHNSources) != 1 || dec.ImpactAudit.ConsolidatedVBHNSources[0].DocURI != "vn/vbhn/2025/01-vbhn-btc" {
			t.Fatalf("expected deduplicated VBHN in consolidated_vbhn_sources, got %+v", dec.ImpactAudit.ConsolidatedVBHNSources)
		}
		if dec.ImpactAudit.ImpactBasis != doslaw.RegulatoryImpactBasisUnmappedTextChange || !dec.ImpactAudit.ImpactBasisRecognized || !dec.ImpactAudit.HumanReviewRequired {
			t.Fatalf("unexpected impact_basis summary: %+v", dec.ImpactAudit)
		}
	})

	t.Run("VBHN-only citation without operative evidence holds fail-closed", func(t *testing.T) {
		t.Parallel()
		guard, _ := newTestGuard(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(doslaw.VerifyCitationResponse{
				Verdict:         doslaw.CitationVerdictSupported,
				CitationExists:  true,
				EffectiveOnDate: boolPtr(true),
				EvidencePack: doslaw.EvidencePack{
					Evidence: []doslaw.EvidenceItem{
						{
							NodeURI:   "vn/vbhn/2025/01-vbhn-btc/art-10",
							DocNumber: "01/VBHN-BTC",
						},
					},
				},
			})
		}, nil, 0, nil)

		body := `{"claim_text":"Quy định hóa đơn điện tử","cited_doc_number":"01/VBHN-BTC","cited_doc_uri":"vn/vbhn/2025/01-vbhn-btc"}`
		req := httptest.NewRequest(http.MethodPost, "/guard/citation-audit", strings.NewReader(body))
		rec := httptest.NewRecorder()
		guard.ServeHTTP(rec, req)

		var dec CitationAuditDecision
		if err := json.Unmarshal(rec.Body.Bytes(), &dec); err != nil {
			t.Fatalf("decode decision: %v", err)
		}
		if !dec.CitedIsConsolidatedVBHN || dec.Decision != "hold" || !dec.HumanReviewRequired {
			t.Fatalf("expected VBHN-only citation to hold fail-closed, got %+v", dec)
		}
	})

	t.Run("supported operative citation with mapped_obligations passes", func(t *testing.T) {
		t.Parallel()
		guard, _ := newTestGuard(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/citations/verify":
				_ = json.NewEncoder(w).Encode(doslaw.VerifyCitationResponse{
					Verdict:         doslaw.CitationVerdictSupported,
					CitationExists:  true,
					EffectiveOnDate: boolPtr(true),
					EvidencePack: doslaw.EvidencePack{
						Evidence: []doslaw.EvidenceItem{
							{NodeURI: "vn/nd/2025/70-nd-cp/art-1", DocNumber: "70/2025/NĐ-CP"},
						},
					},
				})
			case "/compliance/impact":
				_ = json.NewEncoder(w).Encode(doslaw.AssessRegulatoryImpactResponse{
					TargetURI:           "vn/nd/2020/123-nd-cp/art-10/cl-2",
					DateA:               "2025-01-01",
					DateB:               "2026-07-01",
					ImpactLevel:         doslaw.RegulatoryImpactLevelHigh,
					ImpactBasis:         doslaw.RegulatoryImpactBasisMappedObligations,
					AffectedRuleCodes:   []string{"EINVOICE_POS_SYNC_2025"},
					HumanReviewRequired: false,
					DiffSummary: doslaw.RegulatoryImpactDiffSummary{
						NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
						Changed: true,
						OperativeAmendingActs: []doslaw.OperativeAmendingAct{
							{DocURI: "vn/nd/2025/70-nd-cp", DocNumber: strPtr("70/2025/NĐ-CP"), RelationType: "amends"},
						},
					},
				})
			}
		}, nil, 0, nil)

		body := `{
			"claim_text": "Nghị định 70/2025/NĐ-CP sửa đổi Nghị định 123/2020/NĐ-CP",
			"cited_doc_number": "70/2025/NĐ-CP",
			"impact": {
				"node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
				"date_a": "2025-01-01",
				"date_b": "2026-07-01",
				"entity_profile": {"entity_type": "sme"}
			}
		}`
		req := httptest.NewRequest(http.MethodPost, "/guard/citation-audit", strings.NewReader(body))
		rec := httptest.NewRecorder()
		guard.ServeHTTP(rec, req)

		var dec CitationAuditDecision
		if err := json.Unmarshal(rec.Body.Bytes(), &dec); err != nil {
			t.Fatalf("decode decision: %v", err)
		}
		if dec.Decision != "verified" || dec.HumanReviewRequired || dec.CitedIsConsolidatedVBHN {
			t.Fatalf("expected verified decision, got %+v", dec)
		}
		if dec.ImpactAudit == nil || dec.ImpactAudit.ImpactBasis != doslaw.RegulatoryImpactBasisMappedObligations {
			t.Fatalf("expected mapped_obligations impact_audit, got %+v", dec.ImpactAudit)
		}
	})
}

func TestConcurrentWebhookAndGuardRaceSafety(t *testing.T) {
	t.Parallel()

	fixedNow := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	guard, _ := newTestGuard(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}, func() time.Time { return fixedNow }, 0, nil)

	const workers = 16
	var wg sync.WaitGroup
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		i := i
		go func() {
			defer wg.Done()
			id := fmt.Sprintf("01950000-0000-7000-8000-%012d", i+1)
			payload := []byte(fmt.Sprintf(`{"event_type":"business.risk.detected","delivery_id":"%s","occurred_at":"2026-07-01T12:00:00Z","tax_code":"0101234567"}`, id))
			signed, err := doslaw.SignWebhookPayload(testWebhookSecret, payload, doslaw.SignWebhookOptions{
				TimestampSec: fixedNow.Unix(),
				DeliveryID:   id,
			})
			if err != nil {
				t.Errorf("SignWebhookPayload %d: %v", i, err)
				return
			}
			req := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
			req.Header = signed.Headers.Clone()
			rec := httptest.NewRecorder()
			guard.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("worker %d expected 200, got %d: %s", i, rec.Code, rec.Body.String())
			}
		}()
	}
	wg.Wait()
}

func TestWebhookRetrySucceedsAfterTransientHandlerFailure(t *testing.T) {
	t.Parallel()

	fixedNow := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	attempts := 0
	guard, _ := newTestGuard(
		t,
		func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		},
		func() time.Time { return fixedNow },
		0,
		func(_ context.Context, _ *doslaw.WebhookEvent) error {
			attempts++
			if attempts == 1 {
				return errors.New("transient database failure")
			}
			return nil
		},
	)

	deliveryID := "01950000-0000-7000-8000-0000000000ff"
	payload := []byte(`{"event_type":"legal.document.amended","delivery_id":"01950000-0000-7000-8000-0000000000ff","occurred_at":"2026-07-01T12:00:00Z","doc_uri":"vn/nd/2025/70-nd-cp"}`)
	signed, err := doslaw.SignWebhookPayload(testWebhookSecret, payload, doslaw.SignWebhookOptions{
		TimestampSec: fixedNow.Unix(),
		DeliveryID:   deliveryID,
	})
	if err != nil {
		t.Fatalf("SignWebhookPayload failed: %v", err)
	}

	// First attempt fails with 500 -> delivery_id must be forgotten so retry can succeed.
	req1 := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	req1.Header = signed.Headers.Clone()
	rec1 := httptest.NewRecorder()
	guard.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 on first attempt, got %d: %s", rec1.Code, rec1.Body.String())
	}

	// Upstream retry with same delivery_id now succeeds with 200.
	req2 := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	req2.Header = signed.Headers.Clone()
	rec2 := httptest.NewRecorder()
	guard.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on retry after transient 500, got %d: %s", rec2.Code, rec2.Body.String())
	}

	// Third delivery with same delivery_id is now rejected as duplicate 409.
	req3 := httptest.NewRequest(http.MethodPost, "/webhooks/dos-law", bytes.NewReader(payload))
	req3.Header = signed.Headers.Clone()
	rec3 := httptest.NewRecorder()
	guard.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusConflict {
		t.Fatalf("expected 409 on replay after successful delivery, got %d: %s", rec3.Code, rec3.Body.String())
	}
}
