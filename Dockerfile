FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.base.json ./
COPY packages ./packages
COPY examples ./examples
RUN npm ci && npm run build
EXPOSE 3000
CMD ["node", "examples/playground/dist/server.js"]
