# Podcast GPU worker

This worker is deployed as a Modal serverless GPU app. Use `uv` both to run the local Modal CLI and, via `Image.uv_pip_install`, to install the worker's Python requirements into the remote image.

On Windows, create a local virtual environment with `uv`, install Modal into it, and authenticate:

```powershell
cd D:\My_Youtube\motiongrapc-genrator\workers\podcast
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe "modal>=1.1.0" "pydantic>=2"
.\.venv\Scripts\modal.exe setup
```

Create a Modal Secret named `ai-podcast-clipper-secret` in the Modal dashboard with `AUTH_TOKEN`, `OPENAI_API_KEY`, AWS credentials and region, and `CLIP_S3_BUCKET` set to the same bucket used by the web app. The worker needs read access to source objects and write access to clip outputs. The highlight selector uses OpenAI `gpt-4o-mini` by default; set `PODCAST_OPENAI_MODEL` in the secret to select another model available to your API key.

From the repository's podcast worker directory, deploy the app with the same virtual environment's CLI:

```powershell
.\.venv\Scripts\modal.exe deploy main.py
```

Modal builds the GPU image and exposes the ASGI endpoint URL. The first build installs a large ML dependency set and may take a while.

WhisperX uses a matched PyTorch 2.8.0, TorchAudio 2.8.0, and TorchVision 0.23.0 CUDA 12.8 stack. Keeping these versions pinned prevents the `torchaudio.AudioMetaData` import failure seen with TorchAudio 2.9 and later.

Set the resulting ASGI base URL in the Next server environment as `PODCAST_WORKER_URL`, with the same bearer secret in `PODCAST_WORKER_TOKEN`. All clipping jobs are sent to this Modal worker. The UI supports `9:16`, `1:1`, and `16:9` outputs; duration ranges of 30–45, 30–60, 45–60, 60–90, and 90–120 seconds; and the `auto`, `minimal`, `bold`, and `classic` burned-in caption presets. WhisperX aligns English speech; OpenAI proposes extra highlight candidates using the selected duration range and optional creator guidance; LR-ASD checks visible active speakers, follows the best-scoring speaking face when reframing, and rejects a candidate when an active speaker is visible in less than 25% of analyzed frames. The worker checks up to three candidates per requested clip (up to 30) to replace rejected candidates where possible.

Clipping projects accept uploaded video files. The uploaded source is stored temporarily in the private S3 bucket for processing; rendered clips are saved there for download.

Source: https://github.com/Andreaswt/ai-podcast-clipper-saas . The Modal image fetches the original LR-ASD revision and weights during build.

## Editor-only transcript endpoint

The editor can request a transcript independently of clipping. The Next.js app marks the owner-scoped `media` row as queued, sends `editor/transcript.requested` to Inngest, and the durable function calls the worker's `POST /transcriptions` endpoint with the media object's S3 key. It polls `GET /transcriptions/{call_id}` and stores the WhisperX word timings on that same media row. This path calls `transcribe_asset`; it does not call `process`, create clips, or change the `/jobs` clipping API contract.

These routes are in `main.py` but do not exist on an already deployed Modal version until the app is redeployed. From this directory, after reviewing the deployment because it updates the shared Modal app, run:

```powershell
.\.venv\Scripts\modal.exe deploy main.py
```

The deployed OpenAPI document should then list `/transcriptions` and `/transcriptions/{call_id}` alongside the existing `/jobs` routes. Keep `PODCAST_WORKER_URL` pointed at the deployed ASGI base URL and `PODCAST_WORKER_TOKEN` equal to the Modal secret's `AUTH_TOKEN`. The Next app also needs Inngest configured and serving `transcribeEditorMedia` from `app/api/inngest/route.ts`.
