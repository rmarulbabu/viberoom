const { HttpError } = require('./errors');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// CSS hex colours (#RGB, #RRGGBB, #RRGGBBAA) or a plain colour keyword.
const COLOR_RE = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|[a-zA-Z]{3,20})$/;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

const AVATAR_PALETTE = [
  '#7C3AED', '#EC4899', '#F59E0B', '#10B981',
  '#3B82F6', '#EF4444', '#06B6D4', '#F97316',
];

function pickAvatarColor(seed) {
  let sum = 0;
  for (const ch of String(seed || '')) sum += ch.charCodeAt(0);
  return AVATAR_PALETTE[sum % AVATAR_PALETTE.length];
}

function requireObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
  return body;
}

function cleanString(value, field, { min = 1, max = 255 } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, `${field} is required`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw new HttpError(400, `${field} is too short`);
  if (trimmed.length > max) throw new HttpError(400, `${field} is too long`);
  return trimmed;
}

function validateUsername(value) {
  const username = cleanString(value, 'username', { min: 2, max: 32 });
  if (/[\u0000-\u001f\u007f<>]/.test(username)) {
    throw new HttpError(400, 'username contains invalid characters');
  }
  return username;
}

function validateEmail(value) {
  const email = cleanString(value, 'email', { min: 3, max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'email is not valid');
  return email;
}

function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 6) {
    throw new HttpError(400, 'password must be at least 6 characters');
  }
  if (value.length > 128) throw new HttpError(400, 'password is too long');
  return value;
}

function validateAvatarColor(value) {
  const color = cleanString(value, 'avatarColor', { min: 3, max: 32 });
  if (!COLOR_RE.test(color)) throw new HttpError(400, 'avatarColor is not a valid colour');
  return color;
}

/**
 * Validate/normalize a client playback payload into the stored shape
 * (without updatedAt/updatedBy, which the server stamps).
 */
function validatePlayback(input) {
  requireObject(input);
  const { sourceType } = input;
  if (sourceType !== 'youtube' && sourceType !== 'direct' && sourceType !== null) {
    throw new HttpError(400, "playback.sourceType must be 'youtube', 'direct' or null");
  }

  let videoId = null;
  let url = null;
  if (sourceType === 'youtube') {
    if (typeof input.videoId !== 'string' || !YOUTUBE_ID_RE.test(input.videoId.trim())) {
      throw new HttpError(400, 'playback.videoId is required for YouTube playback');
    }
    videoId = input.videoId.trim();
    if (typeof input.url === 'string' && input.url.trim()) {
      url = validateHttpUrl(input.url, 'playback.url');
    }
  } else if (sourceType === 'direct') {
    url = validateHttpUrl(input.url, 'playback.url');
  }

  let title = null;
  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string') throw new HttpError(400, 'playback.title must be a string');
    title = input.title.trim().slice(0, 200) || null;
  }

  const position = input.position === undefined ? 0 : input.position;
  if (typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > 7 * 24 * 3600) {
    throw new HttpError(400, 'playback.position must be a non-negative number of seconds');
  }

  if (input.playing !== undefined && typeof input.playing !== 'boolean') {
    throw new HttpError(400, 'playback.playing must be a boolean');
  }

  return {
    sourceType,
    videoId,
    url,
    title,
    position,
    playing: sourceType === null ? false : Boolean(input.playing),
  };
}

function validateHttpUrl(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, `${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > 2048) throw new HttpError(400, `${field} is too long`);
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, `${field} is not a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, `${field} must be an http(s) URL`);
  }
  return trimmed;
}

module.exports = {
  pickAvatarColor,
  requireObject,
  cleanString,
  validateUsername,
  validateEmail,
  validatePassword,
  validateAvatarColor,
  validatePlayback,
};
