import logging
from functools import lru_cache
from pathlib import Path

import boto3
from botocore.config import Config
from fastapi.concurrency import run_in_threadpool

from .config import get_settings

log = logging.getLogger("storage")


def enabled() -> bool:
    s = get_settings()
    return bool(s.b2_endpoint_url and s.b2_key_id and s.b2_application_key and s.b2_bucket)


@lru_cache
def _client():
    s = get_settings()
    return boto3.client(
        "s3", endpoint_url=s.b2_endpoint_url, aws_access_key_id=s.b2_key_id,
        aws_secret_access_key=s.b2_application_key, region_name=s.b2_region,
        config=Config(
            signature_version="s3v4", retries={"max_attempts": 3},
            request_checksum_calculation="when_required", response_checksum_validation="when_required",
        ),
    )


async def put(key: str, data: bytes, content_type: str) -> None:
    await run_in_threadpool(
        lambda: _client().put_object(Bucket=get_settings().b2_bucket, Key=key, Body=data, ContentType=content_type)
    )


def upload_backup(key: str, path: Path) -> None:
    acl = _client().get_bucket_acl(Bucket=get_settings().b2_bucket)
    if any(grant.get("Grantee", {}).get("URI") for grant in acl.get("Grants", [])):
        raise ValueError("Backup bucket must be private")
    _client().upload_file(
        str(path), get_settings().b2_bucket, key,
        ExtraArgs={"ACL": "private", "ServerSideEncryption": "AES256", "ContentType": "application/octet-stream"},
    )


async def delete(key: str) -> None:
    """Best-effort: a storage failure must never block account operations."""
    if not enabled():
        return
    try:
        await run_in_threadpool(lambda: _client().delete_object(Bucket=get_settings().b2_bucket, Key=key))
    except Exception:
        log.warning("Не удалось удалить %s из хранилища", key, exc_info=True)


async def presigned_url(key: str, expires: int = 300) -> str:
    return await run_in_threadpool(
        lambda: _client().generate_presigned_url(
            "get_object", Params={"Bucket": get_settings().b2_bucket, "Key": key}, ExpiresIn=expires
        )
    )
