import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { logger } from './shared/utils/logger.js';

async function startServer() {
  try {
    await connectDB();

    const server = app.listen(env.port, () => {
      logger.info(`Backend server listening on port ${env.port} (${env.nodeEnv || 'unknown'})`);
    });

    const shutdown = () => {
      logger.info('Shutting down backend server...');
      server.close(() => {
        process.exit(0);
      });
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    logger.error('Failed to start backend server', { message: error.message });
    process.exit(1);
  }
}

startServer();
