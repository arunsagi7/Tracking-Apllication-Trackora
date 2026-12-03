from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials

from app.api.deps import AuthServiceDep, CurrentUserDep, SuperAdminDep, bearer_scheme
from app.api.ratelimit import rate_limit_register
from app.core.config import get_settings
from app.core.exceptions import ForbiddenError
from app.core.security import decode_access_token
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    LoginResponse,
    LogoutRequest,
    MeResponse,
    MessageResponse,
    MfaActivateRequest,
    MfaActivateResponse,
    MfaLoginRequest,
    MfaResetRequest,
    MfaSetupRequest,
    MfaSetupResponse,
    RefreshRequest,
    RegisterRequest,
    RegisterResponse,
    SsoExchangeRequest,
    SsoHandoffResponse,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenResponse,
    VerifyEmailRequest,
)
from app.schemas.organization import OrganizationResponse
from app.schemas.user import UserResponse
from app.services.auth_service import MfaChallenge, TokenPair

router = APIRouter()


def _client_ip(request: Request) -> str:
    """The address used for per-IP login throttling.

    Default: the socket peer. X-Forwarded-For is only trusted when TRUSTED_PROXY_HOPS says how many proxies
    are in front of the API, and then only the part those proxies appended (counted from the right).
    """
    peer = request.client.host if request.client else "unknown"
    hops = get_settings().TRUSTED_PROXY_HOPS
    if hops <= 0:
        return peer
    forwarded = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
    return forwarded[-hops] if len(forwarded) >= hops else peer


def _token_response(pair: TokenPair, response: Response) -> TokenResponse:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    return TokenResponse(
        access_token=pair.access_token,
        expires_in=pair.expires_in,
        refresh_token=pair.refresh_token,
        refresh_expires_in=pair.refresh_expires_in,
    )


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new organization and its first ADMIN",
    dependencies=[Depends(rate_limit_register)],
)
def register(data: RegisterRequest, service: AuthServiceDep) -> RegisterResponse:
    """Public sign-up. Always creates a NEW organization plus one ADMIN user, in one transaction.

    The role cannot be chosen here, and an existing organization cannot be joined.
    """
    if not get_settings().ALLOW_PUBLIC_REGISTRATION:
        raise ForbiddenError("Public sign-up is disabled on this server. Ask an administrator to create your account.")
    organization, user = service.register(data)
    return RegisterResponse(
        user=UserResponse.model_validate(user),
        organization=OrganizationResponse.model_validate(organization),
        verification_required=get_settings().REQUIRE_EMAIL_VERIFICATION,
    )


@router.post("/verify-email", response_model=MessageResponse, summary="Confirm an email address with a verification token")
def verify_email(data: VerifyEmailRequest, request: Request, service: AuthServiceDep, response: Response) -> MessageResponse:
    response.headers["Cache-Control"] = "no-store"
    service.verify_email(data.token, _client_ip(request))
    return MessageResponse(message="Your email address has been verified. You can now sign in.")


@router.post("/resend-verification", response_model=MessageResponse,
             summary="Resend the verification email (always returns success; never reveals whether an account exists)")
def resend_verification(data: ResendVerificationRequest, request: Request, service: AuthServiceDep, response: Response) -> MessageResponse:
    response.headers["Cache-Control"] = "no-store"
    service.resend_verification(data.email, data.organization_slug, _client_ip(request))
    return MessageResponse(message="If that account exists and needs verification, a new email has been sent.")


@router.post("/forgot-password", response_model=MessageResponse,
             summary="Request a password reset email (always returns success; never reveals whether an account exists)")
def forgot_password(data: ForgotPasswordRequest, request: Request, service: AuthServiceDep, response: Response) -> MessageResponse:
    response.headers["Cache-Control"] = "no-store"
    service.forgot_password(data.email, data.organization_slug, _client_ip(request))
    return MessageResponse(message="If that account exists, a password reset email has been sent.")


@router.post("/reset-password", response_model=MessageResponse,
             summary="Set a new password with a reset token (ends all existing sessions; does not log you in)")
def reset_password(data: ResetPasswordRequest, request: Request, service: AuthServiceDep, response: Response) -> MessageResponse:
    response.headers["Cache-Control"] = "no-store"
    service.reset_password(data.token, data.new_password.get_secret_value(), _client_ip(request))
    return MessageResponse(message="Your password has been reset. Please sign in with your new password.")


@router.post("/login", response_model=LoginResponse, summary="Log in; returns tokens, or an MFA challenge")
def login(data: LoginRequest, request: Request, service: AuthServiceDep, response: Response) -> LoginResponse:
    """Wrong email, wrong password, unknown organization and disabled accounts all return the
    same 401, so the response does not reveal which accounts exist. After LOGIN_MAX_ATTEMPTS failures the
    account is locked for LOGIN_LOCKOUT_MINUTES (429 + Retry-After). If the account has MFA enabled, the
    response carries ``mfa_required=true`` and an ``mfa_token`` to exchange at /auth/mfa/login."""
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    result = service.login(data, _client_ip(request))
    if isinstance(result, MfaChallenge):
        return LoginResponse(mfa_required=True, mfa_token=result.mfa_token, mfa_methods=result.methods)
    return LoginResponse(
        access_token=result.access_token,
        expires_in=result.expires_in,
        refresh_token=result.refresh_token,
        refresh_expires_in=result.refresh_expires_in,
    )


@router.post("/mfa/setup", response_model=MfaSetupResponse,
             summary="Begin MFA enrollment (password confirmation required); returns the secret + otpauth URI")
def mfa_setup(data: MfaSetupRequest, user: CurrentUserDep, service: AuthServiceDep, response: Response) -> MfaSetupResponse:
    response.headers["Cache-Control"] = "no-store"
    secret, uri = service.mfa_setup(user, data.current_password.get_secret_value())
    return MfaSetupResponse(secret=secret, otpauth_uri=uri)


@router.post("/mfa/activate", response_model=MfaActivateResponse,
             summary="Activate MFA with a TOTP code (password confirmation required); returns recovery codes once")
def mfa_activate(data: MfaActivateRequest, user: CurrentUserDep, service: AuthServiceDep, response: Response) -> MfaActivateResponse:
    response.headers["Cache-Control"] = "no-store"
    codes = service.mfa_activate(user, data.current_password.get_secret_value(), data.code)
    return MfaActivateResponse(recovery_codes=codes)


@router.post("/mfa/login", response_model=TokenResponse,
             summary="Second login step for MFA users: exchange the mfa_token + code for tokens")
def mfa_login(data: MfaLoginRequest, service: AuthServiceDep, response: Response) -> TokenResponse:
    pair = service.mfa_complete_login(data.mfa_token, data.code, data.recovery_code)
    return _token_response(pair, response)


@router.post("/mfa/reset", response_model=MessageResponse,
             summary="SUPER_ADMIN: reset a user's MFA (forces re-enrollment; does not log them in)")
def mfa_reset(data: MfaResetRequest, actor: SuperAdminDep, service: AuthServiceDep, response: Response) -> MessageResponse:
    """Emergency recovery for an administrator who lost their authenticator and recovery codes. The
    acting SUPER_ADMIN must themselves have MFA enabled. The target's sessions are fully invalidated
    and they must enroll again at next login; they are not logged in by this call. The action is
    recorded in the MFA-reset audit log (no secrets are stored)."""
    response.headers["Cache-Control"] = "no-store"
    service.reset_mfa(actor, data.user_id, data.reason)
    return MessageResponse(message="MFA has been reset. The user must enroll again at next login.")


@router.post("/refresh", response_model=TokenResponse, summary="Exchange a refresh token for a new token pair")
def refresh(data: RefreshRequest, service: AuthServiceDep, response: Response) -> TokenResponse:
    """Rotating refresh: each refresh token works ONCE. Replaying a used token revokes the whole
    session (every token from that login), because it may have been stolen."""
    return _token_response(service.refresh(data.refresh_token), response)


@router.get("/me", response_model=MeResponse, summary="Current user's profile")
def me(user: CurrentUserDep) -> MeResponse:
    return MeResponse(
        **UserResponse.model_validate(user).model_dump(),
        organization=user.organization,  # type: ignore[arg-type]  # validated from the ORM object
        employee_id=user.employee.id if user.employee else None,
        department_id=user.employee.department_id if user.employee else None,
    )


@router.post("/logout", response_model=MessageResponse, summary="Log out (revokes the tokens on the server)")
def logout(
    user: CurrentUserDep,
    credentials: Annotated[HTTPAuthorizationCredentials, Depends(bearer_scheme)],
    service: AuthServiceDep,
    data: LogoutRequest | None = None,
) -> MessageResponse:
    """Puts the access token on a server-side denylist, so it stops working immediately. Send your
    `refresh_token` in the body too to end the whole session; otherwise the refresh token stays
    usable until it expires or is revoked."""
    service.logout(user, decode_access_token(credentials.credentials), data.refresh_token if data else None)
    return MessageResponse(message="Logged out. This access token can no longer be used.")


@router.post(
    "/change-password",
    response_model=TokenResponse,
    summary="Change your own password (ends all other sessions)",
)
def change_password(
    data: ChangePasswordRequest,
    request: Request,
    user: CurrentUserDep,
    service: AuthServiceDep,
    response: Response,
) -> TokenResponse:
    """Every other session and token of this user stops working; the response contains a fresh
    pair so the current device stays logged in."""
    pair = service.change_password(
        user,
        data.current_password.get_secret_value(),
        data.new_password.get_secret_value(),
        _client_ip(request),
    )
    return _token_response(pair, response)


@router.post("/sso-handoff", response_model=SsoHandoffResponse,
             summary="Mint a one-time code to open the web dashboard already signed in (desktop app)")
def sso_handoff(user: CurrentUserDep, service: AuthServiceDep, response: Response) -> SsoHandoffResponse:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    code, expires_in = service.create_sso_handoff(user)
    return SsoHandoffResponse(code=code, expires_in=expires_in)


@router.post("/sso-exchange", response_model=TokenResponse,
             summary="Exchange a one-time SSO code for a session (used by the web /sso page)")
def sso_exchange(data: SsoExchangeRequest, service: AuthServiceDep, response: Response) -> TokenResponse:
    return _token_response(service.exchange_sso_handoff(data.code), response)
