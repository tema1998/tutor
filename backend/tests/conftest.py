import pytest


@pytest.fixture(autouse=True)
def admin_credentials(monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "cookie_secure", False)
    monkeypatch.setattr(get_settings(), "admin_login", "test-admin")
    monkeypatch.setattr(get_settings(), "admin_password", "test-admin-password-123")
