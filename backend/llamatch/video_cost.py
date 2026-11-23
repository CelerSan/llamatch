"""What a video read natively costs a model, in tokens (step 29f).

Measured on the real server, never written in the code: it depends on the model and on the
server's settings. Measured on llama.cpp with Qwen3.6 (step 29f), the cost does not depend on
the video's frame rate and has no fixed part: per second, it grows with the number of pixels of
a picture; beyond a total the server lowers the pictures' size, which caps the cost
(1280×720: 888 tokens a second up to 10 s, but 11 960 for 30 s instead of 26 640). So:

    tokens ≈ min(duration × (per_pixel × width × height + per_second), max_tokens)

found with three test videos: a small and a large picture (2 s each), then a long large one
(20 s) to see whether the server caps it.
The rule of each model is stored under "video_costs" in app_settings and measured again from
Administration > Modèles (« Mesurer le coût des vidéos »)."""

import base64
import io
import math
from dataclasses import asdict, dataclass

import anyio
from sqlmodel import Session

from llamatch.app_settings import get_setting, set_setting
from llamatch.llm.openai_compat import OpenAICompatClient
from llamatch.models import utc_now

SETTING_KEY = "video_costs"
# The two test videos: each colour shown for a second, then the next one.
SECONDS = 2
SMALL = (320, 240)
LARGE = (1280, 720)
LONG_SECONDS = 20  # LARGE: 17 760 tokens without a cap on the developer's server


@dataclass(frozen=True)
class VideoCost:
    per_pixel: float  # tokens per second, per pixel of a picture
    per_second: float  # tokens per second whatever the picture
    measured_at: str  # ISO date (UTC)
    max_tokens: int | None = None  # the server's cap for one video (None: none seen)

    def estimate(self, duration: float | None, width: int | None, height: int | None) -> int | None:
        if not duration or not width or not height:
            return None
        tokens = math.ceil(duration * (self.per_pixel * width * height + self.per_second))
        return min(tokens, self.max_tokens) if self.max_tokens else tokens


def key(provider_id: int, model_id: str) -> str:
    return f"{provider_id}::{model_id}"


def load(session: Session, provider_id: int, model_id: str) -> VideoCost | None:
    found = get_setting(session, SETTING_KEY)
    rule = found.get(key(provider_id, model_id)) if isinstance(found, dict) else None
    try:
        return VideoCost(**rule) if isinstance(rule, dict) else None
    except TypeError:
        return None


def save(session: Session, provider_id: int, model_id: str, cost: VideoCost) -> None:
    found = get_setting(session, SETTING_KEY)
    rules = dict(found) if isinstance(found, dict) else {}
    rules[key(provider_id, model_id)] = asdict(cost)
    set_setting(session, SETTING_KEY, rules)


def test_video(width: int, height: int, seconds: int = SECONDS) -> bytes:
    """A real little MP4 (H.264), one plain colour a second."""
    import av
    from PIL import Image

    colours = [(220, 20, 20), (20, 200, 20), (20, 20, 220), (220, 220, 20)]
    out = io.BytesIO()
    with av.open(out, mode="w", format="mp4") as container:
        stream = container.add_stream("libx264", rate=10)
        stream.width, stream.height, stream.pix_fmt = width, height, "yuv420p"
        for i in range(10 * seconds):
            picture = Image.new("RGB", (width, height), colours[(i // 10) % len(colours)])
            for packet in stream.encode(av.VideoFrame.from_image(picture)):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    return out.getvalue()


async def measure(client: OpenAICompatClient, model: str) -> VideoCost:
    """Asks the server how many tokens it reads for a question alone, then with each test
    video (answers of one token). Raises ProviderError when the server refuses."""
    question = {"type": "text", "text": "Décris."}
    alone = await client.prompt_tokens(model, [question])

    async def video_tokens(size: tuple[int, int], seconds: int) -> int:
        data = await anyio.to_thread.run_sync(test_video, size[0], size[1], seconds)
        url = "data:video/mp4;base64," + base64.b64encode(data).decode()
        tokens = await client.prompt_tokens(
            model, [question, {"type": "video_url", "video_url": {"url": url}}]
        )
        return max(0, tokens - alone)

    per_second = [await video_tokens(size, SECONDS) / SECONDS for size in (SMALL, LARGE)]
    pixels = (SMALL[0] * SMALL[1], LARGE[0] * LARGE[1])
    per_pixel = max(0.0, (per_second[1] - per_second[0]) / (pixels[1] - pixels[0]))
    base = max(0.0, per_second[0] - per_pixel * pixels[0])
    rule = VideoCost(
        per_pixel=round(per_pixel, 9),
        per_second=round(base, 3),
        measured_at=utc_now().isoformat(timespec="seconds"),
    )
    expected = rule.estimate(LONG_SECONDS, *LARGE) or 0
    long = await video_tokens(LARGE, LONG_SECONDS)
    capped = long < 0.95 * expected  # clearly less than the rule: the server capped it
    return VideoCost(**{**asdict(rule), "max_tokens": long if capped else None})
