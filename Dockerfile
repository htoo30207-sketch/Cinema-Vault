FROM node:20-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates fonts-noto-core fonts-noto-extra fonts-sil-padauk fontconfig libass9 libharfbuzz0b libfribidi0 tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng && tesseract --list-langs | grep -q chi_sim && fc-cache -f && fc-match -f '%{family}\n' 'Padauk' | grep -qi 'Padauk' && rm -rf /var/lib/apt/lists/*
RUN python3 -m pip install --break-system-packages --no-cache-dir edge-tts rapidocr onnxruntime
RUN python3 -c "from rapidocr import RapidOCR; RapidOCR(); print('RapidOCR Chinese OCR ready')"
COPY package*.json ./
RUN npm install
COPY . .
# Bundle the same Noto Myanmar font for browser preview and FFmpeg/libass rendering.
RUN mkdir -p public/fonts /usr/local/share/fonts/truetype/noto-myanmar \
 && FONT_FILE="$(fc-match -f '%{file}' 'Noto Sans Myanmar')" \
 && FONT_FAMILY="$(fc-match -f '%{family}' 'Noto Sans Myanmar')" \
 && echo "Myanmar subtitle font: $FONT_FAMILY ($FONT_FILE)" \
 && echo "$FONT_FAMILY" | grep -qi 'Noto Sans Myanmar' \
 && cp "$FONT_FILE" /usr/local/share/fonts/truetype/noto-myanmar/NotoSansMyanmar.ttf \
 && cp "$FONT_FILE" public/fonts/NotoSansMyanmar.ttf \
 && fc-cache -f
RUN npm run build
ENV NODE_ENV=production
# Keep the Node heap bounded; OpenAI handles OCR/ASR inference remotely.
ENV NODE_OPTIONS=--max-old-space-size=192
ENV MALLOC_ARENA_MAX=2
ENV OMP_NUM_THREADS=1
ENV PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
