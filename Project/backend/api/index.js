// Production entry. `npm run build` compiles Project/shared into dist/**/*.js.
// Node loads those files; it never imports a .ts module.
export { default } from '../dist/backend/src/vercelHandler.js';
