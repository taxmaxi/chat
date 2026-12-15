FROM node:26-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN STORE_PATH=/tmp/store.json npm test && npm run build && npm prune --omit=dev

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production STORE_PATH=/data/store.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/package.json ./
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 5180
CMD ["node", "server/index.ts"]
