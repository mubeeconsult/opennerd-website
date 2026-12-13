# Build:  docker build -t opennerd .
# Run:    docker run -d --name opennerd --restart unless-stopped -p 3000:3000 -v opennerd-data:/data \
#           -e ADMIN_TOKEN=<16+ random chars> -e POW_SECRET=<random> -e CANONICAL_HOST=www.opennerd.org opennerd
# The website is built INSIDE the image from src/ + site.config.json, so what you deploy always matches the source.

# ---- stage 1: build the site (Python) and fail the build if the audit finds a problem
FROM python:3.12-slim AS site
WORKDIR /build
COPY tools/requirements.txt tools/requirements.txt
RUN pip install --no-cache-dir -r tools/requirements.txt
COPY site.config.json ./
COPY src ./src
COPY tools ./tools
RUN python3 tools/seo.py && python3 tools/check.py

# ---- stage 2: the server (Node, no dependencies)
FROM node:22-alpine
RUN apk add --no-cache tini
WORKDIR /app
COPY --from=site /build/dist ./dist
COPY backend/server/server.js backend/server/guards.js backend/server/backup.js backend/server/package.json ./backend/server/
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TRUST_PROXY=1
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "backend/server/server.js"]
