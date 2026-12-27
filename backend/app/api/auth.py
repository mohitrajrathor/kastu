from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field

from app.core.config import get_settings
from app.core.security import create_access_token, decode_access_token, hash_password, verify_password
from app.services.storage import EmailAlreadyExists, Repository, User, now_iso

router = APIRouter(prefix="/api/auth", tags=["auth"])
security = HTTPBearer(auto_error=False)


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)  # bcrypt uses the first 72 bytes


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=72)


class AuthResponse(BaseModel):
    userId: str
    token: str
    expiresIn: int


class UserResponse(BaseModel):
    userId: str
    email: str


def get_repo(request: Request) -> Repository:
    repo: Repository = request.app.state.services.repo
    return repo


def get_current_user(credentials: HTTPAuthorizationCredentials | None = Depends(security)) -> UserResponse:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing authorization header")
    payload = decode_access_token(credentials.credentials)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    return UserResponse(userId=payload["sub"], email=payload.get("email", ""))


def _issue(user_id: str, email: str) -> AuthResponse:
    token = create_access_token({"sub": user_id, "email": email})
    return AuthResponse(userId=user_id, token=token, expiresIn=get_settings().jwt_expiry_seconds)


@router.post("/register", status_code=status.HTTP_201_CREATED, response_model=AuthResponse)
async def register(req: RegisterRequest, repo: Repository = Depends(get_repo)) -> AuthResponse:
    email = req.email.lower()
    if await repo.get_user_by_email(email):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already exists")
    ts = now_iso()
    user = User(
        userId=str(uuid.uuid4()),
        email=email,
        passwordHash=await hash_password(req.password),
        createdAt=ts,
        lastLoginAt=ts,
    )
    try:
        await repo.create_user(user)
    except EmailAlreadyExists as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already exists") from e
    return _issue(user.userId, email)


@router.post("/login", response_model=AuthResponse)
async def login(req: LoginRequest, repo: Repository = Depends(get_repo)) -> AuthResponse:
    email = req.email.lower()
    user = await repo.get_user_by_email(email)
    if user is None or not await verify_password(req.password, user.passwordHash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    await repo.touch_login(user.userId, now_iso())
    return _issue(user.userId, email)


@router.post("/logout")
async def logout(current_user: UserResponse = Depends(get_current_user)) -> dict[str, str]:
    return {"message": "logged out"}


@router.get("/me", response_model=UserResponse)
async def me(current_user: UserResponse = Depends(get_current_user)) -> UserResponse:
    return current_user
