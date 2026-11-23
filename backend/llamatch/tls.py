"""HTTPS of the production server (step 31, corrected).

Three ways, chosen with LLAMATCH_* settings:
- your own certificate: LLAMATCH_TLS_CERT_FILE and LLAMATCH_TLS_KEY_FILE (paths inside the
  container, e.g. /data/certs/fullchain.pem);
- otherwise a self-signed certificate created at first start in <data>/tls/ (never in the
  image), for localhost, 127.0.0.1, ::1, the machine name, its local network address when
  Llamatch listens on the local network, and the names of LLAMATCH_TLS_HOSTS; created again
  when that list changes;
- behind a reverse proxy that does HTTPS (Caddy, Nginx, Traefik): LLAMATCH_HTTPS=false, the
  proxy talks plain HTTP to Llamatch on this machine (see LLAMATCH_TRUSTED_PROXIES).
Made with the `cryptography` library, already used for the API keys: no external program."""

import datetime as dt
import ipaddress
import logging
import socket
from dataclasses import dataclass
from pathlib import Path

from llamatch.config import Settings

logger = logging.getLogger(__name__)

VALID_DAYS = 825  # longest validity browsers accept for a server certificate


class TLSError(RuntimeError):
    """The HTTPS certificate cannot be used (message in French, shown at start-up)."""


@dataclass(frozen=True)
class Certificate:
    cert_file: Path
    key_file: Path
    self_signed: bool


def names_for(settings: Settings) -> list[str]:
    """Names and addresses the self-signed certificate covers."""
    names = ["localhost", "127.0.0.1", "::1"]
    machine = socket.gethostname()
    if machine:
        names += [machine, f"{machine}.local"]
    if settings.host not in ("127.0.0.1", "localhost", "::1"):
        names += local_addresses()
        if settings.host not in ("0.0.0.0", "::"):
            names.append(settings.host)
    names += [n.strip() for n in settings.tls_hosts.split(",") if n.strip()]
    return list(dict.fromkeys(n.lower() for n in names))


def local_addresses() -> list[str]:
    """The machine's main local network address (the one its default route uses). No packet
    is sent: connecting a UDP socket only chooses the outgoing address."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("192.0.2.1", 9))  # TEST-NET-1: never routed anywhere
            address = probe.getsockname()[0]
    except OSError:
        return []
    return [] if address.startswith("127.") else [address]


def ensure_certificate(settings: Settings) -> Certificate:
    """The certificate to serve HTTPS with: the one given in the settings, else the
    self-signed one of the data folder (created, or created again when the names changed)."""
    if settings.tls_cert_file or settings.tls_key_file:
        cert, key = Path(settings.tls_cert_file), Path(settings.tls_key_file)
        missing = [str(p) for p in (cert, key) if not settings.tls_cert_file or not p.is_file()]
        if not settings.tls_cert_file or not settings.tls_key_file or missing:
            raise TLSError(
                "Certificat HTTPS introuvable : LLAMATCH_TLS_CERT_FILE et LLAMATCH_TLS_KEY_FILE "
                "doivent désigner deux fichiers lisibles dans le conteneur "
                f"({', '.join(missing) or 'chemin vide'})."
            )
        return Certificate(cert, key, self_signed=False)

    folder = settings.data_dir / "tls"
    cert, key, recorded = folder / "cert.pem", folder / "key.pem", folder / "names.txt"
    names = names_for(settings)
    wanted = "\n".join(names)
    if cert.is_file() and key.is_file() and recorded.is_file():
        if recorded.read_text() == wanted:
            return Certificate(cert, key, self_signed=True)
        logger.info("HTTPS: names changed, creating a new self-signed certificate")
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o700)
    cert_pem, key_pem = self_signed(names)
    key.write_bytes(key_pem)
    key.chmod(0o600)
    cert.write_bytes(cert_pem)
    recorded.write_text(wanted)
    logger.info("HTTPS: self-signed certificate created for %s", ", ".join(names))
    return Certificate(cert, key, self_signed=True)


def self_signed(names: list[str]) -> tuple[bytes, bytes]:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, names[0]),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Llamatch (auto-signé)"),
        ]
    )
    alternatives: list[x509.GeneralName] = []
    for name in names:
        try:
            alternatives.append(x509.IPAddress(ipaddress.ip_address(name)))
        except ValueError:
            alternatives.append(x509.DNSName(name))
    now = dt.datetime.now(dt.UTC)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=VALID_DAYS))
        .add_extension(x509.SubjectAlternativeName(alternatives), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .sign(key, hashes.SHA256())
    )
    key_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return certificate.public_bytes(serialization.Encoding.PEM), key_pem


def trusted_proxies(settings: Settings) -> list[str]:
    """Addresses whose X-Forwarded-For / X-Forwarded-Proto headers are believed."""
    return [p.strip() for p in settings.trusted_proxies.split(",") if p.strip()]


__all__ = ["Certificate", "TLSError", "ensure_certificate", "names_for", "trusted_proxies"]
