import express from 'express';
import cors from 'cors';
import { apiRouter } from '../server/apiApp.ts';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Mount under both /api and / to support Vercel rewrite path forwarding
app.use('/api', apiRouter);
app.use('/', apiRouter);

export default app;
