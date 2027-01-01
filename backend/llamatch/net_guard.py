"""Which addresses Llamatch may call (step 33b): LLM providers, MCP servers, speech and
transcription servers. These addresses are typed by an administrator; without a guard, they
could make the server reach places it should not (SSRF).

- Always refused: cloud metadata addresses (169.254.169.254…), link-local, unspecified,
  multicast and reserved addresses — never a real LLM server.
- Refused too when LLAMATCH_BLOCK_PRIVATE_URLS=true (an instance open to the Internet): this
  machine (loopback, "localhost"), the local network (10/8, 172.16/12, 192.168/16, fc00::/7)
  and shared addresses (100.64/10). Off by default: a local LLM server (llama-server,
  Ollama…) is the usual case.

Two checks:
- when an address is saved (check_url): addresses written as numbers, and "localhost";
- at each connection (GuardedTransport): the name is resolved and every address it gives is
  checked. A name that cannot be resolved goes on (the connection then fails by itself).
The connection resolves the name once more: a DNS server answering differently between the
two lookups (rebinding) is not stopped. Acceptable for addresses only administrators set."""

import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import httpx
import httpx2

from llamatch.config import get_settings
from llamatch.i18n import t

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

# Cloud metadata services (AWS, GCP, Azure, OpenStack: 169.254.169.254; AWS IPv6; Alibaba).
METADATA = {
    ipaddress.ip_address("169.254.169.254"),
    ipaddress.ip_address("fd00:ec2::254"),
    ipaddress.ip_address("100.100.100.200"),
}
SHARED = ipaddress.ip_network("100.64.0.0/10")  # carrier-grade NAT, Tailscale…
LOCAL_NAMES = ("localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback")


class BlockedAddressError(httpx.ConnectError):
    """The address may not be called (message in French). A ConnectError, so that every
    client already handles it; unreachable_message() shows its own text."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class BlockedAddressError2(httpx2.ConnectError):
    """Same, for the MCP clients (the MCP SDK uses httpx2)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def block_private() -> bool:
    return get_settings().block_private_urls


def reason_for(ip: IPAddress, private_blocked: bool) -> str | None:
    """Why `ip` may not be called, or None when it may."""
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip in METADATA:
        return t("addresses.metadata")
    if ip.is_link_local:
        return t("addresses.link_local")
    internal = t("addresses.internal")
    if ip.is_loopback:  # before is_reserved: ::1 is in a reserved IPv6 block
        return internal if private_blocked else None
    if ip.is_unspecified or ip.is_multicast or ip.is_reserved:
        return t("addresses.special")
    if ip.is_private or ip in SHARED:
        return internal if private_blocked else None
    return None


def _literal(host: str) -> IPAddress | None:
    try:
        return ipaddress.ip_address(host.strip("[]").split("%", 1)[0])
    except ValueError:
        return None


def host_problem(host: str, private_blocked: bool | None = None) -> str | None:
    """The French refusal for `host` without any DNS lookup (numbers and "localhost" only),
    or None."""
    private_blocked = block_private() if private_blocked is None else private_blocked
    host = host.lower().rstrip(".")
    ip = _literal(host)
    if ip is not None:
        reason = reason_for(ip, private_blocked)
    elif private_blocked and (host in LOCAL_NAMES or host.endswith(".localhost")):
        reason = t("addresses.this_machine")
    else:
        reason = None
    return t("addresses.forbidden", reason=reason, host=host) if reason else None


def check_url(url: str) -> None:
    """Raises ValueError (French message) when a saved address is forbidden."""
    host = urlsplit(url).hostname or ""
    problem = host_problem(host)
    if problem:
        raise ValueError(problem)


DEFAULT_PORTS = {"http": 80, "https": 443}


def server_of(url: str | None) -> tuple[str, str, int | None]:
    """(scheme, host, port) of an address: what decides where a key is sent."""
    parts = urlsplit((url or "").strip())
    scheme = parts.scheme.lower()
    try:
        port = parts.port
    except ValueError:
        port = None
    return scheme, (parts.hostname or "").lower(), port or DEFAULT_PORTS.get(scheme)


def keeps_secret_elsewhere(old_url: str | None, new_url: str | None) -> bool:
    """True when a saved secret would be sent to another server than the one it was given
    for (step 33b): the new address is set and its scheme, host or port changed."""
    return bool((new_url or "").strip()) and server_of(old_url) != server_of(new_url)


async def resolve(host: str, port: int) -> list[str]:
    """Every address `host` resolves to (replaced in tests: no DNS there, rule 5)."""
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


async def resolved_problem(host: str, port: int | None) -> str | None:
    """host_problem(), then every address the name resolves to."""
    private_blocked = block_private()
    problem = host_problem(host, private_blocked)
    if problem or _literal(host) is not None:
        return problem
    try:
        addresses = await resolve(host, port or 443)
    except OSError:
        return None  # unknown name: the connection fails by itself
    for address in addresses:
        ip = _literal(address)
        reason = reason_for(ip, private_blocked) if ip is not None else None
        if reason:
            return t("addresses.forbidden", reason=reason, host=f"{host} → {ip}")
    return None


class GuardedTransport(httpx.AsyncHTTPTransport):
    """The usual transport, checking the destination of each request first."""

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        problem = await resolved_problem(request.url.host, request.url.port)
        if problem:
            raise BlockedAddressError(problem)
        return await super().handle_async_request(request)


class GuardedTransport2(httpx2.AsyncHTTPTransport):
    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        problem = await resolved_problem(request.url.host, request.url.port)
        if problem:
            raise BlockedAddressError2(problem)
        return await super().handle_async_request(request)


class PinnedTransport(httpx.AsyncBaseTransport):
    """For addresses typed by any user (web pages, step 44). Stricter than GuardedTransport:
    connects to the very address it checked (a DNS server cannot answer something else the
    second time), refuses names it cannot resolve, and refuses every address that is not a
    public one unless `allow_private`. Redirects come back here: each one is checked."""

    def __init__(self, allow_private: bool) -> None:
        self.private_blocked = not allow_private
        self.inner = httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        url = request.url
        host = url.raw_host.decode("ascii")
        if _literal(host) is not None:
            addresses = [host.strip("[]")]
        else:
            try:
                addresses = await resolve(host, url.port or DEFAULT_PORTS.get(url.scheme, 443))
            except (OSError, UnicodeError) as exc:
                raise httpx.ConnectError(t("addresses.unreachable")) from exc
        for address in addresses:
            ip = _literal(address)
            if ip is None:  # never seen: resolve() gives numbers
                raise httpx.ConnectError(t("addresses.unreachable"))
            reason = reason_for(ip, private_blocked=False)
            if reason is None and self.private_blocked and not ip.is_global:
                reason = t("addresses.internal_page")
            if reason:
                shown = host if address == host.strip("[]") else f"{host} → {address}"
                raise BlockedAddressError(t("addresses.forbidden", reason=reason, host=shown))
        failure: httpx.TransportError = httpx.ConnectError(t("addresses.unreachable"))
        for address in dict.fromkeys(addresses):
            # The Host header is already set; the certificate is checked for the real name.
            pinned = httpx.Request(
                request.method,
                url.copy_with(host=address),
                headers=request.headers,
                stream=request.stream,
                extensions={**request.extensions, "sni_hostname": host},
            )
            try:
                return await self.inner.handle_async_request(pinned)
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                failure = exc
        raise failure

    async def aclose(self) -> None:
        await self.inner.aclose()


def guarded(transport: httpx.AsyncBaseTransport | None) -> httpx.AsyncBaseTransport:
    """The transport to use: the one given (tests: an in-memory fake), else the guarded one."""
    return transport if transport is not None else GuardedTransport()


def unreachable_message(exc: BaseException, default: str | None = None) -> str:
    """The message of a failed connection: the refusal when the address is forbidden."""
    if isinstance(exc, BlockedAddressError | BlockedAddressError2):
        return exc.message
    return default if default is not None else t("addresses.unreachable")
