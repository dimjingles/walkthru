"""Database models. SQLite by default; set DATABASE_URL (postgresql+psycopg://...) in production."""
from __future__ import annotations

import secrets
from datetime import datetime, timezone
from typing import Iterator, Optional

from sqlalchemy import (JSON, BigInteger, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, create_engine,
                        event, select)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

from app import config


def now() -> datetime:
    return datetime.now(timezone.utc)


def new_id(n: int = 6) -> str:
    return secrets.token_hex(n)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200), default="")
    password_hash: Mapped[str] = mapped_column(String(300))
    role: Mapped[str] = mapped_column(String(20), default="agent")  # agent | designer | admin
    brokerage: Mapped[str] = mapped_column(String(200), default="")
    phone: Mapped[str] = mapped_column(String(50), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    listings: Mapped[list["Listing"]] = relationship(back_populates="owner")


class Token(Base):
    __tablename__ = "tokens"
    hash: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256 of the token; the token itself is never stored
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(100), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    user: Mapped[User] = relationship()


class Listing(Base):
    __tablename__ = "listings"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id(5))
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    address: Mapped[str] = mapped_column(String(300), default="")
    title: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    beds: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    baths: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    sqft: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft|uploading|processing|ready|failed
    visibility: Mapped[str] = mapped_column(String(20), default="private")  # private|link|public
    share_token: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True)
    rooms: Mapped[list] = mapped_column(JSON, default=list)          # [{name, frames, coverage, warnings}]
    summary: Mapped[dict] = mapped_column(JSON, default=dict)        # pipeline output summary
    error: Mapped[str] = mapped_column(Text, default="")
    cover_path: Mapped[str] = mapped_column(String(300), default="")
    model_version: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    owner: Mapped[User] = relationship(back_populates="listings")


class Upload(Base):
    """One upload session: the phone declares every file first, then sends them (resumably)."""
    __tablename__ = "uploads"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id(8))
    listing_id: Mapped[str] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"), index=True)
    state: Mapped[str] = mapped_column(String(20), default="open")  # open|complete|cancelled
    total_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    files: Mapped[list["UploadFile"]] = relationship(back_populates="upload", cascade="all, delete-orphan")


class UploadFile(Base):
    __tablename__ = "upload_files"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    upload_id: Mapped[str] = mapped_column(ForeignKey("uploads.id", ondelete="CASCADE"), index=True)
    path: Mapped[str] = mapped_column(String(300))
    size: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    received: Mapped[int] = mapped_column(BigInteger, default=0)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    upload: Mapped[Upload] = relationship(back_populates="files")


class Job(Base):
    """Processing queue. A worker claims the oldest queued job; failed jobs retry up to job_attempts."""
    __tablename__ = "jobs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    listing_id: Mapped[str] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30), default="process")
    state: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued|running|done|failed
    step: Mapped[str] = mapped_column(String(100), default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    log: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


_engine = None
_Session: Optional[sessionmaker] = None


def engine():
    global _engine, _Session
    if _engine is None:
        url = config.settings.db_url
        kw = {}
        if url.startswith("sqlite"):
            config.settings.data_dir.mkdir(parents=True, exist_ok=True)
            kw["connect_args"] = {"check_same_thread": False, "timeout": 30}
        _engine = create_engine(url, **kw)
        if url.startswith("sqlite"):
            @event.listens_for(_engine, "connect")
            def _pragmas(conn, _):
                cur = conn.cursor()
                cur.execute("PRAGMA journal_mode=WAL")
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()
        Base.metadata.create_all(_engine)
        _Session = sessionmaker(_engine, expire_on_commit=False)
    return _engine


def reset_engine() -> None:
    global _engine, _Session
    if _engine is not None:
        _engine.dispose()
    _engine, _Session = None, None


def session() -> Session:
    engine()
    assert _Session is not None
    return _Session()


def get_db() -> Iterator[Session]:
    """FastAPI dependency."""
    s = session()
    try:
        yield s
    finally:
        s.close()


__all__ = ["Base", "User", "Token", "Listing", "Upload", "UploadFile", "Job", "get_db", "session", "select", "now"]
