import asyncio

from fastapi.responses import StreamingResponse


def change_stream(subscribers: set[asyncio.Event]):
    async def stream():
        signal = asyncio.Event()
        subscribers.add(signal)
        try:
            yield ": ready\n\n"
            while True:
                try:
                    await asyncio.wait_for(signal.wait(), 25)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                await asyncio.sleep(0.8)
                signal.clear()
                yield "data: changed\n\n"
        finally:
            subscribers.discard(signal)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
