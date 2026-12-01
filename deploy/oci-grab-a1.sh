#!/usr/bin/env bash
# Keeps asking Oracle for a free Ampere A1 VM ("Out of capacity" retry loop) and stops once one is created.
# Runs on any Linux box with the OCI CLI configured, e.g. your temporary E2.1.Micro server, so your laptop can be off.
#
#   nohup bash oci-grab-a1.sh > ~/grab.log 2>&1 &      # start in the background (survives logging out)
#   tail -f ~/grab.log                                 # watch it (Ctrl+C stops watching, not the script)
#
# Settings (environment variables, all optional):
#   SIZES="4:24 2:12 1:6"   OCPU:GB sizes to try, biggest first
#   INTERVAL=60             seconds between rounds (each round tries every availability domain)
#   NAME=truthradar-a1      instance name
#   SSH_KEYS=~/.ssh/authorized_keys   public key(s) for the new VM (default: the keys that open THIS server)
#   NOTIFY_URL=             optional: a URL to POST a message to on success, e.g. https://ntfy.sh/<your-secret-topic>
set -uo pipefail

SIZES="${SIZES:-4:24 2:12 1:6}"
INTERVAL="${INTERVAL:-60}"
NAME="${NAME:-truthradar-a1}"
SSH_KEYS="${SSH_KEYS:-$HOME/.ssh/authorized_keys}"
NOTIFY_URL="${NOTIFY_URL:-}"
SHAPE="VM.Standard.A1.Flex"
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True
PATH="$HOME/bin:$PATH" # where Oracle's installer puts the CLI

say() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
die() { say "ERROR: $*"; exit 1; }
# run the OCI CLI; output (stdout+stderr) in $OUT, success as the exit code
oci_run() { OUT=$(oci "$@" 2>&1); }

command -v oci >/dev/null || die "OCI CLI not found. See DEPLOY.md, 'Getting an A1 machine'."
command -v jq >/dev/null || die "jq not found: sudo apt-get install -y jq"
[ -s "$SSH_KEYS" ] || die "No SSH public key at $SSH_KEYS"
CFG="$HOME/.oci/config"
[ -f "$CFG" ] || die "No $CFG. Run: oci setup config"
COMPARTMENT="${COMPARTMENT:-$(sed -n 's/^[[:space:]]*tenancy[[:space:]]*=[[:space:]]*//p' "$CFG" | head -1)}"
[ -n "$COMPARTMENT" ] || die "Couldn't read tenancy= from $CFG"

say "Checking your account..."
oci_run iam availability-domain list --compartment-id "$COMPARTMENT" || die "OCI CLI can't reach your account: $OUT"
mapfile -t ADS < <(jq -r '.data[].name' <<<"$OUT")
say "Availability domains: ${ADS[*]}"

oci_run compute instance list --compartment-id "$COMPARTMENT" --display-name "$NAME"
if [ -n "$OUT" ] && jq -e '[.data[]? | select(."lifecycle-state" != "TERMINATED" and ."lifecycle-state" != "TERMINATING")] | length > 0' <<<"$OUT" >/dev/null 2>&1; then
  say "An instance named '$NAME' already exists. Nothing to do."; exit 0
fi

if [ -z "${SUBNET:-}" ]; then
  oci_run network subnet list --compartment-id "$COMPARTMENT" --all || die "Couldn't list subnets: $OUT"
  SUBNET=$(jq -r '[.data[] | select(."prohibit-public-ip-on-vnic" == false and ."lifecycle-state" == "AVAILABLE")][0].id // empty' <<<"$OUT")
  [ -n "$SUBNET" ] || die "No public subnet found."
  say "Using public subnet: $(jq -r --arg s "$SUBNET" '.data[] | select(.id == $s) | ."display-name"' <<<"$OUT")"
fi

oci_run compute image list --compartment-id "$COMPARTMENT" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" \
  --shape "$SHAPE" --sort-by TIMECREATED --sort-order DESC --limit 20 || die "Couldn't list images: $OUT"
IMAGE=$(jq -r '[.data[] | select(."display-name" | test("Minimal") | not)][0].id // empty' <<<"$OUT")
[ -n "$IMAGE" ] || die "No Ubuntu 24.04 image found for $SHAPE."
say "Using image: $(jq -r --arg i "$IMAGE" '.data[] | select(.id == $i) | ."display-name"' <<<"$OUT")"

say "Starting. It stops by itself when a machine is created."
round=0
while true; do
  round=$((round + 1))
  for size in $SIZES; do
    ocpus=${size%%:*}; mem=${size##*:}
    for ad in "${ADS[@]}"; do
      if oci_run compute instance launch --availability-domain "$ad" --compartment-id "$COMPARTMENT" \
        --shape "$SHAPE" --shape-config "{\"ocpus\": $ocpus, \"memoryInGBs\": $mem}" \
        --image-id "$IMAGE" --subnet-id "$SUBNET" --assign-public-ip true \
        --display-name "$NAME" --ssh-authorized-keys-file "$SSH_KEYS" --boot-volume-size-in-gbs 50; then
        id=$(jq -r '.data.id' <<<"$OUT")
        say "GOT IT: $ocpus OCPU / $mem GB in $ad. Waiting for it to start..."
        state=""
        while [ "$state" != "RUNNING" ]; do
          sleep 10
          oci_run compute instance get --instance-id "$id" && state=$(jq -r '.data."lifecycle-state"' <<<"$OUT")
          say "State: ${state:-unknown}"
        done
        oci_run compute instance list-vnics --instance-id "$id"
        ip=$(jq -r '.data[0]."public-ip" // "unknown"' <<<"$OUT")
        say "Your A1 machine is running. Public IP: $ip"
        say "Next: DEPLOY.md, 'Moving from the Micro to the A1 machine'."
        echo "$ip" > "$HOME/a1-ip.txt"
        [ -n "$NOTIFY_URL" ] && curl -fsS -d "TruthRadar: free A1 machine created ($ocpus OCPU / $mem GB). IP: $ip" "$NOTIFY_URL" >/dev/null
        exit 0
      fi
      if grep -qiE 'out of (host )?capacity' <<<"$OUT"; then
        say "Round $round: $ocpus OCPU / $mem GB in $ad - out of capacity"
      elif grep -qiE 'TooManyRequests|"status": 429' <<<"$OUT"; then
        say "Oracle says we're asking too often; backing off 3 minutes."; sleep 180
      elif grep -qiE 'LimitExceeded|QuotaExceeded' <<<"$OUT"; then
        say "Limit exceeded for $ocpus OCPU / $mem GB (part of the free A1 allowance may be in use); trying smaller sizes."
      elif grep -qiE 'InternalError|"status": 5[0-9][0-9]|timed out|Connection' <<<"$OUT"; then
        say "Temporary Oracle/network error; retrying."
      else
        say "Unexpected error from Oracle; stopping so you can check it:"; echo "$OUT"; exit 1
      fi
      sleep 3
    done
  done
  sleep "$INTERVAL"
done
