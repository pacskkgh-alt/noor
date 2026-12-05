# حاوية منصة نور على Cloudflare Containers
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY vite.config.mjs ./
COPY client ./client
RUN npm ci --no-audit --no-fund
COPY . .
ENV PORT=8080 NOOR_STORAGE=r2 NOOR_R2_URL=http://noor.r2 NOOR_DATA=/data
EXPOSE 8080
CMD ["node", "--max-old-space-size=3072", "boot.js"]
