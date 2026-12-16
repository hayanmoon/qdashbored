FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci

COPY . .
RUN npm run build

ENV HOST=0.0.0.0
ENV PORT=3001
EXPOSE 3001

VOLUME ["/app/data"]

CMD ["npm", "run", "start:server"]
