"""
main.py
FastAPI entry point for the local Multi-Agent Coder backend.

Run directly with `python main.py` (Python 3.10+). The VS Code extension
spawns this process automatically if it isn't already running on port 8787.
"""

import os
import sys
import traceback
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from crew_runner import run_crew, CrewConfigurationError  # noqa: E402

HOST = "127.0.0.1"
PORT = 8787

app = FastAPI(title="Multi-Agent Coder Backend", version="1.0.0")

# CORS is allowed for all origins as a safety net; in the standard setup
# the VS Code extension host (Node) calls this server directly, not the
# sandboxed webview, so CORS is not normally exercised — but this keeps
# the API usable directly (e.g. via curl/Postman) during development too.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ExecuteTaskRequest(BaseModel):
    prompt: str = Field(..., min_length=1, description="The coding task described by the user.")
    api_key_1: str = Field(..., min_length=1, description="API key for Agent 1 (Coder).")
    provider_1: str = Field(..., min_length=1, description="Provider for Agent 1 (openai/gemini/claude).")
    api_key_2: str = Field(..., min_length=1, description="API key for Agent 2 (Reviewer).")
    provider_2: str = Field(..., min_length=1, description="Provider for Agent 2 (openai/gemini/claude).")
    selected_code: Optional[str] = Field(default=None, description="Optional code selected in the editor.")


class ExecuteTaskResponse(BaseModel):
    final_code: str
    coder_output: str
    reviewer_output: str


class FetchModelsRequest(BaseModel):
    api_key: str = Field(..., min_length=1, description="API key to fetch models for.")
    provider: Optional[str] = Field(default="gemini", description="Provider type e.g. gemini/openai/claude.")


class ModelItem(BaseModel):
    id: str
    name: str


class FetchModelsResponse(BaseModel):
    models: list[ModelItem]


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/fetch-models", response_model=FetchModelsResponse)
def fetch_models(request: FetchModelsRequest):
    api_key = request.api_key.strip()
    provider = (request.provider or "gemini").strip().lower()

    if "gemini" in provider or api_key.startswith("AIza"):
        try:
            import urllib.request
            import json

            url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"
            req = urllib.request.Request(url, headers={"User-Agent": "MultiAgentCoder/1.0"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            items = []
            for m in data.get("models", []):
                methods = m.get("supportedGenerationMethods", [])
                if "generateContent" in methods:
                    raw_name = m.get("name", "").replace("models/", "")
                    display_name = m.get("displayName", raw_name)
                    items.append(ModelItem(id=f"gemini/{raw_name}", name=f"{display_name} ({raw_name})"))

            if items:
                return FetchModelsResponse(models=items)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to fetch Google Gemini models: {exc}")

    elif "openai" in provider or api_key.startswith("sk-proj") or (api_key.startswith("sk-") and not api_key.startswith("sk-or-")):
        try:
            import urllib.request
            import json

            url = "https://api.openai.com/v1/models"
            req = urllib.request.Request(url, headers={"Authorization": f"Bearer {api_key}"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            items = []
            for m in data.get("data", []):
                mid = m.get("id", "")
                if "gpt" in mid:
                    items.append(ModelItem(id=mid, name=mid))
            items.sort(key=lambda x: x.name)
            if items:
                return FetchModelsResponse(models=items)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to fetch OpenAI models: {exc}")

    elif api_key.startswith("sk-or-") or "openrouter" in provider:
        try:
            import urllib.request
            import json

            url = "https://openrouter.ai/api/v1/models"
            req = urllib.request.Request(url, headers={"Authorization": f"Bearer {api_key}"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            items = []
            for m in data.get("data", []):
                mid = m.get("id", "")
                name = m.get("name", mid)
                items.append(ModelItem(id=f"openrouter/{mid}", name=f"{name} ({mid})"))
            items.sort(key=lambda x: x.name)
            if items:
                return FetchModelsResponse(models=items)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to fetch OpenRouter models: {exc}")

    # Fallback to standard defaults
    defaults = [
        ModelItem(id="gemini/gemini-1.5-pro", name="Gemini 1.5 Pro"),
        ModelItem(id="gemini/gemini-1.5-flash", name="Gemini 1.5 Flash"),
        ModelItem(id="gemini/gemini-2.0-flash", name="Gemini 2.0 Flash"),
        ModelItem(id="gpt-4o", name="OpenAI (GPT-4o)"),
        ModelItem(id="anthropic/claude-3-5-sonnet-20241022", name="Anthropic Claude 3.5 Sonnet"),
    ]
    return FetchModelsResponse(models=defaults)


@app.post("/execute-task", response_model=ExecuteTaskResponse)
def execute_task(request: ExecuteTaskRequest):
    try:
        result = run_crew(
            prompt=request.prompt,
            api_key_1=request.api_key_1,
            provider_1=request.provider_1,
            api_key_2=request.api_key_2,
            provider_2=request.provider_2,
            selected_code=request.selected_code,
        )
        return ExecuteTaskResponse(**result)

    except CrewConfigurationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    except Exception as exc:
        traceback.print_exc()
        message = str(exc)
        lowered = message.lower()

        if "authenticat" in lowered or "api key" in lowered or "unauthorized" in lowered or "401" in lowered:
            raise HTTPException(
                status_code=401,
                detail=f"One of the provided API keys was rejected by its provider: {message}",
            )
        if "rate limit" in lowered or "429" in lowered:
            raise HTTPException(
                status_code=429,
                detail=f"A provider rate limit was hit while running the crew: {message}",
            )

        raise HTTPException(status_code=500, detail=f"Crew execution failed: {message}")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
