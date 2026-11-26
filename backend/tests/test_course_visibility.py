"""Видимость курсов: по умолчанию курс не в Сообществе, но открывается по ссылке"""
import uuid

from app.db_models import Course
from app.main import coordinator
from app.models import Course as GenCourse, CourseDifficulty, Lesson, Module


def _course(db, owner, **kw):
    c = Course(id=uuid.uuid4(), title='C', description='d', created_by=owner.id, **kw)
    db.add(c)
    db.commit()
    return c


def test_generated_course_is_private_by_default(client, auth_headers, db, monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')

    async def fake_place(_db, _title):
        return None

    monkeypatch.setattr('app.services.topic_classifier.place_course', fake_place)

    async def fake_count(*_a, **_k):
        return None

    # Счётчик генераций работает с UUID Postgres, в тесте он не нужен
    monkeypatch.setattr('app.main.increment_generation_count', fake_count)

    gen = GenCourse(
        id='x', title='Тест', description='d', category='c', difficulty=CourseDifficulty.BEGINNER,
        total_duration_hours=1,
        modules=[Module(title='М', description='', duration_hours=1,
                        lessons=[Lesson(title='У', content='c', duration_minutes=5)])],
    )

    class Stub:
        async def generate_course(self, **_):
            return gen

    monkeypatch.setattr(coordinator, '_obj', Stub())
    data = client.post('/api/courses/generate', headers=auth_headers,
                       json={'settings': {'title': 'T', 'target_audience': 'все'}}).json()
    assert data['success'] is True
    course = db.query(Course).one()
    assert course.is_public is False
    assert course.is_private is False


def test_manual_create_is_private_by_default(client, auth_headers):
    r = client.post('/api/courses', headers=auth_headers, json={'title': 'Мой курс'})
    assert r.status_code == 201
    assert r.json()['is_public'] is False


def test_community_list_excludes_unlisted(client, db, other_user):
    listed = _course(db, other_user, is_public=True)
    hidden = _course(db, other_user, is_public=False)
    ids = [c['id'] for c in client.get('/api/courses').json()]
    assert str(listed.id) in ids
    assert str(hidden.id) not in ids


def test_unlisted_course_opens_by_link(client, auth_headers, db, other_user):
    c = _course(db, other_user, is_public=False, is_private=False)
    assert client.get(f'/api/courses/{c.id}').status_code == 200
    assert client.get(f'/api/courses/{c.id}', headers=auth_headers).status_code == 200


def test_unlisted_course_can_be_enrolled(client, auth_headers, db, other_user):
    c = _course(db, other_user, is_public=False, is_private=False)
    assert client.post(f'/api/courses/{c.id}/enroll', headers=auth_headers).status_code == 200


def test_truly_private_course_stays_closed(client, auth_headers, db, other_user):
    c = _course(db, other_user, is_public=False, is_private=True)
    assert client.get(f'/api/courses/{c.id}', headers=auth_headers).status_code == 403
    assert client.get(f'/api/courses/{c.id}').status_code == 401


def test_owner_toggles_visibility(client, auth_headers, db, test_user):
    c = _course(db, test_user, is_public=False)
    r = client.put(f'/api/courses/{c.id}', headers=auth_headers, json={'is_public': True})
    assert r.status_code == 200 and r.json()['is_public'] is True
    r = client.put(f'/api/courses/{c.id}', headers=auth_headers, json={'is_public': False})
    assert r.json()['is_public'] is False


def test_other_user_cannot_toggle(client, auth_headers, db, other_user):
    c = _course(db, other_user, is_public=False)
    r = client.put(f'/api/courses/{c.id}', headers=auth_headers, json={'is_public': True})
    assert r.status_code == 403
    db.expire_all()
    assert db.query(Course).filter(Course.id == c.id).one().is_public is False
