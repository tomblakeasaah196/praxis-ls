/**
 * Test stub for `virtual:pwa-register`, which vite-plugin-pwa writes at build
 * time and which therefore does not exist under vitest. It only has to be there
 * for the import to resolve: a test of the worker's registration mocks it.
 */
export function registerSW(): never {
  throw new Error("virtual:pwa-register stub was called: the test should vi.mock() this module.");
}
