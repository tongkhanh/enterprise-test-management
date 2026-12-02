FROM docker:27-cli AS dockercli
FROM mcr.microsoft.com/playwright:v1.52.0-noble AS build
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
RUN npx playwright install --with-deps chromium firefox webkit
RUN npm install --no-save typescript@5.9.3 && node -e "require('typescript')"
COPY frontend/package*.json ./frontend/
RUN npm --prefix frontend ci
COPY . .
RUN npm --prefix frontend run build

ENV NODE_ENV=production
EXPOSE 5000
CMD ["node", "server.js"]

FROM build AS manual-browser
USER pwuser
ENV HOME=/tmp XDG_CONFIG_HOME=/tmp/config XDG_CACHE_HOME=/tmp/cache
CMD ["xvfb-run", "-e", "/dev/stderr", "--server-args=-screen 0 1440x900x24 -nolisten tcp", "node", "manual-browser/runtime.js"]

FROM build AS playwright-runner
ENV NODE_PATH=/app/node_modules
CMD ["sh", "-lc", "ln -s /app/node_modules /workspace/node_modules && node /app/node_modules/@playwright/test/cli.js test \"$SCRIPT_FILE\""]

FROM cypress/included:13.15.0 AS cypress-live-runner
USER root
RUN sed -i '/dl.google.com\/linux\/chrome\/deb/d; /packages.microsoft.com\/repos\/edge/d' /etc/apt/sources.list.d/*.list \
    && apt-get update && apt-get install -y --no-install-recommends ffmpeg xvfb xauth \
    && rm -rf /var/lib/apt/lists/*

FROM selenium/standalone-chrome:4.54.0-20261124 AS selenium-live-browser
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
USER seluser

FROM build AS app
