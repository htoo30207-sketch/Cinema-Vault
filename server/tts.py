import asyncio
import json
import sys
import edge_tts

async def main():
    payload = json.load(sys.stdin)
    text = payload.get("text", "").strip()
    voice = payload.get("voice", "my-MM-ThihaNeural")
    output = payload["output"]
    if not text:
        raise ValueError("No narration text provided")
    if voice != "my-MM-ThihaNeural":
        raise ValueError("Only the approved Thiha Burmese voice is enabled")
    communicate = edge_tts.Communicate(text, voice)
    await communicate.save(output)

if __name__ == "__main__":
    asyncio.run(main())
