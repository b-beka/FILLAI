"""Pytest configuration and fixtures"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
import os
from app.main import app
from app.database import get_db, Base
from app.db_models import User
from app.auth import get_password_hash
from app.routers import auth as auth_router

# Тесты логинятся чаще, чем позволяет лимит 5/мин на вход
if auth_router.limiter:
    auth_router.limiter.enabled = False

# Use in-memory SQLite for testing
SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)


@event.listens_for(engine, "connect")
def _unicode_lower(dbapi_connection, _record):
    # lower() в SQLite знает только ASCII; в Postgres он работает с кириллицей, ведём себя так же
    dbapi_connection.create_function("lower", 1, lambda v: v.lower() if isinstance(v, str) else v, deterministic=True)


@event.listens_for(engine, "connect")
def _foreign_keys_on(dbapi_connection, _record):
    # SQLite по умолчанию не проверяет внешние ключи; включаем, чтобы падать так же, как Postgres
    dbapi_connection.execute("PRAGMA foreign_keys=ON")


TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@pytest.fixture(scope="function")
def db():
    """Create a fresh database for each test"""
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture(scope="function")
def client(db):
    """Create a test client with database override"""
    def override_get_db():
        try:
            yield db
        finally:
            pass
    
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def test_user(db):
    """Create a test user"""
    user = User(
        email="test@example.com",
        username="testuser",
        password_hash=get_password_hash("testpassword123"),
        full_name="Test User",
        role="student",
        email_verified=True
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def auth_headers(client, test_user):
    """Get authentication headers for test user"""
    response = client.post(
        "/api/auth/login",
        data={"username": test_user.email, "password": "testpassword123"},
    )
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}



@pytest.fixture
def other_user(db):
    """Другой пользователь: автор курсов (внешние ключи в тестах включены)"""
    user = User(
        email="author@example.com",
        username="authoruser",
        password_hash=get_password_hash("authorpassword123"),
        role="student",
        email_verified=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture(autouse=True)
def no_real_title_model(monkeypatch):
    """Короткое название курса не ходит в настоящую модель: без фикстуры-подмены берётся запасной вариант"""
    def refuse(*_a, **_k):
        raise RuntimeError('модель в тестах недоступна')

    monkeypatch.setattr('app.services.short_title.make_llm', refuse)
