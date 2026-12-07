import contextvars
import json
import logging
import mimetypes
import os
import secrets
import tempfile
import threading
import time
import urllib.parse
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

STORAGE_CATEGORIES = [
    "uploads",
    "video_uploads",
    "proxies",
    "thumbnails",
    "exports",
    "video_exports",
    "processed",
    "stems",
    "synths",
]

# Per-request active user Google Drive session (set by FastAPI middleware)
_current_user_session: contextvars.ContextVar[Optional[Dict[str, Any]]] = contextvars.ContextVar(
    "current_user_gdrive_session", default=None
)

# Short-lived CSRF state store for OAuth login redirects: state -> {return_to, expires_at}
_oauth_states: Dict[str, Dict[str, Any]] = {}
_oauth_state_lock = threading.Lock()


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
    Per-user + system Google Drive object storage backend for RYDETECH SONIQ AI & VYBE AI.
    Each signed-in user stores uploads in their own Google Drive ('SONIQ_VYBE_STUDIO/').
    Zero uploaded media files are persisted on VPS disk.
    """

    _token_lock = threading.Lock()
    _system_access_token: Optional[str] = None
    _system_token_expires_at: float = 0.0

    # ------------------------------------------------------------------
    # Per-request User Session Context Helpers
    # ------------------------------------------------------------------
    @classmethod
    def set_user_session(cls, session: Optional[Dict[str, Any]]) -> contextvars.Token:
        return _current_user_session.set(session)

    @classmethod
    def reset_user_session(cls, token: contextvars.Token) -> None:
        _current_user_session.reset(token)

    @classmethod
    def get_current_user_session(cls) -> Optional[Dict[str, Any]]:
        return _current_user_session.get()

    @classmethod
    def get_current_owner_sub(cls) -> str:
        sess = _current_user_session.get()
        return sess["google_sub"] if sess else "system"

    @classmethod
    def require_user_session(cls) -> Dict[str, Any]:
        sess = _current_user_session.get()
        if not sess:
            raise HTTPException(
                status_code=401,
                detail="Please sign in with Google Drive first so your uploads are stored in your own Google Drive.",
            )
        return sess

    @classmethod
    def is_enabled(cls) -> bool:
        _load_backend_env()
        return (
            os.getenv("GDRIVE_ENABLED", "false").lower() == "true"
            and bool(os.getenv("GDRIVE_CLIENT_ID"))
            and bool(os.getenv("GDRIVE_CLIENT_SECRET"))
        )

    @classmethod
    def has_system_credentials(cls) -> bool:
        _load_backend_env()
        return (
            cls.is_enabled()
            and bool(os.getenv("GDRIVE_REFRESH_TOKEN"))
            and bool(os.getenv("GDRIVE_ROOT_FOLDER_ID"))
        )

    # ------------------------------------------------------------------
    # Per-User Google OAuth2 Login & Session Management
    # ------------------------------------------------------------------
    @classmethod
    def build_oauth_login_url(cls, redirect_uri: str, return_to: str) -> str:
        _load_backend_env()
        client_id = os.getenv("GDRIVE_CLIENT_ID", "")
        if not client_id:
            raise HTTPException(status_code=500, detail="GDRIVE_CLIENT_ID is not configured on the server.")

        state = secrets.token_urlsafe(24)
        now = time.time()
        with _oauth_state_lock:
            # Prune expired states
            expired = [k for k, v in _oauth_states.items() if v["expires_at"] < now]
            for k in expired:
                _oauth_states.pop(k, None)
            _oauth_states[state] = {"return_to": return_to, "expires_at": now + 600}

        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile https://www.googleapis.com/auth/drive.file",
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode(params)

    @classmethod
    def _ensure_drive_folder_with_token(cls, token: str, name: str, parent_id: Optional[str] = None) -> str:
        safe_name = name.replace("'", "\\'")
        q = f"name='{safe_name}' and mimeType='application/vnd.google-apps.folder' and trashed=false"
        if parent_id:
            q += f" and '{parent_id}' in parents"
        headers = {"Authorization": f"Bearer {token}"}
        with httpx.Client(timeout=30.0) as client:
            r = client.get(
                "https://www.googleapis.com/drive/v3/files",
                params={"q": q, "fields": "files(id,name)"},
                headers=headers,
            )
            if r.status_code == 200 and r.json().get("files"):
                return r.json()["files"][0]["id"]
            body: Dict[str, Any] = {"name": name, "mimeType": "application/vnd.google-apps.folder"}
            if parent_id:
                body["parents"] = [parent_id]
            cr = client.post(
                "https://www.googleapis.com/drive/v3/files?fields=id,name",
                headers=headers,
                json=body,
            )
            if cr.status_code not in (200, 201):
                raise RuntimeError(f"Failed creating user GDrive folder '{name}': {cr.status_code} {cr.text}")
            return cr.json()["id"]

    @classmethod
    def exchange_oauth_callback(cls, code: str, state: str, redirect_uri: str) -> Tuple[str, str, Dict[str, Any]]:
        """Exchanges Google OAuth code, provisions user's Drive folders, and saves a session."""
        with _oauth_state_lock:
            st_data = _oauth_states.pop(state, None)
        if not st_data or st_data["expires_at"] < time.time():
            raise HTTPException(status_code=400, detail="Invalid or expired Google OAuth state. Please try signing in again.")

        return_to = st_data["return_to"]
        _load_backend_env()
        client_id = os.getenv("GDRIVE_CLIENT_ID", "")
        client_secret = os.getenv("GDRIVE_CLIENT_SECRET", "")

        with httpx.Client(timeout=30.0) as client:
            tok_resp = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if tok_resp.status_code != 200:
                raise HTTPException(status_code=400, detail=f"Google OAuth token exchange failed: {tok_resp.text}")
            tok_data = tok_resp.json()
            access_token = tok_data["access_token"]
            refresh_token = tok_data.get("refresh_token", "")
            expires_at = time.time() + float(tok_data.get("expires_in", 3600))

            # Fetch user profile
            info_resp = client.get(
                "https://www.googleapis.com/oauth2/v3/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if info_resp.status_code != 200:
                raise HTTPException(status_code=400, detail="Failed to fetch Google user profile.")
            profile = info_resp.json()

        google_sub = profile["sub"]
        email = profile.get("email", "")
        name = profile.get("name", email)
        picture = profile.get("picture", "")

        # Reuse previous refresh_token / folder_map if this user signed in before
        existing_refresh = ""
        existing_root = ""
        existing_map: Dict[str, str] = {}
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT refresh_token, root_folder_id, folder_map FROM user_gdrive_sessions WHERE google_sub = ? ORDER BY updated_at DESC LIMIT 1",
                (google_sub,),
            )
            prev = cur.fetchone()
            if prev:
                existing_refresh = prev["refresh_token"] or ""
                existing_root = prev["root_folder_id"] or ""
                try:
                    existing_map = json.loads(prev["folder_map"] or "{}")
                except Exception:
                    existing_map = {}
        finally:
            conn.close()

        if not refresh_token:
            refresh_token = existing_refresh

        # Provision 'SONIQ_VYBE_STUDIO' + subfolders inside THIS user's Google Drive
        root_folder_id = existing_root or cls._ensure_drive_folder_with_token(access_token, "SONIQ_VYBE_STUDIO")
        folder_map = dict(existing_map)
        for cat in STORAGE_CATEGORIES:
            if not folder_map.get(cat):
                folder_map[cat] = cls._ensure_drive_folder_with_token(access_token, cat, parent_id=root_folder_id)

        session_token = secrets.token_urlsafe(32)
        now_iso = datetime.now(timezone.utc).isoformat()

        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    """
                    INSERT INTO user_gdrive_sessions (
                        session_token, google_sub, email, name, picture,
                        access_token, refresh_token, token_expires_at,
                        root_folder_id, folder_map, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        session_token, google_sub, email, name, picture,
                        access_token, refresh_token, expires_at,
                        root_folder_id, json.dumps(folder_map), now_iso, now_iso,
                    ),
                )
        finally:
            conn.close()

        logger.info(f"User signed in with Google Drive: {email} (sub={google_sub}, root={root_folder_id})")
        user_info = {
            "google_sub": google_sub,
            "email": email,
            "name": name,
            "picture": picture,
            "root_folder_id": root_folder_id,
        }
        return session_token, return_to, user_info

    @classmethod
    def get_session_by_token(cls, session_token: str) -> Optional[Dict[str, Any]]:
        if not session_token:
            return None
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT * FROM user_gdrive_sessions WHERE session_token = ?", (session_token,))
            row = cur.fetchone()
            if not row:
                return None
            sess = dict(row)
            try:
                sess["folder_map"] = json.loads(sess.get("folder_map") or "{}")
            except Exception:
                sess["folder_map"] = {}
            return sess
        finally:
            conn.close()

    @classmethod
    def delete_session(cls, session_token: str) -> bool:
        if not session_token:
            return False
        conn = get_connection()
        try:
            with conn:
                cur = conn.execute("DELETE FROM user_gdrive_sessions WHERE session_token = ?", (session_token,))
                return cur.rowcount > 0
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Token & Folder Resolution (User-first, System fallback for demo)
    # ------------------------------------------------------------------
    @classmethod
    def _refresh_user_token(cls, sess: Dict[str, Any]) -> str:
        _load_backend_env()
        refresh_token = sess.get("refresh_token", "")
        if not refresh_token:
            raise HTTPException(
                status_code=401,
                detail="Your Google Drive session has expired. Please sign in with Google again.",
            )
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": os.getenv("GDRIVE_CLIENT_ID", ""),
                    "client_secret": os.getenv("GDRIVE_CLIENT_SECRET", ""),
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            if resp.status_code != 200:
                raise HTTPException(
                    status_code=401,
                    detail="Google Drive token refresh failed. Please sign in with Google again.",
                )
            data = resp.json()
            new_token = data["access_token"]
            new_exp = time.time() + float(data.get("expires_in", 3600))

        sess["access_token"] = new_token
        sess["token_expires_at"] = new_exp
        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    "UPDATE user_gdrive_sessions SET access_token = ?, token_expires_at = ?, updated_at = ? WHERE session_token = ?",
                    (new_token, new_exp, datetime.now(timezone.utc).isoformat(), sess["session_token"]),
                )
        finally:
            conn.close()
        return new_token

    @classmethod
    def _get_system_access_token(cls, force_refresh: bool = False) -> str:
        with cls._token_lock:
            now = time.time()
            if not force_refresh and cls._system_access_token and now < cls._system_token_expires_at - 60:
                return cls._system_access_token

            _load_backend_env()
            client_id = os.getenv("GDRIVE_SYSTEM_CLIENT_ID") or os.getenv("GDRIVE_CLIENT_ID", "")
            client_secret = os.getenv("GDRIVE_SYSTEM_CLIENT_SECRET") or os.getenv("GDRIVE_CLIENT_SECRET", "")
            refresh_token = os.getenv("GDRIVE_REFRESH_TOKEN", "")
            if not (client_id and client_secret and refresh_token):
                raise RuntimeError("System Google Drive OAuth credentials are not configured in backend/.env")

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
                cls._system_access_token = token
                cls._system_token_expires_at = now + float(data.get("expires_in", 3600))
                return token

    @classmethod
    def get_access_token(cls, force_refresh: bool = False, use_system: bool = False) -> str:
        sess = None if use_system else _current_user_session.get()
        if sess:
            now = time.time()
            if not force_refresh and sess.get("access_token") and now < float(sess.get("token_expires_at", 0)) - 60:
                return sess["access_token"]
            return cls._refresh_user_token(sess)
        return cls._get_system_access_token(force_refresh=force_refresh)

    @classmethod
    def get_folder_id(cls, category: str) -> str:
        sess = _current_user_session.get()
        if sess:
            fmap = sess.get("folder_map") or {}
            return fmap.get(category) or sess.get("root_folder_id", "")
        _load_backend_env()
        try:
            fmap = json.loads(os.getenv("GDRIVE_FOLDER_MAP", "{}"))
        except Exception:
            fmap = {}
        return fmap.get(category) or os.getenv("GDRIVE_ROOT_FOLDER_ID", "")

    # ------------------------------------------------------------------
    # SQLite File Registry (Owner-Isolated)
    # ------------------------------------------------------------------
    @classmethod
    def register_file(
        cls,
        file_id: str,
        category: str,
        filename: str,
        size_bytes: int,
        mime_type: str,
        owner_sub: Optional[str] = None,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        resolved_owner = owner_sub or cls.get_current_owner_sub()
        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO gdrive_files (
                        file_id, category, filename, mime_type, size_bytes, owner_sub, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (file_id, category, filename, mime_type, size_bytes, resolved_owner, now),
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
    def get_file_record(cls, file_id: str) -> Optional[Dict[str, Any]]:
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT * FROM gdrive_files WHERE file_id = ?", (file_id,))
            row = cur.fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    @classmethod
    def lookup_by_filename(cls, filename: str, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
        owner_sub = cls.get_current_owner_sub()
        conn = get_connection()
        try:
            cur = conn.cursor()
            if category:
                cur.execute(
                    """
                    SELECT * FROM gdrive_files
                    WHERE filename = ? AND category = ? AND owner_sub IN (?, 'system')
                    ORDER BY CASE WHEN owner_sub = ? THEN 0 ELSE 1 END, created_at DESC
                    LIMIT 1
                    """,
                    (filename, category, owner_sub, owner_sub),
                )
            else:
                cur.execute(
                    """
                    SELECT * FROM gdrive_files
                    WHERE filename = ? AND owner_sub IN (?, 'system')
                    ORDER BY CASE WHEN owner_sub = ? THEN 0 ELSE 1 END, created_at DESC
                    LIMIT 1
                    """,
                    (filename, owner_sub, owner_sub),
                )
            row = cur.fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    @classmethod
    def list_files(cls, category: str = "all", include_system: bool = False) -> List[Dict[str, Any]]:
        owner_sub = cls.get_current_owner_sub()
        conn = get_connection()
        try:
            cur = conn.cursor()
            if include_system or owner_sub == "system":
                owners = (owner_sub, "system")
                if category == "all":
                    cur.execute(
                        "SELECT * FROM gdrive_files WHERE owner_sub IN (?, ?) ORDER BY created_at DESC",
                        owners,
                    )
                else:
                    cur.execute(
                        "SELECT * FROM gdrive_files WHERE category = ? AND owner_sub IN (?, ?) ORDER BY created_at DESC",
                        (category, owner_sub, "system"),
                    )
            else:
                if category == "all":
                    cur.execute(
                        "SELECT * FROM gdrive_files WHERE owner_sub = ? ORDER BY created_at DESC",
                        (owner_sub,),
                    )
                else:
                    cur.execute(
                        "SELECT * FROM gdrive_files WHERE category = ? AND owner_sub = ? ORDER BY created_at DESC",
                        (category, owner_sub),
                    )
            return [dict(r) for r in cur.fetchall()]
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Upload / Delete / Download / Stream Operations
    # ------------------------------------------------------------------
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
        Uploads a local file to the active user's (or system demo) Google Drive folder
        using resumable upload, registers it in SQLite, and deletes the local file.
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

            if size_bytes == 0:
                put_resp = client.put(
                    upload_url,
                    headers={"Content-Type": resolved_mime, "Content-Length": "0"},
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
        owner_sub = cls.get_current_owner_sub()
        cls.register_file(
            file_id=file_id,
            category=category,
            filename=target_name,
            size_bytes=size_bytes,
            mime_type=resolved_mime,
            owner_sub=owner_sub,
        )

        if delete_local and local_path.exists():
            try:
                local_path.unlink()
            except Exception as e:
                logger.warning(f"Failed to unlink local file after GDrive upload ({local_path}): {e}")

        uri = make_gdrive_uri(file_id, target_name)
        logger.info(f"Uploaded to Google Drive [{category}] (owner={owner_sub}): {target_name} ({size_bytes} bytes) -> {file_id}")
        return {
            "file_id": file_id,
            "uri": uri,
            "filename": target_name,
            "category": category,
            "size_bytes": size_bytes,
            "mime_type": resolved_mime,
            "owner_sub": owner_sub,
        }

    @classmethod
    def _should_use_system_token_for_file(cls, file_id: str) -> bool:
        rec = cls.get_file_record(file_id)
        return bool(rec and rec.get("owner_sub") == "system")

    @classmethod
    def delete_file(cls, uri_or_file_id: str) -> bool:
        """Deletes a file from Google Drive and removes it from the SQLite registry."""
        file_id = parse_gdrive_uri(uri_or_file_id)[0] if is_gdrive_uri(uri_or_file_id) else uri_or_file_id
        if not file_id:
            return False

        use_system = cls._should_use_system_token_for_file(file_id)
        token = cls.get_access_token(use_system=use_system)
        with httpx.Client(timeout=30.0) as client:
            resp = client.delete(
                f"https://www.googleapis.com/drive/v3/files/{file_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 401:
                token = cls.get_access_token(force_refresh=True, use_system=use_system)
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
        use_system = cls._should_use_system_token_for_file(file_id)
        token = cls.get_access_token(use_system=use_system)
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        with httpx.Client(timeout=300.0, follow_redirects=True) as client:
            with client.stream(
                "GET",
                f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media",
                headers={"Authorization": f"Bearer {token}"},
            ) as resp:
                if resp.status_code == 401:
                    token = cls.get_access_token(force_refresh=True, use_system=use_system)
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
        if is_gdrive_uri(uri_or_file_id):
            file_id, uri_fname = parse_gdrive_uri(uri_or_file_id)
            resolved_name = filename or uri_fname or f"{file_id}.bin"
        else:
            file_id = uri_or_file_id
            resolved_name = filename or f"{file_id}.bin"

        resolved_mime = media_type or mimetypes.guess_type(resolved_name)[0] or "application/octet-stream"
        use_system = cls._should_use_system_token_for_file(file_id)
        token = cls.get_access_token(use_system=use_system)

        req_headers = {"Authorization": f"Bearer {token}"}
        range_header = request.headers.get("range") if request else None
        if range_header:
            req_headers["Range"] = range_header

        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        client = httpx.AsyncClient(timeout=300.0, follow_redirects=True)
        upstream = await client.send(client.build_request("GET", url, headers=req_headers), stream=True)

        if upstream.status_code == 401:
            await upstream.aclose()
            token = cls.get_access_token(force_refresh=True, use_system=use_system)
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
