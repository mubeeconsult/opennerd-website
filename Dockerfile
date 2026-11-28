# Build the site first:  python3 tools/seo.py
# Then:                  docker build -t opennerd . && docker run -p 3000:3000 -v opennerd-data:/data -e ADMIN_TOKEN=change-me-to-16+-random-characters opennerd
FROM node:22-alpine
WORKDIR /app
COPY dist ./dist
COPY backend/server/server.js backend/server/package.json ./backend/server/
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TRUST_PROXY=1
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "backend/server/server.js"]
