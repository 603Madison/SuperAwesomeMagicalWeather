// Node ESM hook for the vector runner (web/test/storm-v2.test.mjs): the app sources import each
// other extension-less — Vite's moduleResolution "bundler" style, the house convention — which
// Node's ESM loader rejects. This hook retries a failed relative import with ".ts", and Node's
// TypeScript loading (npm test runs it with --experimental-transform-types, for the Formatter's
// parameter-property constructor) then runs the port as-is. Registered by test/register-hooks.mjs.
//
// WHY not .ts extensions in src/: every other lib/component file (and the vite build) uses
// extension-less imports; the ports must read like the codebase, so the loader bends, not src/.

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".")) {
      return await next(`${specifier}.ts`, context);
    }
    throw error;
  }
}
