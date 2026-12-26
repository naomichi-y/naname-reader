FROM node:24-slim AS deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY vite.config.js ./
COPY web ./web
RUN npm run build

# compose.yaml mounts the code. Only the dependencies live in the image, so rebuild after changing package.json
FROM deps AS development
# Let Vite write the built app (dist) and the temporary files it makes when reading its config
RUN mkdir /data dist node_modules/.vite-temp && chown node:node /data /src dist node_modules/.vite-temp
USER node
ENV DB_PATH=/data/naname-reader.db PORT=3000
EXPOSE 3000
# Build once first, then start watching, so the app is there when the server starts
CMD ["sh", "-c", "npx vite build && (npx vite build --watch &) && exec node --watch server/index.js"]

FROM node:24-slim AS production
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /src/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
ENV DB_PATH=/data/naname-reader.db PORT=3000
EXPOSE 3000
CMD ["node", "server/index.js"]
