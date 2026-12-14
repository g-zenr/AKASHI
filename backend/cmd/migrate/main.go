package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"akashi/backend/internal/config"
)

// Usage: migrate [up|down|status]  (default up)
// Env: MIGRATION_DATABASE_URL (akashi_owner), MIGRATIONS_DIR (optional).
func main() {
	config.LoadDotEnv()
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "migrate failed:", err)
		os.Exit(1)
	}
}

func run() error {
	dsn := os.Getenv("MIGRATION_DATABASE_URL")
	if dsn == "" {
		dsn = os.Getenv("DATABASE_URL")
	}
	if dsn == "" {
		return fmt.Errorf("MIGRATION_DATABASE_URL is required")
	}
	dir := os.Getenv("MIGRATIONS_DIR")
	if dir == "" {
		dir = findMigrationsDir()
	}
	if dir == "" {
		return fmt.Errorf("database/migrations directory not found (set MIGRATIONS_DIR)")
	}
	cmd := "up"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	goose.SetBaseFS(nil)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	_ = context.Background()
	switch cmd {
	case "up":
		return goose.Up(db, dir)
	case "down":
		return goose.Down(db, dir)
	case "status":
		return goose.Status(db, dir)
	case "version":
		v, err := goose.GetDBVersion(db)
		if err == nil {
			fmt.Println(v)
		}
		return err
	default:
		return fmt.Errorf("unknown command %q (up|down|status|version)", cmd)
	}
}

func findMigrationsDir() string {
	// Search working directory and ancestors for database/migrations.
	dir, err := os.Getwd()
	if err != nil {
		return ""
	}
	for i := 0; i < 6; i++ {
		candidate := filepath.Join(dir, "database", "migrations")
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return candidate
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return ""
}
