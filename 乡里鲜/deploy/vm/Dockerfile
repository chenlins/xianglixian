FROM node:24-alpine AS linux
RUN apk add --no-cache linux-virt docker-cli docker-engine e2fsprogs iproute2 cpio kmod
RUN ls -lh /boot; du -sh /lib/* /usr/lib /usr/bin; command -v dockerd; ls -l /lib/modules/*/modules.dep
COPY vm/init /init
COPY hosts/start.sh /opt/hosts/start.sh
RUN sed -i 's/\r$//' /init /opt/hosts/start.sh && chmod 755 /init && mkdir -p /data /tmp /run /sys /proc /dev && \
  (printf '%s\n' dev proc sys run tmp; find init bin sbin etc lib usr opt data var root -path usr/local -prune -o -print) | cpio -o -H newc | gzip -1 >/guest.gz
FROM node:24-alpine AS emulator
RUN apk add --no-cache qemu-system-x86_64 qemu-img iproute2 socat
RUN command -v qemu-system-x86_64 && qemu-system-x86_64 -accel help
FROM emulator AS runner
RUN apk add --no-cache e2fsprogs
COPY --from=linux /guest.gz /boot/guest.gz
COPY vm/launch.sh vm/lan.sh /opt/
RUN sed -i 's/\r$//' /opt/*.sh
COPY --from=linux /boot/vmlinuz-virt /boot/linux
FROM runner AS routed
COPY regions/client.mjs regions/balance.mjs regions/wan.sh /opt/
RUN sed -i 's/\r$//' /opt/wan.sh
FROM runner AS local
