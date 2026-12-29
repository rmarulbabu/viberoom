const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-embed-tests';
process.env.NODE_ENV = 'test';

const { createApp } = require('../src/app');
const { evaluateEmbedHeaders, isPrivateIp, validateCheckUrl } = require('../src/utils/embed');

const headers = (obj) => ({ get: (n) => obj[n.toLowerCase()] || null });

describe('embed header evaluation', () => {
  test('X-Frame-Options DENY/SAMEORIGIN blocks', () => {
    assert.equal(evaluateEmbedHeaders(headers({ 'x-frame-options': 'DENY' })).embeddable, false);
    assert.equal(evaluateEmbedHeaders(headers({ 'x-frame-options': 'SAMEORIGIN' })).embeddable, false);
  });
  test('CSP frame-ancestors none/restricted blocks, star allows', () => {
    assert.equal(evaluateEmbedHeaders(headers({
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
    })).embeddable, false);
    assert.equal(evaluateEmbedHeaders(headers({
      'content-security-policy': "frame-ancestors 'self' https://partner.example",
    }), 'https://x.example', ['https://viberoom-nu.vercel.app']).embeddable, false);
    assert.equal(evaluateEmbedHeaders(headers({
      'content-security-policy': 'frame-ancestors *',
    })).embeddable, true);
    assert.equal(evaluateEmbedHeaders(headers({
      'content-security-policy': 'frame-ancestors https://viberoom-nu.vercel.app',
    }), 'https://x.example', ['https://viberoom-nu.vercel.app']).embeddable, true);
  });
  test('no restriction headers allows', () => {
    assert.equal(evaluateEmbedHeaders(headers({})).embeddable, true);
  });
  test('private IPs detected', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.1.1', '::1', 'fd00::1']) {
      assert.equal(isPrivateIp(ip), true, ip);
    }
    assert.equal(isPrivateIp('93.184.216.34'), false);
  });
  test('validateCheckUrl rejects local/private/dangerous', async () => {
    await assert.rejects(() => validateCheckUrl('https://localhost/admin'));
    await assert.rejects(() => validateCheckUrl('https://127.0.0.1/'));
    await assert.rejects(() => validateCheckUrl('javascript:alert(1)'));
    await assert.rejects(() => validateCheckUrl('https://user:pass@example.com/'));
  });
});

describe('browser check endpoint', () => {
  let mongo; let server; let base; let token;
  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const made = createApp();
    server = made.server;
    await new Promise((r) => server.listen(0, r));
    base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'embeduser', email: 'embed@example.com', password: 'password123' }),
    });
    token = (await res.json()).token;
    assert.ok(token);
  });
  after(async () => {
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
    await mongo.stop();
  });

  test('requires auth and url, rejects private hosts', async () => {
    assert.equal((await fetch(`${base}/api/browser/check?url=https://example.com`)).status, 401);
    const auth = { authorization: `Bearer ${token}` };
    assert.equal((await fetch(`${base}/api/browser/check`, { headers: auth })).status, 400);
    const priv = await fetch(`${base}/api/browser/check?url=${encodeURIComponent('https://127.0.0.1/')}`, { headers: auth });
    assert.equal(priv.status, 400);
    const http = await fetch(`${base}/api/browser/check?url=${encodeURIComponent('http://example.com/')}`, { headers: auth });
    // http check short-circuits before any network fetch (mixed content)
    if (http.status === 200) {
      const body = await http.json();
      assert.equal(body.embeddable, false);
      assert.equal(body.reason, 'insecure-http');
    }
  });
});
