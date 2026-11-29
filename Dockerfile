FROM node:22-alpine
WORKDIR /app
COPY server ./server
COPY public ./public
ENV PORT=8090 DATA_DIR=/data PUBLIC_DIR=/app/public
VOLUME ["/data"]
EXPOSE 8090
CMD ["node", "server/server.js"]
