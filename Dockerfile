# TruthRadar: runs anywhere Docker runs (Hugging Face Spaces, Render, Railway, Fly.io, a VPS).
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=7860 HF_HOME=/app/.cache
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Bake the two local AI models into the image so the first check doesn't wait for a download
RUN node -e "Promise.all([import('./src/semantic.js').then(m=>m.warmupEmbeddings()),import('./src/nli.js').then(m=>m.warmupNLI())]).then(()=>process.exit(0))"
# Hugging Face Spaces runs containers as uid 1000
RUN chown -R 1000:1000 /app
USER 1000
EXPOSE 7860
CMD ["node", "server.js"]
