"""Run the backend with uvicorn: `python -m llamatch [--reload]`."""

import sys

import uvicorn

from llamatch.config import get_settings
from llamatch.tls import TLSError, ensure_certificate


def main() -> None:
    settings = get_settings()
    options: dict = {}
    if settings.https:
        try:
            certificate = ensure_certificate(settings)
        except TLSError as exc:
            sys.exit(f"❌ {exc}")
        options = {
            "ssl_certfile": str(certificate.cert_file),
            "ssl_keyfile": str(certificate.key_file),
        }
    uvicorn.run(
        "llamatch.main:app",
        host=settings.host,
        port=settings.port,
        reload="--reload" in sys.argv,
        log_level=settings.log_level.lower(),
        # The application reads X-Forwarded-* itself, from LLAMATCH_TRUSTED_PROXIES only.
        proxy_headers=False,
        **options,
    )


if __name__ == "__main__":
    main()
