const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: ioClient } = require('socket.io-client');

process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.VIBEROOM_BROWSE_SOURCE = 'demo'; // deterministic, no network in tests
delete process.env.YOUTUBE_API_KEY;

const { createApp } = require('../src/app');
const { parseYouTubeResults, parseInnerTube, demoResults, CATEGORIES } = require('../src/utils/catalogue');

let mongo;
let server;
let io;
let baseUrl;
const sockets = [];

async function req(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function connectClient(token) {
  const socket = ioClient(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), 5000);
    socket.emit(event, payload, (ack) => { clearTimeout(timer); resolve(ack); });
  });
}

function waitFor(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 5000);
    socket.once(event, (payload) => { clearTimeout(timer); resolve(payload); });
  });
}

const SAMPLE_HTML = `
<script>var ytInitialData = {"contents":[
{"videoRenderer":{"videoId":"aqz-KE-bpKQ","thumbnail":{"thumbnails":[{"url":"https://i.ytimg.com/vi/aqz-KE-bpKQ/hq720.jpg"}]},
"title":{"runs":[{"text":"Big Buck Bunny \\u0026 Friends"}]},
"detailedMetadataSnippets":[{"snippetText":{"runs":[{"text":"A giant rabbit "},{"text":"takes revenge."}]}}],
"ownerText":{"runs":[{"text":"Blender"}]},
"lengthText":{"accessibility":{"accessibilityData":{"label":"10 minutes, 34 seconds"}},"simpleText":"10:34"},
"viewCountText":{"simpleText":"1,234,567 views"},
"publishedTimeText":{"simpleText":"2 years ago"}}},
{"videoRenderer":{"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Never Gonna Give You Up"}]},
"longBylineText":{"runs":[{"text":"Rick Astley"}]},"lengthText":{"simpleText":"3:33"}}},
{"videoRenderer":{"videoId":"aqz-KE-bpKQ","title":{"runs":[{"text":"Duplicate should be dropped"}]}}}
]};</script>`;

describe('Browse catalogue parser', () => {
  test('parses id/title/description/channel/duration/views and dedupes', () => {
    const videos = parseYouTubeResults(SAMPLE_HTML, { category: 'movies' });
    assert.equal(videos.length, 2);
    assert.equal(videos[0].videoId, 'aqz-KE-bpKQ');
    assert.equal(videos[0].title, 'Big Buck Bunny & Friends');
    assert.equal(videos[0].description, 'A giant rabbit takes revenge.');
    assert.equal(videos[0].channel, 'Blender');
    assert.equal(videos[0].duration, '10:34');
    assert.equal(videos[0].views, '1,234,567 views');
    assert.equal(videos[0].published, '2 years ago');
    assert.equal(videos[0].thumbnail, 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg');
    assert.equal(videos[0].url, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    assert.equal(videos[1].channel, 'Rick Astley');
  });

  test('empty/garbage HTML yields no videos (demo fallback upstream)', () => {
    assert.deepEqual(parseYouTubeResults(''), []);
    assert.deepEqual(parseYouTubeResults('<html>blocked</html>'), []);
  });

  test('parses InnerTube JSON responses', () => {
    const data = { contents: [{ itemSectionRenderer: { contents: [
      { videoRenderer: {
        videoId: 'aqz-KE-bpKQ',
        title: { runs: [{ text: 'Big Buck Bunny' }] },
        detailedMetadataSnippets: [{ snippetText: { runs: [{ text: 'A rabbit story.' }] } }],
        ownerText: { runs: [{ text: 'Blender' }] },
        lengthText: { simpleText: '10:34' },
        viewCountText: { simpleText: '1M views' },
      } },
      { shelfRenderer: { content: { verticalListRenderer: { items: [
        { videoRenderer: { videoId: 'dQw4w9WgXcQ', title: { runs: [{ text: 'Song' }] } } },
      ] } } } },
    ] } }] };
    const videos = parseInnerTube(data, { category: 'trending' });
    assert.equal(videos.length, 2);
    assert.equal(videos[0].description, 'A rabbit story.');
    assert.equal(videos[0].duration, '10:34');
    assert.equal(videos[1].videoId, 'dQw4w9WgXcQ');
  });

  test('demo catalogue covers every category and search filters', () => {
    for (const category of Object.keys(CATEGORIES)) {
      const list = demoResults({ category });
      assert.ok(list.length >= 4, category);
      assert.ok(list.every((v) => v.videoId && v.title && v.thumbnail));
    }
    const music = demoResults({ query: 'lofi' });
    assert.ok(music.some((v) => /lofi/i.test(v.title)));
  });
});

describe('Browse API + room playback from Browse', () => {
  let alice;
  let bob;
  let room;

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    ({ server, io } = createApp());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    for (const [name, email] of [['Alice', 'alice@browse.example'], ['Bob', 'bob@browse.example']]) {
      const r = await req('POST', '/api/auth/register', {
        body: { username: name, email, password: 'secret1' },
      });
      assert.equal(r.status, 201);
      if (name === 'Alice') alice = r.body;
      else bob = r.body;
    }
    const created = await req('POST', '/api/rooms', { token: alice.token, body: { name: 'Browse Room' } });
    room = created.body.room;
    await req('POST', '/api/rooms/join', { token: bob.token, body: { code: room.code } });
  });

  after(async () => {
    for (const socket of sockets) socket.disconnect();
    io.close();
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
    delete process.env.VIBEROOM_BROWSE_SOURCE;
  });

  test('GET /api/browse requires auth and validates category', async () => {
    const noAuth = await req('GET', '/api/browse');
    assert.equal(noAuth.status, 401);
    const bad = await req('GET', '/api/browse?category=nope', { token: alice.token });
    assert.equal(bad.status, 400);
  });

  test('categories and search return catalogue videos', async () => {
    for (const category of ['trending', 'movies', 'music', 'entertainment']) {
      const { status, body } = await req('GET', `/api/browse?category=${category}`, { token: alice.token });
      assert.equal(status, 200, category);
      assert.equal(body.category, category);
      assert.equal(body.source, 'demo'); // forced in tests
      assert.ok(body.videos.length >= 4);
      assert.deepEqual(body.categories.map((c) => c.id), ['trending', 'movies', 'music', 'entertainment']);
      for (const v of body.videos) {
        assert.match(v.videoId, /^[A-Za-z0-9_-]{6,20}$/);
        assert.ok(v.title && v.thumbnail.startsWith('https://i.ytimg.com/'));
      }
    }
    const search = await req('GET', '/api/browse?q=lofi', { token: alice.token });
    assert.equal(search.status, 200);
    assert.equal(search.body.query, 'lofi');
    assert.ok(search.body.videos.some((v) => /lofi/i.test(v.title)));
  });

  test('selecting a Browse video sets room playback and syncs to members', async () => {
    const bobSocket = await connectClient(bob.token);
    const ack = await emitAck(bobSocket, 'join-room', { roomId: room.id });
    assert.equal(ack.ok, true);

    const { body } = await req('GET', '/api/browse?category=movies', { token: alice.token });
    const video = body.videos[0];

    const playbackPromise = waitFor(bobSocket, 'playback');
    const set = await req('POST', `/api/rooms/${room.id}/playback`, {
      token: alice.token,
      body: {
        playback: {
          sourceType: 'youtube', videoId: video.videoId, url: null,
          title: video.title, position: 0, playing: true,
        },
      },
    });
    assert.equal(set.status, 200);
    assert.equal(set.body.playback.videoId, video.videoId);
    assert.equal(set.body.playback.playing, true);

    // The other member receives the synced playback over the socket.
    const received = await playbackPromise;
    assert.equal(received.playback.videoId, video.videoId);
    assert.equal(received.by, alice.user.id);

    // Persisted for late joiners.
    const detail = await req('GET', `/api/rooms/${room.id}`, { token: bob.token });
    assert.equal(detail.body.room.playback.videoId, video.videoId);
    bobSocket.disconnect();
  });

  test('playback endpoint enforces membership and owner-only mode', async () => {
    const outsider = await req('POST', '/api/auth/register', {
      body: { username: 'Carol', email: 'carol@browse.example', password: 'secret1' },
    });
    const denied = await req('POST', `/api/rooms/${room.id}/playback`, {
      token: outsider.body.token,
      body: { playback: { sourceType: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Nope', position: 0, playing: true } },
    });
    assert.equal(denied.status, 403);

    await req('PATCH', `/api/rooms/${room.id}/settings`, {
      token: alice.token, body: { controlMode: 'owner' },
    });
    const memberDenied = await req('POST', `/api/rooms/${room.id}/playback`, {
      token: bob.token,
      body: { playback: { sourceType: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Hijack', position: 0, playing: true } },
    });
    assert.equal(memberDenied.status, 403);

    const badVideo = await req('POST', `/api/rooms/${room.id}/playback`, {
      token: alice.token,
      body: { playback: { sourceType: 'youtube', videoId: 'not valid!', title: 'Bad', position: 0, playing: true } },
    });
    assert.equal(badVideo.status, 400);
  });
});
