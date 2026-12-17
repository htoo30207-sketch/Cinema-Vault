import json
import os
import sys
from contextlib import redirect_stdout

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

from rapidocr import RapidOCR


def main():
    image_paths = sys.argv[1:]
    if not image_paths:
        raise SystemExit("No image paths provided")

    results = []
    # RapidOCR emits informational logs during model initialization; keep stdout JSON-only for Node.
    with redirect_stdout(sys.stderr):
        engine = RapidOCR()
        for image_path in image_paths:
            result = engine(image_path)
            texts = list(result.txts or ())
            scores = list(result.scores or ())
            accepted = []
            accepted_scores = []
            for text, score in zip(texts, scores):
                value = str(text or "").strip()
                confidence = float(score)
                if value and confidence >= 0.65:
                    accepted.append(value)
                    accepted_scores.append(confidence)
            results.append({
                "text": "".join(accepted),
                "confidence": min(accepted_scores) if accepted_scores else None,
            })

    print(json.dumps(results, ensure_ascii=False))


if __name__ == "__main__":
    main()
