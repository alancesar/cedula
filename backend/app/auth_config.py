"""The login, which only exists when it is configured."""

import os
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

LOCAL_HOSTS = ("127.0.0.1", "localhost")
PUBLIC_URL = "CEDULA_PUBLIC_URL"
ISSUER = "CEDULA_OIDC_ISSUER"
CLIENT_ID = "CEDULA_OIDC_CLIENT_ID"
CLIENT_SECRET = "CEDULA_OIDC_CLIENT_SECRET"
# Names and IPv4, without wildcards.
HOST_PATTERN = re.compile(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?")


@dataclass(frozen=True)
class AuthConfig:
    # An origin, as browsers write it: without the default port or a final slash.
    public_url: str
    # Without a final slash.
    issuer: str
    client_id: str
    client_secret: str = field(repr=False)

    @property
    def public_host(self) -> str:
        return urlsplit(self.public_url).hostname or ""

    @property
    def is_https(self) -> bool:
        return self.public_url.startswith("https://")


def auth_config() -> AuthConfig | None:
    """All four variables, or none: then the app has one user, and no login."""
    names = (PUBLIC_URL, ISSUER, CLIENT_ID, CLIENT_SECRET)
    values = {name: os.environ.get(name, "").strip() for name in names}
    missing = [name for name in names if not values[name]]
    if len(missing) == len(names):
        return None
    if missing:
        raise ValueError(
            f"Configuração de login incompleta. Falta: {', '.join(missing)}."
        )
    return AuthConfig(
        public_url=_origin(values[PUBLIC_URL]),
        issuer=_issuer(values[ISSUER]),
        client_id=values[CLIENT_ID],
        client_secret=values[CLIENT_SECRET],
    )


def is_safe_url(url: object) -> bool:
    """HTTPS, or this computer. Passwords and tokens go to these addresses."""
    if not isinstance(url, str):
        return False
    try:
        parts = urlsplit(url)
        # Reading the port is what checks it.
        _ = parts.port
    except ValueError:
        return False
    if not HOST_PATTERN.fullmatch(parts.hostname or ""):
        return False
    if parts.username is not None or parts.password is not None:
        return False
    return parts.scheme == "https" or (
        parts.scheme == "http" and parts.hostname in LOCAL_HOSTS
    )


def _origin(url: str) -> str:
    parts = urlsplit(url) if is_safe_url(url) else None
    if parts is None or parts.path not in ("", "/") or parts.query or parts.fragment:
        raise ValueError(
            f"{PUBLIC_URL} inválida: informe só o endereço, com https:// "
            "(http:// apenas em 127.0.0.1 e localhost), sem caminho."
        )
    default = 443 if parts.scheme == "https" else 80
    port = "" if parts.port in (None, default) else f":{parts.port}"
    return f"{parts.scheme}://{parts.hostname}{port}"


def _issuer(url: str) -> str:
    if not is_safe_url(url) or urlsplit(url).query or urlsplit(url).fragment:
        raise ValueError(
            f"{ISSUER} inválida: informe o endereço do Pocket ID, com https:// "
            "(http:// apenas em 127.0.0.1 e localhost)."
        )
    return url.rstrip("/")
