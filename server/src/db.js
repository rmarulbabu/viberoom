const mongoose = require('mongoose');

async function connectDB(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error(
      'MONGODB_URI is not set. Copy server/.env.example to server/.env and set ' +
        'MONGODB_URI (e.g. mongodb://127.0.0.1:27017/viberoom for local MongoDB, ' +
        'or your MongoDB Atlas connection string).'
    );
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  return mongoose.connection;
}

module.exports = { connectDB };
