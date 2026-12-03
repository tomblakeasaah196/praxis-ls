/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** The platform API, when it is not this origin (the ops server's build). */
  readonly VITE_PLATFORM_API_BASE?: string;
  /** The ops server's watch service, beside the console (only on the ops server). */
  readonly VITE_OPS_WATCH_BASE?: string;
}
