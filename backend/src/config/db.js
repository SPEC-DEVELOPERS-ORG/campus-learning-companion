import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../shared/utils/logger.js';

/**
 * Structural database connection helper for MongoDB Atlas + Mongoose.
 * Connection is skipped when MONGODB_URI is not configured yet.
 */
export async function connectDB() {
  if (!env.mongodbUri) {
    logger.warn('MONGODB_URI is not set. Skipping database connection.');
    return null;
  }

  const connection = await mongoose.connect(env.mongodbUri);
  logger.info('Connected to MongoDB Atlas');
  return connection;
}
