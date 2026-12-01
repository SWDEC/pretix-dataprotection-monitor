"""Constrained HTML for the visual email editor."""
import re
from contextvars import ContextVar
from html.parser import HTMLParser

import bleach
from bleach.css_sanitizer import CSSSanitizer
from django.utils.safestring import mark_safe

PENDING_HTML = ContextVar("dp_monitor_pending_html", default=None)
TAGS = {
    "p", "div", "br", "span", "strong", "b", "em", "i", "u", "s", "strike",
    "sub", "sup", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
    "blockquote", "pre", "code", "a", "hr", "table", "thead", "tbody", "tr", "th", "td",
}
CSS = CSSSanitizer(allowed_css_properties={
    "color", "background-color", "font-family", "font-size", "font-weight",
    "font-style", "text-decoration", "text-align", "padding", "border",
    "border-collapse", "vertical-align",
})


def clean_html(value):
    return bleach.clean(
        value, tags=TAGS,
        attributes={"*": ["style"], "a": ["href", "title"], "td": ["colspan", "rowspan"],
                    "th": ["colspan", "rowspan"], "ol": ["start"]},
        protocols={"http", "https", "mailto"}, css_sanitizer=CSS, strip=True,
    )


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag in {"p", "div", "br", "li", "tr", "blockquote", "pre", "hr"} or tag.startswith("h"):
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("• ")
        if tag in {"td", "th"}:
            self.parts.append("\t")
        if tag == "a":
            self.links.append(dict(attrs).get("href", ""))

    def handle_endtag(self, tag):
        if tag == "a" and self.links:
            address = self.links.pop()
            if address:
                self.parts.append(f" ({address})")
        if tag in {"p", "div", "li", "tr", "blockquote", "pre"} or tag.startswith("h"):
            self.parts.append("\n")

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(html):
    parser = PlainText()
    parser.feed(html)
    return re.sub(r"\n{3,}", "\n\n", "".join(parser.parts)).strip()


def trusted_html(html):
    return mark_safe(clean_html(html))
