#!/usr/bin/env bash
# Measures how long a phone on the Dreamshift network is cut off when it changes networks (Wi-Fi to mobile data and
# back), for each way the app can react: none (the node is not told), inject (the app tells the running node,
# meshclient.Node.NetworkChanged) and restart (stop and start the node, what the apps did before).
#
# Everything runs in network namespaces of its own: "hs" (Headscale, the relay, the Dreamshift server's node), "rt" (the
# internet with a carrier NAT) and "ph" (the phone). A network switch is what the server sees of one: the phone's
# public address changes (10.77.0.11 "Wi-Fi" <-> 10.77.0.12 "mobile data"), the old one goes dead without a word, and
# for a moment nothing gets through. The phone's own interface stays as it is, so the node notices nothing by itself,
# as inside an app's sandbox (Android: no network events at all).
#
#   sudo scripts/mesh-netswitch.sh [modes…]      default: none inject restart
#   HEADSCALE_BIN=/usr/local/bin/headscale  NETSWITCH_BIN=<built ./mesh/internal/netswitch>  GAP=1  WATCH=45
#   MAX_CUT=<seconds>: exit 1 when a switch of mode "inject" cut the phone off longer than that (CI).
#   KEEP=<folder>: keep the raw probe lines there.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root (network namespaces)" >&2; exit 1; }
HS=${HEADSCALE_BIN:-/usr/local/bin/headscale}
BIN=${NETSWITCH_BIN:?build it: (cd mesh && go build -o /tmp/netswitch ./internal/netswitch)}
GAP=${GAP:-1}
WATCH=${WATCH:-45}
MODES=("$@")
[ $# -gt 0 ] || MODES=(none inject restart)
P=tdns$$
W=$(mktemp -d); chmod 755 "$W"
PIDS=()
cleanup() {
  for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  for n in hs rt ph; do ip netns del "$P-$n" 2>/dev/null || true; done
  [ -n "${KEEP:-}" ] && { mkdir -p "$KEEP"; cp "$W"/*.jsonl "$W"/*.err "$KEEP"/ 2>/dev/null || true; }
  rm -rf "$W"
}
trap cleanup EXIT
nsx() { local n=$1; shift; ip netns exec "$P-$n" "$@"; }

for n in hs rt ph; do ip netns add "$P-$n"; nsx $n ip link set lo up; done
ip link add hs0 netns "$P-hs" type veth peer name rt0 netns "$P-rt"
ip link add wlan0 netns "$P-ph" type veth peer name rt1 netns "$P-rt"
nsx hs ip addr add 10.77.0.1/24 dev hs0; nsx hs ip link set hs0 up; nsx hs ip route add default via 10.77.0.254
nsx rt ip addr add 10.77.0.254/24 dev rt0; nsx rt ip addr add 10.77.0.11/24 dev rt0; nsx rt ip addr add 10.77.0.12/24 dev rt0
nsx rt ip addr add 10.77.1.254/24 dev rt1; nsx rt ip link set rt0 up; nsx rt ip link set rt1 up
nsx rt sysctl -qw net.ipv4.ip_forward=1
nsx ph ip addr add 10.77.1.2/24 dev wlan0; nsx ph ip link set wlan0 up; nsx ph ip route add default via 10.77.1.254

# The carrier NAT: stateless, so a switch really ends the old address (no connection tracking keeps it alive).
nat() { # nat <public address> | nat off
  local pub=$1
  nsx rt nft -f - <<NFT
table ip sw
delete table ip sw
table ip sw {
  chain pre { type filter hook prerouting priority raw; policy accept;
    notrack
    $( [ "$pub" = off ] && echo 'iifname "rt1" drop' )
    $( [ "$pub" = off ] || echo "iifname \"rt0\" ip daddr $pub ip daddr set 10.77.1.2" )
  }
  chain out { type filter hook output priority raw; policy accept; notrack; }
  chain in { type filter hook input priority 0; policy accept;
    iifname "rt0" ip daddr { 10.77.0.11, 10.77.0.12 } drop
  }
  chain post { type filter hook postrouting priority 100; policy accept;
    $( [ "$pub" = off ] || echo "oifname \"rt0\" ip saddr 10.77.1.2 ip saddr set $pub" )
  }
}
NFT
}
nat 10.77.0.11

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=10.77.0.1 \
  -addext subjectAltName=IP:10.77.0.1 -keyout "$W/tls.key" -out "$W/tls.crt" 2>/dev/null
export SSL_CERT_FILE=$W/tls.crt

mkdir -p "$W/hs"
cat > "$W/hs/derp.yaml" <<YAML
regions:
  900:
    regionid: 900
    regioncode: t
    regionname: T
    nodes:
      - name: 900a
        regionid: 900
        hostname: 10.77.0.1
        ipv4: 10.77.0.1
        stunport: -1
        derpport: 8443
        insecurefortests: true
YAML
# The rule every server has (scripts/server/mesh.sh writes it): devices start from their saved network map.
cp "$(cd "$(dirname "$0")/.." && pwd)/deploy/headscale-policy.hujson" "$W/hs/policy.hujson"
cat > "$W/hs/config.yaml" <<YAML
server_url: https://10.77.0.1
listen_addr: 10.77.0.1:443
metrics_listen_addr: 127.0.0.1:9090
grpc_listen_addr: 127.0.0.1:50443
tls_cert_path: $W/tls.crt
tls_key_path: $W/tls.key
noise:
  private_key_path: $W/hs/noise.key
prefixes:
  v4: 100.88.0.0/16  # private-scan: allow the network's own address range, not a host
  v6: fd7a:115c:a1e0:7a5d::/64
derp:
  server:
    enabled: false
  urls: []
  paths: [$W/hs/derp.yaml]
  auto_update_enabled: false
disable_check_updates: true
database:
  type: sqlite
  sqlite:
    path: $W/hs/db.sqlite
policy:
  mode: file
  path: $W/hs/policy.hujson
dns:
  magic_dns: true
  base_domain: mesh.internal
  override_local_dns: false
  nameservers:
    global: []
unix_socket: $W/hs/hs.sock
unix_socket_permission: "0770"
log:
  level: warn
YAML
hsc() { nsx hs "$HS" -c "$W/hs/config.yaml" -o json --force "$@"; }
nsx hs "$HS" -c "$W/hs/config.yaml" serve >"$W/hs/log" 2>&1 & PIDS+=($!)
for _ in $(seq 60); do hsc users list >/dev/null 2>&1 && break; sleep 0.25; done
uid() { hsc users create "$1" | python3 -c 'import json,sys;print(json.load(sys.stdin)["id"])'; }
key() { hsc preauthkeys create --user "$1" --expiration 1h --reusable "${@:2}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["key"])'; }
key "$(uid taskdesk)" --tags tag:taskdesk >"$W/server.key"
key "$(uid alice@taskdesk.invalid)" >"$W/phone.key"

mkdir -p "$W/srv"
nsx hs "$BIN" server -control https://10.77.0.1 -keyfile "$W/server.key" -cert "$W/tls.crt" -key "$W/tls.key" -listen 10.77.0.1 -dir "$W/srv" >"$W/srv.out" 2>&1 & PIDS+=($!)
for _ in $(seq 240); do grep -q ready "$W/srv.out" 2>/dev/null && break; sleep 0.25; done
grep -q ready "$W/srv.out" || { echo "server node did not come up"; cat "$W/srv.out" "$W/hs/log"; exit 1; }

switch() { # switch <to public address>: the moment the phone leaves one network for the other
  echo "mark $1" >&7
  nat off; sleep "$GAP"; nat "$1"
}

i=0
for mode in "${MODES[@]}"; do
  i=$((i+1)); run=$i-$mode
  nat 10.77.0.11
  mkdir -p "$W/ph-$run"; mkfifo "$W/ph-$run/in"
  nsx ph "$BIN" client -control https://10.77.0.1 -keyfile "$W/phone.key" -dir "$W/ph-$run" <"$W/ph-$run/in" >"$W/$run.jsonl" 2>"$W/$run.err" & PIDS+=($!)
  exec 7>"$W/ph-$run/in"
  # Settle: wait for 20 good probes in a row (the first path is made).
  for _ in $(seq 300); do
    python3 - "$W/$run.jsonl" <<'PY' && break
import json,sys
p=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]
p=[x for x in p if x["kind"]=="probe"]
sys.exit(0 if len(p)>=20 and all(x.get("ok") for x in p[-20:]) else 1)
PY
    sleep 0.5
  done
  sleep 5
  for to in 10.77.0.12 10.77.0.11; do
    switch $to
    case $mode in inject) echo "inject wlan0" >&7 ;; restart) echo restart >&7 ;; esac
    sleep "$WATCH"
  done
  echo quit >&7; exec 7>&-
  sleep 1
done

RUNS=(); i=0; for m in "${MODES[@]}"; do i=$((i+1)); RUNS+=("$i-$m"); done
python3 - "$W" "${RUNS[@]}" <<'PY'
import json,sys
w=sys.argv[1]
import os
maxcut=float(os.environ.get("MAX_CUT") or 0)
bad=[]
print(f"{'mode':8} {'switch':12} {'cut off (s)':>11} {'failed':>6} {'slowest ok (ms)':>15}")
for mode in sys.argv[2:]:
    ev=[json.loads(l) for l in open(f"{w}/{mode}.jsonl") if l.strip()]
    mode=mode.split("-",1)[1]
    marks=[i for i,e in enumerate(ev) if e["kind"]=="mark"]
    for k,i in enumerate(marks):
        end=marks[k+1] if k+1<len(marks) else len(ev)
        t0=ev[i]["t"]
        probes=[e for e in ev[i:end] if e["kind"]=="probe"]
        fails=[e for e in probes if not e.get("ok")]
        # Back = the first good probe after which the next 10 are good too.
        back=None
        for j,e in enumerate(probes):
            if e.get("ok") and all(x.get("ok") for x in probes[j:j+10]):
                back=e["t"]-e.get("ms",0)/1000-t0; break
        cut="never" if back is None else f"{max(back,0):.1f}"
        if maxcut and mode=="inject" and (back is None or back>maxcut): bad.append(f"{mode} {cut}s")
        slow=max([e.get("ms",0) for e in probes if e.get("ok")] or [0])
        label="wifi->cell" if k%2==0 else "cell->wifi"
        print(f"{mode:8} {label:12} {cut:>11} {len(fails):>6} {slow:>15}")
        errs={}
        for e in fails: errs[e.get("error","")[:70]]=errs.get(e.get("error","")[:70],0)+1
        for m,c in sorted(errs.items(),key=lambda x:-x[1])[:3]: print(f"{'':22} {c}x {m}")
if bad: sys.exit("cut off too long (MAX_CUT %.0fs): %s" % (maxcut, ", ".join(bad)))
PY
