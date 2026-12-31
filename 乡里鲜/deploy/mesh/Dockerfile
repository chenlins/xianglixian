FROM gcr.io/etcd-development/etcd:v3.6.5 AS consensus
FROM caddy:2-alpine AS caddy
FROM node:24-alpine AS gateway
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY src/mesh-gateway.mjs /app/mesh-gateway.mjs
CMD ["node","/app/mesh-gateway.mjs"]
COPY deploy/mesh/Caddyfile /etc/caddy/Caddyfile
FROM gateway AS host-gateway
RUN apk add --no-cache iproute2 && sed -i 's/^:8100 /:29186 /;s/^:8101 /:29187 /;s/^:8102 /:29188 /;s/^:8103 /:29189 /;s/^:8104 /:29190 /' /etc/caddy/Caddyfile
FROM gateway AS region-gateway
# The regional launcher generates fixed routes for all four business ports.
COPY src/region-gateway.mjs /app/region-gateway.mjs
CMD ["node","/app/region-gateway.mjs"]
FROM node:24-alpine AS node
COPY --from=consensus /usr/local/bin/etcd /usr/local/bin/etcd
WORKDIR /app
RUN mkdir /state && chown node:node /state
COPY package.json ./
COPY src/ ./src/
USER node
ENV NODE_ENV=production XLX_MESH_NODE=1
CMD ["node","src/mesh-node.mjs"]
