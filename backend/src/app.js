import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import aiRouter from './modules/ai/ai.routes.js';

const app = express();

app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json());
app.use(cookieParser());
app.use(requestIdMiddleware);

// Health check for scaffolding verification
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'campus-learning-companion-backend',
      requestId: req.requestId,
    },
  });
});

// AI Assistant routes (POST /api/v1/ai/ask)
app.use('/api/v1/ai', aiRouter);

// Remaining module routes (/api/v1/auth, /academic, /library, /moderation, /requests, /buildlab)
// will be mounted here once implemented.

app.use(errorHandler);

export default app;
