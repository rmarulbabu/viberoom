const express = require('express');
const Room = require('../models/Room');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireAuth } = require('../utils/auth');
const { serializeRoom, serializeMessage, serializeParticipants, serializePlayback, idOf } = require('../utils/serialize');
const { requireObject, cleanString, validatePlayback } = require('../utils/validate');
const {
  generateRoomCode,
  populateRoom,
  findRoomByIdOrCode,
  isMember,
  isOwner,
  recentMessages,
} = require('../utils/rooms');

function createRoomsRouter({ io, presence }) {
  const router = express.Router();
  router.use(requireAuth);

  const emitPresence = (room) => {
    io.to(idOf(room)).emit('presence', {
      participants: serializeParticipants(room, presence),
    });
  };

  const emitSystem = (roomId, text) => io.to(roomId).emit('system', { text });

  /** Detach a user's live sockets from a room channel (REST leave/close). */
  const detachSockets = (roomId, userId = null) => {
    for (const socket of io.sockets.sockets.values()) {
      if (userId && socket.data.userId !== userId) continue;
      if (socket.data.rooms?.has(roomId)) {
        socket.leave(roomId);
        socket.data.rooms.delete(roomId);
        presence.remove(roomId, socket.data.userId, socket.id);
      }
    }
  };

  async function loadRoomOr404(input) {
    const room = await findRoomByIdOrCode(input);
    if (!room) throw new HttpError(404, 'Room not found');
    return room;
  }

  function requireMember(room, user) {
    if (!isMember(room, user._id)) {
      throw new HttpError(403, 'You are not a member of this room');
    }
  }

  function requireOwner(room, user) {
    if (!isOwner(room, user._id)) {
      throw new HttpError(403, 'Only the room owner can do that');
    }
  }

  // POST /api/rooms {name} -> {room}
  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = requireObject(req.body);
      const name = cleanString(body.name, 'name', { min: 1, max: 80 });
      let controlMode = 'everyone';
      if (body.controlMode !== undefined) {
        if (body.controlMode !== 'everyone' && body.controlMode !== 'owner') {
          throw new HttpError(400, "controlMode must be 'everyone' or 'owner'");
        }
        controlMode = body.controlMode;
      }

      let room = null;
      for (let attempt = 0; attempt < 10 && !room; attempt += 1) {
        try {
          room = await Room.create({
            code: generateRoomCode(),
            name,
            owner: req.user._id,
            ownerName: req.user.username,
            participants: [
              {
                user: req.user._id,
                username: req.user.username,
                avatarColor: req.user.avatarColor,
              },
            ],
            controlMode,
          });
        } catch (err) {
          if (err.code !== 11000) throw err; // duplicate code: retry with a fresh one
        }
      }
      if (!room) throw new HttpError(500, 'Could not create room, please try again');

      room = await populateRoom(Room.findById(room._id));
      res.status(201).json({ room: serializeRoom(room, presence) });
    })
  );

  // POST /api/rooms/join {code} -> {room}   (code = 6-char code or room id)
  router.post(
    '/join',
    asyncHandler(async (req, res) => {
      const body = requireObject(req.body);
      const code = cleanString(body.code, 'code', { min: 1, max: 64 });
      const room = await loadRoomOr404(code);
      if (room.closed) throw new HttpError(410, 'This room is closed');

      if (!isMember(room, req.user._id)) {
        room.participants.push({
          user: req.user._id,
          username: req.user.username,
          avatarColor: req.user.avatarColor,
        });
        await room.save();
        await room.populate([
          { path: 'owner', select: 'username avatarColor' },
          { path: 'participants.user', select: 'username avatarColor' },
        ]);
        emitPresence(room);
        emitSystem(idOf(room), `${req.user.username} joined the room`);
      }
      res.json({ room: serializeRoom(room, presence) });
    })
  );

  // GET /api/rooms/mine -> {rooms} (recent first, closed rooms excluded)
  router.get(
    '/mine',
    asyncHandler(async (req, res) => {
      const rooms = await populateRoom(
        Room.find({ 'participants.user': req.user._id, closed: { $ne: true } })
          .sort({ updatedAt: -1 })
          .limit(50)
      );
      res.json({ rooms: rooms.map((room) => serializeRoom(room, presence)) });
    })
  );

  // GET /api/rooms/:id -> {room, messages} (members only)
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const room = await loadRoomOr404(req.params.id);
      requireMember(room, req.user);
      const messages = await recentMessages(room._id);
      res.json({
        room: serializeRoom(room, presence),
        messages: messages.map(serializeMessage),
      });
    })
  );

  // POST /api/rooms/:id/playback {playback} -> {room, playback}
  // REST twin of the socket 'playback' event: lets Browse start a video
  // in a room (persisted + broadcast, so everyone syncs, including
  // members who open the room afterwards). Members only; owner-only
  // control mode is enforced exactly like the socket path.
  router.post(
    '/:id/playback',
    asyncHandler(async (req, res) => {
      const room = await loadRoomOr404(req.params.id);
      requireMember(room, req.user);
      if (room.closed) throw new HttpError(410, 'This room is closed');
      if (room.controlMode === 'owner' && !isOwner(room, req.user._id)) {
        throw new HttpError(403, 'Only the room owner can control playback in this room');
      }
      const body = requireObject(req.body);
      const playback = validatePlayback(body.playback);
      room.playback = { ...playback, updatedAt: new Date(), updatedBy: req.user._id };
      await room.save();
      const serialized = serializePlayback(room.playback);
      io.to(idOf(room)).emit('playback', { playback: serialized, by: String(req.user._id) });
      res.json({ room: serializeRoom(room, presence), playback: serialized });
    })
  );

  // POST /api/rooms/:id/leave -> {ok}
  router.post(
    '/:id/leave',
    asyncHandler(async (req, res) => {
      const room = await loadRoomOr404(req.params.id);
      requireMember(room, req.user);
      const userId = String(req.user._id);

      room.participants = room.participants.filter((p) => idOf(p.user) !== userId);

      if (room.participants.length === 0) {
        room.closed = true;
      } else if (isOwner(room, req.user._id)) {
        // Hand ownership to the longest-standing remaining member so
        // owner-only control keeps working after the owner leaves.
        const next = room.participants[0];
        room.owner = idOf(next.user);
        room.ownerName =
          next.user && typeof next.user === 'object' && next.user.username
            ? next.user.username
            : next.username;
      }
      await room.save();
      await room.populate([
        { path: 'owner', select: 'username avatarColor' },
        { path: 'participants.user', select: 'username avatarColor' },
      ]);

      detachSockets(idOf(room), userId);
      if (room.closed) {
        io.to(idOf(room)).emit('room-closed', { roomId: idOf(room) });
        detachSockets(idOf(room));
        presence.clearRoom(idOf(room));
      } else {
        emitPresence(room);
        emitSystem(idOf(room), `${req.user.username} left the room`);
      }
      res.json({ ok: true });
    })
  );

  // POST /api/rooms/:id/close -> {ok} (owner only)
  router.post(
    '/:id/close',
    asyncHandler(async (req, res) => {
      const room = await loadRoomOr404(req.params.id);
      requireOwner(room, req.user);
      if (!room.closed) {
        room.closed = true;
        await room.save();
        io.to(idOf(room)).emit('room-closed', {
          roomId: idOf(room),
          room: serializeRoom(room, presence),
        });
        detachSockets(idOf(room));
        presence.clearRoom(idOf(room));
      }
      res.json({ ok: true });
    })
  );

  // PATCH /api/rooms/:id/settings {controlMode} -> {room} (owner only)
  router.patch(
    '/:id/settings',
    asyncHandler(async (req, res) => {
      const room = await loadRoomOr404(req.params.id);
      requireOwner(room, req.user);
      if (room.closed) throw new HttpError(410, 'This room is closed');
      const body = requireObject(req.body);
      if (body.controlMode !== 'everyone' && body.controlMode !== 'owner') {
        throw new HttpError(400, "controlMode must be 'everyone' or 'owner'");
      }
      room.controlMode = body.controlMode;
      await room.save();
      const serialized = serializeRoom(room, presence);
      io.to(idOf(room)).emit('room-updated', { room: serialized });
      res.json({ room: serialized });
    })
  );

  return router;
}

module.exports = { createRoomsRouter };
