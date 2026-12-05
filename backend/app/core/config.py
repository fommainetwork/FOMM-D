from functools import lru_cache
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    fomm_env: str = "development"
    app_name: str = "FOMM-D Media Storage BaaS"
    app_version: str = "1.0.0"

    database_url: str = "postgresql+psycopg://fomm_api:changeme@localhost:5432/fomm_media"
    saltcorn_db_user: str = "saltcorn_admin"

    fomm_jwt_secret: str = "dev-insecure-jwt-secret-change-in-production-32bytes"
    fomm_jwt_expire_minutes: int = 480
    fomm_share_signing_secret: str = "dev-insecure-share-secret-change-in-production"
    fomm_public_url: str = "http://localhost:8000"
    fomm_setup_token: str | None = None
    fomm_cors_origins: str = "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173"

    s3_endpoint_url: str = "http://seaweedfs:8333"
    s3_region: str = "us-east-1"
    s3_bucket: str = "fomm-media"
    s3_access_key: str = "fomm_s3_access_key"
    s3_secret_key: str = "fomm_s3_secret_key"

    fomm_max_upload_bytes: int = 524_288_000  # 500 MiB
    fomm_default_user_quota_bytes: int = 10_737_418_240  # 10 GiB
    fomm_default_project_quota_bytes: int = 53_687_091_200  # 50 GiB
    fomm_storage_warning_percent: int = 80
    fomm_rate_limit_per_minute: int = 300
    fomm_upload_rate_limit_per_minute: int = 60
    fomm_allowed_extensions: str = (
        ".jpg,.jpeg,.png,.gif,.webp,.svg,.avif,.bmp,"
        ".mp4,.webm,.mov,.mkv,"
        ".mp3,.wav,.ogg,.flac,.m4a,"
        ".pdf,.txt,.json,.csv,.zip"
    )

    wg_server_endpoint: str = "vpn.example.com:51820"
    wg_subnet: str = "10.66.66.0/24"
    wg_server_ip: str = "10.66.66.1"
    wg_allowed_ips: str = "10.66.66.0/24"
    wg_dns: str = "10.66.66.1"
    wg_api_internal_ip: str = "172.29.42.10"
    wg_config_dir: str = "/var/lib/fomm/wireguard"

    @model_validator(mode="after")
    def _validate_secrets(self) -> "Settings":
        for field_name in ("fomm_jwt_secret", "fomm_share_signing_secret"):
            val = getattr(self, field_name, "") or ""
            if "change_me" in val.lower() or len(val.strip()) < 32:
                raise ValueError(
                    f"{field_name.upper()} must be replaced with a random secret of at least 32 characters."
                )
            if self.fomm_env.lower() == "production" and val.startswith("dev-insecure-"):
                raise ValueError(
                    f"{field_name.upper()} cannot use the development default in production."
                )
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.fomm_cors_origins.split(",") if o.strip()]

    @property
    def allowed_extensions_set(self) -> set[str]:
        return {
            e.strip().lower() if e.strip().startswith(".") else f".{e.strip().lower()}"
            for e in self.fomm_allowed_extensions.split(",")
            if e.strip()
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
