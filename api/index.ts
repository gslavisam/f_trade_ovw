import express from 'express';
import { apiRouter } from '../server/apiApp.ts';
import { createCorsMiddleware } from '../server/middleware.ts';

const app = express();
app.use(createCorsMiddleware());
app.use(express.json({ limit: '1mb' }));

// Mount under both /api and / to support Vercel rewrite path forwarding
app.use('/api', apiRouter);
app.use('/', apiRouter);

export default app;
