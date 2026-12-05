import time
from collections import defaultdict, deque
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import get_settings


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app):
        super().__init__(app)
        self._general_hits: dict[str, deque[float]] = defaultdict(deque)
        self._upload_hits: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if not path.startswith("/api/"):
            return await call_next(request)

        settings = get_settings()
        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        window = 60.0

        is_upload = (
            request.method in ("POST", "PUT")
            and ("/media/upload" in path or "/media/uploads" in path)
        )
        bucket = self._upload_hits[client_ip] if is_upload else self._general_hits[client_ip]
        limit = settings.fomm_upload_rate_limit_per_minute if is_upload else settings.fomm_rate_limit_per_minute

        while bucket and now - bucket[0] > window:
            bucket.popleft()

        if len(bucket) >= limit:
            return JSONResponse(
                status_code=429,
                content={
                    "error": {
                        "code": "rate_limit_exceeded",
                        "message": "Too many requests. Please slow down and retry shortly.",
                    }
                },
                headers={"Retry-After": "60"},
            )

        bucket.append(now)
        return await call_next(request)
