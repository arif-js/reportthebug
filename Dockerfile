# Builds and starts the reportthebug MCP server over stdio, for MCP directories such as Glama.
# Reports are read from /data; mount a folder there to use real reports.
FROM node:22-slim
WORKDIR /app
RUN npm install -g pnpm@10.28.0
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm --filter reportthebug-mcp build
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production
USER node
CMD ["node", "packages/mcp/dist/cli.js", "--dir", "/data"]
