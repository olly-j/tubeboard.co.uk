FROM node:22.21.1-slim

ARG TUBEBOARD_GIT_SHA=unknown

ENV NODE_ENV=production
ENV PORT=8080
ENV SITE_DIR=.
ENV LIVE_ACTIVITY_DATA_FILE=/data/live-activities.json
ENV TUBEBOARD_GIT_SHA=${TUBEBOARD_GIT_SHA}

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server ./server
COPY contracts ./contracts
COPY public/timetable-publications ./public/timetable-publications
COPY certificates ./certificates
COPY assets/fonts ./assets/fonts
COPY assets/product ./assets/product
COPY assets/tubeboard-icon-v3-32.png assets/tubeboard-icon-v3-180.png assets/tubeboard-icon-v3-512.png assets/tubeboard-og-20260724.png assets/tubeboard-og-v1-1-20260825.png ./assets/
COPY .well-known ./.well-known
COPY index.html privacy.html support.html train-v1.html 404.html styles-20260820.css site-20260724.js train-20260830-v2.css train-20260830-v2.js train-20261215-v3.js styles-20261228-v3.css pages-20261228-v3.css accordion-links-20261228.js train-20261228-v4.js qrcodegen-20261228.js robots.txt sitemap.xml .nojekyll ./

EXPOSE 8080

CMD ["node", "server/index.js"]
