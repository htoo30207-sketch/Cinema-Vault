FROM node:20-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libavcodec-dev libavformat-dev libavutil-dev libswresample-dev python3 python3-pip cmake build-essential git curl ca-certificates tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng tesseract-ocr-mya fonts-noto-core fonts-noto-extra fontconfig && tesseract --list-langs | grep -Fx mya && rm -rf /var/lib/apt/lists/*
RUN python3 -m pip install --break-system-packages --no-cache-dir edge-tts
RUN git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git /opt/whisper.cpp \
    && cmake -S /opt/whisper.cpp -B /opt/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DWHISPER_COMMON_FFMPEG=ON -DGGML_NATIVE=OFF -DGGML_AVX=OFF -DGGML_AVX2=OFF -DGGML_AVX512=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_SSE42=ON -DGGML_BMI2=OFF \
    && cmake --build /opt/whisper.cpp/build --config Release -j"$(nproc)" \
    && sh /opt/whisper.cpp/models/download-ggml-model.sh tiny \
    && /opt/whisper.cpp/build/bin/whisper-quantize /opt/whisper.cpp/models/ggml-tiny.bin /opt/whisper.cpp/models/ggml-tiny-q4_0.bin q4_0 \
    && rm /opt/whisper.cpp/models/ggml-tiny.bin
ENV WHISPER_BIN=/opt/whisper.cpp/build/bin/whisper-cli
ENV WHISPER_MODEL=/opt/whisper.cpp/models/ggml-tiny-q4_0.bin
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build
ENV NODE_ENV=production
# Keep the Node heap bounded so native FFmpeg/Whisper workers retain headroom on 512 MiB instances.
ENV NODE_OPTIONS=--max-old-space-size=192
ENV MALLOC_ARENA_MAX=2
ENV OMP_NUM_THREADS=1
ENV PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
