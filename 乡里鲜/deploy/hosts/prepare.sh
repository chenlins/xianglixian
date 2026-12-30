#!/bin/sh
# Run once on a trusted provisioner. Keep the output outside the deployment archive.
set -eu
umask 077
octet="${1:-65}"
case "$octet" in ''|*[!0-9]*|0*) echo 'Choose a subnet number 1..254' >&2; exit 1;; esac
[ "$octet" -ge 1 ] && [ "$octet" -le 254 ] || exit 1
dir="${2:-./private-hosts}"
mkdir "$dir"
key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
[ "${#key}" -eq 64 ] || exit 1
i=11
for id in a b c; do
  printf 'ID=%s\nPREFIX=10.203.%s\nHOST_IP=10.203.%s.%s\nXLX_MESH_KEY=%s\nXLX_MESH_PUBLIC=29186\nSTATE_DIR=/var/lib/xianglixian/%s\n' "$id" "$octet" "$octet" "$i" "$key" "$id" >"$dir/$id.env"
  echo "$id  10.203.$octet.$i  $dir/$id.env"
  i=$((i+1))
done
echo "VIP  10.203.$octet.100"
