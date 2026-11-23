from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    application: str
    version: str
    detail: str | None = None
