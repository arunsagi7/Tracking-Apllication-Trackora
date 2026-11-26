"""Outgoing email: a tiny interface with three backends (SMTP for production, console for local dev,
in-memory for tests). No third-party dependency — production uses stdlib smtplib.

Security: verification links contain a single-use token. The SMTP and memory backends never log the body;
the console backend prints it for LOCAL DEVELOPMENT ONLY and must not be used in production.
"""

import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage as MimeMessage

from app.core.config import get_settings

log = logging.getLogger("trackora.email")


@dataclass(frozen=True)
class OutgoingEmail:
    to: str
    subject: str
    body: str


class EmailSender:
    def send(self, message: OutgoingEmail) -> None:
        raise NotImplementedError


class ConsoleEmailSender(EmailSender):
    """Local development only: prints the email (including any link). Never configure in production."""

    def send(self, message: OutgoingEmail) -> None:
        log.info("[DEV EMAIL] to=%s subject=%s\n%s", message.to, message.subject, message.body)


class MemoryEmailSender(EmailSender):
    """Tests: records messages in a shared outbox. Never logs."""

    outbox: list[OutgoingEmail] = []

    def send(self, message: OutgoingEmail) -> None:
        MemoryEmailSender.outbox.append(message)


class SmtpEmailSender(EmailSender):
    """Production: stdlib SMTP. Does not log the message body (which carries the token)."""

    def send(self, message: OutgoingEmail) -> None:
        settings = get_settings()
        mime = MimeMessage()
        mime["From"] = settings.EMAIL_FROM
        mime["To"] = message.to
        mime["Subject"] = message.subject
        mime.set_content(message.body)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            if settings.SMTP_USE_TLS:
                server.starttls(context=ssl.create_default_context())
            if settings.SMTP_USER:
                password = settings.SMTP_PASSWORD.get_secret_value() if settings.SMTP_PASSWORD else ""
                server.login(settings.SMTP_USER, password)
            server.send_message(mime)


def get_email_sender() -> EmailSender:
    backend = get_settings().EMAIL_BACKEND
    if backend == "memory":
        return MemoryEmailSender()
    if backend == "smtp":
        return SmtpEmailSender()
    return ConsoleEmailSender()
