"""The token that an agent sends to `/mcp`, when the login is on."""

import asyncio
import logging

from fastapi.concurrency import run_in_threadpool
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from sqlalchemy import Engine

from app.auth_config import AuthConfig
from app.oidc import MAX_REQUESTS, Oidc, OidcError
from app.users import account_of

logger = logging.getLogger(__name__)


class AgentToken(AccessToken):
    # Whose data it reaches.
    user_id: int


class PocketIdVerifier:
    """Accepts an access token made for this server, of who already has an account."""

    def __init__(self, engine: Engine, oidc: Oidc, config: AuthConfig) -> None:
        self._engine = engine
        self._oidc = oidc
        self._issuer = config.issuer
        # Pocket ID knows the API by this address, and agents ask for it.
        self.resource = f"{config.public_url}/mcp"
        # Anybody can send a token. The ones that wait must not hold the threads
        # that the rest of the app needs.
        self._places = asyncio.Semaphore(MAX_REQUESTS)

    def settings(self) -> AuthSettings:
        return AuthSettings(
            issuer_url=self._issuer,
            resource_server_url=self.resource,
            validate_token_resource=True,
        )

    async def verify_token(self, token: str) -> AgentToken | None:
        async with self._places:
            return await run_in_threadpool(self._verify, token)

    def _verify(self, token: str) -> AgentToken | None:
        try:
            claims = self._oidc.access_claims(token, audience=self.resource)
        except OidcError as error:
            logger.warning("An agent was refused: %s", error)
            return None
        # Signing in on the page is what creates an account. A token never does.
        user_id = account_of(self._engine, self._issuer, claims["sub"])
        if user_id is None:
            logger.warning("An agent was refused: nobody signed in with this account.")
            return None
        client_id = claims.get("client_id")
        scope = claims.get("scope")
        return AgentToken(
            token=token,
            client_id=client_id if isinstance(client_id, str) else "",
            scopes=scope.split() if isinstance(scope, str) else [],
            expires_at=int(claims["exp"]),
            resource=self.resource,
            subject=claims["sub"],
            user_id=user_id,
        )
