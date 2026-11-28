import os
import tempfile
from pathlib import Path

TEST_ROOT = Path(tempfile.mkdtemp(prefix="loansaathi-tests-"))
os.environ["DATABASE_URL"] = "sqlite:///" + (TEST_ROOT / "test.db").as_posix()
if os.environ.get("LOANSAATHI_TEST_POSTGRES"):
    from uuid import uuid4
    from sqlalchemy import create_engine
    from sqlalchemy.engine import make_url
    import atexit

    pg = create_engine(os.environ["LOANSAATHI_TEST_POSTGRES"])
    schema = "test_" + uuid4().hex
    with pg.begin() as connection:
        connection.exec_driver_sql(f"CREATE SCHEMA {schema}")
    url = make_url(os.environ["LOANSAATHI_TEST_POSTGRES"])
    os.environ["DATABASE_URL"] = url.update_query_dict({"options": f"-csearch_path={schema}"}).render_as_string(hide_password=False)

    @atexit.register
    def remove_test_schema():
        with pg.begin() as connection:
            connection.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
        pg.dispose()
os.environ["STORAGE_DIR"] = str(TEST_ROOT / "private")
os.environ["ALLOWED_ORIGINS"] = '["http://testserver"]'

import pytest
from fastapi.testclient import TestClient
from app.db import Base, engine, SessionLocal
from app import models
from app.main import app


@pytest.fixture(autouse=True)
def clean_database():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture
def client():
    with TestClient(app, headers={"Origin": "http://testserver"}) as c:
        yield c


def signup(client, email="merchant@example.com"):
    response = client.post("/api/real/v1/auth/register", json={"email": email, "password": "a-long-test-password", "name": "Test Merchant", "locale": "en"})
    assert response.status_code == 201, response.text
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return response.json()
