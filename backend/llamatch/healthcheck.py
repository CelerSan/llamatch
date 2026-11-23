"""Health check of the container (Dockerfile HEALTHCHECK): `python -m llamatch.healthcheck`.

Asks /api/health on this machine, in HTTPS when Llamatch serves it. The certificate is not
checked here (it may be self-signed): the point is only to know that the server answers."""

import ssl
import sys
import urllib.request

from llamatch.config import get_settings


def main() -> int:
    settings = get_settings()
    scheme = "https" if settings.https else "http"
    url = f"{scheme}://127.0.0.1:{settings.port}/api/health"
    context = ssl._create_unverified_context() if settings.https else None  # noqa: S323
    try:
        with urllib.request.urlopen(url, timeout=4, context=context) as response:
            return 0 if response.status == 200 else 1
    except OSError as exc:
        print(f"Llamatch ne répond pas sur {url} : {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
