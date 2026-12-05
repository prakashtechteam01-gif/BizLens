from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.v1 import router as v1_router
from app.core.errors import BizLensError

app = FastAPI(title="BizLens API", version="0.1.0-phase-c")


@app.exception_handler(BizLensError)
async def bizlens_error_handler(_: Request, exc: BizLensError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message, "details": exc.details}},
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "bizlens-backend"}


app.include_router(v1_router)
