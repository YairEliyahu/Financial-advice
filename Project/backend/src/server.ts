import 'dotenv/config';
import { productName } from '../../shared/labels.ts';
import { createApp } from './app/createApp.js';

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '0.0.0.0';

createApp().listen(port, host, () => {
  console.log(`${productName} API listening on http://${host}:${port}`);
});
