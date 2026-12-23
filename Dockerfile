FROM node:22-alpine

# Must match "name" in server.json: the MCP Registry uses it to verify the image.
LABEL io.modelcontextprotocol.server.name="io.github.scalingwolf/postgres-aimirror-mcp"
LABEL org.opencontainers.image.source="https://github.com/scalingwolf/postgres-aimirror-mcp"
LABEL org.opencontainers.image.licenses="ISC"

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY LICENSE ./
COPY src/ ./src/

ENV PORT=3000
EXPOSE 3000
USER node

HEALTHCHECK --interval=30s --timeout=3s \
  CMD wget --no-verbose --tries=1 --spider "http://localhost:${PORT}/health" || exit 1

# HTTP by default. Add --stdio to let an MCP client start the container itself.
ENTRYPOINT ["node", "src/server.js"]
