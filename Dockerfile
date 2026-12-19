FROM node:20-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates fonts-noto-core fonts-noto-extra fonts-sil-padauk fontconfig libass9 libharfbuzz0b libfribidi0 tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng && tesseract --list-langs | grep -q chi_sim && fc-cache -f && fc-match -f '%{family}\n' 'Padauk' | grep -qi 'Padauk' && rm -rf /var/lib/apt/lists/*
RUN python3 -m pip install --break-system-packages --no-cache-dir edge-tts rapidocr onnxruntime
RUN python3 -c "from rapidocr import RapidOCR; RapidOCR(); print('RapidOCR Chinese OCR ready')"
COPY package*.json ./
RUN npm install
COPY . .
# Bundle Noto Sans Myanmar and Padauk so both browser preview and libass have Myanmar glyph coverage.
RUN mkdir -p public/fonts /usr/local/share/fonts/truetype/noto-myanmar \
 && FONT_FILE="$(fc-match -f '%{file}' 'Noto Sans Myanmar:lang=my')" \
 && FONT_FAMILY="$(fc-match -f '%{family}' 'Noto Sans Myanmar:lang=my')" \
 && PADAUK_FILE="$(fc-match -f '%{file}' 'Padauk:lang=my')" \
 && PADAUK_FAMILY="$(fc-match -f '%{family}' 'Padauk:lang=my')" \
 && echo "Myanmar primary font: $FONT_FAMILY ($FONT_FILE)" \
 && echo "Myanmar fallback font: $PADAUK_FAMILY ($PADAUK_FILE)" \
 && echo "$FONT_FAMILY" | grep -qi 'Noto Sans Myanmar' \
 && echo "$PADAUK_FAMILY" | grep -qi 'Padauk' \
 && test -s "$FONT_FILE" && test -s "$PADAUK_FILE" \
 && cp "$FONT_FILE" /usr/local/share/fonts/truetype/noto-myanmar/NotoSansMyanmar.ttf \
 && cp "$PADAUK_FILE" /usr/local/share/fonts/truetype/noto-myanmar/Padauk.ttf \
 && cp "$FONT_FILE" public/fonts/NotoSansMyanmar.ttf \
 && cp "$PADAUK_FILE" public/fonts/Padauk.ttf \
 && fc-cache -f \
 && fc-match -f '%{family} %{file}\\n' 'Noto Sans Myanmar:lang=my' \
 && fc-match -f '%{family} %{file}\\n' 'Padauk:lang=my'
RUN npm run build
ENV NODE_ENV=production
# Keep the Node heap bounded; OpenAI handles OCR/ASR inference remotely.
ENV NODE_OPTIONS=--max-old-space-size=192
ENV MALLOC_ARENA_MAX=2
ENV OMP_NUM_THREADS=1
ENV PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
