#!/bin/sh
set -eu
ip link add xlxlan type bridge
ip link set xlxlan up
ip addr add 10.203.65.1/24 dev xlxlan
for i in a b c; do
  ip tuntap add "tap$i" mode tap
  ip link set "tap$i" master xlxlan
  ip link set "tap$i" up
done
# Test client port forwarding. The VIP is reached through ordinary ARP on this virtual LAN.
for n in 0 1 2 3 4; do
  socat "TCP4-LISTEN:$((29186+n)),reuseaddr,fork" "TCP4:10.203.65.100:$((29186+n)),connect-timeout=2" &
done
for n in 0 1 2; do
  socat "TCP4-LISTEN:$((29191+n)),reuseaddr,fork" "TCP4:10.203.65.$((11+n)):8104,connect-timeout=2" &
done
touch /run/ready
wait
