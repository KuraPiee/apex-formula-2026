# Apex Formula 2026 - Colyseus Çok Oyunculu Sunucu
FROM node:22-alpine

WORKDIR /app

# Colyseus bağımlılıkları için git gerekli (node:22-alpine içinde varsayılan değil)
RUN apk add --no-cache git

# Bağımlılıkları yükle (NODE_ENV=production olsa bile TypeScript ve @types paketleri dahil)
COPY package.json ./
RUN npm install --include=dev

# Kaynak dosyalarını kopyala, derle ve dev bağımlılıklarını temizle
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Çalışma zamanı ayarları (Render kendi PORT değerini otomatik enjekte eder)
ENV NODE_ENV=production

EXPOSE 2567

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 2567) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
