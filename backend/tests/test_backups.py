from test_learning import client, login

from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

import pytest
from sqlalchemy import func, select

from app import backups, storage
from app.db import SessionLocal
from app.models import BackupRun, BackupSchedule


@pytest.fixture
async def schedule(client):
    async with SessionLocal() as db:
        db.add(BackupSchedule(id=1))
        await db.commit()


def test_next_occurrence():
    schedule = BackupSchedule(enabled=True, frequency="daily", weekdays=[], time="03:00")
    at = datetime(2026, 12, 20, tzinfo=timezone.utc)
    assert backups.next_occurrence(schedule, at) == at + timedelta(days=1)
    schedule.frequency, schedule.weekdays = "weekly", [1, 3]
    assert backups.next_occurrence(schedule, at) == at + timedelta(days=1)
    schedule.time = "00:15"
    assert backups.next_occurrence(schedule, at) == datetime(2026, 12, 20, 21, 15, tzinfo=timezone.utc)
    schedule.enabled = False
    assert backups.next_occurrence(schedule, at) is None


async def test_access_schedule_and_manual_run(client, schedule, monkeypatch):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, student = await login(client)
    for method, path, body in [("GET", "", None), ("POST", "/run", None), ("PUT", "/schedule", {})]:
        assert (await client.request(method, "/api/admin/backups" + path, headers=student, json=body)).status_code == 403
    monkeypatch.setattr(backups, "available", lambda: False)
    body = {"enabled": True, "frequency": "weekly", "weekdays": [1, 3, 3], "time": "14:20"}
    assert (await client.post("/api/admin/backups/run", headers=admin)).status_code == 503
    assert (await client.put("/api/admin/backups/schedule", headers=admin, json=body)).status_code == 503
    monkeypatch.setattr(backups, "available", lambda: True)
    for invalid in [{"time": "24:00"}, {"weekdays": []}, {"weekdays": [0]}, {"frequency": "monthly"}]:
        assert (await client.put("/api/admin/backups/schedule", headers=admin, json={**body, **invalid})).status_code == 422
    response = await client.put("/api/admin/backups/schedule", headers=admin, json=body)
    assert response.status_code == 200, response.text
    assert response.json()["weekdays"] == [1, 3]
    assert response.json()["next_run_at"]
    assert (await client.post("/api/admin/backups/run", headers=admin)).status_code == 202
    assert (await client.post("/api/admin/backups/run", headers=admin)).status_code == 409
    monkeypatch.setattr(backups, "backup_to_b2", lambda key: 1234)
    async with SessionLocal() as db:
        await backups.run_next(db)
    overview = (await client.get("/api/admin/backups", headers=admin)).json()
    assert overview["total"] == 1 and not overview["active"]
    assert overview["last_success"]["size_bytes"] == 1234
    assert overview["last_success"]["object_key"].startswith("database-backups/")
    assert overview["last_attempt"]["status"] == "succeeded"
    assert (await client.get("/api/admin/backups?offset=1", headers=admin)).json()["items"] == []
    response = await client.put("/api/admin/backups/schedule", headers=admin, json={**body, "enabled": False})
    assert response.json()["next_run_at"] is None


async def test_due_once_failure_and_recovery(client, schedule, monkeypatch):
    at = datetime(2026, 12, 20, tzinfo=timezone.utc)
    async with SessionLocal() as db:
        item = await db.get(BackupSchedule, 1)
        item.enabled, item.next_run_at = True, at - timedelta(days=2)
        await db.commit()
        await backups.schedule_due(db, at)
        await backups.schedule_due(db, at)
        assert await db.scalar(select(func.count()).select_from(BackupRun)) == 1
        assert backups.utc(item.next_run_at) > at
        def fail(key):
            raise backups.BackupError("backup_upload_failed")
        monkeypatch.setattr(backups, "backup_to_b2", fail)
        await backups.run_next(db)
        run = await db.scalar(select(BackupRun))
        assert run.status == "failed" and run.finished_at and run.error == "backup_upload_failed"
        run.status = "running"
        await db.commit()
        await backups.run_next(db)
        await db.refresh(run)
        assert run.error == "backup_interrupted"


def test_private_bucket_required(monkeypatch, tmp_path):
    client = Mock()
    monkeypatch.setattr(storage, "_client", lambda: client)
    client.get_bucket_acl.return_value = {"Grants": [{"Grantee": {"URI": "public"}}]}
    with pytest.raises(ValueError):
        storage.upload_backup("key", tmp_path / "dump")
    client.upload_file.assert_not_called()
    client.get_bucket_acl.return_value = {"Grants": [{"Grantee": {"ID": "owner"}}]}
    storage.upload_backup("key", tmp_path / "dump")
    assert client.upload_file.call_args.kwargs["ExtraArgs"]["ServerSideEncryption"] == "AES256"


def test_dump_errors(monkeypatch):
    monkeypatch.setattr(backups, "available", lambda: True)
    def missing(*args, **kwargs):
        raise FileNotFoundError()
    monkeypatch.setattr(backups.subprocess, "run", missing)
    with pytest.raises(backups.BackupError, match="backup_dump_unavailable"):
        backups.backup_to_b2("key")


def test_dump_upload_and_cleanup(monkeypatch):
    from pathlib import Path

    monkeypatch.setattr(backups, "available", lambda: True)
    paths = []
    def dump(command, **kwargs):
        assert command[:3] == ["pg_dump", "--format=custom", "--no-password"]
        assert kwargs["timeout"] == 3600 and kwargs["check"]
        assert kwargs["stderr"] == backups.subprocess.DEVNULL
        path = Path(command[-1])
        path.write_bytes(b"PGDMP-test")
        paths.append(path)
    upload = Mock()
    monkeypatch.setattr(backups.subprocess, "run", dump)
    monkeypatch.setattr(storage, "upload_backup", upload)
    assert backups.backup_to_b2("database-backups/test.dump") == 10
    upload.assert_called_once_with("database-backups/test.dump", paths[0])
    assert not paths[0].exists()
    upload.side_effect = RuntimeError("sensitive storage error")
    with pytest.raises(backups.BackupError, match="^backup_upload_failed$"):
        backups.backup_to_b2("database-backups/test.dump")
    assert not paths[-1].exists()


def test_dump_timeout_and_empty_file(monkeypatch):
    from pathlib import Path

    monkeypatch.setattr(backups, "available", lambda: True)
    upload = Mock()
    monkeypatch.setattr(storage, "upload_backup", upload)
    def timeout(*args, **kwargs):
        raise backups.subprocess.TimeoutExpired("pg_dump", 3600)
    monkeypatch.setattr(backups.subprocess, "run", timeout)
    with pytest.raises(backups.BackupError, match="^backup_dump_failed$"):
        backups.backup_to_b2("key")
    def empty(command, **kwargs):
        Path(command[-1]).touch()
    monkeypatch.setattr(backups.subprocess, "run", empty)
    with pytest.raises(backups.BackupError, match="^backup_dump_failed$"):
        backups.backup_to_b2("key")
    upload.assert_not_called()
