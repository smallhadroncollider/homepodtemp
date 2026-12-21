FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
ENV NODE_ENV=production DATA_DIR=/data NODE_NO_WARNINGS=1
EXPOSE 8585 51900
CMD ["node", "src/main.js"]
