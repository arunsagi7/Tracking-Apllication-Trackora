"""Password strength rules, shared by registration and employee creation."""

import re

MIN_LENGTH = 8
MAX_LENGTH = 128  # upper bound keeps Argon2 hashing from being used as a denial-of-service lever

PASSWORD_REQUIREMENTS = (
    f"Password must be {MIN_LENGTH}-{MAX_LENGTH} characters and contain at least one letter and one digit"
)


def password_problems(password: str, email: str | None = None) -> list[str]:
    """Returns what is wrong with the password (empty list = acceptable). Never echoes it.

    The ``email`` argument is accepted for call-site compatibility but is no longer used by the
    simplified policy.
    """
    problems: list[str] = []
    if len(password) < MIN_LENGTH:
        problems.append(f"must be at least {MIN_LENGTH} characters")
    if len(password) > MAX_LENGTH:
        problems.append(f"must be at most {MAX_LENGTH} characters")
    if not re.search(r"[A-Za-z]", password):
        problems.append("needs a letter")
    if not re.search(r"\d", password):
        problems.append("needs a digit")
    return problems


def check_password(password: str, email: str | None = None) -> str:
    """Returns the password unchanged or raises ValueError (message never contains the password)."""
    problems = password_problems(password, email)
    if problems:
        raise ValueError("Weak password: " + "; ".join(problems))
    return password
