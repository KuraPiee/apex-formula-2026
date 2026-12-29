# Apex Formula 2026 - Colyseus Çok Oyunculu Sunucu
FROM node:22-alpine

WORKDIR /app

# Bağımlılıkları kopyala ve yükle
COPY package.json ./
RUN npm install --omit=dev && npm install --no-save typescript

# Kaynak dosyalarını kopyala ve derle
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc -p tsconfig.json --noEmit false --outDir dist --module ESNext --moduleResolution node --target ES2022

# Çalışma zamanı ayarları
ENV NODE_ENV=production
ENV PORT=2567

EXPOSE 2567

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 2567) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
