import express from 'express';
import { createApp } from './app/createApp.js';
import { logRuntimeDatabase } from './db/pool.js';

const app = express();
app.use(createApp());
void logRuntimeDatabase();

export default app;
