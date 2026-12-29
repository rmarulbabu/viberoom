/**
 * In-memory presence: roomId -> Map<userId, Set<socketId>>.
 * Membership is persisted on the Room document; only the `online`
 * flag lives here, so it naturally resets when the server restarts.
 */
class Presence {
  constructor() {
    this.rooms = new Map();
  }

  /** Returns true if this is the user's first live socket in the room. */
  add(roomId, userId, socketId) {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map();
      this.rooms.set(roomId, room);
    }
    let sockets = room.get(userId);
    if (!sockets) {
      sockets = new Set();
      room.set(userId, sockets);
    }
    const first = sockets.size === 0;
    sockets.add(socketId);
    return first;
  }

  /** Returns true if the user now has no live sockets left in the room. */
  remove(roomId, userId, socketId) {
    const room = this.rooms.get(roomId);
    if (!room) return true;
    const sockets = room.get(userId);
    if (sockets) {
      sockets.delete(socketId);
      if (sockets.size > 0) return false;
      room.delete(userId);
    }
    if (room.size === 0) this.rooms.delete(roomId);
    return true;
  }

  isOnline(roomId, userId) {
    const sockets = this.rooms.get(roomId)?.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  clearRoom(roomId) {
    this.rooms.delete(roomId);
  }
}

module.exports = { Presence };
