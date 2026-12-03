import uuid
from typing import Annotated

from pydantic import EmailStr, Field, SecretStr, StringConstraints, field_validator, model_validator

from app.core.password_policy import check_password
from app.schemas.common import InputModel, ORMModel
from app.schemas.organization import OrganizationResponse, Slug
from app.schemas.user import UserResponse


class RegisterRequest(InputModel):
    """Public sign-up: creates a NEW organization and its first ADMIN. Nothing else.

    ``extra="forbid"`` means a request that tries to send ``role`` or ``organization_id`` is
    rejected with 422 instead of being silently honoured.
    """

    organization_name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    organization_slug: Slug
    email: EmailStr
    password: SecretStr

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()

    @model_validator(mode="after")
    def _password_is_strong(self) -> "RegisterRequest":
        check_password(self.password.get_secret_value(), self.email)
        return self


class RegisterResponse(ORMModel):
    user: UserResponse
    organization: OrganizationResponse
    verification_required: bool = False   # true when the user must verify their email before login


class LoginRequest(InputModel):
    email: EmailStr
    # max_length stops a huge "password" from being used to tie up the Argon2 hasher
    password: Annotated[SecretStr, Field(max_length=128)]
    organization_slug: Slug

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()


class TokenResponse(ORMModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int  # seconds until the access token expires
    refresh_token: str  # keep secret; exchange at POST /auth/refresh for a new pair
    refresh_expires_in: int  # seconds until the refresh token expires


class ForgotPasswordRequest(InputModel):
    email: EmailStr
    organization_slug: Slug

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()


class ResetPasswordRequest(InputModel):
    token: Annotated[str, StringConstraints(min_length=20, max_length=200)]
    new_password: Annotated[SecretStr, Field(max_length=128)]


class VerifyEmailRequest(InputModel):
    token: Annotated[str, StringConstraints(min_length=20, max_length=200)]


class ResendVerificationRequest(InputModel):
    email: EmailStr
    organization_slug: Slug

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()


class LoginResponse(ORMModel):
    """Login result. For a non-MFA user this carries the full token pair exactly as before (with
    ``mfa_required`` false). For an MFA-enabled user only ``mfa_required`` + ``mfa_token`` are set and the
    client must call /auth/mfa/login to obtain the real tokens."""

    mfa_required: bool = False
    access_token: str | None = None
    token_type: str = "bearer"
    expires_in: int | None = None
    refresh_token: str | None = None
    refresh_expires_in: int | None = None
    mfa_token: str | None = None
    mfa_methods: list[str] | None = None


class MfaSetupRequest(InputModel):
    """Password confirmation is required: a stolen session alone must not enroll an attacker's device."""

    current_password: Annotated[SecretStr, Field(max_length=128)]


class MfaSetupResponse(ORMModel):
    secret: str          # Base32 TOTP secret (shown once, for manual entry)
    otpauth_uri: str     # for QR rendering by the client


class MfaActivateRequest(InputModel):
    current_password: Annotated[SecretStr, Field(max_length=128)]
    code: Annotated[str, StringConstraints(min_length=6, max_length=10)]


class MfaActivateResponse(ORMModel):
    recovery_codes: list[str]   # shown exactly once


class MfaLoginRequest(InputModel):
    mfa_token: Annotated[str, StringConstraints(min_length=20, max_length=2048)]
    code: Annotated[str, StringConstraints(max_length=10)] | None = None
    recovery_code: Annotated[str, StringConstraints(max_length=64)] | None = None

    @model_validator(mode="after")
    def _one_factor(self) -> "MfaLoginRequest":
        if not (self.code or self.recovery_code):
            raise ValueError("Provide either a code or a recovery_code")
        return self


class MfaResetRequest(InputModel):
    """SUPER_ADMIN resets another user's MFA. A reason is mandatory and is recorded in the audit log."""

    user_id: uuid.UUID
    reason: Annotated[str, StringConstraints(min_length=3, max_length=500)]


class RefreshRequest(InputModel):
    refresh_token: Annotated[str, StringConstraints(min_length=20, max_length=200)]


class LogoutRequest(InputModel):
    """Optional body: send the refresh token too so the whole session is ended."""

    refresh_token: Annotated[str, StringConstraints(max_length=200)] | None = None


class ChangePasswordRequest(InputModel):
    current_password: Annotated[SecretStr, Field(max_length=128)]
    new_password: Annotated[SecretStr, Field(max_length=128)]


class SetPasswordRequest(InputModel):
    new_password: Annotated[SecretStr, Field(max_length=128)]


class OrganizationSummary(ORMModel):
    id: uuid.UUID
    name: str
    slug: str


class MeResponse(UserResponse):
    organization: OrganizationSummary
    employee_id: uuid.UUID | None = None
    department_id: uuid.UUID | None = None


class MessageResponse(ORMModel):
    message: str


class SsoHandoffResponse(ORMModel):
    """Returned to the desktop app: a one-time code to open the web dashboard already signed in."""

    code: str
    expires_in: int  # seconds until the code expires


class SsoExchangeRequest(InputModel):
    code: Annotated[str, StringConstraints(min_length=20, max_length=200)]
