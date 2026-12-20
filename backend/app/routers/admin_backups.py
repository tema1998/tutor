import re
import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import backups
from ..db import get_db
from ..deps import require_admin
from ..i18n import t
from ..models import BackupRun, BackupSchedule, now
from ..ratelimit import rate_limit

router = APIRouter(
    prefix="/admin/backups", tags=["admin"], dependencies=[Depends(require_admin), Depends(rate_limit(120))]
)
UtcDateTime = Annotated[datetime, AfterValidator(backups.utc)]


class ScheduleIn(BaseModel):
    enabled: bool
    frequency: Literal["daily", "weekly"]
    weekdays: list[Annotated[int, Field(ge=1, le=7, strict=True)]] = Field(max_length=7)
    time: str

    @model_validator(mode="after")
    def valid_schedule(self):
        if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", self.time):
            raise ValueError(t("backup_time_invalid"))
        if self.frequency == "weekly" and not self.weekdays:
            raise ValueError(t("backup_days_invalid"))
        return self


class ScheduleOut(ScheduleIn):
    model_config = ConfigDict(from_attributes=True)
    next_run_at: UtcDateTime | None


class RunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    source: Literal["manual", "scheduled"]
    status: Literal["queued", "running", "succeeded", "failed"]
    requested_at: UtcDateTime
    scheduled_for: UtcDateTime | None
    started_at: UtcDateTime | None
    finished_at: UtcDateTime | None
    object_key: str | None
    size_bytes: int | None
    error: str | None

    @classmethod
    def from_run(cls, run: BackupRun | None):
        if run is None:
            return None
        return cls.model_validate(run).model_copy(update={"error": t(run.error) if run.error else None})


class BackupsOut(BaseModel):
    available: bool
    schedule: ScheduleOut
    items: list[RunOut]
    total: int
    active: bool
    last_attempt: RunOut | None
    last_success: RunOut | None


async def has_active_run(db: AsyncSession) -> bool:
    return bool(await db.scalar(select(
        select(BackupRun.id).where(BackupRun.status.in_(("queued", "running"))).exists()
    )))


@router.get("", response_model=BackupsOut)
async def overview(
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    schedule = await db.get(BackupSchedule, 1)
    items = (await db.scalars(select(BackupRun).order_by(
        BackupRun.requested_at.desc(), BackupRun.id.desc()
    ).limit(limit).offset(offset))).all()
    last_attempt = await db.scalar(select(BackupRun).where(BackupRun.started_at.is_not(None)).order_by(
        BackupRun.started_at.desc()
    ).limit(1))
    last_success = await db.scalar(select(BackupRun).where(BackupRun.status == "succeeded").order_by(
        BackupRun.finished_at.desc()
    ).limit(1))
    return BackupsOut(
        available=backups.available(), schedule=schedule, items=[RunOut.from_run(run) for run in items],
        total=await db.scalar(select(func.count()).select_from(BackupRun)), active=await has_active_run(db),
        last_attempt=RunOut.from_run(last_attempt), last_success=RunOut.from_run(last_success),
    )


@router.put("/schedule", response_model=ScheduleOut)
async def set_schedule(data: ScheduleIn, db: AsyncSession = Depends(get_db)):
    if data.enabled and not backups.available():
        raise HTTPException(503, t("backup_unavailable"))
    schedule = await db.get(BackupSchedule, 1, with_for_update=True)
    weekdays = sorted(set(data.weekdays)) if data.frequency == "weekly" else []
    if (schedule.enabled, schedule.frequency, schedule.weekdays, schedule.time) != (
        data.enabled, data.frequency, weekdays, data.time,
    ):
        schedule.enabled, schedule.frequency, schedule.weekdays, schedule.time = (
            data.enabled, data.frequency, weekdays, data.time,
        )
        schedule.next_run_at = backups.next_occurrence(schedule, now())
        await db.commit()
    return schedule


@router.post("/run", status_code=202, response_model=RunOut)
async def create_backup(db: AsyncSession = Depends(get_db)):
    if not backups.available():
        raise HTTPException(503, t("backup_unavailable"))
    await db.get(BackupSchedule, 1, with_for_update=True)
    if await has_active_run(db):
        raise HTTPException(409, t("backup_in_progress"))
    run = BackupRun(source="manual")
    db.add(run)
    await db.commit()
    return run
