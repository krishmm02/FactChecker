// Loads Transformers.js once. MODEL_CACHE (optional) sets where the downloaded AI models are kept;
// by default they go in node_modules/@huggingface/transformers/.cache.
let mod;
export function transformers() {
  mod ??= import("@huggingface/transformers").then((m) => {
    if (process.env.MODEL_CACHE) m.env.cacheDir = process.env.MODEL_CACHE;
    return m;
  });
  return mod;
}
