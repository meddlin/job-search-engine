FROM node:26-alpine

WORKDIR /app

COPY package*.json prisma.config.ts ./
COPY prisma ./prisma

RUN npm install

COPY . .

EXPOSE 3000

CMD ["npm", "run", "dev"]
