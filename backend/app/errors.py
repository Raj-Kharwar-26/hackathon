class DomainError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, fields=None):
        self.code, self.message, self.status, self.fields = code, message, status, fields or {}
        super().__init__(message)


class ProviderUnavailable(DomainError):
    def __init__(self, name: str):
        super().__init__("PROVIDER_UNAVAILABLE", f"Local {name} is unavailable. See /health/providers and model setup instructions.", 503)
