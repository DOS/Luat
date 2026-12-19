package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	doslawguard "github.com/DOS/Luat/examples/go-gin"
	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	apiKey := strings.TrimSpace(os.Getenv("DOS_API_KEY"))
	webhookSecret := strings.TrimSpace(os.Getenv("DOS_LEGAL_WEBHOOK_SECRET"))
	baseURL := strings.TrimSpace(os.Getenv("DOS_LAW_BASE_URL"))
	if baseURL == "" {
		baseURL = doslaw.DefaultBaseURL
	}
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	if apiKey == "" || len(webhookSecret) < doslaw.MinWebhookSecretLength {
		log.Fatalf(
			"missing required environment variables: set DOS_API_KEY and DOS_LEGAL_WEBHOOK_SECRET (minimum %d characters). "+
				"Example: DOS_API_KEY=\"$DOS_API_KEY\" DOS_LEGAL_WEBHOOK_SECRET=\"$DOS_LEGAL_WEBHOOK_SECRET\" go run ./cmd/server",
			doslaw.MinWebhookSecretLength,
		)
	}

	client, err := doslaw.NewClient(
		apiKey,
		doslaw.WithBaseURL(baseURL),
		doslaw.WithTimeout(15*time.Second),
	)
	if err != nil {
		log.Fatalf("failed to initialize DOS Legal SDK client: %v", err)
	}

	guard, err := doslawguard.NewLegalGuardHandler(doslawguard.LegalGuardConfig{
		Client:        client,
		WebhookSecret: webhookSecret,
		OnWebhook: func(_ context.Context, event *doslaw.WebhookEvent) error {
			log.Printf(
				"verified DOS Legal Watch event: type=%s delivery_id=%s doc_uri=%s tax_code=%s",
				event.EventType,
				event.DeliveryID,
				event.DocURI,
				event.TaxCode,
			)
			return nil
		},
	})
	if err != nil {
		log.Fatalf("failed to initialize LegalGuardHandler: %v", err)
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           guard,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("DOS Legal Enterprise Guard listening on http://127.0.0.1:%s (upstream=%s)", port, baseURL)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("shutting down gracefully...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("graceful shutdown error: %v", err)
	}
}
