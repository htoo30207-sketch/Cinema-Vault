import asyncio
import json
import sys
import edge_tts
from edge_tts.exceptions import NoAudioReceived


async def main():
    payload = json.load(sys.stdin)
    text = payload.get("text", "").strip()
    voice = payload.get("voice", "my-MM-ThihaNeural")
    output = payload["output"]
    if not text:
        raise ValueError("No narration text provided")

    allowed_voices = {"my-MM-ThihaNeural", "my-MM-NilarNeural", "it-IT-GiuseppeMultilingualNeural"}
    if voice not in allowed_voices:
        raise ValueError("Unsupported TTS voice")

    # Edge's speech endpoint can occasionally close a valid request without
    # returning audio. Retry the same voice/text before reporting a hard error.
    last_error = None
    for attempt in range(3):
        try:
            communicate = edge_tts.Communicate(text, voice)
            await communicate.save(output)
            return
        except NoAudioReceived as error:
            last_error = error
            if attempt < 2:
                await asyncio.sleep(1 + attempt * 2)
        except Exception:
            raise

    raise RuntimeError(
        f"Edge TTS returned no audio for voice '{voice}' after 3 attempts. "
        "Check whether this voice is currently accepting the supplied text."
    ) from last_error


if __name__ == "__main__":
    asyncio.run(main())
