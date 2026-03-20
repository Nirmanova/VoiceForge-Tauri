"""Shared backend state for startup readiness."""
_backend_ready = False


def set_backend_ready(value: bool = True) -> None:
    global _backend_ready
    _backend_ready = value


def get_backend_ready() -> bool:
    return _backend_ready
