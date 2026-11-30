// Loads Transformers.js once, pointing its model cache somewhere writable.
// Serverless hosts (Vercel, AWS Lambda) only allow writes under /tmp.
let mod;
export function transformers() {
  mod ??= import("@huggingface/transformers").then((m) => {
    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) m.env.cacheDir = "/tmp/transformers-cache";
    return m;
  });
  return mod;
}
