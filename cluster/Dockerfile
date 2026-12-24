# One image for every process of the railway: a node, or the plant with `node cluster/plant.ts`, or
# the judge with `node cluster/judge.ts`. Built from the repository root by
# docker-compose.cluster.yml, so it runs this checkout.

# The build: every dev dependency, then dist/ and the panel's page.
FROM node:26-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# What the processes load, at the lockfile's versions: the app's own dependencies, and pg, which is
# a dev dependency here since src/ never imports it. None of the other dev dependencies.
RUN mkdir /deps && cd /deps && npm init -y >/dev/null \
  && version() { node -p "require('/src/node_modules/$1/package.json').version"; } \
  && npm install --no-audit --no-fund \
    "@kylewillett/troupe@$(version @kylewillett/troupe)" "zod@$(version zod)" "pg@$(version pg)"
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build
COPY site ./site
RUN npm run cluster:page

# What runs. The processes import the app by its own name, which package.json gives them.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /src/package.json ./
COPY --from=build /src/dist ./dist
COPY --from=build /deps/node_modules ./node_modules
COPY cluster ./cluster
# Where cluster/plant.ts serves it from.
COPY --from=build /src/site/cluster/dist ./site/cluster/dist
COPY layouts ./layouts
COPY timetables ./timetables
# Where the plant keeps its record: a volume, which starts with this folder's owner.
RUN mkdir /record && chown node:node /record
USER node
CMD ["node", "cluster/node.ts"]
