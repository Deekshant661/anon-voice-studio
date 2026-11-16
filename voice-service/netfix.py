"""Opt-in network workaround: FORCE_IPV4=1 makes Python HTTP clients (requests/urllib3, used by huggingface_hub)
resolve IPv4 only. Some home networks have a broken IPv6 route to huggingface.co (connections reset), while IPv4
works; seen on the owner's Windows laptop 2026-11-07. Import before anything downloads."""
import os

if os.environ.get("FORCE_IPV4") == "1":
    import urllib3.util.connection as _conn

    _conn.HAS_IPV6 = False
