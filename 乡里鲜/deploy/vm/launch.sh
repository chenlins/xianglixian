#!/bin/sh
set -eu
case "$MEMBER" in a) num=11;; b) num=12;; c) num=13;; *) exit 1;; esac
disk=/disk/state.qcow2
if ! [ -e "$disk" ]; then
  truncate -s 4G /tmp/empty.raw
  mkfs.ext4 -q -m 0 -L XLX_STATE -F /tmp/empty.raw
  qemu-img convert -f raw -O qcow2 /tmp/empty.raw /disk/first.qcow2
  mv /disk/first.qcow2 "$disk"
fi
tap="tap$MEMBER"
memory=1536
if [ "${1:-}" = soak ]; then memory=1024; fi
exec qemu-system-x86_64 -name "xlx-$MEMBER" -nodefaults -no-reboot -display none -serial stdio -monitor none \
 -machine q35,accel=kvm -cpu host -m "$memory" -smp 2 \
 -device virtio-serial-pci -chardev socket,id=pwr,path=/run/clean.sock,server=on,wait=off -device virtserialport,chardev=pwr,name=xlx.power \
 -kernel /boot/linux -initrd /boot/guest.gz -append 'console=ttyS0 quiet panic=1 rdinit=/init' \
 -drive "file=$disk,format=qcow2,if=virtio,cache=writeback,aio=threads" \
 -drive file=/bundle/images.tar,format=raw,if=virtio,readonly=on \
 -drive file=/disk/config.bin,format=raw,if=virtio,readonly=on \
 -netdev "tap,id=lan,ifname=$tap,script=no,downscript=no" \
 -device "virtio-net-pci,netdev=lan,mac=52:54:00:64:00:$num"
