# syntax=docker/dockerfile:1
FROM node:20-alpine@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa AS build
RUN npm ci
FROM --platform=$BUILDPLATFORM nginx:1.27@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
COPY --from=build /app/dist /usr/share/nginx/html
FROM scratch
FROM build
# FROM redis:7@sha256:0000000000000000000000000000000000000000000000000000000000000000
