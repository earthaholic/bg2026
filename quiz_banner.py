"""문제지 첫 화면 위에 거는 배너.

배너는 이미지 파일 하나로 만들어 두고, 문제지를 낼 때마다 골라 붙인다(설문과 같은 방식).
올린 파일은 static/banners 아래에 두고 /static/banners/... 로 내려 준다. 배너를 고르지
않은 링크는 배너 없이 나가고, 배너를 지워도 이미 낸 링크는 배너 없이 그대로 열린다.
"""
import os
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from auth import get_current_staff, get_current_user
from database import get_db_connection, write_audit_log

router = APIRouter(prefix='/api/user')

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static')
BANNER_SUBDIR = 'banners'
MAX_BANNER_BYTES = 3 * 1024 * 1024
MAX_TITLE = 120

# 허용하는 이미지와, 그 파일 앞부분(매직 넘버). 확장자는 저장할 때만 쓴다.
IMAGE_TYPES = {
    'image/jpeg': ('.jpg', (b'\xff\xd8\xff',)),
    'image/jpg': ('.jpg', (b'\xff\xd8\xff',)),
    'image/png': ('.png', (b'\x89PNG\r\n\x1a\n',)),
    'image/webp': ('.webp', (b'RIFF',)),
    'image/gif': ('.gif', (b'GIF87a', b'GIF89a')),
}


# ---------------------------------------------------------------- 공통 도구

def _now() -> datetime:
    return datetime.now()


def _iso(value: Optional[datetime] = None) -> str:
    return (value or _now()).replace(microsecond=0).isoformat()


def _clean_text(value: Any, limit: int = 300) -> str:
    if value is None:
        return ''
    return str(value).strip()[:limit]


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _table_columns(conn, table: str) -> set:
    return {row[1] for row in conn.execute('PRAGMA table_info(%s)' % table).fetchall()}


# ---------------------------------------------------------------- 테이블

def init_quiz_banner_tables(connection=None):
    """배너 테이블을 만들고, 배포에 배너 자리를 붙인다."""
    conn = connection if connection is not None else get_db_connection()
    try:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS QuizBanners (
          Id INTEGER PRIMARY KEY AUTOINCREMENT,
          Title TEXT NOT NULL DEFAULT '',
          ImagePath TEXT NOT NULL,
          CreatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL DEFAULT ''
        );
        ''')
        # 배포할 때 고른 배너만 남긴다. 문제지에는 배너를 붙이지 않는다.
        if _table_columns(conn, 'QuizDeployments') and 'BannerId' not in _table_columns(conn, 'QuizDeployments'):
            conn.execute('ALTER TABLE QuizDeployments ADD COLUMN BannerId INTEGER NOT NULL DEFAULT 0')
        if connection is None:
            conn.commit()
    finally:
        if connection is None:
            conn.close()


# ---------------------------------------------------------------- 배너 읽기·저장

def _banner_dir() -> str:
    path = os.path.join(STATIC_DIR, BANNER_SUBDIR)
    os.makedirs(path, exist_ok=True)
    return path


def _image_file(name: str) -> str:
    """저장된 배너 파일의 실제 경로. 이름에 경로가 섞이지 않게 이름만 쓴다."""
    return os.path.join(_banner_dir(), os.path.basename(name))


def _banner_row(row) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    path = row['ImagePath'] or ''
    return {
        'id': row['Id'],
        'title': row['Title'] or '',
        'url': ('/static/' + path) if path else '',
        'created_at': row['CreatedAt'] or '',
    }


def banner_row(conn, banner_id: int):
    return conn.execute('SELECT * FROM QuizBanners WHERE Id = ?', (banner_id,)).fetchone()


def require_banner(conn, banner_id: int):
    row = banner_row(conn, banner_id)
    if not row:
        raise HTTPException(status_code=404, detail='배너를 찾을 수 없습니다.')
    return row


def banner_options(conn, limit: int = 200) -> List[Dict[str, Any]]:
    rows = conn.execute(
        'SELECT * FROM QuizBanners ORDER BY Id DESC LIMIT ?', (max(1, limit),)
    ).fetchall()
    return [_banner_row(row) for row in rows]


def banner_summary_by_id(conn, banner_id: Optional[int]) -> Optional[Dict[str, Any]]:
    if not banner_id:
        return None
    return _banner_row(banner_row(conn, _as_int(banner_id)))


def deployment_banner_id(conn, banner_id: Optional[int], current_user: Dict[str, Any]) -> int:
    """낼 때 고른 배너를 확인한다. None·0 이면 배너 없이 낸다."""
    wanted = _as_int(banner_id)
    if not wanted:
        return 0
    require_banner(conn, wanted)
    return wanted


def banner_of_deployment(conn, deployment) -> Optional[Dict[str, Any]]:
    """이 링크에 굳혀 둔 배너. 지워졌으면 없는 것으로 본다."""
    banner_id = 0
    try:
        banner_id = _as_int(deployment['BannerId'])
    except (IndexError, KeyError, TypeError):
        return None
    return banner_summary_by_id(conn, banner_id)


def public_banner(conn, deployment) -> Optional[Dict[str, Any]]:
    banner = banner_of_deployment(conn, deployment)
    if not banner or not banner.get('url'):
        return None
    return banner


# ---------------------------------------------------------------- 배너 관리(교사)

@router.get('/quiz-banners')
def list_quiz_banners(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        items = banner_options(conn)
        return {'items': items, 'total': len(items)}
    finally:
        conn.close()


@router.post('/quiz-banners')
async def upload_quiz_banner(file: UploadFile = File(...),
                             current_user: Dict[str, Any] = Depends(get_current_staff)):
    """이미지 한 장을 올려 배너로 등록한다. 파일은 static/banners 에 둔다."""
    content_type = (file.content_type or '').strip().lower()
    suffix, signatures = IMAGE_TYPES.get(content_type, (None, ()))
    if not suffix:
        raise HTTPException(status_code=400,
                            detail='배너는 jpg·png·webp·gif 이미지만 올릴 수 있습니다.')
    content = await file.read(MAX_BANNER_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail='빈 파일입니다.')
    if len(content) > MAX_BANNER_BYTES:
        raise HTTPException(status_code=400, detail='배너 이미지는 3MB까지 올릴 수 있습니다.')
    if not any(content.startswith(signature) for signature in signatures):
        raise HTTPException(status_code=400, detail='이미지 파일이 아닙니다.')

    name = uuid.uuid4().hex + suffix
    with open(_image_file(name), 'wb') as handle:
        handle.write(content)
    title = _clean_text(file.filename, MAX_TITLE) or '배너'
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            'INSERT INTO QuizBanners (Title, ImagePath, CreatedBy, CreatedAt) VALUES (?,?,?,?)',
            (title, BANNER_SUBDIR + '/' + name, current_user['username'], _iso()),
        )
        banner_id = cursor.lastrowid
        write_audit_log('QuizBanners', banner_id, 'INSERT',
                        {'Title': title, 'bytes': len(content)}, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return _banner_row(banner_row(conn, banner_id))
    finally:
        conn.close()


@router.delete('/quiz-banners/{banner_id}')
def delete_quiz_banner(banner_id: int,
                       current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = require_banner(conn, banner_id)
        used = conn.execute(
            'SELECT COUNT(*) FROM QuizDeployments WHERE BannerId = ?', (banner_id,)
        ).fetchone()[0]
        write_audit_log('QuizBanners', banner_id, 'DELETE',
                        {'Title': row['Title'], 'deployments': used}, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.execute('DELETE FROM QuizBanners WHERE Id = ?', (banner_id,))
        conn.commit()
        try:
            os.remove(_image_file(row['ImagePath']))
        except OSError:
            pass
        # 이미 낸 링크는 배너 없이 그대로 열린다.
        return {'ok': True, 'used_deployments': used}
    finally:
        conn.close()
