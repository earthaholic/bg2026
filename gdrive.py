"""봄결드라이브(Google Drive) 자료 찾기와 본문 읽기.

서비스 계정 키(`google/*.json`)가 있으면 읽기 전용으로 검색·내보내기를 한다.
키가 없으면 검색 결과 없이 `is_configured()` 가 False 를 돌려주고, 화면은 안내만 보여 준다.
"""
import glob
import os
from typing import Any, Dict, List, Optional

SCOPES = ['https://www.googleapis.com/auth/drive.readonly']
# 구글 문서는 파일을 그대로 받을 수 없어 텍스트로 내보낸다.
EXPORT_TYPES = {
    'application/vnd.google-apps.document': 'text/plain',
    'application/vnd.google-apps.presentation': 'text/plain',
    'application/vnd.google-apps.spreadsheet': 'text/csv',
}
READABLE_MIME = ('text/plain', 'text/markdown', 'text/csv')
MAX_TEXT_LENGTH = 20000
_service_cache: Dict[str, Any] = {}


def _account_file() -> Optional[str]:
    base = os.path.dirname(os.path.abspath(__file__))
    files = sorted(glob.glob(os.path.join(base, 'google', '*.json')))
    return files[0] if files else None


def is_configured() -> bool:
    return _account_file() is not None


def _service():
    """서비스 계정으로 Drive 클라이언트를 만든다. 설정이 없으면 None."""
    if 'service' in _service_cache:
        return _service_cache['service']
    account = _account_file()
    service = None
    if account:
        try:
            from google.oauth2 import service_account
            from googleapiclient.discovery import build
            creds = service_account.Credentials.from_service_account_file(account, scopes=SCOPES)
            service = build('drive', 'v3', credentials=creds, cache_discovery=False)
        except Exception as error:  # 설정이 깨졌거나 라이브러리가 없을 때
            print('[Google Drive] %s' % error)
            service = None
    _service_cache['service'] = service
    return service


def _escape(query: str) -> str:
    return query.replace('\\', '\\\\').replace("'", "\\'")


def _file_dict(item: Dict[str, Any]) -> Dict[str, Any]:
    return {
        'id': item.get('id', ''),
        'name': item.get('name', ''),
        'mime_type': item.get('mimeType', ''),
        'url': item.get('webViewLink', ''),
        'modified_at': item.get('modifiedTime', ''),
        'readable': item.get('mimeType') in EXPORT_TYPES or item.get('mimeType') in READABLE_MIME,
    }


def search_files(query: str, limit: int = 20) -> List[Dict[str, Any]]:
    """이름에 검색어가 들어간 자료를 찾는다. 설정이 없으면 빈 목록."""
    text = (query or '').strip()
    service = _service()
    if not service or not text:
        return []
    try:
        result = service.files().list(
            q="name contains '%s' and trashed = false" % _escape(text),
            pageSize=max(1, min(50, limit)),
            orderBy='modifiedTime desc',
            fields='files(id, name, mimeType, webViewLink, modifiedTime)',
        ).execute()
        return [_file_dict(item) for item in result.get('files', [])]
    except Exception as error:
        print('[Google Drive] %s' % error)
        return []


def read_text(file_id: str) -> Dict[str, Any]:
    """자료 본문을 텍스트로 가져온다. 구글 문서·슬라이드는 텍스트로 내보낸다."""
    service = _service()
    if not service:
        return {'ok': False, 'reason': '설정 없음'}
    try:
        meta = service.files().get(fileId=file_id,
                                   fields='id, name, mimeType, webViewLink').execute()
        mime = meta.get('mimeType', '')
        if mime in EXPORT_TYPES:
            data = service.files().export(fileId=file_id, mimeType=EXPORT_TYPES[mime]).execute()
        elif mime in READABLE_MIME:
            data = service.files().get_media(fileId=file_id).execute()
        else:
            return {'ok': False, 'reason': '텍스트로 읽을 수 없는 형식', 'file': _file_dict(meta)}
        if isinstance(data, bytes):
            text = data.decode('utf-8', errors='replace')
        else:
            text = str(data)
        truncated = len(text) > MAX_TEXT_LENGTH
        return {
            'ok': True,
            'file': _file_dict(meta),
            'text': text[:MAX_TEXT_LENGTH],
            'truncated': truncated,
        }
    except Exception as error:
        print('[Google Drive] %s' % error)
        return {'ok': False, 'reason': '자료를 읽지 못했습니다.'}
