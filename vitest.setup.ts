import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Node 25+ defines its own Web Storage globals. Its `localStorage` is undefined
// unless node runs with --localstorage-file, and both shadow jsdom's, so in the
// jsdom environment `window.localStorage` would be undefined (CI runs node:26).
// Point them back at the jsdom window's storage. Node-environment test files
// have no jsdom window and are left alone.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;
if (jsdomWindow) {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: true,
      get: () => jsdomWindow[name],
    });
  }
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
