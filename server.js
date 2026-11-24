/**
 * GameMate Production Node.js Server
 * - High-throughput Express HTTP server capable of 1,000+ concurrent users
 * - Gzip/Brotli compression for fast media & asset delivery
 * - Built-in reverse proxy routing `/api` and `/_` to PocketBase
 * - Full Server-Sent Events (SSE) and WebSocket passthrough
 * - Aggressive HTTP caching for static assets
 */

const express = require('express');
const compression = require('compression');
const cors = require('cors');
const path = require('path');
const { createProxyMiddleware } = require('http-proxy-middleware');

const app = express();
const PORT = process.env.PORT || 3000;
const PB_TARGET = process.env.POCKETBASE_URL || 'http://127.0.0.1:8090';

// 1. Enable CORS for cross-origin flexibility
app.use(cors());

// 2. High-performance Gzip Compression
app.use(compression({
    level: 6,
    threshold: 1024, // only compress responses > 1KB
    filter: (req, res) => {
        // Do not compress Server-Sent Events or already compressed media
        if (req.headers.accept && req.headers.accept.includes('text/event-stream')) {
            return false;
        }
        return compression.filter(req, res);
    }
}));

// 3. Health check endpoint for container orchestration & uptime monitors
app.get('/health', (req, res) => {
    res.status(200).json({
        status: 'UP',
        service: 'GameMate Web Server',
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString()
    });
});

// 4. Reverse Proxy for PocketBase APIs and Admin UI
// Forward /api/* and /_/* directly to PocketBase instance
const pocketbaseProxy = createProxyMiddleware({
    target: PB_TARGET,
    changeOrigin: true,
    ws: true, // Support WebSockets and SSE streaming
    pathFilter: ['/api/**', '/_/**'],
    on: {
        proxyReq: (proxyReq, req, res) => {
            // Forward real client IP
            const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
            if (clientIp) {
                proxyReq.setHeader('x-real-ip', clientIp);
            }
        },
        error: (err, req, res) => {
            console.error('[ReverseProxy Error]', err.message);
            if (!res.headersSent) {
                res.status(502).json({
                    error: 'PocketBase backend is temporarily unavailable or starting up.',
                    details: err.message
                });
            }
        }
    }
});

app.use(pocketbaseProxy);

// 5. Serve Static Assets with Optimized Cache Headers
const staticDir = path.join(__dirname, 'public');

app.use(express.static(staticDir, {
    maxAge: '1d', // 1 day default cache for static assets
    setHeaders: (res, filePath) => {
        // Disable cache for index.html so users always get latest client logic
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else if (filePath.match(/\.(css|js|woff2|woff|ttf|png|jpg|jpeg|svg|webp|ico)$/)) {
            // Static immutable assets can be cached aggressively
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
        } else if (filePath.match(/\.(mp4|webm|ogg)$/)) {
            // Media files
            res.setHeader('Cache-Control', 'public, max-age=2592000');
            res.setHeader('Accept-Ranges', 'bytes');
        }
    }
}));

// 6. SPA fallback: Route all other requests to index.html
app.get('*', (req, res) => {
    res.sendFile(path.join(staticDir, 'index.html'));
});

// 7. Start listening
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`=======================================================`);
    console.log(`🚀 GameMate Production Server running at:`);
    console.log(`   - Local:    http://localhost:${PORT}`);
    console.log(`   - Network:  http://0.0.0.0:${PORT}`);
    console.log(`   - Backend:  PocketBase proxying to ${PB_TARGET}`);
    console.log(`=======================================================`);
});

// 8. Graceful Shutdown Handlers
process.on('SIGTERM', () => {
    console.log('[GameMate Server] SIGTERM signal received. Closing HTTP server...');
    server.close(() => {
        console.log('[GameMate Server] HTTP server closed cleanly.');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('[GameMate Server] SIGINT signal received. Closing HTTP server...');
    server.close(() => {
        console.log('[GameMate Server] HTTP server closed cleanly.');
        process.exit(0);
    });
});
