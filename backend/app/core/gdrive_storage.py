import json
import logging
import mimetypes
import os
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse

from app.core.db import get_connection

logger = logging.getLogger("soniq.gdrive_storage")

GDRIVE_URI_PREFIX = "gdrive://"
CHUNK_SIZE_UPLOAD = 4 * 1024 * 1024  # 4 MB chunks for resumable upload
CHUNK_SIZE_STREAM = 256 * 1024       # 256 KB chunks for HTTP streaming


def _load_backend_env() -> None:
    """Loads /root/soniq-ai/backend/.env into os.environ if keys are not already set."""
    env_path = Path("/root/soniq-ai/backend/.env")
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if key and key not in os.environ:
                os.environ[key] = val
    except Exception as e:
        logger.warning(f"Could not parse backend .env: {e}")


_load_backend_env()


def is_gdrive_uri(value: Optional[str]) -> bool:
    return bool(value and isinstance(value, str) and value.startswith(GDRIVE_URI_PREFIX))


def parse_gdrive_uri(uri: str) -> Tuple[str, str]:
    """Parses 'gdrive://<file_id>/<filename>' -> (file_id, filename)."""
    rest = uri[len(GDRIVE_URI_PREFIX):]
    if "/" in rest:
        file_id, filename = rest.split("/", 1)
        return file_id, filename
    return rest, ""


def make_gdrive_uri(file_id: str, filename: str) -> str:
    return f"{GDRIVE_URI_PREFIX}{file_id}/{filename}"


class GDriveStorageService:
    """
    Google Drive object storage backend for RYDETECH SONIQ AI & VYBE AI.
    Ensures uploaded media and generated derivatives are stored in Google Drive
    rather than persistently on VPS disk.
    """

    _token_lock = threading.Lock()
    _access_token: Optional[str] = None
    _token_expires_at: float = 0.0

    @classmethod
    def is_enabled(cls) -> bool:
        _load_backend_env()
        return (
            os.getenv("GDRIVE_ENABLED", "false").lower() == "true"
            and bool(os.getenv("GDRIVE_CLIENT_ID"))
            and bool(os.getenv("GDRIVE_CLIENT_SECRET"))
            and bool(os.getenv("GDRIVE_REFRESH_TOKEN"))
            and bool(os.getenv("GDRIVE_ROOT_FOLDER_ID"))
        )

    @classmethod
    def _get_folder_map(cls) -> Dict[str, str]:
        _load_backend_env()
        raw = os.getenv("GDRIVE_FOLDER_MAP", "{}")
        try:
            return json.loads(raw)
        except Exception:
            return {}

    @classmethod
    def get_folder_id(cls, category: str) -> str:
        folder_map = cls._get_folder_map()
        return folder_map.get(category) or os.getenv("GDRIVE_ROOT_FOLDER_ID", "")

    @classmethod
    def get_access_token(cls, force_refresh: bool = False) -> str:
        with cls._token_lock:
            now = time.time()
            if not force_refresh and cls._access_token and now < cls._token_expires_at - 60:
                return cls._access_token

            _load_backend_env()
            client_id = os.getenv("GDRIVE_CLIENT_ID", "")
            client_secret = os.getenv("GDRIVE_CLIENT_SECRET", "")
            refresh_token = os.getenv("GDRIVE_REFRESH_TOKEN", "")
            if not (client_id and client_secret and refresh_token):
                raise RuntimeError("Google Drive OAuth credentials are not configured in backend/.env")

            with httpx.Client(timeout=30.0) as client:
                resp = client.post(
                    "https://oauth2.googleapis.com/token",
                    data={
                        "client_id": client_id,
                        "client_secret": client_secret,
                        "refresh_token": refresh_token,
                        "grant_type": "refresh_token",
                    },
                )
                if resp.status_code != 200:
                    raise RuntimeError(f"Google Drive OAuth token refresh failed ({resp.status_code}): {resp.text}")
                data = resp.json()
                token = data.get("access_token")
                if not token:
                    raise RuntimeError(f"Google Drive OAuth response missing access_token: {data}")
                cls._access_token = token
                cls._token_expires_at = now + float(data.get("expires_in", 3600))
                return token

    @classmethod
    def register_file(
        cls,
        file_id: str,
        category: str,
        filename: str,
        size_bytes: int,
        mime_type: str,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO gdrive_files (
                        file_id, category, filename, mime_type, size_bytes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (file_id, category, filename, mime_type, size_bytes, now),
                )
        finally:
            conn.close()

    @classmethod
    def unregister_file(cls, file_id: str) -> None:
        conn = get_connection()
        try:
            with conn:
                conn.execute("DELETE FROM gdrive_files WHERE file_id = ?", (file_id,))
        finally:
            conn.close()

    @classmethod
    def lookup_by_filename(cls, filename: str, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
        conn = get_connection()
        try:
            cur = conn.cursor()
            if category:
                cur.execute(
                    "SELECT * FROM gdrive_files WHERE filename = ? AND category = ? ORDER BY created_at DESC LIMIT 1",
                    (filename, category),
                )
            else:
                cur.execute(
                    "SELECT * FROM gdrive_files WHERE filename = ? ORDER BY created_at DESC LIMIT 1",
                    (filename,),
                )
            row = cur.fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    @classmethod
    def list_files(cls, category: str = "all") -> List[Dict[str, Any]]:
        conn = get_connection()
        try:
            cur = conn.cursor()
            if category == "all":
                cur.execute("SELECT * FROM gdrive_files ORDER BY created_at DESC")
            else:
                cur.execute("SELECT * FROM gdrive_files WHERE category = ? ORDER BY created_at DESC", (category,))
            return [dict(r) for r in cur.fetchall()]
        finally:
            conn.close()

    @classmethod
    def upload_file(
        cls,
        local_path: Path,
        category: str,
        filename: Optional[str] = None,
        mime_type: Optional[str] = None,
        delete_local: bool = True,
    ) -> Dict[str, Any]:
        """
        Uploads a local file to the designated Google Drive category folder using
        resumable upload, registers it in SQLite, and deletes the local file.
        """
        local_path = Path(local_path)
        if not local_path.exists() or not local_path.is_file():
            raise FileNotFoundError(f"Local file not found for Google Drive upload: {local_path}")

        target_name = filename or local_path.name
        size_bytes = local_path.stat().st_size
        resolved_mime = mime_type or mimetypes.guess_type(target_name)[0] or "application/octet-stream"
        parent_id = cls.get_folder_id(category)
        token = cls.get_access_token()

        metadata: Dict[str, Any] = {"name": target_name}
        if parent_id:
            metadata["parents"] = [parent_id]

        with httpx.Client(timeout=300.0) as client:
            # 1. Initiate resumable upload session
            init_resp = client.post(
                "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json; charset=UTF-8",
                    "X-Upload-Content-Type": resolved_mime,
                    "X-Upload-Content-Length": str(size_bytes),
                },
                json=metadata,
            )
            if init_resp.status_code == 401:
                token = cls.get_access_token(force_refresh=True)
                init_resp = client.post(
                    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType",
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json; charset=UTF-8",
                        "X-Upload-Content-Type": resolved_mime,
                        "X-Upload-Content-Length": str(size_bytes),
                    },
                    json=metadata,
                )
            if init_resp.status_code not in (200, 201):
                raise RuntimeError(f"GDrive resumable init failed ({init_resp.status_code}): {init_resp.text}")

            upload_url = init_resp.headers.get("Location")
            if not upload_url:
                raise RuntimeError("GDrive resumable init missing Location header")

            # 2. Stream file content in chunks
            if size_bytes == 0:
                put_resp = client.put(
                    upload_url,
                    headers={
                        "Content-Type": resolved_mime,
                        "Content-Length": "0",
                    },
                    content=b"",
                )
                if put_resp.status_code not in (200, 201):
                    raise RuntimeError(f"GDrive empty file upload failed ({put_resp.status_code}): {put_resp.text}")
                file_data = put_resp.json()
            else:
                file_data = None
                with open(local_path, "rb") as f:
                    offset = 0
                    while offset < size_bytes:
                        chunk = f.read(CHUNK_SIZE_UPLOAD)
                        if not chunk:
                            break
                        end = offset + len(chunk) - 1
                        put_resp = client.put(
                            upload_url,
                            headers={
                                "Content-Type": resolved_mime,
                                "Content-Length": str(len(chunk)),
                                "Content-Range": f"bytes {offset}-{end}/{size_bytes}",
                            },
                            content=chunk,
                        )
                        if put_resp.status_code in (200, 201):
                            file_data = put_resp.json()
                            break
                        elif put_resp.status_code == 308:
                            offset += len(chunk)
                            continue
                        else:
                            raise RuntimeError(
                                f"GDrive chunk upload failed at byte {offset} ({put_resp.status_code}): {put_resp.text}"
                            )

                if not file_data or not file_data.get("id"):
                    raise RuntimeError("GDrive upload did not return file metadata")

        file_id = file_data["id"]
        cls.register_file(
            file_id=file_id,
            category=category,
            filename=target_name,
            size_bytes=size_bytes,
            mime_type=resolved_mime,
        )

        if delete_local and local_path.exists():
            try:
                local_path.unlink()
            except Exception as e:
                logger.warning(f"Failed to unlink local file after GDrive upload ({local_path}): {e}")

        uri = make_gdrive_uri(file_id, target_name)
        logger.info(f"Uploaded to Google Drive [{category}]: {target_name} ({size_bytes} bytes) -> {file_id}")
        return {
            "file_id": file_id,
            "uri": uri,
            "filename": target_name,
            "category": category,
            "size_bytes": size_bytes,
            "mime_type": resolved_mime,
        }

    @classmethod
    def delete_file(cls, uri_or_file_id: str) -> bool:
        """Deletes a file from Google Drive and removes it from the SQLite registry."""
        file_id = parse_gdrive_uri(uri_or_file_id)[0] if is_gdrive_uri(uri_or_file_id) else uri_or_file_id
        if not file_id:
            return False

        token = cls.get_access_token()
        with httpx.Client(timeout=30.0) as client:
            resp = client.delete(
                f"https://www.googleapis.com/drive/v3/files/{file_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 401:
                token = cls.get_access_token(force_refresh=True)
                resp = client.delete(
                    f"https://www.googleapis.com/drive/v3/files/{file_id}",
                    headers={"Authorization": f"Bearer {token}"},
                )

        cls.unregister_file(file_id)
        if resp.status_code in (200, 204, 404):
            logger.info(f"Deleted from Google Drive: {file_id}")
            return True
        logger.warning(f"GDrive delete returned {resp.status_code} for {file_id}: {resp.text}")
        return False

    @classmethod
    def download_to_path(cls, uri_or_file_id: str, dest_path: Path) -> Path:
        """Downloads a Google Drive file to a temporary local path."""
        file_id = parse_gdrive_uri(uri_or_file_id)[0] if is_gdrive_uri(uri_or_file_id) else uri_or_file_id
        token = cls.get_access_token()
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        with httpx.Client(timeout=300.0, follow_redirects=True) as client:
            with client.stream(
                "GET",
                f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media",
                headers={"Authorization": f"Bearer {token}"},
            ) as resp:
                if resp.status_code == 401:
                    token = cls.get_access_token(force_refresh=True)
                    with client.stream(
                        "GET",
                        f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media",
                        headers={"Authorization": f"Bearer {token}"},
                    ) as retry_resp:
                        if retry_resp.status_code != 200:
                            raise FileNotFoundError(f"GDrive download failed ({retry_resp.status_code}) for {file_id}")
                        with open(dest_path, "wb") as f:
                            for chunk in retry_resp.iter_bytes(chunk_size=CHUNK_SIZE_STREAM):
                                f.write(chunk)
                        return dest_path

                if resp.status_code != 200:
                    raise FileNotFoundError(f"GDrive download failed ({resp.status_code}) for {file_id}")
                with open(dest_path, "wb") as f:
                    for chunk in resp.iter_bytes(chunk_size=CHUNK_SIZE_STREAM):
                        f.write(chunk)
        return dest_path

    @classmethod
    @contextmanager
    def local_working_copy(cls, path_or_uri: str) -> Iterator[Path]:
        """
        Context manager providing a temporary local file path for processing tools
        (FFmpeg, soundfile, DSP agents). If the source is a gdrive:// URI (or registered
        in gdrive_files), it downloads into a temp directory and deletes it on exit.
        """
        if is_gdrive_uri(path_or_uri):
            file_id, fname = parse_gdrive_uri(path_or_uri)
            safe_name = Path(fname).name if fname else f"{file_id}.bin"
            with tempfile.TemporaryDirectory(prefix="soniq_gdrive_") as tmpdir:
                tmp_file = Path(tmpdir) / safe_name
                cls.download_to_path(file_id, tmp_file)
                yield tmp_file
            return

        local_p = Path(path_or_uri)
        if local_p.exists():
            yield local_p
            return

        # Fallback: look up by filename in gdrive_files registry
        rec = cls.lookup_by_filename(local_p.name)
        if rec:
            with tempfile.TemporaryDirectory(prefix="soniq_gdrive_") as tmpdir:
                tmp_file = Path(tmpdir) / rec["filename"]
                cls.download_to_path(rec["file_id"], tmp_file)
                yield tmp_file
            return

        raise FileNotFoundError(f"File not found locally or in Google Drive: {path_or_uri}")

    @classmethod
    async def stream_response(
        cls,
        uri_or_file_id: str,
        request: Optional[Request] = None,
        filename: Optional[str] = None,
        media_type: Optional[str] = None,
        as_attachment: bool = False,
    ) -> StreamingResponse:
        """
        Streams a file directly from Google Drive to the HTTP client with full
        RFC 7233 Range header forwarding (zero VPS disk writes).
        """
        if is_gdrive_uri(uri_or_file_id):
            file_id, uri_fname = parse_gdrive_uri(uri_or_file_id)
            resolved_name = filename or uri_fname or f"{file_id}.bin"
        else:
            file_id = uri_or_file_id
            resolved_name = filename or f"{file_id}.bin"

        resolved_mime = media_type or mimetypes.guess_type(resolved_name)[0] or "application/octet-stream"
        token = cls.get_access_token()

        req_headers = {"Authorization": f"Bearer {token}"}
        range_header = request.headers.get("range") if request else None
        if range_header:
            req_headers["Range"] = range_header

        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        client = httpx.AsyncClient(timeout=300.0, follow_redirects=True)
        upstream = await client.send(client.build_request("GET", url, headers=req_headers), stream=True)

        if upstream.status_code == 401:
            await upstream.aclose()
            token = cls.get_access_token(force_refresh=True)
            req_headers["Authorization"] = f"Bearer {token}"
            upstream = await client.send(client.build_request("GET", url, headers=req_headers), stream=True)

        if upstream.status_code not in (200, 206):
            status_code = upstream.status_code
            await upstream.aclose()
            await client.aclose()
            if status_code == 404:
                raise HTTPException(status_code=404, detail="File not found in Google Drive storage")
            raise HTTPException(status_code=502, detail=f"Google Drive stream error ({status_code})")

        resp_headers: Dict[str, str] = {
            "Accept-Ranges": "bytes",
            "X-Storage-Backend": "Google-Drive",
        }
        for hdr in ("Content-Length", "Content-Range", "ETag"):
            val = upstream.headers.get(hdr)
            if val:
                resp_headers[hdr] = val

        if as_attachment:
            resp_headers["Content-Disposition"] = f'attachment; filename="{resolved_name}"'

        async def body_iterator():
            try:
                async for chunk in upstream.aiter_bytes(chunk_size=CHUNK_SIZE_STREAM):
                    yield chunk
            finally:
                await upstream.aclose()
                await client.aclose()

        return StreamingResponse(
            body_iterator(),
            status_code=upstream.status_code,
            media_type=resolved_mime,
            headers=resp_headers,
        )
