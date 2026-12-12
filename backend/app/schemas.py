import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from .i18n import t


_COMMON = {
    "password1", "password123", "qwerty123", "12345678a", "1qaz2wsx", "qwertyuiop1", "abc12345", "admin123",
    "welcome1", "iloveyou1", "letmein123", "qwerty12345", "a1234567", "password1234", "q1w2e3r4", "1q2w3e4r",
}


def _strong(v: str) -> str:
    if v.lower() in _COMMON:
        raise ValueError(t("password_common"))
    if not (any(c.isalpha() for c in v) and any(c.isdigit() for c in v)):
        raise ValueError(t("password_weak"))
    return v


Role = Literal["student", "parent"]


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    accept_terms: bool
    role: Role = "student"

    _check = field_validator("password")(_strong)


class EmailIn(BaseModel):
    email: EmailStr


class VerifyIn(BaseModel):
    token: str = Field(max_length=2048)


class ResetIn(BaseModel):
    token: str = Field(max_length=2048)
    new_password: str = Field(min_length=8, max_length=128)

    _check = field_validator("new_password")(_strong)


class LoginIn(BaseModel):
    email: str = Field(max_length=320)  # email or username (accounts created by a parent)
    password: str = Field(max_length=128)


class GoogleIn(BaseModel):
    credential: str = Field(max_length=4096)
    accept_terms: bool = False
    role: Role = "student"


class ProfileIn(BaseModel):
    full_name: str | None = Field(None, max_length=120)
    role: Role | None = None


class PasswordChangeIn(BaseModel):
    current_password: str = Field("", max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    _check = field_validator("new_password")(_strong)


class EmailChangeIn(BaseModel):
    new_email: EmailStr
    password: str = Field("", max_length=128)


class DeleteAccountIn(BaseModel):
    password: str = Field("", max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str | None
    username: str | None
    role: str
    parent_id: uuid.UUID | None
    full_name: str
    avatar_url: str | None
    email_verified: bool
    is_admin: bool
    has_password: bool
    has_google: bool
    created_at: datetime


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    refresh_token: str | None = None  # sent to non-browser clients; browsers use the httpOnly cookie
    user: UserOut


class RefreshIn(BaseModel):
    refresh_token: str = Field("", max_length=2048)


def user_out(u) -> UserOut:
    return UserOut(
        id=u.id, email=u.email, username=u.username, role=u.role, parent_id=u.parent_id, full_name=u.full_name,
        avatar_url=u.avatar_url, email_verified=u.email_verified, is_admin=u.is_admin, created_at=u.created_at,
        has_password=bool(u.password_hash), has_google=bool(u.google_sub),
    )


class AdminUserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str | None
    username: str | None
    role: str
    full_name: str
    avatar_url: str | None
    email_verified: bool
    is_active: bool
    is_admin: bool
    has_password: bool
    has_google: bool
    created_at: datetime
    last_login_at: datetime | None


class AdminUsersOut(BaseModel):
    items: list[AdminUserOut]
    total: int


class AdminStatsOut(BaseModel):
    total: int
    verified: int
    active: int
    admins: int
    new_7d: int
    new_30d: int
    active_7d: int
    signups: list[dict]
    paying: int
    revenue_30d: int
    currency: str


class MetricsPoint(BaseModel):
    date: str
    dau: int
    paying: int
    mrr: int


class PlanMetrics(BaseModel):
    plan: str
    count: int
    mrr: int


class AdminMetricsOut(BaseModel):
    currency: str
    window_days: int
    dau: int
    wau: int
    mau: int
    stickiness: float
    users: int
    paying: int
    conversion: float
    mrr: int
    arr: int
    arpu: int
    revenue: int
    new_paying: int
    churned: int
    churn_rate: float
    mrr_churn_rate: float
    plans: list[PlanMetrics]
    series: list[MetricsPoint]


class AdminUserPatch(BaseModel):
    is_active: bool | None = None
    is_admin: bool | None = None


def admin_user_out(u) -> AdminUserOut:
    return AdminUserOut(
        id=u.id, email=u.email, username=u.username, role=u.role, full_name=u.full_name, avatar_url=u.avatar_url,
        email_verified=u.email_verified, is_active=u.is_active, is_admin=u.is_admin,
        has_password=bool(u.password_hash), has_google=bool(u.google_sub),
        created_at=u.created_at, last_login_at=u.last_login_at,
    )


class FeedbackIn(BaseModel):
    category: Literal["idea", "bug", "question", "other"] = "other"
    message: str = Field(min_length=3, max_length=2000)
    page: str = Field("", max_length=200)

    @field_validator("message")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 3:
            raise ValueError(t("message_short"))
        return v


class FeedbackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    category: str
    message: str
    page: str
    status: str
    note: str
    created_at: datetime


class FeedbackListOut(BaseModel):
    items: list[FeedbackOut]
    total: int
    new: int


class FeedbackPatch(BaseModel):
    status: Literal["new", "in_progress", "done"] | None = None
    note: str | None = Field(None, max_length=2000)


class PlanOut(BaseModel):
    id: str
    name: str
    price: int
    currency: str
    features: list[str]
    limits: dict[str, int]


def plan_out(p) -> PlanOut:
    return PlanOut(id=p.id, name=p.name, price=p.price, currency=p.currency, features=sorted(p.features), limits=p.limits)


class SubscriptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    plan: str
    status: str
    current_period_end: datetime
    auto_renew: bool
    has_card: bool
    card_last4: str
    card_brand: str
    next_retry_at: datetime | None


class BillingOut(BaseModel):
    enabled: bool
    plan: PlanOut
    subscription: SubscriptionOut | None


class CheckoutIn(BaseModel):
    plan: str = Field(max_length=30)
    auto_renew: bool = True
    student_id: uuid.UUID | None = None  # a parent pays for their child


class CheckoutOut(BaseModel):
    url: str
    payment_id: uuid.UUID


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID | None
    plan: str
    kind: str
    amount: int
    currency: str
    status: str
    message: str
    card_last4: str
    created_at: datetime
    paid_at: datetime | None
    period_end: datetime | None


class JobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    queue: str
    task: str
    payload: dict
    status: str
    attempts: int
    max_attempts: int
    run_at: datetime
    created_at: datetime
    finished_at: datetime | None
    last_error: str


class JobListOut(BaseModel):
    items: list[JobOut]
    total: int


class JobQueueStats(BaseModel):
    queue: str
    queued: int = 0
    running: int = 0
    done: int = 0
    failed: int = 0


class JobStatsOut(BaseModel):
    queues: list[JobQueueStats]
    oldest_wait_seconds: int


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    title: str
    body: str
    link: str
    read_at: datetime | None
    created_at: datetime


class NotificationListOut(BaseModel):
    items: list[NotificationOut]
    unread: int
    has_more: bool


class InboxOut(BaseModel):
    unread: int
    changelog: int


class NotificationPrefsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    product_inapp: bool
    product_email: bool


class NotificationPrefsIn(BaseModel):
    product_inapp: bool | None = None
    product_email: bool | None = None


ChangelogTag = Literal["new", "improved", "fixed"]


def _stripped(v: str | None) -> str | None:
    return v.strip() if isinstance(v, str) else v


class ChangelogIn(BaseModel):
    tag: ChangelogTag = "new"
    title_ru: str = Field(min_length=1, max_length=200)
    body_ru: str = Field("", max_length=5000)
    notify: bool = False

    _strip = field_validator("title_ru", "body_ru", mode="before")(_stripped)


class ChangelogPatch(BaseModel):
    tag: ChangelogTag | None = None
    title_ru: str | None = Field(None, min_length=1, max_length=200)
    body_ru: str | None = Field(None, max_length=5000)

    _strip = field_validator("title_ru", "body_ru", mode="before")(_stripped)


class ChangelogAdminOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tag: str
    title_ru: str
    body_ru: str
    published_at: datetime


class ChangelogOut(BaseModel):
    id: uuid.UUID
    tag: str
    title: str
    body: str
    published_at: datetime
    unread: bool


class ChangelogListOut(BaseModel):
    items: list[ChangelogOut]
    total: int
