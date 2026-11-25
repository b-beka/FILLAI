"""Тесты настроек пользователя в аккаунте"""
import json

from app.auth import get_password_hash
from app.db_models import User

URL = "/api/auth/me/preferences"


def _raw(client, headers, raw: str):
    # Сырое тело: стандартный сериализатор клиента не пропустит NaN
    return client.patch(URL, content=raw, headers={**headers, "Content-Type": "application/json"})


def test_requires_auth(client):
    assert client.patch(URL, json={"theme": "dark"}).status_code == 401


def test_merge_fields(client, auth_headers):
    r = client.patch(URL, json={"theme": "dark", "glass_blur": 12}, headers=auth_headers)
    assert r.status_code == 200
    assert r.json() == {"theme": "dark", "glass_blur": 12}
    r = client.patch(URL, json={"graph_mode": "free"}, headers=auth_headers)
    assert r.json() == {"theme": "dark", "glass_blur": 12, "graph_mode": "free"}


def test_invalid_theme(client, auth_headers):
    assert client.patch(URL, json={"theme": "neon"}, headers=auth_headers).status_code == 422


def test_all_themes(client, auth_headers):
    for t in ("silver", "dark", "light", "glass"):
        assert client.patch(URL, json={"theme": t}, headers=auth_headers).status_code == 200


def test_glass_blur_bounds(client, auth_headers):
    assert client.patch(URL, json={"glass_blur": 41}, headers=auth_headers).status_code == 422
    assert client.patch(URL, json={"glass_blur": -1}, headers=auth_headers).status_code == 422
    assert client.patch(URL, json={"glass_blur": 0}, headers=auth_headers).status_code == 200
    assert client.patch(URL, json={"glass_blur": 40}, headers=auth_headers).status_code == 200


def test_glass_refraction_bounds(client, auth_headers):
    assert client.patch(URL, json={"glass_refraction": 101}, headers=auth_headers).status_code == 422
    assert client.patch(URL, json={"glass_refraction": -1}, headers=auth_headers).status_code == 422
    assert client.patch(URL, json={"glass_refraction": 0}, headers=auth_headers).status_code == 200
    r = client.patch(URL, json={"glass_refraction": 100}, headers=auth_headers)
    assert r.status_code == 200
    assert r.json()["glass_refraction"] == 100
    assert _raw(client, auth_headers, '{"glass_refraction": NaN}').status_code == 422


def test_graph_mode(client, auth_headers):
    assert client.patch(URL, json={"graph_mode": "free"}, headers=auth_headers).status_code == 200
    assert client.patch(URL, json={"graph_mode": "fixed"}, headers=auth_headers).status_code == 200
    assert client.patch(URL, json={"graph_mode": "other"}, headers=auth_headers).status_code == 422


def test_positions_limit(client, auth_headers):
    ok = {f"n{i}": {"x": i, "y": -i} for i in range(200)}
    assert client.patch(URL, json={"positions": ok}, headers=auth_headers).status_code == 200
    too_many = {f"n{i}": {"x": 0, "y": 0} for i in range(201)}
    assert client.patch(URL, json={"positions": too_many}, headers=auth_headers).status_code == 422


def test_positions_nan_and_infinity(client, auth_headers):
    for bad in ("NaN", "Infinity", "-Infinity"):
        r = _raw(client, auth_headers, '{"positions": {"a": {"x": %s, "y": 1}}}' % bad)
        assert r.status_code == 422, bad
    r = _raw(client, auth_headers, '{"glass_blur": NaN}')
    assert r.status_code == 422
    # Слишком большое число превращается в inf при разборе
    r = _raw(client, auth_headers, '{"positions": {"a": {"x": 1e999, "y": 1}}}')
    assert r.status_code == 422


def test_positions_replace_and_clear(client, auth_headers):
    client.patch(URL, json={"positions": {"a": {"x": 1, "y": 2}}}, headers=auth_headers)
    r = client.patch(URL, json={"positions": {"b": {"x": 3, "y": 4}}}, headers=auth_headers)
    assert r.json()["positions"] == {"b": {"x": 3.0, "y": 4.0}}
    r = client.patch(URL, json={"positions": None}, headers=auth_headers)
    assert r.status_code == 200
    assert "positions" not in r.json()


def test_me_returns_preferences(client, auth_headers):
    assert client.get("/api/auth/me", headers=auth_headers).json()["preferences"] is None
    client.patch(URL, json={"theme": "glass"}, headers=auth_headers)
    assert client.get("/api/auth/me", headers=auth_headers).json()["preferences"] == {"theme": "glass"}


def test_isolated_between_users(client, db, auth_headers):
    client.patch(URL, json={"theme": "dark"}, headers=auth_headers)
    other = User(
        email="other@example.com", username="otheruser",
        password_hash=get_password_hash("otherpassword123"), role="student", email_verified=True,
    )
    db.add(other)
    db.commit()
    token = client.post(
        "/api/auth/login", data={"username": "other@example.com", "password": "otherpassword123"}
    ).json()["access_token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()
    assert me["preferences"] is None


def test_nested_nan_gives_422(client, auth_headers):
    r = _raw(client, auth_headers, '{"positions": {"a": {"x": NaN}}}')
    assert r.status_code == 422
    r = _raw(client, auth_headers, '{"positions": [NaN]}')
    assert r.status_code == 422


def test_validation_error_does_not_echo_password(client):
    r = client.post("/api/auth/register", json={
        "email": "short@example.com", "username": "shortpw", "password": "s3cr3tX"})
    assert r.status_code == 422
    assert "s3cr3tX" not in r.text
    assert isinstance(r.json()["detail"], list)


def test_position_key_length(client, auth_headers):
    assert client.patch(URL, json={"positions": {"k" * 128: {"x": 0, "y": 0}}}, headers=auth_headers).status_code == 200
    assert client.patch(URL, json={"positions": {"k" * 129: {"x": 0, "y": 0}}}, headers=auth_headers).status_code == 422


def test_null_only_allowed_for_positions(client, auth_headers):
    for f in ("theme", "glass_blur", "glass_refraction", "graph_mode"):
        assert client.patch(URL, json={f: None}, headers=auth_headers).status_code == 422, f
    assert client.patch(URL, json={"positions": None}, headers=auth_headers).status_code == 200


def test_stale_session_object_is_refreshed(client, db, test_user, auth_headers):
    from sqlalchemy import update
    client.patch(URL, json={"theme": "dark"}, headers=auth_headers)
    db.refresh(test_user)  # объект в сессии держит старые настройки
    assert test_user.preferences == {"theme": "dark"}
    # Параллельная запись в обход ORM: объект в сессии не знает об изменении
    db.execute(update(User).where(User.id == test_user.id).values(
        preferences={"theme": "dark", "glass_blur": 7}).execution_options(synchronize_session=False))
    assert test_user.preferences == {"theme": "dark"}
    r = client.patch(URL, json={"graph_mode": "free"}, headers=auth_headers)
    assert r.json() == {"theme": "dark", "glass_blur": 7, "graph_mode": "free"}


def test_browser_may_send_patch(client):
    """Без PATCH в CORS браузер блокирует сохранение ещё на предварительном запросе"""
    response = client.options(
        "/api/auth/me/preferences",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert "PATCH" in response.headers["access-control-allow-methods"]


def test_public_profile_hides_preferences(client, auth_headers, test_user):
    client.patch(URL, json={"theme": "glass", "positions": {"a": {"x": 1, "y": 2}}}, headers=auth_headers)
    # Публичный профиль доступен без входа и не должен отдавать настройки
    r = client.get(f"/api/users/{test_user.id}")
    assert r.status_code == 200
    assert "preferences" not in r.json()
    # Собственное изменение профиля тоже не возвращает настройки
    r = client.put(f"/api/users/{test_user.id}", json={"bio": "hi"}, headers=auth_headers)
    assert r.status_code == 200
    assert "preferences" not in r.json()
    # А /me по-прежнему отдаёт
    assert client.get("/api/auth/me", headers=auth_headers).json()["preferences"]["theme"] == "glass"


def test_node_styles_save_merge_and_clear(client, auth_headers):
    one = {"type": "solid", "color": "#aabbcc"}
    grad = {"type": "gradient", "from": "#000000", "to": "#FFFFFF", "angle": 360}
    r = client.patch(URL, json={"node_styles": {"a": one}}, headers=auth_headers)
    assert r.status_code == 200
    assert r.json()["node_styles"] == {"a": one}
    # Остальные настройки не затираются, node_styles заменяется целиком
    r = client.patch(URL, json={"theme": "dark"}, headers=auth_headers)
    assert r.json() == {"node_styles": {"a": one}, "theme": "dark"}
    r = client.patch(URL, json={"node_styles": {"b": grad}}, headers=auth_headers)
    assert r.json()["node_styles"] == {"b": grad}
    r = client.patch(URL, json={"node_styles": None}, headers=auth_headers)
    assert r.status_code == 200
    assert "node_styles" not in r.json()
    assert r.json()["theme"] == "dark"


def test_node_styles_positions_unchanged(client, auth_headers):
    client.patch(URL, json={"positions": {"a": {"x": 1, "y": 2}}}, headers=auth_headers)
    r = client.patch(URL, json={"node_styles": {"a": {"type": "solid", "color": "#112233"}}}, headers=auth_headers)
    assert r.json()["positions"] == {"a": {"x": 1.0, "y": 2.0}}


def test_node_styles_invalid(client, auth_headers):
    def bad(style):
        return client.patch(URL, json={"node_styles": {"a": style}}, headers=auth_headers).status_code
    assert bad({"type": "solid", "color": "red"}) == 422
    assert bad({"type": "solid", "color": "#12"}) == 422
    assert bad({"type": "solid", "color": "url(x)"}) == 422
    assert bad({"type": "solid", "color": "#12345g"}) == 422
    assert bad({"type": "gradient", "from": "#000000", "to": "#ffffff", "angle": 361}) == 422
    assert bad({"type": "gradient", "from": "#000000", "to": "#ffffff", "angle": -1}) == 422
    assert bad({"type": "gradient", "from": "#000000", "to": "url(x)", "angle": 10}) == 422
    assert bad({"type": "other", "color": "#000000"}) == 422


def test_node_styles_limits(client, auth_headers):
    st = {"type": "solid", "color": "#000000"}
    ok = {f"n{i}": st for i in range(200)}
    assert client.patch(URL, json={"node_styles": ok}, headers=auth_headers).status_code == 200
    many = {f"n{i}": st for i in range(201)}
    assert client.patch(URL, json={"node_styles": many}, headers=auth_headers).status_code == 422
    assert client.patch(URL, json={"node_styles": {"k" * 128: st}}, headers=auth_headers).status_code == 200
    assert client.patch(URL, json={"node_styles": {"k" * 129: st}}, headers=auth_headers).status_code == 422


def test_invalid_color_not_echoed(client, auth_headers):
    r = client.patch(URL, json={"node_styles": {"a": {"type": "solid", "color": "url(secret)"}}}, headers=auth_headers)
    assert r.status_code == 422
    assert "url(secret)" not in r.text


def test_color_with_trailing_newline_rejected(client, auth_headers):
    r = client.patch(URL, json={"node_styles": {"a": {"type": "solid", "color": "#aabbcc\n"}}}, headers=auth_headers)
    assert r.status_code == 422
