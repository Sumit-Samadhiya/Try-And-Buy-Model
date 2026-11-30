"""Persistent database-backed hybrid media storage for ephemeral hosts (e.g. Render).

Uploaded media files are saved to local MEDIA_ROOT for fast serving and mirrored into
the `StoredMediaFile` PostgreSQL/SQLite table so files are automatically restored on disk
whenever a container redeploys or restarts.
"""
import logging
import os
from pathlib import Path
from typing import List, Optional

from django.core.files.base import ContentFile
from django.core.files.storage import FileSystemStorage
from django.db import DatabaseError

logger = logging.getLogger('sevenshadesapp.media_storage')

CONTENT_TYPE_BY_EXT = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
}


def normalize_media_path(path: str) -> str:
    """Return a clean forward-slash relative path for storage lookup."""
    return str(path or '').replace('\\', '/').lstrip('/')


def _path_candidates(rel_path: str) -> List[str]:
    clean = normalize_media_path(rel_path)
    if not clean:
        return []
    candidates = [clean]
    if not clean.startswith('static/'):
        candidates.append(f'static/{clean}')
    return candidates


def guess_content_type(path: str) -> str:
    """Return a MIME content type matching the file extension."""
    ext = Path(str(path or '')).suffix.lower()
    return CONTENT_TYPE_BY_EXT.get(ext, 'application/octet-stream')


def save_db_media_copy(path: str, raw_bytes: bytes) -> None:
    """Persist uploaded file bytes into StoredMediaFile cleanly."""
    clean = normalize_media_path(path)
    if not clean or raw_bytes is None:
        return
    try:
        from sevenshadesapp.models import StoredMediaFile
        StoredMediaFile.objects.update_or_create(
            path=clean,
            defaults={
                'content': raw_bytes,
                'content_type': guess_content_type(clean),
                'byte_size': len(raw_bytes),
            },
        )
    except (DatabaseError, Exception) as exc:
        # Guard against unmigrated startup scripts or SimpleTestCase DB blockers.
        logger.warning('Could not persist media backup for %s: %s', clean, exc)


def restore_media_file(path: str, target_path: Optional[Path] = None) -> Optional[bytes]:
    """Fetch missing media bytes from StoredMediaFile and optionally rehydrate target_path."""
    candidates = _path_candidates(path)
    if not candidates:
        return None
    try:
        from sevenshadesapp.models import StoredMediaFile
        record = StoredMediaFile.objects.filter(path__in=candidates).only('content').first()
        if not record:
            return None
        data = bytes(record.content)
    except (DatabaseError, Exception) as exc:
        logger.warning('Could not query StoredMediaFile for %s: %s', path, exc)
        return None

    if target_path is not None:
        try:
            target_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = target_path.with_name(f'.tmp_{os.getpid()}_{target_path.name}')
            tmp_path.write_bytes(data)
            os.replace(tmp_path, target_path)
        except OSError as exc:
            logger.warning('Could not cache restored media file at %s: %s', target_path, exc)
    return data


class PersistentDatabaseMediaStorage(FileSystemStorage):
    """FileSystemStorage subclass that mirrors saved files into PostgreSQL."""

    def _save(self, name, content):
        saved_name = super()._save(name, content)
        try:
            raw_bytes = Path(self.path(saved_name)).read_bytes()
            save_db_media_copy(saved_name, raw_bytes)
        except OSError as exc:
            logger.warning('Could not read saved media file %s for DB backup: %s', saved_name, exc)
        return saved_name

    def _open(self, name, mode='rb'):
        try:
            return super()._open(name, mode)
        except FileNotFoundError:
            raw = restore_media_file(name, Path(self.path(name)))
            if raw is None:
                raise
            try:
                return super()._open(name, mode)
            except FileNotFoundError:
                return ContentFile(raw, name=name)

    def exists(self, name):
        if super().exists(name):
            return True
        candidates = _path_candidates(name)
        if not candidates:
            return False
        try:
            from sevenshadesapp.models import StoredMediaFile
            return StoredMediaFile.objects.filter(path__in=candidates).exists()
        except (DatabaseError, Exception):
            return False

    def delete(self, name):
        super().delete(name)
        candidates = _path_candidates(name)
        if not candidates:
            return
        try:
            from sevenshadesapp.models import StoredMediaFile
            StoredMediaFile.objects.filter(path__in=candidates).delete()
        except (DatabaseError, Exception) as exc:
            logger.warning('Could not delete StoredMediaFile for %s: %s', name, exc)
