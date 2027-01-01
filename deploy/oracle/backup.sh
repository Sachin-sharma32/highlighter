#!/usr/bin/env bash
set -euo pipefail

# Daily rolling local backup (keeps last 14 days of Convex SQLite + storage volume snapshots).
BACKUP_DIR="$HOME/marginalia-convex/backups"
mkdir -p "$BACKUP_DIR"
STAMP=$(date -u +%Y%m%d-%H%M%S)
ARCHIVE="$BACKUP_DIR/convex-data-$STAMP.tar.gz"

docker run --rm \
  -v marginalia-convex_convex_data:/data:ro \
  -v "$BACKUP_DIR":/backup \
  alpine:3.20 \
  tar -czf "/backup/convex-data-$STAMP.tar.gz" -C /data .

# Prune backups older than 14 days
find "$BACKUP_DIR" -name 'convex-data-*.tar.gz' -mtime +14 -delete
echo "Saved backup: $ARCHIVE"
