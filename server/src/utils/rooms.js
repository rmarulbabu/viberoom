const crypto = require('crypto');
const Room = require('../models/Room');
const Message = require('../models/Message');
const { idOf } = require('./serialize');

// Unambiguous alphabet (no 0/O, 1/I/L) for codes people read aloud / type.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

function populateRoom(query) {
  return query
    .populate('owner', 'username avatarColor')
    .populate('participants.user', 'username avatarColor');
}

/** Find a room by its Mongo id OR its 6-char join code. Returns null if absent. */
async function findRoomByIdOrCode(input) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const value = input.trim();
  if (OBJECT_ID_RE.test(value)) {
    const byId = await populateRoom(Room.findById(value));
    if (byId) return byId;
  }
  return populateRoom(Room.findOne({ code: value.toUpperCase() }));
}

function isMember(room, userId) {
  return (room.participants || []).some((p) => idOf(p.user) === String(userId));
}

function isOwner(room, userId) {
  return idOf(room.owner) === String(userId);
}

/** Most recent `limit` messages, oldest first (chat order). */
async function recentMessages(roomId, limit = 100) {
  const messages = await Message.find({ room: roomId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .populate('user', 'username avatarColor');
  return messages.reverse();
}

module.exports = {
  generateRoomCode,
  populateRoom,
  findRoomByIdOrCode,
  isMember,
  isOwner,
  recentMessages,
};
