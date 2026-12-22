#!/bin/zsh
# Builds the app and serves it for acceptance on another computer or phone.
#
#   scripts/start-acceptance.sh           with a public Cloudflare Quick Tunnel
#   scripts/start-acceptance.sh --local   on this Mac only
set -eu

project_root="$(cd "$(dirname "$0")/.." && pwd)"
tunnel_dir="$project_root/.tunnel"
port="${PORT:-4178}"
use_tunnel=1

case "${1:-}" in
  '') ;;
  --local) use_tunnel=0 ;;
  *)
    print -u2 "Unknown option: $1"
    exit 2
    ;;
esac

if (( use_tunnel )) && [[ ! -x "$tunnel_dir/cloudflared" ]]; then
  print -u2 "Missing $tunnel_dir/cloudflared. Copy it there, or use --local."
  exit 1
fi

if /usr/sbin/lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  print -u2 "Port $port is already in use. Stop that process, or set PORT."
  exit 1
fi

cd "$project_root"
npm run build

server_pid=''
tunnel_pid=''
awake_pid=''
cleanup() {
  # Only the processes started below.
  [[ -z "$awake_pid" ]] || kill "$awake_pid" 2>/dev/null || true
  [[ -z "$tunnel_pid" ]] || kill "$tunnel_pid" 2>/dev/null || true
  [[ -z "$server_pid" ]] || kill "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PORT="$port" DEMO_PLAYERS=1 TRUST_TUNNEL="$use_tunnel" node server/index.mjs &
server_pid=$!

for _ in {1..40}; do
  curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break
  kill -0 "$server_pid" 2>/dev/null || exit 1
  sleep 0.25
done

if (( ! use_tunnel )); then
  print "本机地址：http://127.0.0.1:$port 。按 Ctrl+C 停止。"
  wait "$server_pid"
  exit 0
fi

# An empty config keeps any named tunnel on this Mac out of the way.
print '{}' > "$tunnel_dir/empty.yml"
"$tunnel_dir/cloudflared" tunnel --config "$tunnel_dir/empty.yml" \
  --no-autoupdate --url "http://127.0.0.1:$port" --protocol http2 &
tunnel_pid=$!
/usr/bin/caffeinate -i -w "$tunnel_pid" &
awake_pid=$!
print '用另一台设备打开下面以 trycloudflare.com 结尾的网址。'
print '保持这个窗口和这台 Mac 运行。按 Ctrl+C 会停止服务并清空所有房间。'
wait "$tunnel_pid"
