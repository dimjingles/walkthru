"""Accounts and bearer tokens. Passwords use scrypt (stdlib); tokens are random and stored hashed."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import timedelta
from typing import Optional

from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app import config
from app.db import Token, User, get_db, now

N, R, P = 2 ** 14, 8, 1


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(pw.encode(), salt=salt, n=N, r=R, p=P, dklen=32)
    return f"scrypt${N}${R}${P}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def check_password(pw: str, stored: str) -> bool:
    try:
        _, n, r, p, salt, dk = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(got, base64.b64decode(dk))
    except Exception:
        return False


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(db: Session, user: User, label: str = "") -> str:
    token = "wt_" + secrets.token_urlsafe(32)
    db.add(Token(hash=_h(token), user_id=user.id, label=label[:100],
                 expires_at=now() + timedelta(days=config.settings.token_days)))
    db.commit()
    return token


def revoke_token(db: Session, token: str) -> None:
    t = db.get(Token, _h(token))
    if t:
        db.delete(t)
        db.commit()


def _bearer(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def optional_user(authorization: Optional[str] = Header(None), db: Session = Depends(get_db)) -> Optional[User]:
    tok = _bearer(authorization)
    if not tok:
        return None
    t = db.get(Token, _h(tok))
    if not t:
        return None
    exp = t.expires_at if t.expires_at.tzinfo else t.expires_at.replace(tzinfo=now().tzinfo)
    if exp < now():
        return None
    return t.user


def current_user(user: Optional[User] = Depends(optional_user)) -> User:
    if user is None:
        raise HTTPException(401, "Sign in required", headers={"WWW-Authenticate": "Bearer"})
    return user
