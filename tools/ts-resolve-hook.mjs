// Lets the tools/*.mjs scripts import src/**/*.ts under `node --experimental-strip-types`:
// extensionless relative imports (as written for Vite/TS) are retried with a .ts suffix.
import { register } from 'node:module';

const hook = `export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (err) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.(ts|js|mjs|cjs|json)$/i.test(spec)) return next(spec + '.ts', ctx);
    throw err;
  }
}`;
register('data:text/javascript,' + encodeURIComponent(hook), import.meta.url);
