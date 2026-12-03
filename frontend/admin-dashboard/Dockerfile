# syntax=docker/dockerfile:1
# Trackora admin dashboard (Vite SPA) — multi-stage build, served by nginx.
# NOTE: Vite inlines VITE_* values at BUILD time, so set them as Railway *build* variables for this
# service (VITE_API_BASE_URL must point at the backend service's public URL; VITE_WS_BASE_URL too).
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_BASE_URL
ARG VITE_WS_BASE_URL
ARG VITE_APP_NAME
ARG VITE_APP_VERSION
RUN npm run build

FROM nginx:1.27-alpine AS runtime
# SPA routing + gzip + a /healthz endpoint. $PORT (Railway-provided) is substituted at start; nginx's
# own $uri is left literal because only $PORT is passed to envsubst.
COPY nginx.conf /etc/nginx/nginx-spa.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV PORT=8080
EXPOSE 8080
CMD ["sh", "-c", "envsubst '$PORT' < /etc/nginx/nginx-spa.template > /etc/nginx/conf.d/default.conf && nginx -g 'daemon off;'"]
