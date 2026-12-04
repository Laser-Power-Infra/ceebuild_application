#!/usr/bin/env bash
# Nightly database backup to Google Drive (user 05-12-2026: "direct mapping to the drive link").
# Runs ON THE SERVER only. Reads every secret from the environment – nothing is hard-coded or logged:
#   DATABASE_URL              – from the app's .env
#   GDRIVE_BACKUP_FOLDER_ID   – the Drive folder ID (the part after /folders/ in the link)
#   RCLONE_CONFIG_GDRIVE_*    – rclone remote "gdrive" (type drive, service_account_file=/path/key.json, scope=drive)
# Keeps the last KEEP_LOCAL dumps on the server and the last KEEP_DRIVE dumps in Drive.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${DATABASE_URL:?DATABASE_URL not set}"
: "${GDRIVE_BACKUP_FOLDER_ID:?GDRIVE_BACKUP_FOLDER_ID not set}"
KEEP_LOCAL="${KEEP_LOCAL:-7}"
KEEP_DRIVE="${KEEP_DRIVE:-30}"
mkdir -p backups
STAMP=$(date +%Y%m%d_%H%M)
FILE="backups/ceebuild_${STAMP}.dump"
pg_dump "$DATABASE_URL" -Fc -f "$FILE"
# A dump that cannot be listed is not a backup: stop before uploading or pruning anything.
pg_restore -l "$FILE" > /dev/null
rclone copy "$FILE" "gdrive:" --drive-root-folder-id "$GDRIVE_BACKUP_FOLDER_ID"
# Prune: oldest first beyond the keep counts.
ls -1t backups/ceebuild_*.dump | tail -n +$((KEEP_LOCAL + 1)) | xargs -r rm -f
rclone lsf "gdrive:" --drive-root-folder-id "$GDRIVE_BACKUP_FOLDER_ID" --include "ceebuild_*.dump" | sort -r | tail -n +$((KEEP_DRIVE + 1)) \
  | while read -r f; do rclone deletefile "gdrive:$f" --drive-root-folder-id "$GDRIVE_BACKUP_FOLDER_ID"; done
echo "$(date '+%F %T') backup ok: $FILE ($(du -h "$FILE" | cut -f1)) → Drive"
