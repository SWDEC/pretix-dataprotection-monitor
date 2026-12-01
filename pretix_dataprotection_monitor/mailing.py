from urllib.parse import urljoin

from .rich_mail import PENDING_HTML

from django.conf import settings
from django.core.exceptions import ValidationError
from django.utils.translation import gettext_lazy as _, override
from django.core.validators import validate_email
from django.urls import reverse
from pretix.base.services.mail import INVALID_ADDRESS, mail
from pretix.helpers.format import FormattedString

from .templates_mail import render_message
from .labels import ISSUE_LABELS

MONITOR_HEADER = "X-Pretix-Data-Protection-Monitor"
BODY_TEMPLATE = "pretix_dataprotection_monitor/reminder.txt"

SAMPLE_VALUES = {
    "event_name": "Sample Event",
    "organizer_name": "Sample Organizer",
    "event_end": "15 Aug 2026, 18:00",
    "days_since_event": 35,
    "issues_summary": "",
    "event_url": "https://example.invalid/control/event/sample/example/",
    "due_date": "14 Sep 2026, 18:00",
}


def valid_address(raw):
    if not isinstance(raw, str) or any(c in raw for c in "\r\n\x00"):
        return None
    address = raw.strip()
    try:
        validate_email(address)
    except ValidationError:
        return None
    return address if address != INVALID_ADDRESS else None


def resolve_recipient(event, fallback):
    address = valid_address(event.settings.contact_mail)
    return (address, "contact") if address else (valid_address(fallback), "fallback")


def issues_summary(identifiers, review, notices):
    def label(category):
        return str(ISSUE_LABELS.get(category, _("Additional plugin data")))

    lines = [
        f"{label(category)}: {count}"
        for category, count in sorted(identifiers.items())
    ]
    lines.extend(
        _("%(category)s (manual review): %(count)s") % {
            "category": label(category), "count": count,
        }
        for category, count in sorted(review.items())
    )
    if notices.get("shop_online"):
        lines.append(str(_("The ticket shop is still online.")))
    return "\n".join(lines) or str(_("No findings"))


def preview_email(config, *, event=None, result=None):
    if event is None and result is None:
        values = {**SAMPLE_VALUES, "issues_summary": issues_summary(
            {"customer_emails": 2, "attendee_names": 4}, {}, {},
        )}
        return render_message(config.subject, config.body, values, body_is_html=config.body_is_html)
    if event is None or result is None or result.event_id != event.pk:
        raise ValueError("Provide a matching event and audit result.")
    with override(event.settings.locale):
        return _event_email(config, event, result)


def _event_email(config, event, result):
    schedule = result.schedule
    zone = event.timezone
    end = schedule.end.astimezone(zone) if schedule and schedule.end else None
    due = schedule.due_at.astimezone(zone) if schedule and schedule.due_at else None
    path = reverse("control:event.index", kwargs={
        "organizer": event.organizer.slug, "event": event.slug,
    })
    return render_message(config.subject, config.body, {
        "event_name": str(event.name),
        "organizer_name": str(event.organizer.name),
        "event_end": end.isoformat(sep=" ", timespec="minutes") if end else str(_("Unknown")),
        "days_since_event": (result.checked_at.astimezone(zone).date() - end.date()).days if end else str(_("Unknown")),
        "issues_summary": issues_summary(result.identifiers, result.review, result.notices),
        "event_url": urljoin(settings.SITE_URL, path),
        "due_date": due.isoformat(sep=" ", timespec="minutes") if due else str(_("Unknown")),
    }, body_is_html=config.body_is_html)


def queue_message(address, message, *, kind):
    # System mail has no event, order or customer linkage. It uses the system
    # transport and avoids event BCC, Reply-To, prefix and signature settings.
    token = PENDING_HTML.set(message.html)
    try:
        return mail(
            address, FormattedString(message.subject), BODY_TEMPLATE,
            {"rendered_body": message.body},
            plain_text_only=True, no_order_links=True, sensitive=True,
            headers={MONITOR_HEADER: kind},
        )
    finally:
        PENDING_HTML.reset(token)



def send_test_email(config):
    address = valid_address(config.administrator_email)
    if address is None:
        raise ValidationError(_("Enter a valid administrator fallback email before sending a test."))
    return queue_message(address, preview_email(config), kind="test")
