from contextvars import ContextVar

from .config import get_settings

LANGS = ("ru", "en")
_lang: ContextVar[str | None] = ContextVar("lang", default=None)


def default_lang() -> str:
    lang = get_settings().default_locale
    return lang if lang in LANGS else LANGS[0]


def parse(header: str | None) -> str:
    """First supported language from an Accept-Language header (clients list them in preference order)."""
    for part in (header or "").split(","):
        code = part.split(";")[0].strip().lower()[:2]
        if code in LANGS:
            return code
    return default_lang()


def set_lang(header: str | None) -> None:
    _lang.set(parse(header))


def get_lang() -> str:
    return _lang.get() or default_lang()


def t(key: str, lang: str | None = None, **kw) -> str:
    m = MESSAGES[key]
    return m.get(lang or get_lang(), m["ru"]).format(**kw)


MESSAGES: dict[str, dict[str, str]] = {
    "auth_required": {"ru": "Требуется авторизация", "en": "Authentication required"},
    "forbidden": {"ru": "Недостаточно прав", "en": "Insufficient permissions"},
    "too_many_requests": {"ru": "Слишком много запросов. Попробуйте позже.", "en": "Too many requests. Please try again later."},
    "request_too_large": {"ru": "Слишком большой запрос", "en": "Request is too large"},
    "password_common": {"ru": "Слишком простой пароль", "en": "Password is too common"},
    "password_weak": {"ru": "Пароль должен содержать буквы и цифры", "en": "Password must contain letters and digits"},
    "message_short": {"ru": "Сообщение слишком короткое", "en": "Message is too short"},
    "consent_needed": {
        "ru": "Необходимо согласие на обработку персональных данных и условия оферты",
        "en": "You must accept the terms and consent to the processing of personal data",
    },
    "email_taken": {"ru": "Пользователь с таким email уже существует", "en": "A user with this email already exists"},
    "verification_sent": {"ru": "Письмо с подтверждением отправлено", "en": "Confirmation email sent"},
    "email_sent_if_exists": {"ru": "Если аккаунт существует, письмо отправлено", "en": "If the account exists, an email has been sent"},
    "link_invalid": {"ru": "Ссылка недействительна или устарела", "en": "The link is invalid or has expired"},
    "too_many_attempts": {"ru": "Слишком много неудачных попыток. Попробуйте позже.", "en": "Too many failed attempts. Please try again later."},
    "invalid_credentials": {"ru": "Неверный email или пароль", "en": "Invalid email or password"},
    "verify_email_first": {
        "ru": "Подтвердите email: проверьте почту или запросите письмо повторно",
        "en": "Please confirm your email: check your inbox or request a new email",
    },
    "google_disabled": {"ru": "Вход через Google не настроен", "en": "Google sign-in is not configured"},
    "google_token_invalid": {"ru": "Недействительный токен Google", "en": "Invalid Google token"},
    "google_email_unverified": {"ru": "Email Google не подтверждён", "en": "Google email is not verified"},
    "account_disabled": {"ru": "Аккаунт отключён", "en": "Account is disabled"},
    "session_invalid": {"ru": "Сессия недействительна", "en": "Session is invalid"},
    "session_expired": {"ru": "Сессия истекла", "en": "Session has expired"},
    "wrong_current_password": {"ru": "Текущий пароль указан неверно", "en": "Current password is incorrect"},
    "wrong_password": {"ru": "Неверный пароль", "en": "Incorrect password"},
    "email_same": {"ru": "Это ваш текущий email", "en": "This is already your email"},
    "email_change_sent": {
        "ru": "Мы отправили ссылку для подтверждения на новый адрес",
        "en": "We've sent a confirmation link to the new address",
    },
    "storage_disabled": {"ru": "Хранилище файлов не настроено", "en": "File storage is not configured"},
    "file_too_large": {"ru": "Файл слишком большой", "en": "File is too large"},
    "unsupported_image": {"ru": "Поддерживаются JPEG, PNG и WebP", "en": "Only JPEG, PNG and WebP are supported"},
    "storage_failed": {"ru": "Не удалось сохранить файл. Попробуйте позже", "en": "Could not save the file. Please try again later"},
    "cannot_modify_self": {"ru": "Нельзя менять собственную учётную запись", "en": "You cannot modify your own account"},
    "user_not_found": {"ru": "Пользователь не найден", "en": "User not found"},
    "feedback_not_found": {"ru": "Обращение не найдено", "en": "Feedback not found"},
    "job_not_found": {"ru": "Задача не найдена", "en": "Job not found"},
    "job_retry_invalid": {"ru": "Повторить можно только упавшую или ожидающую задачу", "en": "Only failed or queued jobs can be retried"},
    "job_delete_running": {"ru": "Нельзя удалить выполняющуюся задачу", "en": "A running job cannot be deleted"},
    "billing_disabled": {"ru": "Оплата пока не подключена", "en": "Payments are not enabled yet"},
    "plan_not_found": {"ru": "Тариф не найден", "en": "Plan not found"},
    "already_subscribed": {
        "ru": "Этот тариф уже оформлен с автопродлением",
        "en": "You already have this plan with auto-renewal",
    },
    "payment_provider_error": {
        "ru": "Платёжный сервис недоступен. Попробуйте позже",
        "en": "The payment service is unavailable. Please try again later",
    },
    "payment_not_found": {"ru": "Платёж не найден", "en": "Payment not found"},
    "no_saved_card": {
        "ru": "Нет сохранённой карты или активного тарифа — оформите подписку заново",
        "en": "No saved card or active plan — please subscribe again",
    },
    "plan_feature_required": {
        "ru": "Эта возможность доступна на платном тарифе",
        "en": "This feature is available on a paid plan",
    },
    "plan_limit_reached": {
        "ru": "Достигнут лимит тарифа ({limit}). Перейдите на тариф выше",
        "en": "Plan limit reached ({limit}). Please upgrade your plan",
    },
    "billing_description": {"ru": "{app}: тариф {plan}, 1 месяц", "en": "{app}: {plan} plan, 1 month"},
    "email_payment_subject": {"ru": "Оплата прошла: {app} {plan}", "en": "Payment received: {app} {plan}"},
    "email_payment_body": {
        "ru": "Здравствуйте!\n\nПлатёж на {amount} прошёл успешно. Тариф {plan} действует до {date}.\n{renew}\n\nУправление тарифом: {link}",
        "en": "Hello!\n\nYour payment of {amount} was successful. The {plan} plan is active until {date}.\n{renew}\n\nManage your plan: {link}",
    },
    "email_renew_auto": {
        "ru": "Автопродление включено: следующее списание {date}. Отключить его можно в любой момент на странице тарифа.",
        "en": "Auto-renewal is on: the next charge is on {date}. You can turn it off at any time on the plan page.",
    },
    "email_renew_manual": {
        "ru": "Автопродление выключено — мы напомним об окончании срока заранее.",
        "en": "Auto-renewal is off — we will remind you before the plan expires.",
    },
    "email_renew_failed_subject": {"ru": "Не удалось продлить {app} {plan}", "en": "Could not renew {app} {plan}"},
    "email_renew_failed_body": {
        "ru": "Здравствуйте!\n\nНе удалось списать {amount} за продление тарифа {plan} (причина: {reason}).\nМы повторим попытку {date}, доступ к тарифу пока сохраняется.\n\nПроверьте карту или оплатите вручную: {link}",
        "en": "Hello!\n\nWe could not charge {amount} to renew the {plan} plan (reason: {reason}).\nWe will retry on {date}; your plan stays active meanwhile.\n\nCheck your card or pay manually: {link}",
    },
    "email_sub_ended_subject": {"ru": "Тариф {plan} в {app} отключён", "en": "Your {app} {plan} plan has ended"},
    "email_sub_ended_body": {
        "ru": "Здравствуйте!\n\nНам так и не удалось списать {amount} за продление тарифа {plan}, поэтому автопродление отключено и аккаунт переведён на бесплатный тариф.\n\nОформить тариф снова: {link}",
        "en": "Hello!\n\nWe were unable to charge {amount} to renew the {plan} plan, so auto-renewal has been turned off and your account is now on the free plan.\n\nSubscribe again: {link}",
    },
    "email_expiring_subject": {"ru": "Тариф {plan} в {app} скоро закончится", "en": "Your {app} {plan} plan expires soon"},
    "email_expiring_body": {
        "ru": "Здравствуйте!\n\nТариф {plan} действует до {date}. Чтобы не потерять доступ, продлите его: {link}",
        "en": "Hello!\n\nYour {plan} plan is active until {date}. Renew it to keep access: {link}",
    },
    "email_verify_subject": {"ru": "Подтверждение регистрации в {app}", "en": "Confirm your {app} registration"},
    "email_verify_body": {
        "ru": "Здравствуйте!\n\nПодтвердите регистрацию в {app}, перейдя по ссылке:\n{link}\n\nСсылка действует {hours} ч. Если вы не регистрировались — просто проигнорируйте письмо.",
        "en": "Hello!\n\nPlease confirm your {app} registration by following this link:\n{link}\n\nThe link is valid for {hours} h. If you did not sign up, just ignore this email.",
    },
    "email_reset_subject": {"ru": "Сброс пароля в {app}", "en": "Reset your {app} password"},
    "email_reset_body": {
        "ru": "Здравствуйте!\n\nЧтобы задать новый пароль в {app}, перейдите по ссылке:\n{link}\n\nСсылка действует {minutes} мин и работает один раз. Если вы не запрашивали сброс — просто проигнорируйте письмо.",
        "en": "Hello!\n\nTo set a new {app} password, follow this link:\n{link}\n\nThe link is valid for {minutes} min and works once. If you did not request a reset, just ignore this email.",
    },
    "email_change_subject": {"ru": "Подтверждение нового email в {app}", "en": "Confirm your new {app} email"},
    "email_change_body": {
        "ru": "Здравствуйте!\n\nВ аккаунте {app} запрошена смена email на этот адрес. Подтвердите её, перейдя по ссылке:\n{link}\n\nСсылка действует {hours} ч и работает один раз. Если вы ничего не запрашивали — просто проигнорируйте письмо.",
        "en": "Hello!\n\nA request was made to change the email of a {app} account to this address. Confirm it by following this link:\n{link}\n\nThe link is valid for {hours} h and works once. If you did not request this, just ignore this email.",
    },
    "email_changed_subject": {"ru": "Email вашего аккаунта {app} изменён", "en": "Your {app} account email was changed"},
    "email_changed_body": {
        "ru": "Здравствуйте!\n\nEmail вашего аккаунта {app} изменён на {new}. Все активные сессии завершены, письма теперь приходят на новый адрес.\n\nЕсли это были не вы — срочно свяжитесь с поддержкой, ответив на это письмо.",
        "en": "Hello!\n\nThe email of your {app} account was changed to {new}. All active sessions were signed out, and emails now go to the new address.\n\nIf this wasn't you, contact support right away by replying to this email.",
    },
    "notification_not_found": {"ru": "Уведомление не найдено", "en": "Notification not found"},
    "changelog_not_found": {"ru": "Запись не найдена", "en": "Entry not found"},
    "notif_welcome_title": {"ru": "Добро пожаловать в {app}", "en": "Welcome to {app}"},
    "notif_welcome_body": {
        "ru": "Нажмите Ctrl + K (⌘K на Mac), чтобы открыть палитру команд, или «?» — чтобы увидеть все горячие клавиши.",
        "en": "Press Ctrl + K (⌘K on Mac) to open the command palette, or “?” to see all keyboard shortcuts.",
    },
    "notif_password_changed_title": {"ru": "Пароль изменён", "en": "Your password was changed"},
    "notif_password_changed_body": {
        "ru": "Все остальные сессии завершены. Если это были не вы — сразу сбросьте пароль.",
        "en": "All other sessions were signed out. If this wasn't you, reset your password right away.",
    },
    "email_changelog_subject": {"ru": "Что нового в {app}: {title}", "en": "What's new in {app}: {title}"},
    "email_changelog_body": {
        "ru": "Здравствуйте!\n\n{title}\n\n{body}\n\nВсе обновления: {link}\n\nВы получили это письмо, потому что включили новости продукта. Отключить: {settings}",
        "en": "Hello!\n\n{title}\n\n{body}\n\nAll updates: {link}\n\nYou received this email because product news is turned on. Turn it off: {settings}",
    },
}
