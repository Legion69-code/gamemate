/**
 * GameMate Automated Smoke & DevOps Verification Test Suite
 * Executed by `npm test`, Jenkins CI/CD Pipeline, and GitHub Actions.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3099;

function checkRequiredFiles() {
    const required = [
        'server.js',
        'package.json',
        'Dockerfile',
        '.dockerignore',
        'docker-compose.yml',
        'Jenkinsfile',
        'k8s/deployment.yaml',
        '.github/workflows/ci-cd.yml',
        'scripts/build-docker.sh',
        'docs/DEPLOYMENT.md',
        'README.md',
        'public/index.html',
        'public/css/styles.css',
        'public/js/app.js',
        'public/images/valorant-competitive.jpeg',
        'public/images/valorant-casual.jpg',
        'public/images/league-of-legends.jpg'
    ];

    for (const relPath of required) {
        const fullPath = path.join(ROOT, relPath);
        assert.ok(fs.existsSync(fullPath), `Missing required file: ${relPath}`);
        const stat = fs.statSync(fullPath);
        assert.ok(stat.size > 0, `File is empty: ${relPath}`);
    }
    console.log(`[PASS] All ${required.length} required project & DevOps files exist and are non-empty.`);
}

function httpGet(urlPath) {
    return new Promise((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${TEST_PORT}${urlPath}`, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
        });
        req.on('error', reject);
        req.setTimeout(5000, () => {
            req.destroy(new Error(`Timeout requesting ${urlPath}`));
        });
    });
}

async function waitForServer(maxAttempts = 20) {
    for (let i = 0; i < maxAttempts; i++) {
        try {
            return await httpGet('/health');
        } catch {
            await new Promise((r) => setTimeout(r, 200));
        }
    }
    throw new Error('Server did not become ready in time');
}

async function runTests() {
    console.log('=== Running GameMate DevOps & Application Smoke Tests ===');
    checkRequiredFiles();

    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
        env: { ...process.env, PORT: String(TEST_PORT), NODE_ENV: 'test' },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    try {
        const healthRes = await waitForServer();
        assert.strictEqual(healthRes.statusCode, 200, 'Expected /health to return HTTP 200');
        const payload = JSON.parse(healthRes.body);
        assert.strictEqual(payload.status, 'UP', 'Expected health status to be UP');
        assert.strictEqual(payload.service, 'GameMate Web Server', 'Expected service name to match');
        console.log(`[PASS] GET /health -> 200 OK (${JSON.stringify(payload)})`);

        const indexRes = await httpGet('/');
        assert.strictEqual(indexRes.statusCode, 200, 'Expected / to return HTTP 200');
        assert.ok(indexRes.body.includes('<!DOCTYPE html>') || indexRes.body.includes('<html'), 'Expected valid HTML document');
        console.log(`[PASS] GET / -> 200 OK (${indexRes.body.length} bytes served)`);

        for (const assetPath of ['/css/styles.css', '/js/app.js', '/images/valorant-competitive.jpeg']) {
            const assetRes = await httpGet(assetPath);
            assert.strictEqual(assetRes.statusCode, 200, `Expected ${assetPath} to return HTTP 200`);
            assert.ok(assetRes.body.length > 0, `Expected ${assetPath} to be non-empty`);
        }
        console.log('[PASS] Static assets (/css/styles.css, /js/app.js, /images/*) -> 200 OK');

        console.log('=== ALL TESTS PASSED (4/4) ===');
    } finally {
        child.kill('SIGTERM');
    }
}

runTests().catch((err) => {
    console.error('[FAIL]', err.message);
    process.exit(1);
});
