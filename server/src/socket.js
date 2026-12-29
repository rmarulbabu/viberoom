const Room = require('./models/Room');
const Message = require('./models/Message');
const User = require('./models/User');
const { authenticateToken } = require('./utils/auth');
const { HttpError } = require('./utils/errors');
const {
  serializeRoom,
  serializeMessage,
  serializeParticipants,
  serializePlayback,
  idOf,
} = require('./utils/serialize');
const { validatePlayback } = require('./utils/validate');
const { findRoomByIdOrCode, isMember, isOwner, recentMessages } = require('./utils/rooms');

const CHAT_LIMIT = 20; // messages per window, per socket
const CHAT_WINDOW_MS = 10_000;

function registerSocket(io, presence) {
  // Handshake auth: client connects with { auth: { token } }.
  io.use(async (socket, next) => {
    try {
      const header = socket.handshake.headers.authorization || '';
      const headerToken = header.startsWith('Bearer ') ? header.slice(7) : null;
      const user = await authenticateToken(socket.handshake.auth?.token || headerToken);
      socket.data.userId = String(user._id);
      socket.data.username = user.username;
      socket.data.rooms = new Set();
      next();
    } catch (err) {
      next(new Error(err.message || 'Authentication required'));
    }
  });

  io.on('connection', (socket) => {
    const ackError = (ack, message) => {
      if (typeof ack === 'function') ack({ error: message });
    };

    const emitPresence = (room) => {
      io.to(idOf(room)).emit('presence', {
        participants: serializeParticipants(room, presence),
      });
    };

    // join-room {roomId} -> ack {ok, room, messages} | {error}
    socket.on('join-room', async (payload, ack) => {
      try {
        const roomId = typeof payload === 'string' ? payload : payload?.roomId;
        const room = await findRoomByIdOrCode(roomId);
        if (!room) return ackError(ack, 'Room not found');
        if (room.closed) return ackError(ack, 'This room is closed');
        if (!isMember(room, socket.data.userId)) {
          return ackError(ack, 'You are not a member of this room');
        }

        const channel = idOf(room);
        const firstSocket = presence.add(channel, socket.data.userId, socket.id);
        socket.data.rooms.add(channel);
        await socket.join(channel);

        const messages = await recentMessages(room._id);
        if (typeof ack === 'function') {
          ack({
            ok: true,
            room: serializeRoom(room, presence),
            messages: messages.map(serializeMessage),
          });
        }
        emitPresence(room);
        if (firstSocket) {
          socket.to(channel).emit('system', { text: `${socket.data.username} joined the room` });
        }
      } catch (err) {
        ackError(ack, err.message || 'Could not join room');
      }
    });

    // Optional explicit leave of the live channel (membership is kept;
    // use POST /api/rooms/:id/leave to give up membership).
    socket.on('leave-room', async (payload, ack) => {
      try {
        const roomId = typeof payload === 'string' ? payload : payload?.roomId;
        const room = await findRoomByIdOrCode(roomId);
        const channel = room ? idOf(room) : String(roomId || '');
        if (socket.data.rooms.has(channel)) {
          socket.data.rooms.delete(channel);
          await socket.leave(channel);
          const nowOffline = presence.remove(channel, socket.data.userId, socket.id);
          if (room) {
            emitPresence(room);
            if (nowOffline) {
              io.to(channel).emit('system', { text: `${socket.data.username} left the room` });
            }
          }
        }
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        ackError(ack, err.message || 'Could not leave room');
      }
    });

    // chat-message {roomId, text} -> broadcast chat-message {message} to the room
    let chatTimestamps = [];
    socket.on('chat-message', async (payload, ack) => {
      try {
        const now = Date.now();
        chatTimestamps = chatTimestamps.filter((t) => now - t < CHAT_WINDOW_MS);
        if (chatTimestamps.length >= CHAT_LIMIT) {
          return ackError(ack, 'You are sending messages too fast');
        }

        const room = await findRoomByIdOrCode(payload?.roomId);
        if (!room) return ackError(ack, 'Room not found');
        if (room.closed) return ackError(ack, 'This room is closed');
        if (!isMember(room, socket.data.userId)) {
          return ackError(ack, 'You are not a member of this room');
        }
        if (!socket.data.rooms.has(idOf(room))) {
          return ackError(ack, 'Join the room before sending messages');
        }
        if (typeof payload?.text !== 'string' || !payload.text.trim()) {
          return ackError(ack, 'text is required');
        }
        const text = payload.text.trim();
        if (text.length > 1000) return ackError(ack, 'text is too long');

        const user = await User.findById(socket.data.userId);
        if (!user) return ackError(ack, 'Authentication required');
        socket.data.username = user.username;

        chatTimestamps.push(now);
        const message = await Message.create({
          room: room._id,
          user: user._id,
          username: user.username,
          avatarColor: user.avatarColor,
          text,
        });
        // Keep "recent rooms" ordering honest.
        await Room.updateOne({ _id: room._id }, { $set: { updatedAt: new Date() } });

        const serialized = serializeMessage(message);
        io.to(idOf(room)).emit('chat-message', { message: serialized });
        if (typeof ack === 'function') ack({ ok: true, message: serialized });
      } catch (err) {
        ackError(ack, err.message || 'Could not send message');
      }
    });

    // playback {roomId, playback:{...}} -> persist + broadcast playback {playback, by} to others
    socket.on('playback', async (payload, ack) => {
      try {
        const room = await findRoomByIdOrCode(payload?.roomId);
        if (!room) return ackError(ack, 'Room not found');
        if (room.closed) return ackError(ack, 'This room is closed');
        if (!isMember(room, socket.data.userId)) {
          return ackError(ack, 'You are not a member of this room');
        }
        if (!socket.data.rooms.has(idOf(room))) {
          return ackError(ack, 'Join the room before controlling playback');
        }
        if (room.controlMode === 'owner' && !isOwner(room, socket.data.userId)) {
          const message = 'Only the room owner can control playback in this room';
          socket.emit('system', { text: message });
          return ackError(ack, message);
        }

        let playback;
        try {
          playback = validatePlayback(payload?.playback);
        } catch (err) {
          if (err instanceof HttpError) return ackError(ack, err.message);
          throw err;
        }

        room.playback = {
          ...playback,
          updatedAt: new Date(),
          updatedBy: socket.data.userId,
        };
        await room.save();

        const serialized = serializePlayback(room.playback);
        socket.to(idOf(room)).emit('playback', { playback: serialized, by: socket.data.userId });
        if (typeof ack === 'function') ack({ ok: true, playback: serialized });
      } catch (err) {
        ackError(ack, err.message || 'Could not update playback');
      }
    });

    socket.on('disconnect', async () => {
      for (const channel of [...socket.data.rooms]) {
        const nowOffline = presence.remove(channel, socket.data.userId, socket.id);
        if (!nowOffline) continue;
        try {
          const room = await findRoomByIdOrCode(channel);
          if (room && !room.closed) {
            emitPresence(room);
            io.to(channel).emit('system', { text: `${socket.data.username} left the room` });
          }
        } catch {
          // Presence is best-effort on disconnect; never throw here.
        }
      }
      socket.data.rooms.clear();
    });
  });
}

module.exports = { registerSocket };
