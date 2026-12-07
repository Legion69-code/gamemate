#!/bin/bash
set -e

docker build -t gamemate:latest . || { echo "Build failed"; exit 1; }
echo "Build OK"
docker images gamemate

docker rm -f gamemate-app 2>/dev/null || true
docker run -d --name gamemate-app -p 3000:3000 -v pb_data:/app/pb_data gamemate:latest
echo "Running at http://localhost:3000"
