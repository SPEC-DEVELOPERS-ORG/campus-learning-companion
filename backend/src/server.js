import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { logger } from './shared/utils/logger.js';
import { abortActiveStreams } from './modules/ai/ai.controller.js';

// Bounded grace period for active HTTP requests to finish during shutdown
// after active SSE streams are aborted.
const SHUTDOWN_TIMEOUT_MS = 5000;

async function startServer() {
  try {
    await connectDB();

    const server = app.listen(env.port, () => {
      logger.info(`Backend server listening on port ${env.port} (${env.nodeEnv || 'unknown'})`);
    });

    let isShuttingDown = false;
    const shutdown = () => {
      if (isShuttingDown) {
        return;
      }
      isShuttingDown = true;

      logger.info('Shutting down backend server...');
      abortActiveStreams();
      server.closeIdleConnections?.();

      const forceExitTimer = setTimeout(() => {
        logger.warn('Graceful shutdown timed out; forcing open connections closed.');
        server.closeAllConnections?.();
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);
      forceExitTimer.unref?.();

      server.close(() => {
        clearTimeout(forceExitTimer);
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
