#!/bin/sh
set -eu
# Run locally on one Linux server, with an administrator-owned configuration file.
. "${1:?configuration file required}"
case "$ID" in
  a) gateway=g1; number=11 ;;
  b) gateway=g2; number=12 ;;
  c) gateway=g3; number=13 ;;
  *) echo 'Invalid member' >&2; exit 1 ;;
esac
if [ "${XLX_REGION:-0}" = 1 ]; then
  [ "$HOST_IP" = "10.205.$number.11" ] && [ "$PREFIX" = "10.205.$number" ] || exit 1
  a=10.205.11.11 b=10.205.12.11 c=10.205.13.11
  node=xlx-region-node:7.5-dev gate=xlx-region-gateway:7.5-dev
  export XLX_REGION=1 XLX_VIP=''
else
  [ "$HOST_IP" = "$PREFIX.$number" ] || exit 1
  a=$PREFIX.11 b=$PREFIX.12 c=$PREFIX.13
  node=xlx-host-node:6.4 gate=xlx-host-gateway:6.4
  export XLX_REGION=0 XLX_VIP="$PREFIX.100"
fi
[ "${#XLX_MESH_KEY}" = 64 ] || exit 1
ip -4 addr show | grep -Fq "inet $HOST_IP/24 " || { echo 'Expected host address not configured' >&2; exit 1; }
docker image inspect "$node" "$gate" >/dev/null
export XLX_MESH_KEY
export XLX_ENGINE_ID="$(docker info --format '{{.ID}}')"
export XLX_ENGINE_VERSION="$(docker version --format '{{.Server.Version}}')"
export XLX_BOOT_ID="$(cat /proc/sys/kernel/random/boot_id)"
export XLX_HOST_IP="$HOST_IP" XLX_MESH_PUBLIC XLX_HOST_MODE=1
data="${STATE_DIR:-/data/state}"
mkdir -p "$data"
[ -n "$XLX_ENGINE_ID" ] && [ -n "$XLX_BOOT_ID" ]
if [ ! -e "$data/.member" ]; then
  [ -z "$(ls -A "$data")" ] || { echo 'Nonempty directory without node marker' >&2; exit 1; }
  echo "$ID" >"$data/.member"
fi
[ "$(cat "$data/.member")" = "$ID" ] || exit 1
chown 1000:1000 "$data"
for service in xlx-node xlx-gateway; do
  if docker inspect "$service" >/dev/null 2>&1; then
    [ "$(docker inspect --format '{{index .Config.Labels "xlx.host"}}' "$service")" = "$ID" ] || exit 1
  fi
done
for service in xlx-gateway xlx-node; do
  if docker inspect "$service" >/dev/null 2>&1; then
    docker stop -t 12 "$service" >/dev/null
    docker rm "$service" >/dev/null
  fi
done
set -- --network host --label "xlx.host=$ID" --restart unless-stopped \
 --add-host "xlxa:$a" --add-host "xlxb:$b" --add-host "xlxc:$c" \
 -e XLX_MESH_KEY -e XLX_REGION -e XLX_VIP -e XLX_HOST_MODE -e XLX_HOST_IP -e XLX_MESH_PUBLIC
docker run -d --init --name xlx-node "$@" -v "$data:/state" -e XLX_ENGINE_ID -e XLX_ENGINE_VERSION -e XLX_BOOT_ID -e "XLX_MEMBER=$ID" "$node"
if [ "$XLX_REGION" = 0 ]; then set -- "$@" --cap-add NET_ADMIN --cap-add NET_RAW; fi
docker run -d --name xlx-gateway --cap-drop ALL "$@" -e "XLX_GATEWAY=$gateway" "$gate"
