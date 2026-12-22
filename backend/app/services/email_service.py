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
        "Your SovereignForge verification code",
        "Verify your email address",
        "finish creating your SovereignForge workspace",
    ),
    "password_reset": (
        "Your SovereignForge password reset code",
        "Reset your workspace password",
        "reset the password on your SovereignForge account",
    ),
    "profile_password_change": (
        "Confirm your SovereignForge password change",
        "Confirm password change",
        "approve changing your password inside Profile Settings",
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
    sender_name = settings.smtp_from_name.strip() or "SovereignForge Security"
    greeting = f"Hi {full_name.strip()}," if full_name.strip() else "Hello,"
    escaped_name = html.escape(full_name.strip() or "there")
    subj_prefix, heading, action_desc = _PURPOSE_COPY.get(purpose, _PURPOSE_COPY["register"])

    msg = EmailMessage()
    msg["Subject"] = f"{subj_prefix}: {code}"
    msg["From"] = formataddr((sender_name, sender_email))
    msg["To"] = to_email

    msg.set_content(
        f"{greeting}\n\n"
        f"Your {length}-digit SovereignForge code to {action_desc} is:\n\n"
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
        SovereignForge Security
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
