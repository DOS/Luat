# Hardened, zero-dependency Enterprise MCP Gateway for DOS Legal Core MCP (https://api.dos.ai/mcp/law)
# Production tip: pin the base image to an immutable SHA-256 digest from your approved internal registry.
FROM node:22-alpine

ENV NODE_ENV=production \
    HOME=/nonexistent \
    DOS_MCP_UPSTREAM_URL=https://api.dos.ai/mcp/law \
    MCP_GATEWAY_HOST=0.0.0.0 \
    MCP_GATEWAY_PORT=8080 \
    MCP_PROTOCOL_VERSION=2025-03-26 \
    OTEL_SERVICE_NAME=dos-law-mcp-gateway

WORKDIR /app

# Create a dedicated unprivileged user/group (UID/GID 10001) with no shell and no home directory
RUN addgroup -g 10001 -S mcp \
    && adduser -u 10001 -S -G mcp -H -D -s /sbin/nologin mcp

# Copy only runtime files owned by root and read-only so the non-root runtime user cannot modify code
COPY --chown=0:0 package.json /app/package.json
COPY --chown=0:0 src/ /app/src/

RUN chmod 0555 /app /app/src \
    && chmod 0444 /app/package.json /app/src/gateway.mjs /app/src/healthcheck.mjs

USER 10001:10001

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "/app/src/healthcheck.mjs"]

ENTRYPOINT ["node", "/app/src/gateway.mjs"]
