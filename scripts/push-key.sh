#!/usr/bin/env bash
# Turns on push notifications for the iPhone and iPad app on a server (server/push.ts). Asks for the APNs auth key
# from developer.apple.com (Certificates, Identifiers & Profiles › Keys › "+" › Apple Push Notifications service):
# its Key ID, your Team ID and the text of the AuthKey_<id>.p8 file (paste it). Writes them to /etc/taskdesk/env
# (the key as TASKDESK_SECRET_APNS_KEY, base64) and restarts Dreamshift. Run as root: sudo ./scripts/push-key.sh
set -euo pipefail
ENV_FILE="${TASKDESK_ENV_FILE:-/etc/taskdesk/env}"
[ "$(id -u)" = 0 ] || { echo "Run it as root: sudo $0" >&2; exit 2; }
read -rp "Key ID (10 characters): " KEY_ID
read -rp "Team ID (10 characters): " TEAM_ID
[[ "$KEY_ID" =~ ^[A-Z0-9]{10}$ && "$TEAM_ID" =~ ^[A-Z0-9]{10}$ ]] || { echo "Key ID and Team ID are 10 letters or digits." >&2; exit 1; }
echo "Paste all lines of the .p8 file (the BEGIN line to the END line):"
PEM=""
while IFS= read -r line; do
  line="${line%$'\r'}"
  PEM+="$line"$'\n'
  [[ "$line" == -----END* ]] && break
done
printf '%s' "$PEM" | openssl pkey -noout 2>/dev/null || { echo "That is not a valid private key." >&2; exit 1; }
B64="$(printf '%s' "$PEM" | base64 -w0)"
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
sed -i '/^TASKDESK_SECRET_APNS_KEY=/d;/^TASKDESK_APNS_KEY_ID=/d;/^TASKDESK_APNS_TEAM_ID=/d' "$ENV_FILE"
printf 'TASKDESK_SECRET_APNS_KEY=%s\nTASKDESK_APNS_KEY_ID=%s\nTASKDESK_APNS_TEAM_ID=%s\n' "$B64" "$KEY_ID" "$TEAM_ID" >> "$ENV_FILE"
systemctl restart taskdesk
echo "Done. In the app: Settings › Notifications › Send a test notification."
