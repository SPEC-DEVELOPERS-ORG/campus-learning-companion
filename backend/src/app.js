import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import authRoutes from './modules/auth/auth.routes.js';
import academicRoutes from './modules/academic/academic.routes.js';
import requestRoutes from './modules/request/request.routes.js';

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

// Module 1 (Authentication) routes
app.use('/api/v1/auth', authRoutes);

// Module 2 (Academic Structure) routes
app.use('/api/v1', academicRoutes);

// Module 5 (Request Center) routes
app.use('/api/v1/requests', requestRoutes);

// Additional module routes (/library, /moderation, /ai, /buildlab)
// will be mounted here as they are implemented.

app.use(errorHandler);

export default app;
