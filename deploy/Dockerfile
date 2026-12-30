# TvRemote — sıfır bağımlılık, sadece Node runtime gerekir.
FROM node:20-alpine

WORKDIR /app

# Yalnızca çalışma zamanı için gereken dosyalar (data/ ayrı volume ile bağlanır)
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public

ENV PORT=7669 \
    HOST=0.0.0.0 \
    NODE_ENV=production

EXPOSE 7669

# Sinyal yakalanabilsin diye exec form
CMD ["node", "server.js"]