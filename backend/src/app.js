import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import authRoutes from './modules/auth/auth.routes.js';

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

// Module routes
app.use('/api/v1/auth', authRoutes);

// Additional module routes (/api/v1/academic, /library, /moderation, /requests, /ai, /buildlab)
// will be mounted here as they are implemented.

app.use(errorHandler);

export default app;
