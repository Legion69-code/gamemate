# GameMate Production Multi-Stage Container
# Packages Node.js Express Server + PocketBase into an ultra-fast, lightweight Alpine image

FROM node:20-alpine AS base

# Install curl, unzip, and ca-certificates for PocketBase download
RUN apk add --no-cache curl unzip ca-certificates libc6-compat

WORKDIR /app

# Download PocketBase binary (Linux AMD64)
ARG PB_VERSION=0.21.3
RUN curl -L https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip -o pb.zip \
    && unzip pb.zip -d /app/backend \
    && rm pb.zip \
    && chmod +x /app/backend/pocketbase

# Install Node dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application files
COPY public ./public
COPY server.js ./server.js

# Create persistent storage directory for SQLite data
RUN mkdir -p /app/pb_data

# Create container entrypoint script
RUN echo '#!/bin/sh' > /app/start.sh \
    && echo 'echo "Starting PocketBase backend on port 8090..."' >> /app/start.sh \
    && echo '/app/backend/pocketbase serve --http=127.0.0.1:8090 --dir=/app/pb_data &' >> /app/start.sh \
    && echo 'sleep 2' >> /app/start.sh \
    && echo 'echo "Starting GameMate Node.js server on port 3000..."' >> /app/start.sh \
    && echo 'exec node /app/server.js' >> /app/start.sh \
    && chmod +x /app/start.sh

# Environment variables
ENV PORT=3000
ENV NODE_ENV=production
ENV POCKETBASE_URL=http://127.0.0.1:8090

# Expose HTTP port
EXPOSE 3000

# Volume mount point for persistent database and file uploads
VOLUME ["/app/pb_data"]

# Built-in container health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:3000/health || exit 1

# Start services
CMD ["/app/start.sh"]
