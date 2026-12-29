/** Convert Mongoose documents into the exact JSON shapes of the API contract. */

function idOf(value) {
  if (!value) return null;
  if (typeof value === 'object' && value._id) return String(value._id);
  return String(value);
}

function serializeUser(user) {
  return {
    id: idOf(user),
    username: user.username,
    email: user.email,
    avatarColor: user.avatarColor,
  };
}

function serializePlayback(playback) {
  const p = playback || {};
  return {
    sourceType: p.sourceType ?? null,
    videoId: p.videoId ?? null,
    url: p.url ?? null,
    title: p.title ?? null,
    position: typeof p.position === 'number' ? p.position : 0,
    playing: Boolean(p.playing),
    updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : null,
    updatedBy: idOf(p.updatedBy),
  };
}

function serializeParticipants(room, presence) {
  const roomId = idOf(room);
  return (room.participants || []).map((participant) => {
    const liveUser =
      participant.user && typeof participant.user === 'object' && participant.user.username
        ? participant.user
        : null;
    const userId = idOf(participant.user);
    return {
      id: userId,
      username: liveUser ? liveUser.username : participant.username,
      avatarColor: liveUser ? liveUser.avatarColor : participant.avatarColor,
      online: presence ? presence.isOnline(roomId, userId) : false,
    };
  });
}

function serializeRoom(room, presence) {
  const ownerIsPopulated =
    room.owner && typeof room.owner === 'object' && room.owner.username;
  return {
    id: idOf(room),
    code: room.code,
    name: room.name,
    ownerId: idOf(room.owner),
    ownerName: ownerIsPopulated ? room.owner.username : room.ownerName,
    participants: serializeParticipants(room, presence),
    playback: serializePlayback(room.playback),
    controlMode: room.controlMode,
    closed: Boolean(room.closed),
    createdAt: room.createdAt ? new Date(room.createdAt).toISOString() : null,
    updatedAt: room.updatedAt ? new Date(room.updatedAt).toISOString() : null,
  };
}

function serializeMessage(message) {
  const liveUser =
    message.user && typeof message.user === 'object' && message.user.username
      ? message.user
      : null;
  return {
    id: idOf(message),
    userId: idOf(message.user),
    username: liveUser ? liveUser.username : message.username,
    avatarColor: liveUser ? liveUser.avatarColor : message.avatarColor,
    text: message.text,
    createdAt: message.createdAt ? new Date(message.createdAt).toISOString() : null,
  };
}

module.exports = {
  idOf,
  serializeUser,
  serializePlayback,
  serializeParticipants,
  serializeRoom,
  serializeMessage,
};
