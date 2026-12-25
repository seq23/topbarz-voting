// One rule only: a name used but never defined or imported. Such a line passes every test that does not run it, then fails for
// the person who does. The names below are what a Pages Function gets without importing anything.
const WORKER = ["AbortController", "AbortSignal", "Blob", "DecompressionStream", "CompressionStream", "File", "FixedLengthStream", "FormData", "HTMLRewriter", "Headers", "ReadableStream", "Request", "Response", "TextDecoder", "TextEncoder", "TransformStream", "URL", "URLSearchParams", "WritableStream", "atob", "btoa", "caches", "clearInterval", "clearTimeout", "console", "crypto", "fetch", "performance", "queueMicrotask", "setInterval", "setTimeout", "structuredClone"];

export default [
  {
    files: ["functions/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: Object.fromEntries(WORKER.map((name) => [name, "readonly"])) },
    rules: { "no-undef": "error" },
  },
];
