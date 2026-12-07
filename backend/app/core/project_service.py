import json
import logging
import os
import shutil
import subprocess
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import settings
from app.core.db import get_connection
from app.core.gdrive_storage import GDriveStorageService, is_gdrive_uri
from app.core.video_io import VideoIO, VideoMetadata

logger = logging.getLogger("vybe.project_service")


class ProjectService:
    """Manages Project Lifecycles, Media Asset Ingestion, and Sovereign Persistence."""

    @staticmethod
    def create_project(
        name: str,
        aspect_ratio: str = "16:9",
        frame_rate: float = 30.0,
        width: int = 1920,
        height: int = 1080,
        sample_rate_hz: int = 48000,
        tempo_bpm: int = 120,
        time_signature: str = "4/4",
        bit_depth: str = "24"
    ) -> Dict[str, Any]:
        """Creates a new VYBE AI multimedia project."""
        project_id = f"proj_{uuid.uuid4().hex[:10]}"
        now = datetime.now(timezone.utc).isoformat()

        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, name, tempo_bpm, time_signature, sample_rate_hz, bit_depth,
                        aspect_ratio, frame_rate, width, height, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        project_id, name, tempo_bpm, time_signature, sample_rate_hz, bit_depth,
                        aspect_ratio, frame_rate, width, height, now, now
                    )
                )
            return ProjectService.get_project(project_id)
        finally:
            conn.close()

    @staticmethod
    def list_projects() -> List[Dict[str, Any]]:
        """Lists all projects ordered by most recently updated."""
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT * FROM projects ORDER BY updated_at DESC")
            rows = cur.fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()

    @staticmethod
    def get_project(project_id: str) -> Optional[Dict[str, Any]]:
        """Retrieves project details including associated assets and track count."""
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
            row = cur.fetchone()
            if not row:
                return None
            
            proj = dict(row)
            # Fetch associated assets
            cur.execute("SELECT * FROM media_assets WHERE project_id = ? ORDER BY created_at DESC", (project_id,))
            assets = [dict(a) for a in cur.fetchall()]
            for a in assets:
                try:
                    a["waveform_preview"] = json.loads(a.get("waveform_preview", "[]"))
                    a["filmstrip_paths"] = json.loads(a.get("filmstrip_paths", "[]"))
                except Exception:
                    a["waveform_preview"] = []
                    a["filmstrip_paths"] = []
            proj["assets"] = assets
            return proj
        finally:
            conn.close()

    @staticmethod
    def update_project(project_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Updates project attributes (e.g. aspect ratio, resolution, name, tempo)."""
        allowed = {"name", "tempo_bpm", "time_signature", "sample_rate_hz", "bit_depth", "aspect_ratio", "frame_rate", "width", "height"}
        valid_updates = {k: v for k, v in updates.items() if k in allowed}
        if not valid_updates:
            return ProjectService.get_project(project_id)

        valid_updates["updated_at"] = datetime.now(timezone.utc).isoformat()
        set_clause = ", ".join(f"{k} = ?" for k in valid_updates.keys())
        values = list(valid_updates.values()) + [project_id]

        conn = get_connection()
        try:
            with conn:
                conn.execute(f"UPDATE projects SET {set_clause} WHERE id = ?", values)
            return ProjectService.get_project(project_id)
        finally:
            conn.close()

    @staticmethod
    def delete_project(project_id: str) -> bool:
        """Deletes a project and its cascades."""
        conn = get_connection()
        try:
            with conn:
                cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
                return cur.rowcount > 0
        finally:
            conn.close()

    @staticmethod
    def ingest_asset_file(
        source_file_path: Path,
        original_filename: str,
        project_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Non-destructively imports a media file into VYBE AI.
        Probes metadata, generates poster thumbnail, filmstrip, proxy (if video),
        extracts audio to uncompressed WAV for SONIQ, and saves to database.
        """
        asset_id = f"asset_{uuid.uuid4().hex[:10]}"
        now = datetime.now(timezone.utc).isoformat()
        ext = original_filename.split(".")[-1].lower() if "." in original_filename else ""

        # Determine target storage category
        if ext in settings.SUPPORTED_IMAGE_FORMATS:
            dest_category = "thumbnails"
            dest_dir = settings.THUMBNAILS_DIR
        elif ext in settings.SUPPORTED_VIDEO_FORMATS:
            dest_category = "video_uploads"
            dest_dir = settings.VIDEO_UPLOAD_DIR
        else:
            dest_category = "uploads"
            dest_dir = settings.UPLOAD_DIR

        dest_filename = f"{asset_id}_{original_filename}"

        if GDriveStorageService.is_enabled():
            # Process in a short-lived temp dir, upload everything to Google Drive,
            # and leave zero media files stored on VPS disk.
            with tempfile.TemporaryDirectory(prefix="vybe_ingest_") as tmpdir:
                tmp_root = Path(tmpdir)
                work_file = tmp_root / dest_filename
                shutil.copy2(source_file_path, work_file)

                # 1. Deep ffprobe metadata inspection
                meta = VideoIO.probe_media(work_file)

                # 2. Thumbnail & Filmstrip generation -> upload to Google Drive
                thumb_uri = None
                filmstrip_uris: List[str] = []
                if meta.media_type in ["video", "image"]:
                    thumb_file = tmp_root / f"{asset_id}_thumb.jpg"
                    try:
                        if meta.media_type == "video":
                            VideoIO.generate_thumbnail(work_file, thumb_file, timestamp_sec=min(1.0, meta.duration_seconds / 2))
                            local_strips = VideoIO.generate_filmstrip(
                                work_file,
                                tmp_root / f"{asset_id}_strip",
                                meta.duration_seconds,
                                count=8
                            )
                            for sf in local_strips:
                                sf_p = Path(sf)
                                if sf_p.exists():
                                    up = GDriveStorageService.upload_file(sf_p, category="thumbnails", filename=sf_p.name, mime_type="image/jpeg", delete_local=True)
                                    filmstrip_uris.append(up["uri"])
                        else:
                            VideoIO.generate_thumbnail(work_file, thumb_file, timestamp_sec=0.0)
                        if thumb_file.exists():
                            up_thumb = GDriveStorageService.upload_file(thumb_file, category="thumbnails", filename=thumb_file.name, mime_type="image/jpeg", delete_local=True)
                            thumb_uri = up_thumb["uri"]
                    except Exception as e:
                        logger.warning(f"Could not generate/upload thumbnail for {dest_filename}: {e}")

                # 3. Fast Proxy Generation for Videos -> upload to Google Drive
                proxy_uri = None
                has_proxy = 0
                if meta.media_type == "video":
                    proxy_file = tmp_root / f"{asset_id}_proxy_540p.mp4"
                    try:
                        VideoIO.generate_proxy(work_file, proxy_file, target_height=540)
                        if proxy_file.exists():
                            up_proxy = GDriveStorageService.upload_file(proxy_file, category="proxies", filename=proxy_file.name, mime_type="video/mp4", delete_local=True)
                            proxy_uri = up_proxy["uri"]
                            has_proxy = 1
                    except Exception as e:
                        logger.warning(f"Proxy generation/upload error for {dest_filename}: {e}")

                # 4. Lossless Audio Extraction -> upload to Google Drive
                waveform = []
                if meta.has_audio:
                    wav_file = tmp_root / f"{asset_id}_audio_stem.wav"
                    extracted_audio_path = VideoIO.extract_audio_to_wav(work_file, wav_file)
                    waveform = VideoIO.extract_waveform_peaks(work_file, num_points=120)
                    if extracted_audio_path and Path(extracted_audio_path).exists():
                        try:
                            GDriveStorageService.upload_file(Path(extracted_audio_path), category="uploads", filename=wav_file.name, mime_type="audio/wav", delete_local=True)
                        except Exception as e:
                            logger.warning(f"Extracted audio upload error for {dest_filename}: {e}")

                # 5. Upload primary source media to Google Drive and remove local temp copy
                up_main = GDriveStorageService.upload_file(work_file, category=dest_category, filename=dest_filename, delete_local=True)
                stored_file_path = up_main["uri"]
                stored_proxy_path = proxy_uri
                stored_thumb_path = thumb_uri
                stored_filmstrip = filmstrip_uris
        else:
            dest_path = dest_dir / dest_filename
            shutil.copy2(source_file_path, dest_path)

            # 1. Deep ffprobe metadata inspection
            meta = VideoIO.probe_media(dest_path)

            # 2. Thumbnail & Filmstrip generation
            stored_thumb_path = None
            stored_filmstrip = []
            if meta.media_type in ["video", "image"]:
                thumb_file = settings.THUMBNAILS_DIR / f"{asset_id}_thumb.jpg"
                try:
                    if meta.media_type == "video":
                        VideoIO.generate_thumbnail(dest_path, thumb_file, timestamp_sec=min(1.0, meta.duration_seconds / 2))
                        stored_filmstrip = VideoIO.generate_filmstrip(
                            dest_path,
                            settings.THUMBNAILS_DIR / f"{asset_id}_strip",
                            meta.duration_seconds,
                            count=8
                        )
                    else: # image
                        VideoIO.generate_thumbnail(dest_path, thumb_file, timestamp_sec=0.0)
                    stored_thumb_path = str(thumb_file)
                except Exception as e:
                    logger.warning(f"Could not generate thumbnail for {dest_filename}: {e}")

            # 3. Fast Proxy Generation for Videos
            stored_proxy_path = None
            has_proxy = 0
            if meta.media_type == "video":
                proxy_file = settings.PROXIES_DIR / f"{asset_id}_proxy_540p.mp4"
                try:
                    VideoIO.generate_proxy(dest_path, proxy_file, target_height=540)
                    stored_proxy_path = str(proxy_file)
                    has_proxy = 1
                except Exception as e:
                    logger.warning(f"Proxy generation error for {dest_filename}: {e}")

            # 4. Lossless Audio Extraction to SONIQ Storage
            waveform = []
            if meta.has_audio:
                wav_file = settings.UPLOAD_DIR / f"{asset_id}_audio_stem.wav"
                VideoIO.extract_audio_to_wav(dest_path, wav_file)
                waveform = VideoIO.extract_waveform_peaks(dest_path, num_points=120)

            stored_file_path = str(dest_path)

        # 5. Insert Record into media_assets
        owner_sub = GDriveStorageService.get_current_owner_sub()
        conn = get_connection()
        try:
            with conn:
                conn.execute(
                    """
                    INSERT INTO media_assets (
                        id, project_id, file_name, file_path, proxy_path, thumbnail_path,
                        filmstrip_paths, media_type, format_name, duration_seconds, file_size_bytes,
                        width, height, frame_rate, video_codec, audio_codec, audio_channels,
                        audio_sample_rate, waveform_preview, has_proxy, checksum_sha256, owner_sub, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        asset_id, project_id, original_filename, stored_file_path, stored_proxy_path, stored_thumb_path,
                        json.dumps(stored_filmstrip), meta.media_type, meta.format_name, meta.duration_seconds,
                        meta.file_size_bytes, meta.width, meta.height, meta.frame_rate, meta.video_codec,
                        meta.audio_codec, meta.audio_channels, meta.audio_sample_rate, json.dumps(waveform),
                        has_proxy, meta.checksum_sha256, owner_sub, now
                    )
                )
            return ProjectService.get_asset(asset_id)
        finally:
            conn.close()

    @staticmethod
    def get_asset(asset_id: str) -> Optional[Dict[str, Any]]:
        """Retrieves media asset details."""
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute("SELECT * FROM media_assets WHERE id = ?", (asset_id,))
            row = cur.fetchone()
            if not row:
                return None
            asset = dict(row)
            try:
                asset["waveform_preview"] = json.loads(asset.get("waveform_preview", "[]"))
                asset["filmstrip_paths"] = json.loads(asset.get("filmstrip_paths", "[]"))
            except Exception:
                asset["waveform_preview"] = []
                asset["filmstrip_paths"] = []
            
            # Add dynamic serving URLs
            asset["stream_url"] = f"/api/v1/media/stream/{asset_id}"
            asset["download_url"] = f"/api/v1/media/download/{asset_id}"
            if asset.get("has_proxy"):
                asset["proxy_stream_url"] = f"/api/v1/media/proxy-stream/{asset_id}"
            if asset.get("thumbnail_path"):
                asset["thumbnail_url"] = f"/api/v1/media/thumbnail/{asset_id}"
            return asset
        finally:
            conn.close()

    @staticmethod
    def list_assets(project_id: Optional[str] = None, media_type: Optional[str] = None) -> List[Dict[str, Any]]:
        """Lists media assets for the active user (plus system demo assets)."""
        owner_sub = GDriveStorageService.get_current_owner_sub()
        conn = get_connection()
        try:
            cur = conn.cursor()
            query = "SELECT * FROM media_assets WHERE (owner_sub = ? OR owner_sub = 'system' OR owner_sub IS NULL)"
            params: List[Any] = [owner_sub]
            if project_id:
                query += " AND project_id = ?"
                params.append(project_id)
            if media_type:
                query += " AND media_type = ?"
                params.append(media_type)
            query += " ORDER BY created_at DESC"
            cur.execute(query, params)
            assets = [dict(r) for r in cur.fetchall()]
            for a in assets:
                try:
                    a["waveform_preview"] = json.loads(a.get("waveform_preview", "[]"))
                    a["filmstrip_paths"] = json.loads(a.get("filmstrip_paths", "[]"))
                except Exception:
                    a["waveform_preview"] = []
                    a["filmstrip_paths"] = []
                a["stream_url"] = f"/api/v1/media/stream/{a['id']}"
                a["download_url"] = f"/api/v1/media/download/{a['id']}"
                if a.get("has_proxy"):
                    a["proxy_stream_url"] = f"/api/v1/media/proxy-stream/{a['id']}"
                if a.get("thumbnail_path"):
                    a["thumbnail_url"] = f"/api/v1/media/thumbnail/{a['id']}"
            return assets
        finally:
            conn.close()

    @staticmethod
    def delete_asset(asset_id: str) -> bool:
        """Deletes asset record from database and removes backing files from Google Drive or disk."""
        asset = ProjectService.get_asset(asset_id)
        if asset:
            paths_to_remove: List[str] = []
            for key in ("file_path", "proxy_path", "thumbnail_path"):
                if asset.get(key):
                    paths_to_remove.append(asset[key])
            for fp in asset.get("filmstrip_paths") or []:
                if fp:
                    paths_to_remove.append(fp)

            for p in paths_to_remove:
                try:
                    if is_gdrive_uri(p):
                        GDriveStorageService.delete_file(p)
                    else:
                        lp = Path(p)
                        if lp.exists() and lp.is_file():
                            lp.unlink()
                except Exception as e:
                    logger.warning(f"Failed deleting asset backing file {p}: {e}")

            # Also remove extracted audio stem if registered in Google Drive
            stem_rec = GDriveStorageService.lookup_by_filename(f"{asset_id}_audio_stem.wav", category="uploads")
            if stem_rec:
                try:
                    GDriveStorageService.delete_file(stem_rec["file_id"])
                except Exception as e:
                    logger.warning(f"Failed deleting extracted audio stem for {asset_id}: {e}")

        conn = get_connection()
        try:
            with conn:
                cur = conn.execute("DELETE FROM media_assets WHERE id = ?", (asset_id,))
                return cur.rowcount > 0
        finally:
            conn.close()

    @staticmethod
    def ensure_demo_media_project() -> Dict[str, Any]:
        """
        Creates or returns a pre-populated VYBE AI demonstration project with real 1080p video,
        audio, and titles ready for immediate playback and editing.
        """
        conn = get_connection()
        project_exists = False
        try:
            cur = conn.cursor()
            cur.execute("SELECT id FROM projects WHERE id = 'proj_vybe_demo'")
            row = cur.fetchone()
            if row:
                project_exists = True
                cur.execute("SELECT count(*) FROM media_assets WHERE project_id = 'proj_vybe_demo'")
                if cur.fetchone()[0] > 0:
                    return ProjectService.get_project("proj_vybe_demo")
        finally:
            conn.close()

        # Create demo project if it doesn't already exist
        if not project_exists:
            now = datetime.now(timezone.utc).isoformat()
            conn = get_connection()
            try:
                with conn:
                    conn.execute(
                        """
                        INSERT INTO projects (
                            id, name, tempo_bpm, time_signature, sample_rate_hz, bit_depth,
                            aspect_ratio, frame_rate, width, height, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            "proj_vybe_demo", "VYBE Cinematic Showreel (Demo Project)", 124, "4/4",
                            48000, "24", "16:9", 30.0, 1920, 1080, now, now
                        )
                    )
            finally:
                conn.close()

        # Generate 2 demo video clips using FFmpeg
        demo_clips = [
            ("01_Cyberpunk_Intro.mp4", "smptebars=duration=4:size=1920x1080:rate=30", "sine=frequency=220:duration=4"),
            ("02_Studio_Action.mp4", "testsrc=duration=5:size=1920x1080:rate=30", "sine=frequency=440:duration=5")
        ]

        for name, v_filter, a_filter in demo_clips:
            with tempfile.TemporaryDirectory(prefix="vybe_demo_") as tmpdir:
                temp_file = Path(tmpdir) / name
                try:
                    cmd = [
                        "ffmpeg", "-y",
                        "-f", "lavfi", "-i", v_filter,
                        "-f", "lavfi", "-i", a_filter,
                        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-b:a", "128k",
                        str(temp_file)
                    ]
                    subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
                    ProjectService.ingest_asset_file(temp_file, name, project_id="proj_vybe_demo")
                except Exception as e:
                    logger.error(f"Failed to generate demo clip {name}: {e}")

        return ProjectService.get_project("proj_vybe_demo")
