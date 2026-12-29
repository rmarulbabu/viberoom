const mongoose = require('mongoose');

const participantSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Snapshots so a participant still renders if the user record is gone.
    // Serialization prefers the live (populated) user when available.
    username: { type: String, required: true, maxlength: 32 },
    avatarColor: { type: String, required: true, maxlength: 32 },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const playbackSchema = new mongoose.Schema(
  {
    sourceType: { type: String, enum: ['youtube', 'direct', null], default: null },
    videoId: { type: String, default: null, maxlength: 64 },
    url: { type: String, default: null, maxlength: 2048 },
    title: { type: String, default: null, maxlength: 200 },
    position: { type: Number, default: 0, min: 0 },
    playing: { type: Boolean, default: false },
    updatedAt: { type: Date, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false }
);

const roomSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    ownerName: { type: String, required: true, maxlength: 32 },
    participants: { type: [participantSchema], default: [] },
    playback: { type: playbackSchema, default: () => ({}) },
    controlMode: { type: String, enum: ['everyone', 'owner'], default: 'everyone' },
    closed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

roomSchema.index({ 'participants.user': 1, updatedAt: -1 });

module.exports = mongoose.models.Room || mongoose.model('Room', roomSchema);
