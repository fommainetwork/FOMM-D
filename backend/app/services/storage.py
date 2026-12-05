import logging
from typing import Any, BinaryIO

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import get_settings

logger = logging.getLogger(__name__)


class S3StorageService:
    def __init__(self) -> None:
        settings = get_settings()
        self.bucket = settings.s3_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            region_name=settings.s3_region,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
        )
        self._bucket_ready = False

    def ensure_bucket(self) -> None:
        if self._bucket_ready:
            return
        try:
            self.client.head_bucket(Bucket=self.bucket)
        except ClientError:
            try:
                self.client.create_bucket(Bucket=self.bucket)
                logger.info("Created S3 bucket %s", self.bucket)
            except ClientError as exc:
                code = exc.response.get("Error", {}).get("Code", "")
                if code not in ("BucketAlreadyOwnedByYou", "BucketAlreadyExists"):
                    raise
        self._bucket_ready = True

    def health_check(self) -> bool:
        try:
            self.ensure_bucket()
            self.client.head_bucket(Bucket=self.bucket)
            return True
        except Exception as exc:
            logger.error("S3 health check failed: %s", exc)
            return False

    def put_bytes(self, key: str, data: bytes, content_type: str) -> None:
        self.ensure_bucket()
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def put_fileobj(self, key: str, fileobj: BinaryIO, content_type: str) -> None:
        self.ensure_bucket()
        self.client.upload_fileobj(fileobj, self.bucket, key, ExtraArgs={"ContentType": content_type})

    def get_object(self, key: str, range_header: str | None = None) -> dict[str, Any]:
        self.ensure_bucket()
        kwargs: dict[str, Any] = {"Bucket": self.bucket, "Key": key}
        if range_header:
            kwargs["Range"] = range_header
        return self.client.get_object(**kwargs)

    def head_object(self, key: str) -> dict[str, Any]:
        self.ensure_bucket()
        return self.client.head_object(Bucket=self.bucket, Key=key)

    def delete_object(self, key: str) -> None:
        self.ensure_bucket()
        try:
            self.client.delete_object(Bucket=self.bucket, Key=key)
        except ClientError as exc:
            logger.warning("Failed to delete S3 object %s: %s", key, exc)

    def create_multipart_upload(self, key: str, content_type: str) -> str:
        self.ensure_bucket()
        resp = self.client.create_multipart_upload(Bucket=self.bucket, Key=key, ContentType=content_type)
        return resp["UploadId"]

    def upload_part(self, key: str, upload_id: str, part_number: int, data: bytes) -> str:
        self.ensure_bucket()
        resp = self.client.upload_part(
            Bucket=self.bucket,
            Key=key,
            UploadId=upload_id,
            PartNumber=part_number,
            Body=data,
        )
        return resp["ETag"]

    def complete_multipart_upload(self, key: str, upload_id: str, parts: list[dict[str, Any]]) -> None:
        self.ensure_bucket()
        ordered = sorted(parts, key=lambda p: p["PartNumber"])
        self.client.complete_multipart_upload(
            Bucket=self.bucket,
            Key=key,
            UploadId=upload_id,
            MultipartUpload={"Parts": ordered},
        )

    def abort_multipart_upload(self, key: str, upload_id: str) -> None:
        self.ensure_bucket()
        try:
            self.client.abort_multipart_upload(Bucket=self.bucket, Key=key, UploadId=upload_id)
        except ClientError as exc:
            logger.warning("Failed to abort multipart upload %s: %s", upload_id, exc)


_storage_service: S3StorageService | None = None


def get_storage_service() -> S3StorageService:
    global _storage_service
    if _storage_service is None:
        _storage_service = S3StorageService()
    return _storage_service
