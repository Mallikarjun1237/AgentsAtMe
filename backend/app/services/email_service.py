from __future__ import annotations

import asyncio
from email.message import EmailMessage
from email.utils import formataddr
import html
import smtplib
import ssl

from app.config import settings


def _deliver_smtp_sync(msg: EmailMessage) -> None:
    host = settings.smtp_host.strip()
    port = int(settings.smtp_port)
    username = settings.smtp_username.strip()
    password = settings.smtp_password.strip()

    ctx = ssl.create_default_context()
    if settings.smtp_use_ssl or port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=ctx) as server:
            server.login(username, password)
            server.send_message(msg)
        return

    with smtplib.SMTP(host, port, timeout=15) as server:
        server.ehlo()
        if settings.smtp_use_tls:
            server.starttls(context=ctx)
            server.ehlo()
        server.login(username, password)
        server.send_message(msg)


_PURPOSE_COPY = {
    "register": (
        "Your AgentsAtMe verification code",
        "Verify your email address",
        "finish creating your AgentsAtMe workspace",
    ),
    "password_reset": (
        "Your AgentsAtMe password reset code",
        "Reset your workspace password",
        "reset the password on your AgentsAtMe account",
    ),
    "profile_password_change": (
        "Confirm your AgentsAtMe password change",
        "Confirm password change",
        "approve changing your password inside Profile Settings",
    ),
    "agent_delete": (
        "Confirm permanently deleting an AgentsAtMe agent",
        "Confirm permanent agent deletion",
        "verify permanent deletion of your agent and generate its PDF backup report",
    ),
}


async def send_otp_email(
    *,
    to_email: str,
    full_name: str,
    code: str,
    length: int,
    purpose: str = "register",
) -> str:
    """Send an OTP verification email using SMTP settings configured in .env."""
    sender_email = settings.resolved_smtp_from_email
    sender_name = settings.smtp_from_name.strip() or "AgentsAtMe Security"
    greeting = f"Hi {full_name.strip()}," if full_name.strip() else "Hello,"
    escaped_name = html.escape(full_name.strip() or "there")
    subj_prefix, heading, action_desc = _PURPOSE_COPY.get(purpose, _PURPOSE_COPY["register"])

    msg = EmailMessage()
    msg["Subject"] = f"{subj_prefix}: {code}"
    msg["From"] = formataddr((sender_name, sender_email))
    msg["To"] = to_email

    msg.set_content(
        f"{greeting}\n\n"
        f"Your {length}-digit AgentsAtMe code to {action_desc} is:\n\n"
        f"    {code}\n\n"
        "This code expires in 10 minutes.\n"
        "If you did not request this, you can safely ignore this email.\n"
    )

    msg.add_alternative(
        f"""\
<!doctype html>
<html>
  <body style="font-family: 'Segoe UI', Arial, sans-serif; background: #FAF8F5; padding: 24px; color: #1C1635;">
    <div style="max-width: 480px; margin: 0 auto; background: #FFFFFF; border: 1px solid #DDD3FF; border-radius: 20px; padding: 28px;">
      <div style="display: inline-block; padding: 6px 12px; border-radius: 999px; background: #EFEAFF; color: #5B3FD9; font-size: 12px; font-weight: 700;">
        AgentsAtMe Security
      </div>
      <h2 style="margin: 16px 0 8px; font-size: 20px; color: #1C1635;">{html.escape(heading)}</h2>
      <p style="margin: 0 0 18px; font-size: 14px; color: #463B70; line-height: 1.5;">
        Hi {escaped_name}, enter this {length}-digit Domino Code to {html.escape(action_desc)}:
      </p>
      <div style="text-align: center; padding: 18px; background: #F5F2FF; border: 2px dashed #5B3FD9; border-radius: 14px; margin-bottom: 18px;">
        <span style="font-size: 30px; font-weight: 800; letter-spacing: 6px; color: #1C1635;">{code}</span>
      </div>
      <p style="margin: 0; font-size: 12px; color: #6B618F;">
        Valid for 10 minutes. If you didn&rsquo;t request this code, no action is required.
      </p>
    </div>
  </body>
</html>
""",
        subtype="html",
    )

    await asyncio.to_thread(_deliver_smtp_sync, msg)
    return sender_email


async def send_access_notification_email(
    *,
    to_email: str,
    subject: str,
    heading: str,
    body_text: str,
) -> None:
    """Best-effort SMTP notice for access requests and Owner approval decisions."""
    if not settings.smtp_configured:
        return
    sender_email = settings.resolved_smtp_from_email
    sender_name = settings.smtp_from_name.strip() or "AgentsAtMe Security"
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((sender_name, sender_email))
    msg["To"] = to_email
    msg.set_content(body_text)
    msg.add_alternative(
        f"""\
<!doctype html>
<html>
  <body style="font-family: 'Segoe UI', Arial, sans-serif; background: #FAF8F5; padding: 24px; color: #18141F;">
    <div style="max-width: 520px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E3DAFB; border-radius: 20px; padding: 28px;">
      <div style="display: inline-block; padding: 6px 12px; border-radius: 999px; background: #F3EEFF; color: #6D28D9; font-size: 12px; font-weight: 700;">
        AgentsAtMe Owner Governance
      </div>
      <h2 style="margin: 16px 0 8px; font-size: 20px; color: #18141F;">{html.escape(heading)}</h2>
      <p style="margin: 0; font-size: 14px; color: #463B70; line-height: 1.6; white-space: pre-line;">{html.escape(body_text)}</p>
    </div>
  </body>
</html>
""",
        subtype="html",
    )
    try:
        await asyncio.to_thread(_deliver_smtp_sync, msg)
    except Exception:
        # Notification failures must never block local portal actions
        pass
