const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: ioClient } = require('socket.io-client');

process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const { createApp } = require('../src/app');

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
  const socket = ioClient(baseUrl, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), 5000);
    socket.emit(event, payload, (ack) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

function waitFor(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 5000);
    const handler = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('VibeRoom backend', () => {
  let alice; // {token, user}
  let bob;
  let carol;
  let room;
  let aliceSocket;
  let bobSocket;

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    ({ server, io } = createApp());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    for (const socket of sockets) socket.disconnect();
    io.close();
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongo.stop();
  });

  test('GET /health', async () => {
    const { status, body } = await req('GET', '/health');
    assert.equal(status, 200);
    assert.deepEqual(body, { status: 'ok' });
  });

  test('register, duplicate email, login, me, profile', async () => {
    const reg = await req('POST', '/api/auth/register', {
      body: { username: 'Alice', email: 'Alice@Example.com', password: 'secret1' },
    });
    assert.equal(reg.status, 201);
    assert.equal(typeof reg.body.token, 'string');
    assert.deepEqual(Object.keys(reg.body.user).sort(), ['avatarColor', 'email', 'id', 'username']);
    assert.equal(reg.body.user.username, 'Alice');
    assert.equal(reg.body.user.email, 'alice@example.com');
    assert.match(reg.body.user.avatarColor, /^#[0-9a-fA-F]{6}$/);
    alice = reg.body;

    const dup = await req('POST', '/api/auth/register', {
      body: { username: 'Alice2', email: 'alice@example.com', password: 'secret1' },
    });
    assert.equal(dup.status, 409);
    assert.equal(typeof dup.body.error, 'string');

    const badInput = await req('POST', '/api/auth/register', {
      body: { username: 'X', email: 'not-an-email', password: '123' },
    });
    assert.equal(badInput.status, 400);
    assert.equal(typeof badInput.body.error, 'string');

    const wrongLogin = await req('POST', '/api/auth/login', {
      body: { email: 'alice@example.com', password: 'wrong-password' },
    });
    assert.equal(wrongLogin.status, 401);

    const login = await req('POST', '/api/auth/login', {
      body: { email: 'alice@example.com', password: 'secret1' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.id, alice.user.id);
    alice = login.body;

    const meNoToken = await req('GET', '/api/auth/me');
    assert.equal(meNoToken.status, 401);
    assert.equal(typeof meNoToken.body.error, 'string');

    const me = await req('GET', '/api/auth/me', { token: alice.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.id, alice.user.id);

    const patched = await req('PATCH', '/api/auth/profile', {
      token: alice.token,
      body: { username: 'Alice A', avatarColor: '#123456' },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.user.username, 'Alice A');
    assert.equal(patched.body.user.avatarColor, '#123456');
    alice.user = patched.body.user;

    const badPatch = await req('PATCH', '/api/auth/profile', {
      token: alice.token,
      body: { avatarColor: 'not a color!' },
    });
    assert.equal(badPatch.status, 400);

    for (const [name, email] of [['Bob', 'bob@example.com'], ['Carol', 'carol@example.com']]) {
      const r = await req('POST', '/api/auth/register', {
        body: { username: name, email, password: 'secret1' },
      });
      assert.equal(r.status, 201);
      if (name === 'Bob') bob = r.body;
      else carol = r.body;
    }
  });

  test('create room, join by code and by id, mine, members-only GET', async () => {
    const created = await req('POST', '/api/rooms', {
      token: alice.token,
      body: { name: 'Movie Night' },
    });
    assert.equal(created.status, 201);
    room = created.body.room;
    assert.match(room.code, /^[A-Z2-9]{6}$/);
    assert.equal(room.name, 'Movie Night');
    assert.equal(room.ownerId, alice.user.id);
    assert.equal(room.ownerName, 'Alice A');
    assert.equal(room.controlMode, 'everyone');
    assert.equal(room.closed, false);
    assert.deepEqual(room.playback, {
      sourceType: null,
      videoId: null,
      url: null,
      title: null,
      position: 0,
      playing: false,
      updatedAt: null,
      updatedBy: null,
    });
    assert.deepEqual(room.participants, [
      { id: alice.user.id, username: 'Alice A', avatarColor: '#123456', online: false },
    ]);

    const joined = await req('POST', '/api/rooms/join', {
      token: bob.token,
      body: { code: room.code.toLowerCase() },
    });
    assert.equal(joined.status, 200);
    assert.equal(joined.body.room.participants.length, 2);

    // Joining again is idempotent; joining by room id also works.
    const rejoined = await req('POST', '/api/rooms/join', {
      token: bob.token,
      body: { code: room.id },
    });
    assert.equal(rejoined.body.room.participants.length, 2);

    const mine = await req('GET', '/api/rooms/mine', { token: bob.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.rooms[0].id, room.id);

    const outsider = await req('GET', `/api/rooms/${room.id}`, { token: carol.token });
    assert.equal(outsider.status, 403);
    assert.equal(typeof outsider.body.error, 'string');

    const missing = await req('POST', '/api/rooms/join', {
      token: carol.token,
      body: { code: 'ZZZZZZ' },
    });
    assert.equal(missing.status, 404);

    const detail = await req('GET', `/api/rooms/${room.id}`, { token: alice.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.room.id, room.id);
    assert.deepEqual(detail.body.messages, []);
  });

  test('two-client socket join, presence, chat and playback sync', async () => {
    aliceSocket = await connectClient(alice.token);
    bobSocket = await connectClient(bob.token);

    const aliceAck = await emitAck(aliceSocket, 'join-room', { roomId: room.id });
    assert.equal(aliceAck.ok, true);
    assert.equal(aliceAck.room.id, room.id);
    assert.deepEqual(aliceAck.messages, []);
    assert.equal(
      aliceAck.room.participants.find((p) => p.id === alice.user.id).online,
      true
    );

    const presencePromise = waitFor(
      aliceSocket,
      'presence',
      ({ participants }) => participants.find((p) => p.id === bob.user.id)?.online === true
    );
    const bobAck = await emitAck(bobSocket, 'join-room', { roomId: room.id });
    assert.equal(bobAck.ok, true);
    const presence = await presencePromise;
    assert.equal(presence.participants.length, 2);

    // Non-member socket join is rejected via ack error.
    const carolSocket = await connectClient(carol.token);
    const carolAck = await emitAck(carolSocket, 'join-room', { roomId: room.id });
    assert.equal(typeof carolAck.error, 'string');
    carolSocket.disconnect();

    // Chat: both clients (including sender) receive the broadcast.
    const aliceChat = waitFor(aliceSocket, 'chat-message');
    const bobChat = waitFor(bobSocket, 'chat-message');
    const chatAck = await emitAck(bobSocket, 'chat-message', {
      roomId: room.id,
      text: '  hello room!  ',
    });
    assert.equal(chatAck.ok, true);
    for (const payload of [await aliceChat, await bobChat]) {
      assert.equal(payload.message.text, 'hello room!');
      assert.equal(payload.message.userId, bob.user.id);
      assert.equal(payload.message.username, 'Bob');
      assert.equal(typeof payload.message.id, 'string');
      assert.equal(typeof payload.message.createdAt, 'string');
    }

    // Playback (everyone mode): member controls, other client is notified,
    // sender is not echoed, and state is persisted.
    let aliceEchoed = false;
    aliceSocket.once('playback', () => { aliceEchoed = true; });
    const bobPlayback = waitFor(bobSocket, 'playback');
    const playbackAck = await emitAck(aliceSocket, 'playback', {
      roomId: room.id,
      playback: {
        sourceType: 'youtube',
        videoId: 'dQw4w9WgXcQ',
        url: null,
        title: 'Test Video',
        position: 42,
        playing: true,
      },
    });
    assert.equal(playbackAck.ok, true);
    const received = await bobPlayback;
    assert.equal(received.by, alice.user.id);
    assert.equal(received.playback.videoId, 'dQw4w9WgXcQ');
    assert.equal(received.playback.position, 42);
    assert.equal(received.playback.playing, true);
    assert.equal(received.playback.updatedBy, alice.user.id);
    assert.equal(typeof received.playback.updatedAt, 'string');
    await sleep(150);
    assert.equal(aliceEchoed, false);

    const detail = await req('GET', `/api/rooms/${room.id}`, { token: bob.token });
    assert.equal(detail.body.room.playback.videoId, 'dQw4w9WgXcQ');
    assert.equal(detail.body.room.playback.position, 42);
    assert.equal(detail.body.messages.length, 1);
    assert.equal(detail.body.messages[0].text, 'hello room!');
  });

  test('owner-only control mode rejects member playback', async () => {
    const memberSettings = await req('PATCH', `/api/rooms/${room.id}/settings`, {
      token: bob.token,
      body: { controlMode: 'owner' },
    });
    assert.equal(memberSettings.status, 403);

    const badMode = await req('PATCH', `/api/rooms/${room.id}/settings`, {
      token: alice.token,
      body: { controlMode: 'nobody' },
    });
    assert.equal(badMode.status, 400);

    const updated = await req('PATCH', `/api/rooms/${room.id}/settings`, {
      token: alice.token,
      body: { controlMode: 'owner' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.room.controlMode, 'owner');

    let aliceReceived = false;
    aliceSocket.once('playback', () => { aliceReceived = true; });
    const rejected = await emitAck(bobSocket, 'playback', {
      roomId: room.id,
      playback: {
        sourceType: 'youtube',
        videoId: 'dQw4w9WgXcQ',
        url: null,
        title: 'Hijack',
        position: 999,
        playing: false,
      },
    });
    assert.equal(typeof rejected.error, 'string');
    await sleep(200);
    assert.equal(aliceReceived, false);

    // Persisted playback is untouched by the rejected update.
    const detail = await req('GET', `/api/rooms/${room.id}`, { token: alice.token });
    assert.equal(detail.body.room.playback.position, 42);
    assert.equal(detail.body.room.playback.playing, true);

    // Owner can still control playback in owner mode.
    const bobPlayback = waitFor(bobSocket, 'playback');
    const ownerAck = await emitAck(aliceSocket, 'playback', {
      roomId: room.id,
      playback: {
        sourceType: 'direct',
        videoId: null,
        url: 'https://example.com/movie.mp4',
        title: 'Direct Movie',
        position: 10,
        playing: false,
      },
    });
    assert.equal(ownerAck.ok, true);
    const received = await bobPlayback;
    assert.equal(received.playback.sourceType, 'direct');
    assert.equal(received.playback.url, 'https://example.com/movie.mp4');
  });

  test('invalid socket token is rejected', async () => {
    await assert.rejects(connectClient('not-a-real-token'));
  });

  test('leave, ownership transfer, close', async () => {
    // Member leaves a room; membership is gone afterwards.
    const second = await req('POST', '/api/rooms', {
      token: alice.token,
      body: { name: 'Second Room' },
    });
    const secondRoom = second.body.room;
    await req('POST', '/api/rooms/join', { token: bob.token, body: { code: secondRoom.code } });
    const left = await req('POST', `/api/rooms/${secondRoom.id}/leave`, { token: bob.token });
    assert.deepEqual(left.body, { ok: true });
    const afterLeave = await req('GET', `/api/rooms/${secondRoom.id}`, { token: bob.token });
    assert.equal(afterLeave.status, 403);

    // Owner leaving transfers ownership to the next member.
    await req('POST', '/api/rooms/join', { token: bob.token, body: { code: secondRoom.code } });
    await req('POST', `/api/rooms/${secondRoom.id}/leave`, { token: alice.token });
    const transferred = await req('GET', `/api/rooms/${secondRoom.id}`, { token: bob.token });
    assert.equal(transferred.body.room.ownerId, bob.user.id);
    assert.equal(transferred.body.room.ownerName, 'Bob');

    // Only the owner can close; members get room-closed over the socket.
    const memberClose = await req('POST', `/api/rooms/${room.id}/close`, { token: bob.token });
    assert.equal(memberClose.status, 403);

    const closedPromise = waitFor(bobSocket, 'room-closed');
    const closed = await req('POST', `/api/rooms/${room.id}/close`, { token: alice.token });
    assert.deepEqual(closed.body, { ok: true });
    const closedPayload = await closedPromise;
    assert.equal(closedPayload.roomId, room.id);

    const joinClosed = await req('POST', '/api/rooms/join', {
      token: carol.token,
      body: { code: room.code },
    });
    assert.equal(joinClosed.status, 410);

    const mine = await req('GET', '/api/rooms/mine', { token: alice.token });
    assert.ok(!mine.body.rooms.some((r) => r.id === room.id));
  });

  test('disconnect updates presence', async () => {
    const created = await req('POST', '/api/rooms', {
      token: alice.token,
      body: { name: 'Presence Room' },
    });
    const presenceRoom = created.body.room;
    await req('POST', '/api/rooms/join', { token: bob.token, body: { code: presenceRoom.code } });

    const aSock = await connectClient(alice.token);
    const bSock = await connectClient(bob.token);
    await emitAck(aSock, 'join-room', { roomId: presenceRoom.id });
    await emitAck(bSock, 'join-room', { roomId: presenceRoom.id });

    const offlinePromise = waitFor(
      aSock,
      'presence',
      ({ participants }) => participants.find((p) => p.id === bob.user.id)?.online === false
    );
    bSock.disconnect();
    const presence = await offlinePromise;
    assert.equal(presence.participants.find((p) => p.id === alice.user.id).online, true);
    aSock.disconnect();
  });
});
