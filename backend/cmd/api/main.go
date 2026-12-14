package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"akashi/backend/internal/api"
	"akashi/backend/internal/auth"
	"akashi/backend/internal/config"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/storage"
	"akashi/backend/internal/store"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "startup failed:", err)
		os.Exit(1)
	}
}

func run() error {
	config.LoadDotEnv()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log := logging.New(os.Stdout, cfg.LogLevel)
	log.Info("starting", "env", cfg.Env, "addr", cfg.HTTPAddr)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	verifier := auth.NewVerifier(cfg.AuthIssuer, cfg.AuthAudience, cfg.AuthJWKSURL)
	// Fail fast when the JWKS endpoint is unreachable or misconfigured.
	jwksCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	if err := verifier.Load(jwksCtx); err != nil {
		cancel()
		return fmt.Errorf("load JWKS: %w", err)
	}
	cancel()

	pool, err := store.NewPool(ctx, cfg.DatabaseURL, 10)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()

	if cfg.StorageConfigured() {
		blobClient := storage.New(cfg.StorageEndpoint, cfg.StorageBucket, cfg.StorageAccessKey, cfg.StorageSecretKey, cfg.StorageRegion)
		go store.RunOutboxWorker(ctx, pool, blobClient.DeleteObject, 5*time.Second)
	}

	srv := api.NewServer(cfg, pool, verifier, log)
	httpServer := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
			return
		}
		errCh <- nil
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		log.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("shutdown: %w", err)
		}
		return <-errCh
	}
}
