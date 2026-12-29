FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY package.json package-lock.json LICENSE NOTICE ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src/ src/
COPY plugins/stanleydapps-community/scripts/tools.json plugins/stanleydapps-community/scripts/
COPY public/ public/
ENV DATA_DIR=/data BIND=0.0.0.0
USER node
EXPOSE 8787
CMD ["node","src/server.js"]
