import logging
import smtplib
from email.message import EmailMessage

from fastapi.concurrency import run_in_threadpool

from .config import get_settings
from .i18n import t

log = logging.getLogger("mail")


def _send(to: str, subject: str, text: str) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.smtp_from or s.smtp_user, to, subject
    msg.set_content(text)
    cls = smtplib.SMTP_SSL if s.smtp_ssl else smtplib.SMTP
    with cls(s.smtp_host, s.smtp_port, timeout=15) as smtp:
        if not s.smtp_ssl:
            smtp.starttls()
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password)
        smtp.send_message(msg)


async def send_text(to: str, subject: str, text: str) -> None:
    if not get_settings().smtp_host:
        log.warning("SMTP не настроен. Письмо для %s: %s\n%s", to, subject, text)
        return
    await run_in_threadpool(_send, to, subject, text)


async def send_verification(to: str, token: str, lang: str) -> None:
    s = get_settings()
    link = f"{s.public_url.rstrip('/')}/verify-email?token={token}"
    if not s.smtp_host:
        log.warning("SMTP не настроен. Ссылка подтверждения для %s: %s", to, link)
        return
    text = t("email_verify_body", lang, app=s.app_name, link=link, hours=s.email_token_hours)
    await run_in_threadpool(_send, to, t("email_verify_subject", lang, app=s.app_name), text)


def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:2]}{'*' * max(len(local) - 2, 1)}@{domain}"


async def send_email_change(to: str, token: str, lang: str) -> None:
    s = get_settings()
    link = f"{s.public_url.rstrip('/')}/confirm-email?token={token}"
    if not s.smtp_host:
        log.warning("SMTP не настроен. Ссылка смены email для %s: %s", to, link)
        return
    text = t("email_change_body", lang, app=s.app_name, link=link, hours=s.email_token_hours)
    await run_in_threadpool(_send, to, t("email_change_subject", lang, app=s.app_name), text)


async def send_email_changed(to: str, new_email: str, lang: str) -> None:
    s = get_settings()
    if not s.smtp_host:
        log.warning("SMTP не настроен. Уведомление о смене email для %s не отправлено", to)
        return
    text = t("email_changed_body", lang, app=s.app_name, new=mask_email(new_email))
    await run_in_threadpool(_send, to, t("email_changed_subject", lang, app=s.app_name), text)


async def send_password_reset(to: str, token: str, lang: str) -> None:
    s = get_settings()
    link = f"{s.public_url.rstrip('/')}/reset-password?token={token}"
    if not s.smtp_host:
        log.warning("SMTP не настроен. Ссылка сброса пароля для %s: %s", to, link)
        return
    text = t("email_reset_body", lang, app=s.app_name, link=link, minutes=s.reset_token_minutes)
    await run_in_threadpool(_send, to, t("email_reset_subject", lang, app=s.app_name), text)
