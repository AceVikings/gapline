FROM node:22-slim
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm ci
COPY backend ./backend
COPY shared ./shared
WORKDIR /app/backend
ENV NODE_ENV=production
EXPOSE 8787
CMD ["npx", "tsx", "src/main.ts"]
