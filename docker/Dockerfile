# Image de l'organ BACnet (contexte de construction : la racine du dépôt).
#   docker compose -f docker/docker-compose.yml build
# Chaque conteneur a son propre réseau : l'organ y héberge son propre service BACnet (mode « auto »),
# sans conflit de port avec les autres conteneurs. Voir docker/README.md.
FROM node:24-bookworm-slim

# git : dépendances Spinal (GitHub) ; iputils-ping : indicateur « Ping réseau » ; lsof : vérification du port du service
RUN apt-get update \
	&& apt-get install -y --no-install-recommends git ca-certificates iputils-ping lsof \
	&& rm -rf /var/lib/apt/lists/*

RUN npm install -g --install-links https://github.com/spinalcom/spinalcom-utils.git

WORKDIR /app

# dépendances d'abord : la couche est réutilisée tant que package*.json ne change pas
COPY package.json package-lock.json ./
COPY lib ./lib
RUN spinalcom-utils i

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

ENV NODE_ENV=production \
	LAUNCH_OWN_BACNET_SERVICE=auto

CMD ["node", "--max-old-space-size=4096", "dist/index.js"]
