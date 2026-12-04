import 'dotenv/config';
import { productName } from '../../shared/labels.js';
import { createApp } from './app/createApp.js';
import { logRuntimeDatabase } from './db/pool.js';

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '0.0.0.0';

createApp().listen(port, host, () => {
  console.log(`${productName} API listening on http://${host}:${port}`);
  void logRuntimeDatabase();
});
