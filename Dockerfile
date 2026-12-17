FROM node:26-alpine

WORKDIR /app

RUN chown node:node /app

USER node

COPY --chown=node:node package*.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma

RUN npm install

COPY --chown=node:node . .

# Owned by node so the anonymous /app/.next volume in docker-compose is writable.
RUN mkdir -p .next

EXPOSE 3000

CMD ["npm", "run", "dev"]
