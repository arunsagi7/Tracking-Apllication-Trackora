"""Password strength rules, shared by registration and employee creation."""

import re

MIN_LENGTH = 12
MAX_LENGTH = 128  # upper bound keeps Argon2 hashing from being used as a denial-of-service lever

# Substrings that make a password guessable no matter what else it contains.
_BANNED_FRAGMENTS = ("password", "passw0rd", "qwerty", "letmein", "trackora", "admin123", "12345678")

PASSWORD_REQUIREMENTS = (
    f"Password must be {MIN_LENGTH}-{MAX_LENGTH} characters and contain an uppercase letter, "
    "a lowercase letter, a digit and a symbol, and must not contain common words such as 'password'"
)


def password_problems(password: str, email: str | None = None) -> list[str]:
    """Returns what is wrong with the password (empty list = acceptable). Never echoes it."""
    problems: list[str] = []
    if len(password) < MIN_LENGTH:
        problems.append(f"must be at least {MIN_LENGTH} characters")
    if len(password) > MAX_LENGTH:
        problems.append(f"must be at most {MAX_LENGTH} characters")
    if not re.search(r"[a-z]", password):
        problems.append("needs a lowercase letter")
    if not re.search(r"[A-Z]", password):
        problems.append("needs an uppercase letter")
    if not re.search(r"\d", password):
        problems.append("needs a digit")
    if not re.search(r"[^A-Za-z0-9]", password):
        problems.append("needs a symbol (for example ! ? # $ %)")
    lowered = password.lower()
    if any(fragment in lowered for fragment in _BANNED_FRAGMENTS):
        problems.append("contains a common word or sequence")
    if email:
        local_part = email.split("@", 1)[0].lower()
        if len(local_part) >= 4 and local_part in lowered:
            problems.append("must not contain your email name")
    return problems


def check_password(password: str, email: str | None = None) -> str:
    """Returns the password unchanged or raises ValueError (message never contains the password)."""
    problems = password_problems(password, email)
    if problems:
        raise ValueError("Weak password: " + "; ".join(problems))
    return password
