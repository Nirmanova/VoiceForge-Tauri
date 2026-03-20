from fastapi import APIRouter

from config import APP_VERSION
from state import get_backend_ready

router = APIRouter()


@router.get("/health")
async def health_check():
    return {"status": "ok", "ready": get_backend_ready(), "version": APP_VERSION}
