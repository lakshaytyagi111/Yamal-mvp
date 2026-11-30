FROM node:20-bookworm-slim
WORKDIR /app
COPY . .
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/* && npm install && npm run build --workspace @yamal/interaction
EXPOSE 4005
CMD ["npm", "run", "start", "--workspace", "@yamal/interaction"]
