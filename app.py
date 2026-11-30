"""
Hugging Face Spaces (Gradio SDK) launcher for TruthRadar.

The Gradio SDK runs `python app.py` and expects a web server on port 7860. TruthRadar is a Node.js app,
so this file:
  1. downloads a Node.js 24 runtime (checksum-verified) if the machine has no suitable `node`,
  2. installs the app's npm dependencies,
  3. starts `node server.js` on an internal port, and
  4. serves port 7860 as a reverse proxy to it, streaming the live progress events of a check.

Locally you don't need this file: just run `npm start`.
"""
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import Response, StreamingResponse

ROOT = Path(__file__).resolve().parent
PUBLIC_PORT = int(os.environ.get("PORT", "7860"))
NODE_PORT = int(os.environ.get("NODE_PORT", "7861"))
NODE_LINE = "latest-v24.x"
MIN_NODE = (22, 22)


def log(msg):
    print(f"[launcher] {msg}", flush=True)


def node_ok(node):
    try:
        v = subprocess.run([node, "-v"], capture_output=True, text=True, timeout=20).stdout.strip()
        major, minor = (int(x) for x in v.lstrip("v").split(".")[:2])
        return (major, minor) >= MIN_NODE
    except Exception:
        return False


def ensure_node():
    """Return the bin directory of a suitable Node.js, downloading one if needed."""
    system = shutil.which("node")
    if system and node_ok(system):
        return Path(system).parent
    dest = ROOT / ".node"
    for d in dest.glob("node-v*-linux-x64"):
        if node_ok(str(d / "bin" / "node")):
            return d / "bin"
    if not sys.platform.startswith("linux"):
        sys.exit("Node.js >= 22.22 is required: install it from nodejs.org, or run `npm start` directly.")
    base = f"https://nodejs.org/dist/{NODE_LINE}/"
    sums = urllib.request.urlopen(base + "SHASUMS256.txt", timeout=60).read().decode()
    m = re.search(r"^([0-9a-f]{64})\s+(node-v[\d.]+-linux-x64\.tar\.xz)$", sums, re.M)
    if not m:
        sys.exit("Could not find a Linux x64 Node.js build to download.")
    digest, name = m.groups()
    log(f"downloading {name}")
    data = urllib.request.urlopen(base + name, timeout=300).read()
    if hashlib.sha256(data).hexdigest() != digest:
        sys.exit("Node.js download failed its checksum; refusing to use it.")
    dest.mkdir(exist_ok=True)
    tmp = dest / name
    tmp.write_bytes(data)
    with tarfile.open(tmp) as t:
        t.extractall(dest, filter="data")
    tmp.unlink()
    return dest / name.removesuffix(".tar.xz") / "bin"


def start_node():
    bin_dir = ensure_node()
    env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}", "PORT": str(NODE_PORT)}
    env.setdefault("HF_HOME", str(ROOT / ".cache"))
    npm = str(bin_dir / ("npm.cmd" if os.name == "nt" else "npm"))
    if not (ROOT / "node_modules").exists():
        log("installing npm dependencies (first boot only)…")
        subprocess.run([npm, "ci", "--omit=dev", "--no-audit", "--no-fund"], cwd=ROOT, env=env, check=True)
    log(f"starting TruthRadar on internal port {NODE_PORT}")
    proc = subprocess.Popen([str(bin_dir / "node"), "server.js"], cwd=ROOT, env=env)
    for _ in range(240):
        if proc.poll() is not None:
            sys.exit(f"TruthRadar exited during startup (code {proc.returncode}).")
        try:
            if httpx.get(f"http://127.0.0.1:{NODE_PORT}/api/status", timeout=2).status_code == 200:
                log("TruthRadar is up")
                return proc
        except httpx.HTTPError:
            pass
        time.sleep(0.5)
    sys.exit("TruthRadar did not start within 2 minutes.")


# ---------------------------------------------------------------- reverse proxy
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
client = httpx.AsyncClient(base_url=f"http://127.0.0.1:{NODE_PORT}", timeout=httpx.Timeout(None, connect=10))
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate", "host", "content-length"}


@app.api_route("/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def proxy(path: str, request: Request):
    headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP}
    # keep the visitor's real IP so the per-visitor rate limit works behind the Space's proxy
    client_ip = request.client.host if request.client else ""
    prior = request.headers.get("x-forwarded-for")
    headers["x-forwarded-for"] = f"{prior}, {client_ip}" if prior else client_ip
    upstream = client.build_request(request.method, "/" + path, params=request.query_params, headers=headers, content=await request.body())
    resp = await client.send(upstream, stream=True)
    out_headers = {k: v for k, v in resp.headers.items() if k.lower() not in HOP}
    if resp.headers.get("content-type", "").startswith("text/event-stream"):
        out_headers["x-accel-buffering"] = "no"  # don't let a proxy buffer the live progress stream

        async def body():
            try:
                async for chunk in resp.aiter_raw():
                    yield chunk
            finally:
                await resp.aclose()

        return StreamingResponse(body(), status_code=resp.status_code, headers=out_headers)
    data = await resp.aread()
    await resp.aclose()
    return Response(data, status_code=resp.status_code, headers=out_headers)


# ZeroGPU hardware refuses to start a Space unless it declares a @spaces.GPU function and sends a startup
# report when the web server boots (Gradio normally does both). TruthRadar runs entirely on CPU, so declare a
# no-op GPU function and attach the `spaces` middleware that sends the report. On CPU hardware or locally,
# `spaces` is absent or inactive and this does nothing.
try:
    import spaces
    from spaces.zero.gradio import setup_middleware

    @spaces.GPU
    def _zerogpu_placeholder():
        return None

    setup_middleware(app)
except Exception as e:  # noqa: BLE001
    if os.environ.get("SPACES_ZERO_GPU"):
        log(f"ZeroGPU setup failed: {e}")


if __name__ == "__main__":
    node = start_node()
    try:
        uvicorn.run(app, host="0.0.0.0", port=PUBLIC_PORT, log_level="warning", proxy_headers=True, forwarded_allow_ips="*")
    finally:
        node.terminate()
