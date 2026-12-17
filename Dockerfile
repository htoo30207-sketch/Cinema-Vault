FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache ffmpeg python3 py3-pip tesseract-ocr tesseract-ocr-data-chi_sim tesseract-ocr-data-eng && python3 -m pip install --break-system-packages --no-cache-dir edge-tts
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build
ENV NODE_ENV=production
ENV PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
