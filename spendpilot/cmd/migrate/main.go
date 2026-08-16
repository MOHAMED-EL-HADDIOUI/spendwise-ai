package main

import (
	"fmt"
	"log"
	"os"
)

func main() {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatalf("configuration error: missing required environment variable DATABASE_URL (PostgreSQL connection string)")
	}

	log.Println("SpendPilot Migration Runner")
	// Never log the full connection string: it may embed credentials.
	log.Printf("Database: configured (DATABASE_URL set, credentials redacted)")
	fmt.Println("Migrations require a running PostgreSQL instance.")
	fmt.Println("Run: psql $DATABASE_URL -f db/migrations/001_init.sql")
}
