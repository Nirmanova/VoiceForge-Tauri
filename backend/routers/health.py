from fastapi import APIRouter

from state import get_backend_ready

router = APIRouter()


@router.get("/health")
async def health_check():
    return {"status": "ok", "ready": get_backend_ready(), "version": "1.0.0"}
