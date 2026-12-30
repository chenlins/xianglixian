#!/bin/sh
set -eu
# The router only forwards IP. Each tap is the sole uplink of its /24.
ip route add unreachable 10.205.0.0/16
n=11
for i in a b c; do
  ip tuntap add "tap$i" mode tap
  ip addr add "10.205.$n.1/24" dev "tap$i"
  ip link set "tap$i" up
  tc qdisc add dev "tap$i" root netem delay "$((5+(n-11)*3))ms"
  n=$((n+1))
done
exec node /opt/client.mjs
