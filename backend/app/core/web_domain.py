"""Reduce whatever the desktop app sends as a website to a bare domain name, or nothing.

Trackora records the website DOMAIN only (for example ``mail.google.com``): never the path, query string,
fragment, page title, port or user name. The desktop app already sends only the host; this module is the
server-side guarantee, so even a buggy or modified client can never store a full address.
"""

import ipaddress
import re

MAX_DOMAIN_LENGTH = 253
_LABEL = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")


def normalize_domain(value: str | None) -> str | None:
    """``"https://www.Example.com:8080/a?b#c"`` -> ``"example.com"``. Returns None when no valid domain is left."""
    if not value:
        return None
    text = value.strip().lower()
    if not text or len(text) > 2048:
        return None
    # Drop a scheme, then everything after the host (path, query, fragment).
    if "://" in text:
        scheme, _, text = text.partition("://")
        if scheme not in ("http", "https"):
            return None  # chrome://, about:, file://, edge:// and the like are not websites
    text = re.split(r"[/?#\\]", text, maxsplit=1)[0]
    text = text.rsplit("@", 1)[-1]  # never keep user:password@
    if text.startswith("["):
        return None  # IPv6 literal: not a website name
    text = text.split(":", 1)[0].rstrip(".")
    if text.startswith("www."):
        text = text[4:]
    if not text or len(text) > MAX_DOMAIN_LENGTH:
        return None
    try:
        ipaddress.ip_address(text)
        return text  # a plain IPv4 address is still only a host
    except ValueError:
        pass
    try:
        text = text.encode("idna").decode("ascii")  # bücher.de -> xn--bcher-kva.de
    except UnicodeError:
        return None
    labels = text.split(".")
    if len(labels) < 2 or not all(_LABEL.match(label) for label in labels):
        return None
    if labels[-1].isdigit():
        return None
    return text
