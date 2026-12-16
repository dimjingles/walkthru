from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import check_password, current_user, hash_password, issue_token, revoke_token
from app.db import User, get_db

router = APIRouter(prefix="/api/v1", tags=["auth"])
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class Signup(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=200)
    name: str = Field("", max_length=200)
    role: str = "agent"
    device: str = ""


class Login(BaseModel):
    email: str
    password: str
    device: str = ""


class ProfileIn(BaseModel):
    name: str | None = Field(None, max_length=200)
    brokerage: str | None = Field(None, max_length=200)
    phone: str | None = Field(None, max_length=50)


def user_out(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "brokerage": u.brokerage, "phone": u.phone}


@router.post("/auth/signup")
def signup(body: Signup, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    if not EMAIL.match(email):
        raise HTTPException(422, "Enter a valid email address")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists")
    u = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password),
             role=body.role if body.role in ("agent", "designer") else "agent")
    db.add(u)
    db.commit()
    return {"token": issue_token(db, u, body.device), "user": user_out(u)}


@router.post("/auth/login")
def login(body: Login, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if not u or not check_password(body.password, u.password_hash):
        raise HTTPException(401, "Email or password is wrong")
    return {"token": issue_token(db, u, body.device), "user": user_out(u)}


@router.post("/auth/logout")
def logout(authorization: str = Header(""), db: Session = Depends(get_db), _: User = Depends(current_user)):
    revoke_token(db, authorization[7:].strip())
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("/me")
def update_me(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(user, k, v.strip())
    db.merge(user)
    db.commit()
    return user_out(user)
