"""도서 문제지와 모바일 응답 기록.

문제지는 미리 만들어 두고 여러 수업에서 반복해서 쓴다.
배포는 수업 하나에 링크 하나이며, 학생은 로그인 없이 /q/{토큰}으로 들어와
한 문항씩 풀고 제출한다. 정답은 학생 화면에 보여 주지 않는다.
"""
import hashlib
import json
import random
import secrets
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from auth import get_current_staff, get_current_user
from database import get_db_connection, write_audit_log
import gdrive
import quiz_draft
import quiz_banner
import quiz_survey

router = APIRouter(prefix='/api/user')
public_router = APIRouter(prefix='/api/quiz')

QUESTION_TYPES = ('choice', 'match', 'blank', 'order')
AUTO_TYPES = QUESTION_TYPES
TYPE_LABELS = {
    'choice': '객관식',
    'match': '짝 연결',
    'blank': '빈칸 채우기',
    'order': '순서 배열',
}
# 짧은 답·서술형은 자동 채점이 안 되고 답안지에서도 읽을 거리가 적어 없앴다.
RETIRED_TYPES = ('short', 'essay')
STAFF_ROLES = ('admin', 'subadmin', 'manager')
MAX_QUESTIONS = 60
MAX_LINK_ATTEMPTS = 50
MAX_DEPLOY_STUDENTS = 200
LINK_CONFIRMATION = '익명 시험 기록 연결'
UNLINK_CONFIRMATION = '익명 시험 기록 연결 해제'
MAX_ANSWER_LENGTH = 2000
# 링크를 열어 두는 시간(닫는 때)의 기본값. 배포 화면과 서버 모두 일주일이 기본이다.
DEFAULT_MINUTES = 60 * 24 * 7
# 링크를 열어 두는 시간(닫는 때). 5분부터 7일까지 고를 수 있다.
MIN_OPEN_MINUTES = 5
MAX_OPEN_MINUTES = 60 * 24 * 7
DEFAULT_OPEN_MINUTES = DEFAULT_MINUTES
DAY_CODES = ('MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN')
DAY_NAMES = ('월', '화', '수', '목', '금', '토', '일')


def init_quiz_tables(connection=None):
    """문제지·문항·배포·응답 테이블을 만든다."""
    conn = connection if connection is not None else get_db_connection()
    try:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS QuizSets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          BookId INTEGER,
          BookTitle TEXT NOT NULL DEFAULT '',
          Title TEXT NOT NULL,
          LevelLabel TEXT NOT NULL DEFAULT '',
          SectionsJson TEXT NOT NULL DEFAULT '[]',
          Note TEXT NOT NULL DEFAULT '',
          CreatedBy TEXT NOT NULL DEFAULT '',
          UpdatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL,
          UpdatedAt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS QuizQuestions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SetId INTEGER NOT NULL,
          SectionIndex INTEGER NOT NULL DEFAULT 0,
          OrderNo INTEGER NOT NULL DEFAULT 1,
          Type TEXT NOT NULL,
          Prompt TEXT NOT NULL DEFAULT '',
          OptionsJson TEXT NOT NULL DEFAULT '[]',
          AnswerJson TEXT NOT NULL DEFAULT '[]',
          Points INTEGER NOT NULL DEFAULT 1,
          SampleAnswer TEXT NOT NULL DEFAULT '',
          Explanation TEXT NOT NULL DEFAULT '',
          IsRequired INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_quiz_questions_set
          ON QuizQuestions(SetId, SectionIndex, OrderNo);
        CREATE TABLE IF NOT EXISTS QuizDeployments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SetId INTEGER NOT NULL,
          ClassId INTEGER NOT NULL,
          ClassName TEXT NOT NULL DEFAULT '',
          TeacherUsername TEXT NOT NULL DEFAULT '',
          AccessToken TEXT NOT NULL UNIQUE,
          Status TEXT NOT NULL DEFAULT 'active',
          OpensAt TEXT NOT NULL,
          ClosesAt TEXT NOT NULL,
          CreatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL,
          ClosedAt TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_quiz_deployments_set
          ON QuizDeployments(SetId, id);
        CREATE TABLE IF NOT EXISTS QuizAttempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          DeploymentId INTEGER NOT NULL,
          StudentRowId INTEGER,
          StudentName TEXT NOT NULL DEFAULT '',
          IsAnonymous INTEGER NOT NULL DEFAULT 0,
          SubmittedAt TEXT NOT NULL,
          DurationSec INTEGER NOT NULL DEFAULT 0,
          AutoScore INTEGER NOT NULL DEFAULT 0,
          MaxScore INTEGER NOT NULL DEFAULT 0,
          AnswersJson TEXT NOT NULL DEFAULT '{}',
          DetailJson TEXT NOT NULL DEFAULT '{}'
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_attempt_unique
          ON QuizAttempts(DeploymentId, StudentRowId) WHERE StudentRowId IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_quiz_attempt_deployment
          ON QuizAttempts(DeploymentId, id);
        CREATE TABLE IF NOT EXISTS QuizVersions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SetId INTEGER NOT NULL,
          VersionNo INTEGER NOT NULL DEFAULT 1,
          QuestionsJson TEXT NOT NULL DEFAULT '[]',
          QuestionCount INTEGER NOT NULL DEFAULT 0,
          MaxScore INTEGER NOT NULL DEFAULT 0,
          ContentHash TEXT NOT NULL DEFAULT '',
          CreatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL DEFAULT ''
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_versions_set
          ON QuizVersions(SetId, VersionNo);
        CREATE TABLE IF NOT EXISTS QuizDeploymentStudents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          DeploymentId INTEGER NOT NULL,
          StudentRowId INTEGER NOT NULL,
          StudentName TEXT NOT NULL DEFAULT '',
          AddedAt TEXT NOT NULL DEFAULT ''
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_deployment_students
          ON QuizDeploymentStudents(DeploymentId, StudentRowId);
        CREATE TABLE IF NOT EXISTS QuizAttemptStarts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          DeploymentId INTEGER NOT NULL,
          IdentityKey TEXT NOT NULL,
          StudentRowId INTEGER,
          StudentName TEXT NOT NULL DEFAULT '',
          ExamDate TEXT NOT NULL DEFAULT '',
          StartedAt TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_attempt_starts
          ON QuizAttemptStarts(DeploymentId, IdentityKey);
        ''')
        # 풀이 시간(모든 문항 공통, 분)과 배포 당시 복사본을 남긴다.
        if 'TimeLimitMinutes' not in _table_columns(conn, 'QuizSets'):
            conn.execute('ALTER TABLE QuizSets ADD COLUMN TimeLimitMinutes INTEGER NOT NULL DEFAULT 5')
        if 'TimeLimitMinutes' not in _table_columns(conn, 'QuizDeployments'):
            conn.execute('ALTER TABLE QuizDeployments ADD COLUMN TimeLimitMinutes INTEGER NOT NULL DEFAULT 5')
        # 배포 종류(class·preview·open)와 결과가 가리키는 문제 버전을 남긴다.
        for column, definition in (
            ('Mode', "TEXT NOT NULL DEFAULT ''"),
            ('VersionId', 'INTEGER NOT NULL DEFAULT 0'),
        ):
            if column not in _table_columns(conn, 'QuizDeployments'):
                conn.execute('ALTER TABLE QuizDeployments ADD COLUMN %s %s' % (column, definition))
        # 응답에는 익명 시험 일자와 나중에 연결한 학생을 남긴다.
        for column, definition in (
            ('ExamDate', "TEXT NOT NULL DEFAULT ''"),
            ('VersionId', 'INTEGER NOT NULL DEFAULT 0'),
            ('LinkedStudentRowId', 'INTEGER'),
            ('LinkedAt', "TEXT NOT NULL DEFAULT ''"),
            ('LinkedBy', "TEXT NOT NULL DEFAULT ''"),
        ):
            if column not in _table_columns(conn, 'QuizAttempts'):
                conn.execute('ALTER TABLE QuizAttempts ADD COLUMN %s %s' % (column, definition))
        conn.execute("UPDATE QuizDeployments SET Mode = CASE WHEN ClassId > 0 THEN 'class' ELSE 'preview' END "
                     "WHERE Mode NOT IN ('class', 'preview', 'open')")
        conn.execute("UPDATE QuizAttempts SET ExamDate = substr(SubmittedAt, 1, 10) "
                     "WHERE ExamDate = '' AND SubmittedAt <> ''")
        # 배점은 없앴다. 남아 있는 점수는 1점으로 맞춘다(과거 버전 스냅숏은 그대로 둔다).
        conn.execute('UPDATE QuizQuestions SET Points = 1 WHERE Points <> 1')
        # 봄결드라이브 자료를 근거로 만든 문제지인지 남긴다.
        for column in ('SourceFileId', 'SourceFileName', 'SourceUrl'):
            if column not in _table_columns(conn, 'QuizSets'):
                conn.execute("ALTER TABLE QuizSets ADD COLUMN %s TEXT NOT NULL DEFAULT ''" % column)
        _retire_question_types(conn)
        # 문제지를 풀기 전에 하는 설문(설문·문항·버전·응답 테이블과 SurveyId 열).
        quiz_survey.init_quiz_survey_tables(conn)
        # 낼 때 고르는 상단 배너(배너 테이블과 BannerId 열).
        quiz_banner.init_quiz_banner_tables(conn)
        if connection is None:
            conn.commit()
    finally:
        if connection is None:
            conn.close()


def _table_columns(conn, table: str) -> set:
    return {row[1] for row in conn.execute('PRAGMA table_info(%s)' % table).fetchall()}


def _retire_question_types(conn):
    """짧은 답·서술형 문항을 지우고, 섹션 구분 없이 문항 번호를 1번부터 다시 매긴다.

    이미 저장된 문항은 감사 기록을 남기고 지운다. 여러 번 실행해도 결과가 같다.
    """
    retired = conn.execute(
        'SELECT * FROM QuizQuestions WHERE Type IN (%s) ORDER BY SetId, OrderNo, id'
        % ','.join('?' * len(RETIRED_TYPES)),
        RETIRED_TYPES,
    ).fetchall()
    for row in retired:
        conn.execute('DELETE FROM QuizQuestions WHERE id = ?', (row['id'],))
        write_audit_log('QuizQuestions', row['id'], 'DELETE', _question_row(row), None, None,
                        'system', 'system', connection=conn)

    flat = conn.execute('SELECT 1 FROM QuizQuestions WHERE SectionIndex <> 0 LIMIT 1').fetchone()
    if flat:
        conn.execute('UPDATE QuizQuestions SET SectionIndex = 0')
    for set_row in conn.execute('SELECT id FROM QuizSets').fetchall():
        # 섹션 순서를 살려 정렬한 뒤 번호를 다시 매긴다.
        rows = conn.execute(
            'SELECT id, OrderNo FROM QuizQuestions WHERE SetId = ? ORDER BY SectionIndex, OrderNo, id',
            (set_row['id'],),
        ).fetchall()
        for position, item in enumerate(rows, start=1):
            if item['OrderNo'] != position:
                conn.execute('UPDATE QuizQuestions SET OrderNo = ? WHERE id = ?', (position, item['id']))
    conn.execute("UPDATE QuizSets SET SectionsJson = '[]' WHERE SectionsJson NOT IN ('', '[]')")


# ---------------------------------------------------------------- 공통 도우미

def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def _iso(value: Optional[datetime] = None) -> str:
    return (value or _now()).isoformat(timespec='seconds')


def _parse_iso(value: str) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _loads(raw: str, default):
    try:
        value = json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default
    return value if value is not None else default


def normalize_answer(value: Any) -> str:
    """채점 비교용으로 공백·문장부호·대소문자를 없앤다."""
    text = '' if value is None else str(value)
    keep = []
    for char in text.strip().lower():
        if char.isalnum():
            keep.append(char)
    return ''.join(keep)


def _normalize_list(values: Any) -> List[str]:
    if isinstance(values, list):
        return [normalize_answer(item) for item in values]
    if values in (None, ''):
        return []
    return [normalize_answer(values)]


def _clean_text(value: Any, limit: int = 4000) -> str:
    return ('' if value is None else str(value)).strip()[:limit]


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _normalize_open_minutes(value: Any, default: int = DEFAULT_OPEN_MINUTES) -> int:
    """링크를 열어 두는 시간(분). 5분~7일 사이로 다듬고, 빈 값은 기본값을 쓴다."""
    minutes = _as_int(value, default)
    if minutes <= 0:
        return default
    return max(MIN_OPEN_MINUTES, min(MAX_OPEN_MINUTES, minutes))


def _question_row(row) -> Dict[str, Any]:
    return {
        'id': row['id'],
        'set_id': row['SetId'],
        'section_index': row['SectionIndex'],
        'order_no': row['OrderNo'],
        'type': row['Type'],
        'type_label': TYPE_LABELS.get(row['Type'], row['Type']),
        'prompt': row['Prompt'],
        'options': _loads(row['OptionsJson'], []),
        'answer': _loads(row['AnswerJson'], []),
        'points': row['Points'],
        'sample_answer': row['SampleAnswer'],
        'explanation': row['Explanation'],
        'is_required': bool(row['IsRequired']),
        'auto_graded': row['Type'] in AUTO_TYPES,
    }


def _public_question(row) -> Dict[str, Any]:
    """학생 화면에 내려 줄 문항. 정답·해설은 넣지 않는다."""
    data = row if isinstance(row, dict) else _question_row(row)
    payload = {
        'id': data['id'],
        'order_no': data['order_no'],
        'type': data['type'],
        'type_label': data['type_label'],
        'prompt': data['prompt'],
        'options': data['options'],
        'points': data['points'],
        'is_required': data['is_required'],
    }
    if data['type'] == 'match':
        # 오른쪽 보기는 정답 순서가 드러나지 않도록 섞어서 내려 준다.
        choices = list(data['answer'])
        random.shuffle(choices)
        payload['options'] = list(data['options'])
        payload['choices'] = choices
    elif data['type'] == 'order':
        # 순서 문항은 정답 순서를 숨기고 섞인 항목만 준다.
        choices = list(data['options'])
        random.shuffle(choices)
        payload['choices'] = choices
        payload['options'] = []
    return payload


def max_score_of(questions: List[Dict[str, Any]]) -> int:
    """만점은 문항 수다. 문항마다 1점으로 세고 배점은 두지 않는다."""
    return sum(1 for q in questions if q['type'] in AUTO_TYPES)


def grade_answers(questions: List[Dict[str, Any]], answers: Dict[str, Any]):
    """문항별 채점 결과와 점수를 돌려준다. 맞힌 문항 수가 점수다."""
    detail: Dict[str, Any] = {}
    score = 0
    for question in questions:
        given = answers.get(str(question['id']), answers.get(question['id']))
        if question['type'] not in AUTO_TYPES:
            detail[str(question['id'])] = {'correct': None, 'given': given}
            continue
        correct = False
        if question['type'] == 'choice':
            # 정답은 ['0'] 형태의 목록으로 저장된다.
            expected = question['answer']
            expected_index = _as_int(expected[0] if isinstance(expected, list) and expected else expected, -2)
            correct = _as_int(given, -1) == expected_index
        elif question['type'] == 'match':
            expected = _normalize_list(question['answer'])
            if isinstance(given, dict):
                # 학생 화면은 {왼쪽 순번: 고른 오른쪽 값} 형태로 보낸다.
                try:
                    keys = sorted(given.keys(), key=lambda key: int(key))
                except (TypeError, ValueError):
                    keys = list(given.keys())
                received = [normalize_answer(given[key]) for key in keys]
            else:
                received = _normalize_list(given)
            correct = bool(expected) and expected == received
        elif question['type'] == 'blank':
            expected = _normalize_list(question['answer'])
            received = _normalize_list(given)
            correct = bool(expected) and expected == received
        elif question['type'] == 'order':
            expected = _normalize_list(question['options'])
            received = _normalize_list(given)
            correct = bool(expected) and expected == received
        if correct:
            score += 1
        detail[str(question['id'])] = {
            'correct': correct,
            'given': given,
            'expected': question['answer'],
        }
    return score, detail


def _book_row(conn, book_id) -> Optional[Dict[str, Any]]:
    """도서 번호로 실제 도서를 찾는다(Id와 rowid 둘 다 받는다)."""
    if not book_id:
        return None
    try:
        row = conn.execute(
            'SELECT rowid AS RowId, Id, Title FROM "Books" WHERE rowid = ? OR Id = ? LIMIT 1',
            (book_id, book_id),
        ).fetchone()
    except Exception:  # 도서 테이블이 없는 초기 DB
        return None
    if not row:
        return None
    return {'Id': row['Id'] if row['Id'] is not None else row['RowId'], 'Title': row['Title'] or ''}


def _match_book(conn, title: str) -> Optional[Dict[str, Any]]:
    """도서명이 목록과 똑같으면 그 도서로 연결한다."""
    name = (title or '').strip()
    if not name:
        return None
    try:
        row = conn.execute(
            "SELECT rowid AS RowId, Id, Title FROM \"Books\" "
            "WHERE TRIM(COALESCE(\"Title\", '')) = ? ORDER BY rowid LIMIT 1",
            (name,),
        ).fetchone()
    except Exception:  # 도서 테이블이 없는 초기 DB
        return None
    if not row:
        return None
    return {'Id': row['Id'] if row['Id'] is not None else row['RowId'], 'Title': row['Title'] or ''}


def _set_row(conn, row) -> Dict[str, Any]:
    question_count = conn.execute(
        'SELECT COUNT(*) FROM QuizQuestions WHERE SetId = ?', (row['id'],)
    ).fetchone()[0]
    # 학생에게 낸 횟수(수업·학생 선택)와, 익명 응시·테스트까지 합친 배포 수를 함께 센다.
    counts = conn.execute(
        'SELECT COUNT(*) AS Total, '
        "COALESCE(SUM(CASE WHEN ClassId > 0 OR Mode = 'students' THEN 1 ELSE 0 END), 0) AS Classes "
        'FROM QuizDeployments WHERE SetId = ?', (row['id'],)
    ).fetchone()
    return {
        'id': row['id'],
        'book_id': row['BookId'],
        'book_linked': bool(row['BookId']),
        'book_title': row['BookTitle'],
        'title': row['Title'],
        'level_label': row['LevelLabel'],
        'note': row['Note'],
        'source_file_id': row['SourceFileId'] or '',
        'source_file_name': row['SourceFileName'] or '',
        'source_url': row['SourceUrl'] or '',
        'question_count': question_count,
        'use_count': counts['Classes'] or 0,
        'deployment_count': counts['Total'] or 0,
        'time_limit_minutes': _time_limit_minutes(row),
        'created_by': row['CreatedBy'],
        'updated_by': row['UpdatedBy'],
        'created_at': row['CreatedAt'],
        'updated_at': row['UpdatedAt'],
    }


def _require_set(conn, set_id: int):
    row = conn.execute('SELECT * FROM QuizSets WHERE id = ?', (set_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='문제지를 찾을 수 없습니다.')
    return row


def _renumber_questions(conn, set_id: int) -> None:
    """문항 번호를 1번부터 빈틈없이 다시 매긴다."""
    rows = conn.execute(
        'SELECT id, OrderNo FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo, id', (set_id,)
    ).fetchall()
    for position, item in enumerate(rows, start=1):
        if item['OrderNo'] != position:
            conn.execute('UPDATE QuizQuestions SET OrderNo = ? WHERE id = ?', (position, item['id']))


def _question_rows(conn, set_id: int):
    return conn.execute(
        'SELECT * FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo, id',
        (set_id,),
    ).fetchall()


def _deployment_mode(row) -> str:
    """배포 종류: class(수업) · students(학생 선택) · preview(테스트 풀기) · open(익명 응시)."""
    try:
        mode = row['Mode'] or ''
    except (IndexError, KeyError):
        mode = ''
    if mode in ('class', 'students', 'preview', 'open'):
        return mode
    return 'class' if (row['ClassId'] or 0) > 0 else 'preview'


def _deployment_students(conn, deployment):
    """배포에 넣은 학생 명단.

    학생을 골라 낸 배포는 저장한 명단을 쓰고, 수업으로 낸 옛 배포는 그 수업 명단을 쓴다.
    """
    try:
        deployment_id = deployment['id']
    except (IndexError, KeyError):
        return []
    rows = conn.execute(
        '''SELECT s.rowid AS RowId, s.Name AS Name
           FROM QuizDeploymentStudents ds
           JOIN Students s ON s.rowid = ds.StudentRowId
           WHERE ds.DeploymentId = ?
           ORDER BY s.Name''',
        (deployment_id,),
    ).fetchall()
    if rows:
        return rows
    class_id = deployment['ClassId'] or 0
    if class_id:
        return _class_students(conn, class_id)
    return []


def _roster_label(students) -> str:
    """배포 이름: 한 명이면 그 학생 이름, 여러 명이면 '학생 N명'."""
    names = [row['Name'] for row in students if row['Name']]
    if len(names) == 1:
        return names[0]
    return '학생 %d명' % len(students)


def _resolve_deploy_students(conn, payload_ids) -> List[Any]:
    """배포할 학생을 확인해 돌려준다. 하나라도 없으면 전부 취소한다."""
    ids: List[int] = []
    for value in payload_ids or []:
        try:
            number = int(value)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail='잘못된 학생 번호입니다.')
        if number <= 0:
            raise HTTPException(status_code=400, detail='잘못된 학생 번호입니다.')
        if number in ids:
            raise HTTPException(status_code=400, detail='같은 학생이 두 번 들어 있습니다.')
        ids.append(number)
    if not ids:
        raise HTTPException(status_code=400, detail='문제지를 낼 학생을 골라 주세요.')
    if len(ids) > MAX_DEPLOY_STUDENTS:
        raise HTTPException(status_code=400,
                            detail='한 번에 %d명까지 낼 수 있습니다.' % MAX_DEPLOY_STUDENTS)
    rows = conn.execute(
        'SELECT rowid AS RowId, Id, Name FROM Students WHERE rowid IN (%s) ORDER BY Name'
        % ','.join('?' * len(ids)), ids,
    ).fetchall()
    if len(rows) != len(ids):
        raise HTTPException(status_code=400, detail='학생을 찾을 수 없습니다. 다시 골라 주세요.')
    return rows


def _can_use_students(conn, user: Dict[str, Any], students) -> bool:
    """이 학생들에게 문제지를 낼 수 있는지. 일반 선생님은 본인 수업 학생만 된다."""
    if user.get('role') in STAFF_ROLES:
        return True
    for student in students:
        found = conn.execute(
            '''SELECT 1 FROM ClassStudents cs
               JOIN Classes c ON c.Id = cs.ClassId
               WHERE c.TeacherUsername = ? AND (cs.StudentId = ? OR cs.StudentId = ?) LIMIT 1''',
            (user.get('username'), student['RowId'], student['Id']),
        ).fetchone()
        if not found:
            return False
    return True


DEFAULT_TIME_LIMIT_MINUTES = 5
MAX_TIME_LIMIT_MINUTES = 120


def _normalize_time_limit(value) -> int:
    """풀이 시간(분). 0은 제한 없음, 1~120분, 그 밖의 값은 기본 5분."""
    try:
        minutes = int(value)
    except (TypeError, ValueError):
        return DEFAULT_TIME_LIMIT_MINUTES
    if minutes == 0:
        return 0
    if minutes < 0:
        return DEFAULT_TIME_LIMIT_MINUTES
    return min(MAX_TIME_LIMIT_MINUTES, minutes)


def _time_limit_minutes(row) -> int:
    try:
        return _normalize_time_limit(row['TimeLimitMinutes'])
    except (IndexError, KeyError):
        return DEFAULT_TIME_LIMIT_MINUTES


def _row_value(row, name: str, default=None):
    """나중에 더한 열이 없는 옛 행도 안전하게 읽는다."""
    try:
        value = row[name]
    except (IndexError, KeyError):
        return default
    return default if value is None else value


def _deployment_version_id(row) -> int:
    try:
        return _as_int(row['VersionId'])
    except (IndexError, KeyError):
        return 0


def _version_hash(questions: List[Dict[str, Any]]) -> str:
    """문항 내용이 같은지 비교하는 지문. 순서·문제·보기·정답·배점만 본다."""
    raw = json.dumps([
        [item.get('order_no'), item.get('type'), item.get('prompt'),
         item.get('options'), item.get('answer'), item.get('points')]
        for item in questions
    ], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()[:32]


def _snapshot_questions(conn, set_id: int) -> List[Dict[str, Any]]:
    return [_question_row(item) for item in _question_rows(conn, set_id)]


def _version_row(row) -> Dict[str, Any]:
    return {
        'id': row['id'],
        'set_id': row['SetId'],
        'version_no': row['VersionNo'],
        'question_count': row['QuestionCount'],
        'max_score': row['MaxScore'],
        'created_by': row['CreatedBy'],
        'created_at': row['CreatedAt'],
    }


def _latest_version(conn, set_id: int):
    return conn.execute(
        'SELECT * FROM QuizVersions WHERE SetId = ? ORDER BY VersionNo DESC LIMIT 1', (set_id,)
    ).fetchone()


def ensure_quiz_version(conn, set_id: int, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """낼 때의 문항을 버전으로 남긴다. 문항이 그대로면 최근 버전을 다시 쓴다.

    응답은 이 버전을 가리키므로, 나중에 문제를 고치거나 지워도 지난 결과는 그대로 남는다.
    """
    questions = _snapshot_questions(conn, set_id)
    if not questions:
        raise HTTPException(status_code=400, detail='문항이 없는 문제지는 낼 수 없습니다.')
    digest = _version_hash(questions)
    latest = _latest_version(conn, set_id)
    if latest is not None and latest['ContentHash'] == digest:
        return _version_row(latest)
    number = (latest['VersionNo'] + 1) if latest is not None else 1
    cursor = conn.execute(
        '''INSERT INTO QuizVersions (SetId, VersionNo, QuestionsJson, QuestionCount, MaxScore,
               ContentHash, CreatedBy, CreatedAt)
           VALUES (?,?,?,?,?,?,?,?)''',
        (set_id, number, json.dumps(questions, ensure_ascii=False), len(questions),
         max_score_of(questions), digest, current_user.get('username', ''), _iso()),
    )
    row = conn.execute('SELECT * FROM QuizVersions WHERE id = ?', (cursor.lastrowid,)).fetchone()
    write_audit_log('QuizVersions', row['id'], 'INSERT', None,
                    {'SetId': set_id, 'VersionNo': number, 'QuestionCount': len(questions)},
                    None, current_user.get('username', ''), current_user.get('role', ''), connection=conn)
    return _version_row(row)


def _version_questions(conn, version_id) -> List[Dict[str, Any]]:
    if not version_id:
        return []
    row = conn.execute('SELECT QuestionsJson FROM QuizVersions WHERE id = ?', (version_id,)).fetchone()
    if not row:
        return []
    return _loads(row['QuestionsJson'], [])


def _deployment_questions(conn, deployment):
    """배포가 낸 시점의 문항을 돌려준다. 버전이 없는 옛 배포는 지금 문항을 쓴다."""
    version_id = _deployment_version_id(deployment)
    questions = _version_questions(conn, version_id)
    if questions:
        return version_id, questions
    return 0, _snapshot_questions(conn, deployment['SetId'])


def _deployment_question_data(conn, deployment) -> List[Dict[str, Any]]:
    """학생 화면과 채점에 쓸 문항.

    낸 뒤에 문제를 줄이거나 늘려도 링크는 **낸 때의 문항**을 그대로 쓰고, 점수 만점도
    그 문항으로 센다. 테스트 풀기는 선생님이 고친 내용을 바로 보아야 하므로 지금 문항을 쓴다.
    """
    if _deployment_mode(deployment) == 'preview':
        return _snapshot_questions(conn, deployment['SetId'])
    _, questions = _deployment_questions(conn, deployment)
    return questions


def _normalize_exam_date(value: Any) -> str:
    """시험 일자를 YYYY-MM-DD로 다듬는다. 비었거나 오늘 이후면 빈 값."""
    text = _clean_text(value, 10)
    if not text:
        return ''
    try:
        day = date.fromisoformat(text)
    except ValueError:
        return ''
    if day > date.today():
        return ''
    return day.isoformat()


def _can_use_deployment(conn, user: Dict[str, Any], deployment) -> bool:
    """이 배포(수업·테스트·익명 응시)를 보고 닫을 수 있는지."""
    if user.get('role') in STAFF_ROLES:
        return True
    class_row = _class_row(conn, deployment['ClassId'])
    if class_row:
        return _can_use_class(user, class_row)
    if _deployment_mode(deployment) == 'open':
        # 익명 응시 링크는 staff 만 관리한다.
        return False
    return (deployment['TeacherUsername'] or '') == user.get('username')


def _deployment_status(row, now: Optional[datetime] = None) -> str:
    if row['Status'] == 'closed':
        return 'closed'
    closes = _parse_iso(row['ClosesAt'])
    if closes and (now or _now()) >= closes:
        return 'expired'
    return 'active'


def _class_students(conn, class_id: int):
    return conn.execute(
        '''SELECT s.rowid AS RowId, s.Id AS Id, s.Name AS Name, s.IsClassEnded AS IsClassEnded,
                  s.IsPaused AS IsPaused
           FROM ClassStudents cs
           JOIN Students s ON s.rowid = cs.StudentId OR s.Id = cs.StudentId
           WHERE cs.ClassId = ?
           GROUP BY s.rowid
           ORDER BY s.Name''',
        (class_id,),
    ).fetchall()


def _class_row(conn, class_id: int):
    return conn.execute('SELECT * FROM Classes WHERE Id = ?', (class_id,)).fetchone()


def _today_code() -> str:
    return DAY_CODES[date.today().weekday()]


def _can_use_class(user: Dict[str, Any], class_row) -> bool:
    if user.get('role') in ('admin', 'subadmin', 'manager'):
        return True
    return (class_row['TeacherUsername'] or '') == user.get('username')


# ---------------------------------------------------------------- 요청 모델

class SetCreate(BaseModel):
    book_id: Optional[int] = None
    book_title: str = Field('', max_length=300)
    title: str = Field(..., min_length=1, max_length=200)
    level_label: str = Field('', max_length=30)
    note: str = Field('', max_length=1000)
    time_limit_minutes: int = 5
    source_file_id: str = Field('', max_length=200)
    source_file_name: str = Field('', max_length=300)
    source_url: str = Field('', max_length=1000)


class SetUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    level_label: Optional[str] = Field(None, max_length=30)
    book_title: Optional[str] = Field(None, max_length=300)
    book_id: Optional[int] = None
    clear_book: bool = False
    note: Optional[str] = Field(None, max_length=1000)
    time_limit_minutes: Optional[int] = None
    source_file_id: Optional[str] = Field(None, max_length=200)
    source_file_name: Optional[str] = Field(None, max_length=300)
    source_url: Optional[str] = Field(None, max_length=1000)


class QuestionPayload(BaseModel):
    type: str
    prompt: str = Field('', max_length=2000)
    options: Optional[List[str]] = None
    answer: Optional[List[str]] = None
    points: int = 1
    sample_answer: str = Field('', max_length=2000)
    explanation: str = Field('', max_length=2000)


class MoveRequest(BaseModel):
    direction: str = 'up'


class DeployRequest(BaseModel):
    class_id: int = 0
    minutes: int = DEFAULT_MINUTES
    student_ids: List[int] = Field(default_factory=list)
    # 낼 때 고른 설문·배너. None·0 이면 붙이지 않는다.
    survey_id: Optional[int] = None
    banner_id: Optional[int] = None


class PublicSubmit(BaseModel):
    student_id: Optional[int] = None
    student_name: str = Field('', max_length=60)
    anonymous: bool = False
    exam_date: str = Field('', max_length=10)
    duration_sec: int = 0
    timed_out: bool = False
    answers: Dict[str, Any] = Field(default_factory=dict)


class PublicStart(BaseModel):
    student_id: Optional[int] = None
    student_name: str = Field('', max_length=60)
    anonymous: bool = False
    exam_date: str = Field('', max_length=10)


class PublicSurvey(BaseModel):
    """설문 제출. 응시자 확인은 문제 제출과 같은 규칙을 쓴다."""
    student_id: Optional[int] = None
    student_name: str = Field('', max_length=60)
    anonymous: bool = False
    exam_date: str = Field('', max_length=10)
    duration_sec: int = 0
    answers: Dict[str, Any] = Field(default_factory=dict)


class AnonymousLinkRequest(BaseModel):
    student_row_id: Optional[int] = None
    attempt_ids: List[int] = Field(default_factory=list)
    confirmation: str = ''


# ---------------------------------------------------------------- 문제지 CRUD

@router.get('/quizzes')
def list_quizzes(
    q: str = '',
    level: str = '',
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    conn = get_db_connection()
    try:
        sql = '''SELECT s.*,
                   (SELECT MAX(d.CreatedAt) FROM QuizDeployments d WHERE d.SetId = s.id AND d.ClassId > 0) AS LastUsedAt,
                   (SELECT d.ClassName FROM QuizDeployments d WHERE d.SetId = s.id AND d.ClassId > 0
                     ORDER BY d.id DESC LIMIT 1) AS LastClassName
                 FROM QuizSets s'''
        clauses = []
        params: List[Any] = []
        if q.strip():
            clauses.append('(s.Title LIKE ? OR s.BookTitle LIKE ?)')
            params.extend(['%' + q.strip() + '%'] * 2)
        if level.strip():
            clauses.append('s.LevelLabel = ?')
            params.append(level.strip())
        if clauses:
            sql += ' WHERE ' + ' AND '.join(clauses)
        sql += ' ORDER BY s.UpdatedAt DESC, s.id DESC LIMIT 300'
        rows = conn.execute(sql, params).fetchall()
        items = []
        for row in rows:
            item = _set_row(conn, row)
            item['last_used_at'] = row['LastUsedAt'] or ''
            item['last_class_name'] = row['LastClassName'] or ''
            items.append(item)
        return {'items': items, 'total': len(items)}
    finally:
        conn.close()


@router.post('/quizzes')
def create_quiz(payload: SetCreate, current_user: Dict[str, Any] = Depends(get_current_staff)):
    now = _iso()
    conn = get_db_connection()
    try:
        book_row = _book_row(conn, payload.book_id)
        book_title = _clean_text(payload.book_title, 300)
        if book_row is not None:
            book_title = _clean_text(book_row['Title'], 300)
        cursor = conn.execute(
            '''INSERT INTO QuizSets (BookId, BookTitle, Title, LevelLabel, SectionsJson, Note,
                                    TimeLimitMinutes, SourceFileId, SourceFileName, SourceUrl,
                                    CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
            (book_row['Id'] if book_row else None, book_title, _clean_text(payload.title, 200),
             _clean_text(payload.level_label, 30), '[]', _clean_text(payload.note, 1000),
             _normalize_time_limit(payload.time_limit_minutes),
             _clean_text(payload.source_file_id, 200), _clean_text(payload.source_file_name, 300),
             _clean_text(payload.source_url, 1000),
             current_user['username'], current_user['username'], now, now),
        )
        set_id = cursor.lastrowid
        row = _require_set(conn, set_id)
        write_audit_log('QuizSets', set_id, 'INSERT', None, _set_row(conn, row), None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        result = _set_row(conn, row)
        return result
    finally:
        conn.close()


@router.get('/quizzes/{set_id}')
def get_quiz(set_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = _require_set(conn, set_id)
        data = _set_row(conn, row)
        data['questions'] = [_question_row(item) for item in _question_rows(conn, set_id)]
        data['max_score'] = max_score_of(data['questions'])
        # 낼 때 고를 수 있는 설문 목록(문제지에는 설문을 붙이지 않는다).
        data['survey_options'] = quiz_survey.survey_options(conn)
        usages = conn.execute(
            '''SELECT d.*, (SELECT COUNT(*) FROM QuizAttempts a WHERE a.DeploymentId = d.id) AS Attempts
               FROM QuizDeployments d WHERE d.SetId = ? ORDER BY d.id DESC LIMIT 12''',
            (set_id,),
        ).fetchall()
        data['usages'] = [{
            'id': item['id'],
            'class_id': item['ClassId'],
            'class_name': item['ClassName'],
            'mode': _deployment_mode(item),
            'status': _deployment_status(item),
            'created_at': item['CreatedAt'],
            'closes_at': item['ClosesAt'],
            'attempts': item['Attempts'],
        } for item in usages]
        latest = _latest_version(conn, set_id)
        data['version_count'] = conn.execute(
            'SELECT COUNT(*) FROM QuizVersions WHERE SetId = ?', (set_id,)
        ).fetchone()[0]
        data['version_no'] = latest['VersionNo'] if latest is not None else 0
        data['has_unversioned_changes'] = bool(
            latest is not None and latest['ContentHash'] != _version_hash(data['questions'])
        )
        return data
    finally:
        conn.close()


@router.get('/quizzes/{set_id}/deployments')
def list_deployments(set_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    """문제지를 배포한 이력을 최근 순으로 돌려준다.

    결과 화면이 지난 배포를 골라 볼 수 있도록 배포 하나하나를 응답 건수와 함께 준다.
    관리 선생님 이상은 다른 선생님이 낸 결과까지 모두 보고, 누가 낸 것인지도 안다.
    """
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        rows = conn.execute(
            '''SELECT d.*, (SELECT COUNT(*) FROM QuizAttempts a WHERE a.DeploymentId = d.id) AS Attempts,
                      COALESCE((SELECT COUNT(*) FROM QuizSurveyResponses r
                                 WHERE r.DeploymentId = d.id), 0) AS SurveyResponses,
                      COALESCE(u.name, '') AS TeacherName, COALESCE(v.VersionNo, 0) AS VersionNo,
                      COALESCE(v.QuestionCount, 0) AS QuestionCount
               FROM QuizDeployments d
               LEFT JOIN _app_users u ON u.username = d.TeacherUsername
               LEFT JOIN QuizVersions v ON v.id = d.VersionId
               WHERE d.SetId = ? ORDER BY d.id DESC LIMIT 200''',
            (set_id,),
        ).fetchall()
        items = []
        for item in rows:
            if not _can_use_deployment(conn, current_user, item):
                continue
            items.append({
                'id': item['id'],
                'set_id': item['SetId'],
                'class_id': item['ClassId'],
                'class_name': item['ClassName'],
                'mode': _deployment_mode(item),
                'version_no': item['VersionNo'] or 0,
                'question_count': item['QuestionCount'] or 0,
                'teacher_username': item['TeacherUsername'] or '',
                'teacher_name': item['TeacherName'] or '',
                'status': _deployment_status(item),
                'created_at': item['CreatedAt'],
                'closes_at': item['ClosesAt'],
                'attempts': item['Attempts'],
                'survey_responses': item['SurveyResponses'],
                'has_survey': bool(_row_value(item, 'SurveyVersionId', 0)),
            })
        return {'set_id': set_id, 'items': items}
    finally:
        conn.close()


@router.put('/quizzes/{set_id}')
def update_quiz(set_id: int, payload: SetUpdate, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = _require_set(conn, set_id)
        before = _set_row(conn, row)
        book_row = None
        if payload.book_id is not None:
            book_row = _book_row(conn, payload.book_id)
            if book_row is None:
                raise HTTPException(status_code=404, detail='도서를 찾을 수 없습니다.')
        fields, params = [], []
        if payload.title is not None:
            fields.append('Title = ?')
            params.append(_clean_text(payload.title, 200))
        if payload.level_label is not None:
            fields.append('LevelLabel = ?')
            params.append(_clean_text(payload.level_label, 30))
        if payload.clear_book:
            fields.append('BookId = NULL')
            book_row = None
        elif book_row is not None:
            fields.append('BookId = ?')
            params.append(book_row['Id'])
        if payload.book_title is not None:
            fields.append('BookTitle = ?')
            params.append(_clean_text(payload.book_title, 300))
        elif book_row is not None:
            fields.append('BookTitle = ?')
            params.append(_clean_text(book_row['Title'], 300))
        if payload.source_file_id is not None:
            fields.append('SourceFileId = ?')
            params.append(_clean_text(payload.source_file_id, 200))
        if payload.source_file_name is not None:
            fields.append('SourceFileName = ?')
            params.append(_clean_text(payload.source_file_name, 300))
        if payload.source_url is not None:
            fields.append('SourceUrl = ?')
            params.append(_clean_text(payload.source_url, 1000))
        if payload.time_limit_minutes is not None:
            fields.append('TimeLimitMinutes = ?')
            params.append(_normalize_time_limit(payload.time_limit_minutes))
        if payload.note is not None:
            fields.append('Note = ?')
            params.append(_clean_text(payload.note, 1000))
        if not fields:
            return before
        fields.append('UpdatedBy = ?')
        params.append(current_user['username'])
        fields.append('UpdatedAt = ?')
        params.append(_iso())
        params.append(set_id)
        conn.execute('UPDATE QuizSets SET ' + ', '.join(fields) + ' WHERE id = ?', params)
        after_row = _require_set(conn, set_id)
        after = _set_row(conn, after_row)
        changed = [key for key in after if before.get(key) != after.get(key)]
        write_audit_log('QuizSets', set_id, 'UPDATE', before, after, changed,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return after
    finally:
        conn.close()


@router.delete('/quizzes/{set_id}')
def delete_quiz(set_id: int, force: bool = False,
                current_user: Dict[str, Any] = Depends(get_current_staff)):
    """문제지를 지운다. 수업에 배포한 적이 있으면 force=true 로 배포·응답까지 함께 지운다."""
    conn = get_db_connection()
    try:
        row = _require_set(conn, set_id)
        deployments = conn.execute(
            'SELECT id FROM QuizDeployments WHERE SetId = ?', (set_id,)
        ).fetchall()
        attempts = conn.execute(
            'SELECT COUNT(*) FROM QuizAttempts WHERE DeploymentId IN '
            '(SELECT id FROM QuizDeployments WHERE SetId = ?)', (set_id,)
        ).fetchone()[0]
        # 문제지를 지우면 그 링크로 받은 설문 응답도 함께 지운다.
        survey_responses = conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyResponses WHERE DeploymentId IN '
            '(SELECT id FROM QuizDeployments WHERE SetId = ?)', (set_id,)
        ).fetchone()[0]
        if deployments and not force:
            parts = ['수업에 낸 적이 %d번' % len(deployments), '학생 응답이 %d건' % attempts]
            if survey_responses:
                parts.append('설문 응답이 %d건' % survey_responses)
            raise HTTPException(
                status_code=409,
                detail=', '.join(parts) + ' 있습니다. 함께 지우려면 한 번 더 확인해 주세요.'
            )
        before = _set_row(conn, row)
        conn.execute(
            'DELETE FROM QuizAttempts WHERE DeploymentId IN '
            '(SELECT id FROM QuizDeployments WHERE SetId = ?)', (set_id,))
        conn.execute(
            'DELETE FROM QuizSurveyResponses WHERE DeploymentId IN '
            '(SELECT id FROM QuizDeployments WHERE SetId = ?)', (set_id,))
        conn.execute(
            'DELETE FROM QuizDeploymentStudents WHERE DeploymentId IN '
            '(SELECT id FROM QuizDeployments WHERE SetId = ?)', (set_id,))
        for deployment in deployments:
            conn.execute('DELETE FROM QuizDeployments WHERE id = ?', (deployment['id'],))
            write_audit_log('QuizDeployments', deployment['id'], 'DELETE',
                            {'SetId': set_id, 'removed_attempts': attempts}, None, None,
                            current_user['username'], current_user.get('role', ''), connection=conn)
        conn.execute('DELETE FROM QuizQuestions WHERE SetId = ?', (set_id,))
        conn.execute('DELETE FROM QuizVersions WHERE SetId = ?', (set_id,))
        conn.execute('DELETE FROM QuizSets WHERE id = ?', (set_id,))
        write_audit_log('QuizSets', set_id, 'DELETE', before, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return {'ok': True, 'deployments_removed': len(deployments), 'attempts_removed': attempts,
                'survey_responses_removed': survey_responses}
    finally:
        conn.close()


@router.post('/quizzes/{set_id}/duplicate')
def duplicate_quiz(set_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        source = _require_set(conn, set_id)
        now = _iso()
        cursor = conn.execute(
            '''INSERT INTO QuizSets (BookId, BookTitle, Title, LevelLabel, SectionsJson, Note,
                                    SourceFileId, SourceFileName, SourceUrl,
                                    CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
            (source['BookId'], source['BookTitle'], _clean_text(source['Title'] + ' (복제)', 200),
             source['LevelLabel'], '[]', source['Note'], source['SourceFileId'],
             source['SourceFileName'], source['SourceUrl'],
             current_user['username'], current_user['username'], now, now),
        )
        new_id = cursor.lastrowid
        for item in _question_rows(conn, set_id):
            conn.execute(
                '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                       AnswerJson, Points, SampleAnswer, Explanation, IsRequired)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
                (new_id, 0, item['OrderNo'], item['Type'], item['Prompt'],
                 item['OptionsJson'], item['AnswerJson'], item['Points'], item['SampleAnswer'],
                 item['Explanation'], item['IsRequired']),
            )
        row = _require_set(conn, new_id)
        write_audit_log('QuizSets', new_id, 'INSERT', None, _set_row(conn, row), None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return _set_row(conn, row)
    finally:
        conn.close()


# ---------------------------------------------------------------- 문항

def _validate_question(payload: QuestionPayload) -> Dict[str, Any]:
    if payload.type not in QUESTION_TYPES:
        raise HTTPException(status_code=400, detail='알 수 없는 문항 유형입니다.')
    options = [_clean_text(item, 200) for item in (payload.options or []) if _clean_text(item, 200)]
    answer = [_clean_text(item, 200) for item in (payload.answer or []) if _clean_text(item, 200)]
    points = 1  # 문항마다 1점. 배점은 받지 않는다.
    if payload.type == 'choice':
        if len(options) < 2:
            raise HTTPException(status_code=400, detail='객관식은 보기가 2개 이상 필요합니다.')
        if not answer:
            raise HTTPException(status_code=400, detail='객관식 정답을 골라 주세요.')
    elif payload.type == 'match':
        if len(options) < 2 or len(answer) != len(options):
            raise HTTPException(status_code=400, detail='짝 연결은 왼쪽·오른쪽 짝이 2개 이상 필요합니다.')
    elif payload.type == 'blank':
        if len(options) < 1 or len(answer) < 1:
            raise HTTPException(status_code=400, detail='빈칸 채우기는 보기 낱말과 정답이 필요합니다.')
        slots = _clean_text(payload.prompt, 2000).count('___')
        if slots < 1:
            raise HTTPException(status_code=400,
                                detail='빈칸 채우기는 문제에 ___ 로 빈칸 위치를 표시해 주세요.')
        if slots != len(answer):
            raise HTTPException(status_code=400,
                                detail='빈칸은 %d개인데 정답이 %d개입니다.' % (slots, len(answer)))
    elif payload.type == 'order':
        if len(options) < 2:
            raise HTTPException(status_code=400, detail='순서 배열은 항목이 2개 이상 필요합니다.')
    if not _clean_text(payload.prompt, 2000):
        raise HTTPException(status_code=400, detail='문제를 입력해 주세요.')
    return {
        'type': payload.type,
        'prompt': _clean_text(payload.prompt, 2000),
        'options': options,
        'answer': answer,
        'points': points,
        'sample_answer': _clean_text(payload.sample_answer, 2000),
        'explanation': _clean_text(payload.explanation, 2000),
    }


@router.post('/quizzes/{set_id}/questions')
def add_question(set_id: int, payload: QuestionPayload,
                 current_user: Dict[str, Any] = Depends(get_current_staff)):
    data = _validate_question(payload)
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        total = conn.execute('SELECT COUNT(*) FROM QuizQuestions WHERE SetId = ?', (set_id,)).fetchone()[0]
        if total >= MAX_QUESTIONS:
            raise HTTPException(status_code=400, detail='문항은 %d개까지 만들 수 있습니다.' % MAX_QUESTIONS)
        order_no = conn.execute(
            'SELECT COALESCE(MAX(OrderNo), 0) + 1 FROM QuizQuestions WHERE SetId = ?',
            (set_id,),
        ).fetchone()[0]
        cursor = conn.execute(
            '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                   AnswerJson, Points, SampleAnswer, Explanation, IsRequired)
               VALUES (?,?,?,?,?,?,?,?,?,?,1)''',
            (set_id, 0, order_no, data['type'], data['prompt'],
             json.dumps(data['options'], ensure_ascii=False), json.dumps(data['answer'], ensure_ascii=False),
             data['points'], data['sample_answer'], data['explanation']),
        )
        conn.execute('UPDATE QuizSets SET UpdatedAt = ?, UpdatedBy = ? WHERE id = ?',
                     (_iso(), current_user['username'], set_id))
        row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ?', (cursor.lastrowid,)).fetchone()
        write_audit_log('QuizQuestions', row['id'], 'INSERT', None, _question_row(row), None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return _question_row(row)
    finally:
        conn.close()


@router.put('/quizzes/{set_id}/questions/{question_id}')
def update_question(set_id: int, question_id: int, payload: QuestionPayload,
                    current_user: Dict[str, Any] = Depends(get_current_staff)):
    data = _validate_question(payload)
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ? AND SetId = ?', (question_id, set_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='문항을 찾을 수 없습니다.')
        before = _question_row(row)
        conn.execute(
            '''UPDATE QuizQuestions SET SectionIndex = ?, Type = ?, Prompt = ?, OptionsJson = ?,
                   AnswerJson = ?, Points = ?, SampleAnswer = ?, Explanation = ?
               WHERE id = ?''',
            (0, data['type'], data['prompt'],
             json.dumps(data['options'], ensure_ascii=False), json.dumps(data['answer'], ensure_ascii=False),
             data['points'], data['sample_answer'], data['explanation'], question_id),
        )
        conn.execute('UPDATE QuizSets SET UpdatedAt = ?, UpdatedBy = ? WHERE id = ?',
                     (_iso(), current_user['username'], set_id))
        after_row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ?', (question_id,)).fetchone()
        after = _question_row(after_row)
        changed = [key for key in after if before.get(key) != after.get(key)]
        write_audit_log('QuizQuestions', question_id, 'UPDATE', before, after, changed,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return after
    finally:
        conn.close()


@router.delete('/quizzes/{set_id}/questions/{question_id}')
def delete_question(set_id: int, question_id: int,
                    current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ? AND SetId = ?', (question_id, set_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='문항을 찾을 수 없습니다.')
        before = _question_row(row)
        conn.execute('DELETE FROM QuizQuestions WHERE id = ?', (question_id,))
        _renumber_questions(conn, set_id)
        conn.execute('UPDATE QuizSets SET UpdatedAt = ?, UpdatedBy = ? WHERE id = ?',
                     (_iso(), current_user['username'], set_id))
        write_audit_log('QuizQuestions', question_id, 'DELETE', before, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return {'ok': True}
    finally:
        conn.close()


@router.post('/quizzes/{set_id}/questions/{question_id}/move')
def move_question(set_id: int, question_id: int, payload: MoveRequest,
                  current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ? AND SetId = ?', (question_id, set_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='문항을 찾을 수 없습니다.')
        siblings = conn.execute(
            'SELECT id, OrderNo FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo, id',
            (set_id,),
        ).fetchall()
        ids = [item['id'] for item in siblings]
        index = ids.index(question_id)
        target = index - 1 if payload.direction == 'up' else index + 1
        if 0 <= target < len(ids):
            ids[index], ids[target] = ids[target], ids[index]
            for position, item_id in enumerate(ids, start=1):
                conn.execute('UPDATE QuizQuestions SET OrderNo = ? WHERE id = ?', (position, item_id))
            _renumber_questions(conn, set_id)
            conn.execute('UPDATE QuizSets SET UpdatedAt = ? WHERE id = ?', (_iso(), set_id))
            conn.commit()
        return {'ok': True}
    finally:
        conn.close()


# ---------------------------------------------------------------- 수업·배포

@router.get('/quizzes/{set_id}/classes')
def list_classes_for_deploy(set_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        rows = conn.execute('SELECT * FROM Classes ORDER BY Id').fetchall()
        today = _today_code()
        items = []
        for row in rows:
            if not _can_use_class(current_user, row):
                continue
            students = _class_students(conn, row['Id'])
            used = conn.execute(
                'SELECT COUNT(*) FROM QuizDeployments WHERE SetId = ? AND ClassId = ?', (set_id, row['Id'])
            ).fetchone()[0]
            last = conn.execute(
                'SELECT CreatedAt FROM QuizDeployments WHERE SetId = ? AND ClassId = ? ORDER BY id DESC LIMIT 1',
                (set_id, row['Id']),
            ).fetchone()
            items.append({
                'id': row['Id'],
                'name': row['ClassName'],
                'teacher': row['TeacherUsername'],
                'day_of_week': row['DayOfWeek'],
                'day_name': DAY_NAMES[DAY_CODES.index(row['DayOfWeek'])] if row['DayOfWeek'] in DAY_CODES else '',
                'start_time': row['StartTime'],
                'student_count': len(students),
                'is_today': row['DayOfWeek'] == today,
                'use_count': used,
                'last_used_at': last['CreatedAt'] if last else '',
            })
        items.sort(key=lambda item: (0 if item['is_today'] else 1, item['start_time'], item['name']))
        return {'items': items, 'today': DAY_NAMES[DAY_CODES.index(today)]}
    finally:
        conn.close()


@router.get('/quizzes/{set_id}/students')
def list_students_for_deploy(
    set_id: int,
    q: str = '',
    class_id: int = 0,
    include_ended: bool = False,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """문제지를 낼 학생을 고를 수 있게 학생 목록을 준다.

    반은 학생을 고르는 한 가지 방법이므로 각 학생의 반 이름을 함께 준다.
    일반 선생님은 본인 수업 학생만 볼 수 있다.
    """
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        clauses = []
        params: List[Any] = []
        if not include_ended:
            clauses.append('COALESCE(s.IsClassEnded, 0) = 0')
        if q.strip():
            clauses.append('(s.Name LIKE ? OR s.Grade LIKE ?)')
            params.extend(['%' + q.strip() + '%'] * 2)
        if class_id:
            clauses.append(
                'EXISTS (SELECT 1 FROM ClassStudents cs WHERE cs.ClassId = ? '
                'AND (cs.StudentId = s.rowid OR cs.StudentId = s.Id))'
            )
            params.append(_as_int(class_id))
        if current_user.get('role') not in STAFF_ROLES:
            clauses.append(
                '''EXISTS (SELECT 1 FROM ClassStudents cs2
                          JOIN Classes c2 ON c2.Id = cs2.ClassId
                          WHERE c2.TeacherUsername = ?
                            AND (cs2.StudentId = s.rowid OR cs2.StudentId = s.Id))'''
            )
            params.append(current_user.get('username'))
        where = (' WHERE ' + ' AND '.join(clauses)) if clauses else ''
        rows = conn.execute(
            'SELECT s.rowid AS RowId, s.Id AS Id, s.Name AS Name, s.Grade AS Grade, '
            'COALESCE(s.IsClassEnded, 0) AS IsClassEnded, COALESCE(s.IsPaused, 0) AS IsPaused '
            'FROM Students s' + where + ' ORDER BY s.Name, s.rowid LIMIT 300',
            params,
        ).fetchall()
        # 반 연결은 한 번에 읽어 학생별로 나눠 준다(학생 번호가 rowid·Id 둘 다 쓰인다).
        links: Dict[int, List[Dict[str, Any]]] = {}
        for link in conn.execute(
            'SELECT cs.StudentId AS StudentId, c.Id AS Id, c.ClassName AS Name '
            'FROM ClassStudents cs JOIN Classes c ON c.Id = cs.ClassId '
            'ORDER BY c.ClassName'
        ).fetchall():
            links.setdefault(link['StudentId'], []).append(
                {'id': link['Id'], 'name': link['Name'] or ''})
        items = []
        for row in rows:
            classes = links.get(row['RowId']) or links.get(row['Id']) or []
            items.append({
                'row_id': row['RowId'],
                'id': row['Id'],
                'name': row['Name'] or '',
                'grade': row['Grade'] or '',
                'class_names': [item['name'] for item in classes if item['name']],
                'class_ids': [item['id'] for item in classes],
                'is_class_ended': bool(row['IsClassEnded']),
                'is_paused': bool(row['IsPaused']),
            })
        return {'set_id': set_id, 'items': items, 'total': len(items)}
    finally:
        conn.close()


@router.post('/quizzes/{set_id}/deploy')
def deploy_quiz(set_id: int, payload: DeployRequest, request: Request,
                current_user: Dict[str, Any] = Depends(get_current_user)):
    """고른 학생들에게 문제지를 낸다. 반은 학생을 고르는 한 가지 방법일 뿐이다.

    student_ids 로 학생을 직접 고르고, 예전처럼 class_id 만 보내면 그 수업 학생 전부에게 낸다.
    """
    conn = get_db_connection()
    try:
        set_row = _require_set(conn, set_id)
        questions = _question_rows(conn, set_id)
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지는 낼 수 없습니다.')
        minutes = _normalize_open_minutes(payload.minutes)
        class_row = _class_row(conn, payload.class_id) if payload.class_id else None
        if payload.class_id and not class_row:
            raise HTTPException(status_code=404, detail='수업을 찾을 수 없습니다.')

        roster = []
        if payload.student_ids:
            roster = _resolve_deploy_students(conn, payload.student_ids)
            if class_row and not _can_use_class(current_user, class_row):
                raise HTTPException(status_code=403, detail='이 수업에는 문제지를 낼 수 없습니다.')
            if not _can_use_students(conn, current_user, roster):
                raise HTTPException(status_code=403,
                                    detail='본인 수업 학생에게만 문제지를 낼 수 있습니다.')
            mode = 'students'
            class_id = payload.class_id or 0
            deploy_name = _roster_label(roster)
            deploy_teacher = current_user['username']
        elif class_row is not None:
            if not _can_use_class(current_user, class_row):
                raise HTTPException(status_code=403, detail='이 수업에는 문제지를 낼 수 없습니다.')
            roster = _class_students(conn, payload.class_id)
            if not roster:
                raise HTTPException(status_code=400, detail='학생이 없는 수업에는 낼 수 없습니다.')
            mode = 'class'
            class_id = payload.class_id
            deploy_name = class_row['ClassName']
            deploy_teacher = class_row['TeacherUsername'] or ''
        else:
            raise HTTPException(status_code=400, detail='문제지를 낼 학생을 골라 주세요.')

        version = ensure_quiz_version(conn, set_id, current_user)
        # 낼 때의 설문 문항도 굳혀 둔다. 이 배포에만 적용되고, 나중에 설문을 고쳐도 그대로다.
        survey_version_id = quiz_survey.deployment_survey_version(
            conn, payload.survey_id, current_user)
        # 배너도 낼 때 고른다. 고른 배너는 이 링크에만 붙는다.
        banner_id = quiz_banner.deployment_banner_id(conn, payload.banner_id, current_user)
        time_limit = _time_limit_minutes(set_row)
        opened = _now()
        token = secrets.token_urlsafe(12)
        cursor = conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt, Mode, VersionId, TimeLimitMinutes,
                   SurveyVersionId, BannerId)
               VALUES (?,?,?,?,?,'active',?,?,?,?,?,?,?,?,?)''',
            (set_id, class_id, deploy_name, deploy_teacher,
             token, _iso(opened), _iso(opened + timedelta(minutes=minutes)),
             current_user['username'], _iso(opened), mode, version['id'], time_limit,
             survey_version_id, banner_id),
        )
        deployment_id = cursor.lastrowid
        # 고른 학생을 그대로 명단으로 남긴다. 나중에 반 배정이 바뀌어도 이 링크의 명단은 그대로다.
        for student in roster:
            conn.execute(
                '''INSERT OR IGNORE INTO QuizDeploymentStudents
                       (DeploymentId, StudentRowId, StudentName, AddedAt)
                   VALUES (?,?,?,?)''',
                (deployment_id, student['RowId'], student['Name'] or '', _iso(opened)),
            )
        write_audit_log('QuizDeployments', deployment_id, 'INSERT', None,
                        {'SetId': set_id, 'mode': mode, 'minutes': minutes,
                         'students': [student['RowId'] for student in roster],
                         'VersionNo': version['version_no'],
                         'SurveyVersionId': survey_version_id, 'BannerId': banner_id},
                        None, current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        base = str(request.base_url).rstrip('/')
        return {
            'id': deployment_id,
            'set_id': set_id,
            'class_id': class_id,
            'class_name': deploy_name,
            'mode': mode,
            'token': token,
            'url': base + '/q/' + token,
            'closes_at': _iso(opened + timedelta(minutes=minutes)),
            'minutes': minutes,
            'student_count': len(roster),
            'student_ids': [student['RowId'] for student in roster],
            'time_limit_minutes': time_limit,
            'version_no': version['version_no'],
            'question_count': version['question_count'],
            'survey': quiz_survey.survey_of_version(conn, survey_version_id),
        }
    finally:
        conn.close()


@router.post('/quizzes/{set_id}/preview')
def start_preview(set_id: int, request: Request, minutes: int = 120,
                  survey_id: Optional[int] = None, banner_id: Optional[int] = None,
                  current_user: Dict[str, Any] = Depends(get_current_staff)):
    """반에 내지 않고 선생님이 직접 풀어 보는 링크를 만든다. 응답은 기록하지 않는다."""
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        questions = _question_rows(conn, set_id)
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지는 풀어 볼 수 없습니다.')
        minutes = _normalize_open_minutes(minutes, default=120)
        set_row = _require_set(conn, set_id)
        version = ensure_quiz_version(conn, set_id, current_user)
        survey_version_id = quiz_survey.deployment_survey_version(
            conn, survey_id, current_user)
        banner_id = quiz_banner.deployment_banner_id(conn, banner_id, current_user)
        opened = _now()
        token = secrets.token_urlsafe(12)
        cursor = conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt, Mode, VersionId, TimeLimitMinutes,
                   SurveyVersionId, BannerId)
               VALUES (?,0,'테스트 풀기',?,?,'active',?,?,?,?,'preview',?,0,?,?)''',
            (set_id, current_user['username'], token, _iso(opened),
             _iso(opened + timedelta(minutes=minutes)), current_user['username'], _iso(opened),
             version['id'], survey_version_id, banner_id),
        )
        write_audit_log('QuizDeployments', cursor.lastrowid, 'INSERT', None,
                        {'SetId': set_id, 'preview': True, 'minutes': minutes,
                         'VersionNo': version['version_no'],
                         'SurveyVersionId': survey_version_id, 'BannerId': banner_id}, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        base = str(request.base_url).rstrip('/')
        return {
            'deployment_id': cursor.lastrowid,
            'token': token,
            'url': base + '/q/' + token,
            'closes_at': _iso(opened + timedelta(minutes=minutes)),
            'question_count': len(questions),
            'version_no': version['version_no'],
            'preview': True,
            'survey': quiz_survey.survey_of_version(conn, survey_version_id),
        }
    finally:
        conn.close()


@router.post('/quizzes/{set_id}/open')
def deploy_open_quiz(set_id: int, payload: DeployRequest, request: Request,
                     current_user: Dict[str, Any] = Depends(get_current_staff)):
    """수업에 내지 않고 이름·시험 일자만 적고 풀 수 있는 링크를 만든다.

    명단이 없는 사람(새 학생·체험 응시)의 결과를 남겨 두었다가, 나중에 학생으로 등록하면서
    익명 시험 기록 화면이나 등록 화면에서 골라 연결한다.
    """
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        questions = _question_rows(conn, set_id)
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지는 낼 수 없습니다.')
        minutes = _normalize_open_minutes(payload.minutes)
        set_row = _require_set(conn, set_id)
        version = ensure_quiz_version(conn, set_id, current_user)
        survey_version_id = quiz_survey.deployment_survey_version(
            conn, payload.survey_id, current_user)
        banner_id = quiz_banner.deployment_banner_id(conn, payload.banner_id, current_user)
        opened = _now()
        token = secrets.token_urlsafe(12)
        cursor = conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt, Mode, VersionId, TimeLimitMinutes,
                   SurveyVersionId, BannerId)
               VALUES (?,0,'익명 응시',?,?,'active',?,?,?,?,'open',?,?,?,?)''',
            (set_id, current_user['username'], token, _iso(opened),
             _iso(opened + timedelta(minutes=minutes)), current_user['username'], _iso(opened),
             version['id'], _time_limit_minutes(set_row), survey_version_id, banner_id),
        )
        deployment_id = cursor.lastrowid
        write_audit_log('QuizDeployments', deployment_id, 'INSERT', None,
                        {'SetId': set_id, 'open': True, 'minutes': minutes,
                         'VersionNo': version['version_no'],
                         'SurveyVersionId': survey_version_id, 'BannerId': banner_id}, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        base = str(request.base_url).rstrip('/')
        return {
            'id': deployment_id,
            'deployment_id': deployment_id,
            'set_id': set_id,
            'class_id': 0,
            'class_name': '익명 응시',
            'mode': 'open',
            'token': token,
            'url': base + '/q/' + token,
            'closes_at': _iso(opened + timedelta(minutes=minutes)),
            'minutes': minutes,
            'question_count': version['question_count'],
            'version_no': version['version_no'],
            'survey': quiz_survey.survey_of_version(conn, survey_version_id),
        }
    finally:
        conn.close()


@router.get('/quiz-deployments/{deployment_id}')
def deployment_status(deployment_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        if not _can_use_deployment(conn, current_user, row):
            raise HTTPException(status_code=403, detail='이 배포를 볼 수 없습니다.')
        students = _deployment_students(conn, row)
        attempts = conn.execute(
            'SELECT * FROM QuizAttempts WHERE DeploymentId = ? ORDER BY id', (deployment_id,)
        ).fetchall()
        roster = _roster_rows(students, attempts)
        closes = _parse_iso(row['ClosesAt'])
        remaining = int((closes - _now()).total_seconds()) if closes else 0
        # 교실 화면이 '설문 몇 명 냈는지'를 함께 보여 준다.
        survey = quiz_survey.deployment_survey(conn, row)
        survey_status = None
        if survey:
            survey_status = {
                'id': survey['id'],
                'title': survey['title'],
                'question_count': survey['question_count'],
                'response_count': conn.execute(
                    'SELECT COUNT(*) FROM QuizSurveyResponses WHERE DeploymentId = ?',
                    (deployment_id,)).fetchone()[0],
            }
        return {
            'id': row['id'],
            'set_id': row['SetId'],
            'class_id': row['ClassId'],
            'class_name': row['ClassName'],
            'mode': _deployment_mode(row),
            'version_id': _deployment_version_id(row),
            'status': _deployment_status(row),
            'closes_at': row['ClosesAt'],
            'remaining_sec': max(0, remaining),
            'submitted': len(attempts),
            'student_count': len(students),
            'anonymous_count': sum(1 for item in roster if item['anonymous']),
            'total_count': len(roster),
            'roster': roster,
            'survey': survey_status,
        }
    finally:
        conn.close()


@router.post('/quiz-deployments/{deployment_id}/close')
def close_deployment(deployment_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        class_row = _class_row(conn, row['ClassId'])
        if not _can_use_deployment(conn, current_user, row):
            raise HTTPException(status_code=403, detail='이 배포를 닫을 수 없습니다.')
        if row['Status'] != 'closed':
            conn.execute("UPDATE QuizDeployments SET Status = 'closed', ClosedAt = ? WHERE id = ?",
                         (_iso(), deployment_id))
            write_audit_log('QuizDeployments', deployment_id, 'UPDATE', {'Status': row['Status']},
                            {'Status': 'closed'}, ['Status'],
                            current_user['username'], current_user.get('role', ''), connection=conn)
            conn.commit()
        return {'ok': True, 'status': 'closed'}
    finally:
        conn.close()


def _roster_rows(students, attempts):
    """수업 명단 순서대로, 명단에 없는 응답과 익명 응답을 뒤에 붙인다."""
    by_student = {}
    anonymous = []
    for item in attempts:
        if item['StudentRowId']:
            by_student.setdefault(item['StudentRowId'], item)
        else:
            anonymous.append(item)
    rows = []
    for student in students:
        attempt = by_student.pop(student['RowId'], None)
        rows.append(_attempt_row(student['Name'], student['RowId'], attempt))
    for attempt in by_student.values():
        rows.append(_attempt_row(attempt['StudentName'] or '이름 없음', attempt['StudentRowId'], attempt,
                                 in_roster=False))
    for attempt in anonymous:
        # 익명 응시는 이름과 시험 일자를 적고 들어오므로 적은 이름을 그대로 쓴다.
        rows.append(_attempt_row(_attempt_name(attempt), None, attempt, anonymous=True))
    return rows


def _attempt_name(attempt) -> str:
    return (_clean_text(attempt['StudentName'], 40) or '이름 없음')


def _attempt_row(name, student_id, attempt, in_roster=True, anonymous=False):
    return {
        'student_id': student_id,
        'attempt_id': attempt['id'] if attempt else None,
        'name': name,
        'anonymous': anonymous,
        'in_roster': in_roster,
        'submitted': bool(attempt),
        'submitted_at': attempt['SubmittedAt'] if attempt else '',
        'exam_date': (attempt['ExamDate'] if attempt else '') or '',
        'duration_sec': attempt['DurationSec'] if attempt else 0,
        'score': attempt['AutoScore'] if attempt else None,
        'max_score': attempt['MaxScore'] if attempt else None,
        'linked_student_row_id': (attempt['LinkedStudentRowId'] if attempt else None),
    }


@router.get('/quiz-deployments/{deployment_id}/results')
def deployment_results(deployment_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        if not _can_use_deployment(conn, current_user, row):
            raise HTTPException(status_code=403, detail='이 수업의 결과를 볼 수 없습니다.')
        set_row = _require_set(conn, row['SetId'])
        version_id, questions = _deployment_questions(conn, row)
        students = _deployment_students(conn, row)
        attempts = conn.execute('SELECT * FROM QuizAttempts WHERE DeploymentId = ? ORDER BY id',
                                (deployment_id,)).fetchall()
        max_score = max_score_of(questions)
        rows = _roster_rows(students, attempts)
        # CSV 답안표(행=문항, 열=학생)를 만들 수 있게 학생별 답안을 함께 준다.
        answer_map = {
            attempt['id']: (_loads(attempt['AnswersJson'], {}), _loads(attempt['DetailJson'], {}))
            for attempt in attempts
        }
        for item in rows:
            if not item['submitted']:
                item['max_score'] = max_score
                item['answers'] = {}
                item['detail'] = {}
            else:
                answers, detail = answer_map.get(item['attempt_id'], ({}, {}))
                item['answers'] = answers
                item['detail'] = detail
        per_question = []
        for question in questions:
            correct = 0
            answered = 0
            for attempt in attempts:
                detail = _loads(attempt['DetailJson'], {})
                item = detail.get(str(question['id']))
                if not item:
                    continue
                answered += 1
                if item.get('correct'):
                    correct += 1
            per_question.append({
                'id': question['id'], 'type': question['type'], 'type_label': question['type_label'],
                'prompt': question['prompt'], 'correct': correct, 'answered': answered,
                'total': len(attempts), 'points': question['points'],
                # CSV 답안표가 보기·정답을 글자로 풀어 쓸 수 있게 함께 준다.
                'options': question.get('options') or [], 'answer': question.get('answer') or [],
            })
        submitted = [item for item in rows if item['submitted']]
        durations = [item['duration_sec'] for item in submitted if item['duration_sec']]
        average = round(sum(item['score'] for item in submitted) / len(submitted), 1) if submitted else 0
        version_row = None
        if version_id:
            version_row = conn.execute('SELECT * FROM QuizVersions WHERE id = ?', (version_id,)).fetchone()
        latest = _latest_version(conn, row['SetId'])
        current_questions = _snapshot_questions(conn, row['SetId'])
        return {
            'id': row['id'],
            'set_id': row['SetId'],
            'set_title': set_row['Title'],
            'class_name': row['ClassName'],
            'mode': _deployment_mode(row),
            'status': _deployment_status(row),
            'created_at': row['CreatedAt'],
            'closes_at': row['ClosesAt'],
            'max_score': max_score,
            'average': average,
            'average_duration_sec': round(sum(durations) / len(durations)) if durations else 0,
            'submitted': len(submitted),
            'student_count': len(students),
            'anonymous_count': sum(1 for item in rows if item['anonymous']),
            # 결과는 낼 때의 문제 버전을 그대로 보여 준다.
            'version_id': version_id,
            'version_no': version_row['VersionNo'] if version_row else 0,
            'question_count': len(questions),
            'current_question_count': len(current_questions),
            'current_version_no': latest['VersionNo'] if latest is not None else 0,
            'questions_changed': bool(
                latest is not None and latest['ContentHash'] != _version_hash(current_questions)
            ),
            'students': rows,
            'questions': per_question,
            # 이 링크의 설문 결과(문항별 분포·응답자별 답). 설문이 없으면 None.
            'survey': quiz_survey.deployment_results(conn, row),
        }
    finally:
        conn.close()


@router.get('/quiz-deployments/{deployment_id}/attempts/{attempt_id}')
def attempt_detail(deployment_id: int, attempt_id: int,
                   current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        if not _can_use_deployment(conn, current_user, row):
            raise HTTPException(status_code=403, detail='이 응답을 볼 수 없습니다.')
        attempt = conn.execute(
            'SELECT * FROM QuizAttempts WHERE id = ? AND DeploymentId = ?',
            (attempt_id, deployment_id),
        ).fetchone()
        if not attempt:
            raise HTTPException(status_code=404, detail='제출한 응답이 없습니다.')
        if attempt['IsAnonymous']:
            student_name = _attempt_name(attempt)
        else:
            student_name = attempt['StudentName']
        version_id, version_questions = _deployment_questions(conn, row)
        current_ids = {item['id'] for item in _question_rows(conn, row['SetId'])}
        if not version_questions:
            questions = [_question_row(item) for item in _question_rows(conn, row['SetId'])]
        else:
            questions = version_questions
        answers = _loads(attempt['AnswersJson'], {})
        detail = _loads(attempt['DetailJson'], {})
        items = []
        for question in questions:
            key = str(question['id'])
            items.append({
                **question,
                'given': answers.get(key),
                'correct': (detail.get(key) or {}).get('correct'),
                # 낸 뒤에 지우거나 바꿔 지금 문제지에 없는 문항인지 알려 준다.
                'in_current_set': question['id'] in current_ids,
            })
        linked = None
        if attempt['LinkedStudentRowId']:
            linked_row = conn.execute(
                'SELECT rowid AS RowId, Name FROM "Students" WHERE rowid = ?',
                (attempt['LinkedStudentRowId'],),
            ).fetchone()
            linked = {'row_id': linked_row['RowId'], 'name': linked_row['Name']} if linked_row else None
        return {
            'deployment_id': deployment_id,
            'attempt_id': attempt['id'],
            'student_id': attempt['StudentRowId'],
            'student_name': student_name,
            'anonymous': bool(attempt['IsAnonymous']),
            'exam_date': attempt['ExamDate'] or '',
            'linked_student_row_id': attempt['LinkedStudentRowId'],
            'linked_student_name': linked['name'] if linked else '',
            'version_id': version_id,
            'version_no': conn.execute(
                'SELECT VersionNo FROM QuizVersions WHERE id = ?', (version_id,)
            ).fetchone()['VersionNo'] if version_id else 0,
            'questions': items,
            'submitted_at': attempt['SubmittedAt'],
            'duration_sec': attempt['DurationSec'],
            'score': attempt['AutoScore'],
            'max_score': attempt['MaxScore'],
            'questions': items,
        }
    finally:
        conn.close()


# ---------------------------------------------------------------- 문제 버전

@router.get('/quizzes/{set_id}/versions')
def list_quiz_versions(set_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    """낼 때마다 남긴 문제 버전을 최근 순으로 보여 준다."""
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        rows = conn.execute(
            '''SELECT v.*, (SELECT COUNT(*) FROM QuizDeployments d WHERE d.VersionId = v.id) AS Deployments
               FROM QuizVersions v WHERE v.SetId = ? ORDER BY v.VersionNo DESC LIMIT 100''',
            (set_id,),
        ).fetchall()
        latest = rows[0] if rows else None
        questions = _snapshot_questions(conn, set_id)
        items = []
        for row in rows:
            item = _version_row(row)
            item['deployment_count'] = row['Deployments']
            item['is_latest'] = bool(latest is not None and latest['id'] == row['id'])
            items.append(item)
        return {
            'set_id': set_id,
            'items': items,
            'question_count': len(questions),
            'changed_since_latest': bool(
                latest is not None and latest['ContentHash'] != _version_hash(questions)
            ),
        }
    finally:
        conn.close()


# ---------------------------------------------------------------- 익명 시험 기록

def _student_row(conn, student_id):
    """학생 번호(rowid 또는 Id)로 학생을 찾는다."""
    if not student_id:
        return None
    try:
        row = conn.execute('SELECT rowid AS RowId, Id, Name FROM "Students" WHERE rowid = ?',
                           (_as_int(student_id),)).fetchone()
        if row:
            return row
        return conn.execute('SELECT rowid AS RowId, Id, Name FROM "Students" WHERE Id = ?',
                            (_as_int(student_id),)).fetchone()
    except Exception:  # 학생 테이블이 없는 초기 DB
        return None


def _link_attempts(conn, attempt_ids: List[int]):
    """연결할 익명 응답을 검증해 돌려준다. 하나라도 어긋나면 전부 취소한다."""
    ids: List[int] = []
    for value in attempt_ids or []:
        try:
            number = int(value)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail='잘못된 요청입니다.')
        if number <= 0:
            raise HTTPException(status_code=400, detail='잘못된 요청입니다.')
        if number in ids:
            raise HTTPException(status_code=400, detail='같은 기록이 두 번 들어 있습니다.')
        ids.append(number)
    if not ids:
        raise HTTPException(status_code=400, detail='연결할 익명 시험 기록을 골라 주세요.')
    if len(ids) > MAX_LINK_ATTEMPTS:
        raise HTTPException(status_code=400,
                            detail='한 번에 %d건까지 연결할 수 있습니다.' % MAX_LINK_ATTEMPTS)
    rows = conn.execute(
        'SELECT * FROM QuizAttempts WHERE IsAnonymous = 1 AND id IN (%s) ORDER BY ExamDate, id'
        % ','.join('?' * len(ids)), ids,
    ).fetchall()
    if len(rows) != len(ids):
        raise HTTPException(status_code=400, detail='익명 시험 기록을 찾을 수 없습니다.')
    return rows


@router.get('/quiz-anonymous')
def list_anonymous_attempts(
    q: str = '',
    date_from: str = '',
    date_to: str = '',
    set_id: Optional[int] = None,
    linked: str = '',
    student_row_id: Optional[int] = None,
    page: int = 1,
    limit: int = 30,
    current_user: Dict[str, Any] = Depends(get_current_staff),
):
    """익명으로 낸 시험 기록을 기한 없이 보관해 두고 골라 본다."""
    page = max(1, _as_int(page, 1))
    limit = max(1, min(50, _as_int(limit, 30)))
    clauses = ['a.IsAnonymous = 1']
    params: List[Any] = []
    if q.strip():
        clauses.append('a.StudentName LIKE ?')
        params.append('%' + q.strip() + '%')
    start = _normalize_exam_date(date_from)
    if start:
        clauses.append('a.ExamDate >= ?')
        params.append(start)
    end = _normalize_exam_date(date_to)
    if end:
        clauses.append('a.ExamDate <= ?')
        params.append(end)
    if set_id:
        clauses.append('d.SetId = ?')
        params.append(_as_int(set_id))
    if linked == 'yes':
        clauses.append('a.LinkedStudentRowId IS NOT NULL')
    elif linked == 'no':
        clauses.append('a.LinkedStudentRowId IS NULL')
    if student_row_id:
        clauses.append('a.LinkedStudentRowId = ?')
        params.append(_as_int(student_row_id))
    where = ' AND '.join(clauses)
    conn = get_db_connection()
    try:
        total = conn.execute(
            'SELECT COUNT(*) FROM QuizAttempts a JOIN QuizDeployments d ON d.id = a.DeploymentId '
            'WHERE ' + where, params,
        ).fetchone()[0]
        rows = conn.execute(
            '''SELECT a.id, a.StudentName, a.ExamDate, a.SubmittedAt, a.DurationSec, a.AutoScore,
                      a.MaxScore, a.LinkedStudentRowId, a.LinkedAt, a.LinkedBy, a.VersionId,
                      d.id AS DeploymentId, d.SetId, d.ClassName, d.Mode,
                      s.Title AS SetTitle, s.BookTitle,
                      COALESCE(v.VersionNo, 0) AS VersionNo,
                      COALESCE(st.Name, '') AS LinkedName
               FROM QuizAttempts a
               JOIN QuizDeployments d ON d.id = a.DeploymentId
               JOIN QuizSets s ON s.id = d.SetId
               LEFT JOIN QuizVersions v ON v.id = a.VersionId
               LEFT JOIN Students st ON st.rowid = a.LinkedStudentRowId
               WHERE ''' + where + ' ORDER BY a.ExamDate DESC, a.id DESC LIMIT ? OFFSET ?',
            params + [limit, (page - 1) * limit],
        ).fetchall()
        items = [{
            'attempt_id': row['id'],
            'deployment_id': row['DeploymentId'],
            'name': _attempt_name(row),
            'exam_date': row['ExamDate'] or '',
            'submitted_at': row['SubmittedAt'],
            'duration_sec': row['DurationSec'],
            'score': row['AutoScore'],
            'max_score': row['MaxScore'],
            'set_id': row['SetId'],
            'set_title': row['SetTitle'],
            'book_title': row['BookTitle'],
            'class_name': row['ClassName'],
            'mode': row['Mode'] or 'class',
            'version_no': row['VersionNo'] or 0,
            'linked_student_row_id': row['LinkedStudentRowId'],
            'linked_student_name': row['LinkedName'] or '',
            'linked_at': row['LinkedAt'] or '',
            'linked_by': row['LinkedBy'] or '',
        } for row in rows]
        return {'items': items, 'total': total, 'page': page, 'limit': limit}
    finally:
        conn.close()


@router.post('/quiz-anonymous/link')
def link_anonymous_attempts(payload: AnonymousLinkRequest,
                            current_user: Dict[str, Any] = Depends(get_current_staff)):
    """익명 시험 기록을 새로 등록한 학생에 연결한다. 원본 응답과 이름은 지우지 않는다."""
    conn = get_db_connection()
    try:
        student = _student_row(conn, payload.student_row_id)
        if student is None:
            raise HTTPException(status_code=404, detail='연결할 학생을 찾을 수 없습니다.')
        rows = _link_attempts(conn, payload.attempt_ids)
        for row in rows:
            linked_to = row['LinkedStudentRowId']
            if linked_to and _as_int(linked_to) != student['RowId']:
                raise HTTPException(status_code=409,
                                    detail='이미 다른 학생에 연결된 익명 시험 기록이 있습니다.')
        now = _iso()
        username = current_user.get('username', '')
        linked = 0
        for row in rows:
            if _as_int(row['LinkedStudentRowId']) == student['RowId']:
                continue
            conn.execute(
                'UPDATE QuizAttempts SET LinkedStudentRowId = ?, LinkedAt = ?, LinkedBy = ? WHERE id = ?',
                (student['RowId'], now, username, row['id']),
            )
            write_audit_log(
                'QuizAttempts', row['id'], 'UPDATE',
                {'LinkedStudentRowId': row['LinkedStudentRowId']},
                {'LinkedStudentRowId': student['RowId'], 'StudentName': row['StudentName'],
                 'ExamDate': row['ExamDate']},
                ['LinkedStudentRowId'], username, current_user.get('role', ''), connection=conn,
            )
            linked += 1
        conn.commit()
        return {'ok': True, 'linked': linked, 'student_row_id': student['RowId'],
                'student_name': student['Name'] or ''}
    finally:
        conn.close()


@router.post('/quiz-anonymous/unlink')
def unlink_anonymous_attempts(payload: AnonymousLinkRequest,
                              current_user: Dict[str, Any] = Depends(get_current_staff)):
    """연결을 해제한다. 익명 시험 기록 자체는 그대로 보관한다."""
    conn = get_db_connection()
    try:
        rows = _link_attempts(conn, payload.attempt_ids)
        now = _iso()
        username = current_user.get('username', '')
        unlinked = 0
        for row in rows:
            if not row['LinkedStudentRowId']:
                continue
            conn.execute(
                "UPDATE QuizAttempts SET LinkedStudentRowId = NULL, LinkedAt = '', LinkedBy = '' WHERE id = ?",
                (row['id'],),
            )
            write_audit_log(
                'QuizAttempts', row['id'], 'UPDATE',
                {'LinkedStudentRowId': row['LinkedStudentRowId']},
                {'LinkedStudentRowId': None, 'StudentName': row['StudentName'],
                 'ExamDate': row['ExamDate'], 'unlinked_at': now},
                ['LinkedStudentRowId'], username, current_user.get('role', ''), connection=conn,
            )
            unlinked += 1
        conn.commit()
        return {'ok': True, 'unlinked': unlinked}
    finally:
        conn.close()


# ---------------------------------------------------------------- 학생용(공개)

def _identity_key(student_row, student_name: str, exam_date: str) -> str:
    """풀이 시작 시각을 응시자별로 구분하는 열쇠."""
    if student_row is not None:
        return 's:%s' % student_row['RowId']
    return 'a:%s|%s' % (student_name, exam_date)


def _resolve_submitter(conn, deployment, payload) -> Dict[str, Any]:
    """응시자를 확인한다(명단·이름·시험 일자·중복 제출)."""
    mode = _deployment_mode(deployment)
    if mode == 'preview':
        return {'student_row': None, 'name': '테스트', 'exam_date': '', 'preview': True}
    if payload.student_id is not None:
        if mode not in ('class', 'students'):
            raise HTTPException(status_code=400, detail='이 링크에서는 이름을 골라 낼 수 없습니다.')
        roster_ids = {row['RowId'] for row in _deployment_students(conn, deployment)}
        wanted = _as_int(payload.student_id)
        student_row = None
        if wanted in roster_ids:
            student_row = conn.execute(
                'SELECT rowid AS RowId, Name FROM Students WHERE rowid = ?', (wanted,)
            ).fetchone()
        if not student_row:
            raise HTTPException(status_code=400,
                                detail='이 링크의 학생이 아닙니다. 선생님께 확인해 주세요.')
        if conn.execute('SELECT 1 FROM QuizAttempts WHERE DeploymentId = ? AND StudentRowId = ?',
                        (deployment['id'], student_row['RowId'])).fetchone():
            raise HTTPException(status_code=409, detail='이미 제출했어요. 한 번만 낼 수 있습니다.')
        return {'student_row': student_row, 'name': student_row['Name'],
                'exam_date': date.today().isoformat(), 'preview': False}
    if payload.anonymous or mode == 'open':
        # 익명 응시는 이름과 시험 일자만으로 등록된다.
        name = _clean_text(payload.student_name, 40)
        if not name:
            raise HTTPException(status_code=400, detail='이름을 적어 주세요.')
        exam_date = _normalize_exam_date(payload.exam_date)
        if not exam_date:
            if _clean_text(payload.exam_date, 10):
                raise HTTPException(status_code=400, detail='시험 일자를 골라 주세요. 오늘까지만 고를 수 있습니다.')
            # 학생 화면은 이름만 받는다. 날짜를 보내지 않으면 오늘로 남긴다.
            exam_date = date.today().isoformat()
        if conn.execute(
            'SELECT 1 FROM QuizAttempts WHERE DeploymentId = ? AND IsAnonymous = 1 '
            'AND StudentName = ? AND ExamDate = ?',
            (deployment['id'], name, exam_date),
        ).fetchone():
            raise HTTPException(status_code=409,
                                detail='같은 이름과 시험 일자로 낸 기록이 있어요. 선생님께 알려 주세요.')
        return {'student_row': None, 'name': name, 'exam_date': exam_date, 'preview': False}
    raise HTTPException(status_code=400, detail='이름을 골라 주세요.')


def _attempt_start(conn, deployment_id: int, identity: str):
    """이 응시자가 시작을 누른 시각. 없으면 None."""
    row = conn.execute(
        'SELECT StartedAt FROM QuizAttemptStarts WHERE DeploymentId = ? AND IdentityKey = ?',
        (deployment_id, identity),
    ).fetchone()
    if not row:
        return None
    return _parse_iso(row['StartedAt'])


def _active_deployment(conn, token: str):
    row = conn.execute('SELECT * FROM QuizDeployments WHERE AccessToken = ?', (token,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='없는 주소입니다. 선생님께 다시 확인해 주세요.')
    status = _deployment_status(row)
    if status == 'closed':
        raise HTTPException(status_code=410, detail='닫힌 문제지입니다.')
    if status == 'expired':
        raise HTTPException(status_code=410, detail='풀이 시간이 끝났습니다. 선생님께 알려 주세요.')
    return row


@public_router.get('/{token}')
def public_quiz(token: str):
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        set_row = _require_set(conn, deployment['SetId'])
        # 링크는 낸 때의 문항으로 고정한다. 낸 뒤에 문제를 줄여도 이 링크의 만점은 그대로다.
        questions = [_public_question(item) for item in _deployment_question_data(conn, deployment)]
        mode = _deployment_mode(deployment)
        preview = mode == 'preview'
        open_mode = mode == 'open'
        students = _deployment_students(conn, deployment) if mode in ('class', 'students') else []
        submitted_ids = set() if not students else {item['StudentRowId'] for item in conn.execute(
            'SELECT StudentRowId FROM QuizAttempts WHERE DeploymentId = ?', (deployment['id'],)
        ).fetchall() if item['StudentRowId']}
        closes = _parse_iso(deployment['ClosesAt'])
        remaining = int((closes - _now()).total_seconds()) if closes else 0
        # 풀이 제한 시간(모든 문항 공통). 테스트 풀기는 제한하지 않는다.
        time_limit_sec = 0 if preview else _time_limit_minutes(deployment) * 60
        return {
            'token': token,
            'title': set_row['Title'],
            'book_title': set_row['BookTitle'],
            'level_label': set_row['LevelLabel'],
            'class_name': deployment['ClassName'],
            'mode': mode,
            'open': open_mode,
            'today': date.today().isoformat(),
            'closes_at': deployment['ClosesAt'],
            'remaining_sec': max(0, remaining),
            'time_limit_sec': time_limit_sec,
            'preview': preview,
            'questions': questions,
            # 문제를 풀기 전에 먼저 하는 설문. 낼 때 고정한 문항을 그대로 보여 준다.
            'survey': quiz_survey.public_survey(conn, deployment),
            # 낼 때 고른 배너. 고르지 않은 링크는 None 이다.
            'banner': quiz_banner.public_banner(conn, deployment),
            'students': [
                {'id': item['RowId'], 'name': item['Name'], 'submitted': item['RowId'] in submitted_ids}
                for item in students
            ],
        }
    finally:
        conn.close()


@public_router.post('/{token}/enter')
def public_enter(token: str, payload: PublicStart):
    """이름을 확정한 뒤 설문을 해야 하는지 알려 준다.

    여기서는 풀이 시간을 세지 않는다. 설문을 낸 뒤에 `/start`를 불러 타이머를 건다.
    """
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        survey = quiz_survey.public_survey(conn, deployment)
        if _deployment_mode(deployment) == 'preview':
            return {'ok': True, 'preview': True, 'survey_required': bool(survey),
                    'survey_answered': False}
        submitter = _resolve_submitter(conn, deployment, payload)
        identity = _identity_key(submitter['student_row'], submitter['name'], submitter['exam_date'])
        answered = bool(quiz_survey.response_row(conn, deployment['id'], identity))
        return {'ok': True, 'preview': False, 'survey_required': bool(survey),
                'survey_answered': answered,
                'survey_title': survey['title'] if survey else '',
                'survey_question_count': survey['question_count'] if survey else 0}
    finally:
        conn.close()


@public_router.post('/{token}/survey')
def public_survey_submit(token: str, payload: PublicSurvey):
    """설문 응답을 저장한다. 문제를 안 풀고 나가도 이 답은 남는다."""
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        if _deployment_mode(deployment) == 'preview':
            return {'ok': True, 'preview': True, 'saved': False}
        submitter = _resolve_submitter(conn, deployment, payload)
        identity = _identity_key(submitter['student_row'], submitter['name'], submitter['exam_date'])
        saved = quiz_survey.save_response(conn, deployment, submitter, identity,
                                          payload.answers, payload.duration_sec)
        if not saved:
            raise HTTPException(status_code=400, detail='이 링크에는 설문이 없습니다.')
        return {'ok': True, 'saved': True, 'submitted_at': _iso(),
                'version_no': saved['version_no'], 'question_count': saved['question_count']}
    finally:
        conn.close()


@public_router.post('/{token}/start')
def public_start(token: str, payload: PublicStart):
    """학생이 시작을 누를 때 시각을 남기고 남은 풀이 시간을 준다.

    새로고침해도 처음 시작한 시각을 다시 쓰므로 시간이 늘어나지 않는다.
    """
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        if _deployment_mode(deployment) == 'preview':
            return {'preview': True, 'started_at': _iso(), 'limit_sec': 0,
                    'remaining_sec': 0, 'expired': False}
        submitter = _resolve_submitter(conn, deployment, payload)
        identity = _identity_key(submitter['student_row'], submitter['name'], submitter['exam_date'])
        limit_sec = _time_limit_minutes(deployment) * 60
        now = _now()
        row = conn.execute(
            'SELECT StartedAt FROM QuizAttemptStarts WHERE DeploymentId = ? AND IdentityKey = ?',
            (deployment['id'], identity),
        ).fetchone()
        if row is None:
            conn.execute(
                '''INSERT INTO QuizAttemptStarts
                       (DeploymentId, IdentityKey, StudentRowId, StudentName, ExamDate, StartedAt)
                   VALUES (?,?,?,?,?,?)''',
                (deployment['id'], identity,
                 submitter['student_row']['RowId'] if submitter['student_row'] else None,
                 submitter['name'], submitter['exam_date'], _iso(now)),
            )
            conn.commit()
            started = now
        else:
            started = _parse_iso(row['StartedAt']) or now
        if limit_sec <= 0:
            # 제한 없음: 시작 시각만 남기고 시간은 세지 않는다.
            return {'preview': False, 'started_at': _iso(started), 'limit_sec': 0,
                    'remaining_sec': 0, 'expired': False, 'unlimited': True}
        remaining = int(limit_sec - (now - started).total_seconds())
        return {
            'preview': False,
            'started_at': _iso(started),
            'limit_sec': limit_sec,
            'remaining_sec': max(0, remaining),
            'expired': remaining <= 0,
        }
    finally:
        conn.close()


@public_router.post('/{token}/submit')
def public_submit(token: str, payload: PublicSubmit):
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        set_row = _require_set(conn, deployment['SetId'])
        # 채점도 학생 화면과 같은 문항(낸 때의 버전)으로 한다.
        questions = _deployment_question_data(conn, deployment)
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지입니다.')

        submitter = _resolve_submitter(conn, deployment, payload)
        student_row = submitter['student_row']
        student_name = submitter['name']
        exam_date = submitter['exam_date']
        preview = submitter['preview']

        # 응답은 문항 id 기준으로만 받는다.
        allowed = {str(q['id']): q for q in questions}
        answers = {}
        for key, value in (payload.answers or {}).items():
            if key not in allowed:
                continue
            question = allowed[key]
            if question['type'] == 'choice':
                answers[key] = _as_int(value, -1)
            elif question['type'] == 'match' and isinstance(value, dict):
                answers[key] = {str(k): _clean_text(v, 200) for k, v in value.items()}
            elif isinstance(value, list):
                answers[key] = [_clean_text(item, 200) for item in value][:20]
            else:
                answers[key] = _clean_text(value, 200)

        # 풀이 제한 시간: 시작 시각을 기준으로 센다. 시간이 끝나면 푼 것만 저장한다.
        limit_sec = 0 if preview else _time_limit_minutes(deployment) * 60
        started = None if preview else _attempt_start(
            conn, deployment['id'], _identity_key(student_row, student_name, exam_date))
        if started is not None:
            elapsed = max(0, int((_now() - started).total_seconds()))
        else:
            elapsed = max(0, min(7200, _as_int(payload.duration_sec, 0)))
        timed_out = bool(payload.timed_out)
        if limit_sec and elapsed > limit_sec:
            timed_out = True
        duration_sec = min(elapsed, limit_sec) if limit_sec else elapsed

        missing = [q for q in questions if q['is_required']
                   and not answers.get(str(q['id'])) and answers.get(str(q['id'])) != 0]
        if missing and not timed_out:
            raise HTTPException(status_code=400, detail='아직 풀지 않은 문제가 있어요.')

        score, detail = grade_answers(questions, answers)
        max_score = max_score_of(questions)
        now = _iso()
        if preview:
            items = []
            for question in questions:
                key = str(question['id'])
                items.append({
                    'id': question['id'],
                    'type': question['type'],
                    'type_label': question['type_label'],
                    'prompt': question['prompt'],
                    'options': question['options'],
                    'given': answers.get(key),
                    'expected': question['answer'],
                    'correct': (detail.get(key) or {}).get('correct'),
                })
            return {'ok': True, 'preview': True, 'submitted_at': now, 'student_name': student_name,
                    'score': score, 'max_score': max_score, 'items': items}
        conn.execute(
            '''INSERT INTO QuizAttempts (DeploymentId, StudentRowId, StudentName, IsAnonymous,
                   SubmittedAt, DurationSec, AutoScore, MaxScore, AnswersJson, DetailJson,
                   ExamDate, VersionId)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
            (deployment['id'], student_row['RowId'] if student_row else None, student_name,
             1 if student_row is None else 0, now,
             duration_sec, score, max_score,
             json.dumps(answers, ensure_ascii=False), json.dumps(detail, ensure_ascii=False),
             exam_date or date.today().isoformat(), _deployment_version_id(deployment)),
        )
        conn.commit()
        return {'ok': True, 'submitted_at': now, 'student_name': student_name,
                'exam_date': exam_date or date.today().isoformat(), 'timed_out': timed_out,
                'duration_sec': duration_sec}
    finally:
        conn.close()


# ---------------------------------------------------------------- 봄결드라이브 자료

@router.get('/quizzes/drive/files')
def search_drive_material(q: str = '', current_user: Dict[str, Any] = Depends(get_current_user)):
    """봄결드라이브에서 문제지 근거가 될 자료를 찾는다."""
    configured = gdrive.is_configured()
    if not q.strip():
        return {'items': [], 'configured': configured}
    return {'items': gdrive.search_files(q), 'configured': configured}


@router.get('/quizzes/drive/files/{file_id}/text')
def read_drive_material(file_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    """자료 본문을 텍스트로 읽는다. 문제를 낼 때 근거로 확인한다."""
    if not gdrive.is_configured():
        raise HTTPException(status_code=503, detail='봄결드라이브 연결이 설정되지 않았습니다.')
    result = gdrive.read_text(file_id)
    if not result.get('ok'):
        raise HTTPException(status_code=400,
                            detail=result.get('reason') or '자료를 읽지 못했습니다.')
    return result


class ImportQuestion(BaseModel):
    type: str
    prompt: str = Field('', max_length=2000)
    options: Optional[List[str]] = None
    answer: Optional[List[str]] = None
    points: int = 1
    sample_answer: str = Field('', max_length=2000)
    explanation: str = Field('', max_length=2000)


class ImportPayload(BaseModel):
    set_id: Optional[int] = None
    title: str = Field('', max_length=200)
    book_title: str = Field('', max_length=300)
    level_label: str = Field('', max_length=30)
    note: str = Field('', max_length=1000)
    time_limit_minutes: Optional[int] = None
    source_file_id: str = Field('', max_length=200)
    source_file_name: str = Field('', max_length=300)
    source_url: str = Field('', max_length=1000)
    replace: bool = False
    book_id: Optional[int] = None
    # 줄글 초안(AI가 쓴 문제 목록)을 그대로 받는다. questions 가 있으면 그쪽을 쓴다.
    text: str = Field('', max_length=200000)
    questions: List[ImportQuestion] = Field(default_factory=list)


def validate_import_questions(raw_questions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """가져온 문항을 검사한다. 표기가 조금 달라도 다듬어서 받는다."""
    validated = []
    for index, item in enumerate(raw_questions, start=1):
        data = quiz_draft.normalize_question(item)
        try:
            validated.append(_validate_question(QuestionPayload(**data)))
        except HTTPException as error:
            raise HTTPException(status_code=400, detail='%d번 문항: %s' % (index, error.detail))
    return validated


def save_import(meta: Dict[str, Any], validated: List[Dict[str, Any]],
                current_user: Dict[str, Any]) -> Dict[str, Any]:
    """검사한 문항을 문제지에 저장한다. 화면·CLI가 같은 길을 쓴다."""
    if not validated:
        raise HTTPException(status_code=400, detail='가져올 문항이 없습니다.')
    now = _iso()
    conn = get_db_connection()
    try:
        book_row = _book_row(conn, meta.get('book_id'))
        if book_row is None and str(meta.get('book_title') or '').strip():
            book_row = _match_book(conn, meta.get('book_title'))
        book_title = _clean_text(book_row['Title'] if book_row else meta.get('book_title'), 300)
        set_id = meta.get('set_id')
        if set_id:
            set_row = _require_set(conn, set_id)
            set_id = set_row['id']
            if meta.get('replace'):
                conn.execute('DELETE FROM QuizQuestions WHERE SetId = ?', (set_id,))
            fields, params = ['UpdatedBy = ?', 'UpdatedAt = ?'], [current_user['username'], now]
            if book_row is not None:
                fields.append('BookId = ?')
                params.append(book_row['Id'])
                fields.append('BookTitle = ?')
                params.append(book_title)
            elif str(meta.get('book_title') or '').strip():
                fields.append('BookTitle = ?')
                params.append(_clean_text(meta.get('book_title'), 300))
            for column, value, limit in (
                ('Title', meta.get('title', ''), 200),
                ('LevelLabel', meta.get('level_label', ''), 30),
                ('SourceFileId', meta.get('source_file_id', ''), 200),
                ('SourceFileName', meta.get('source_file_name', ''), 300),
                ('SourceUrl', meta.get('source_url', ''), 1000),
            ):
                if str(value or '').strip():
                    fields.append('%s = ?' % column)
                    params.append(_clean_text(value, limit))
            if meta.get('time_limit_minutes') is not None:
                fields.append('TimeLimitMinutes = ?')
                params.append(_normalize_time_limit(meta.get('time_limit_minutes')))
            params.append(set_id)
            conn.execute('UPDATE QuizSets SET ' + ', '.join(fields) + ' WHERE id = ?', params)
        else:
            title = (_clean_text(meta.get('title'), 200) or _clean_text(meta.get('book_title'), 300)
                     or '새 문제지')
            cursor = conn.execute(
                '''INSERT INTO QuizSets (BookId, BookTitle, Title, LevelLabel, SectionsJson, Note,
                                        TimeLimitMinutes, SourceFileId, SourceFileName, SourceUrl,
                                        CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                (book_row['Id'] if book_row else None, book_title, title,
                 _clean_text(meta.get('level_label'), 30), '[]', _clean_text(meta.get('note'), 1000),
                 _normalize_time_limit(meta.get('time_limit_minutes')),
                 _clean_text(meta.get('source_file_id'), 200),
                 _clean_text(meta.get('source_file_name'), 300),
                 _clean_text(meta.get('source_url'), 1000),
                 current_user['username'], current_user['username'], now, now),
            )
            set_id = cursor.lastrowid
        total = conn.execute('SELECT COUNT(*) FROM QuizQuestions WHERE SetId = ?', (set_id,)).fetchone()[0]
        if total + len(validated) > MAX_QUESTIONS:
            raise HTTPException(status_code=400,
                                detail='문항은 %d개까지 만들 수 있습니다.' % MAX_QUESTIONS)
        order_no = conn.execute(
            'SELECT COALESCE(MAX(OrderNo), 0) + 1 FROM QuizQuestions WHERE SetId = ?', (set_id,)
        ).fetchone()[0]
        for data in validated:
            cursor = conn.execute(
                '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                       AnswerJson, Points, SampleAnswer, Explanation, IsRequired)
                   VALUES (?,?,?,?,?,?,?,?,?,?,1)''',
                (set_id, 0, order_no, data['type'], data['prompt'],
                 json.dumps(data['options'], ensure_ascii=False),
                 json.dumps(data['answer'], ensure_ascii=False),
                 data['points'], data['sample_answer'], data['explanation']),
            )
            row = conn.execute('SELECT * FROM QuizQuestions WHERE id = ?', (cursor.lastrowid,)).fetchone()
            write_audit_log('QuizQuestions', row['id'], 'INSERT', None, _question_row(row), None,
                            current_user['username'], current_user.get('role', ''), connection=conn)
            order_no += 1
        # 초안에 설문 절이 있으면 새 설문을 만든다. 어느 링크에 쓸지는 낼 때 고른다.
        survey_meta = meta.get('survey') or {}
        draft_survey = None
        if survey_meta.get('questions'):
            survey_id = quiz_survey.save_draft_survey(
                conn, survey_meta, current_user,
                fallback_title=_clean_text(meta.get('title'), 180))
            draft_survey = quiz_survey.survey_summary_by_id(conn, survey_id)
        set_row = _require_set(conn, set_id)
        write_audit_log('QuizSets', set_id, 'UPDATE', None,
                        {'imported': len(validated), 'source': meta.get('source_file_name', '')}, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        result = _set_row(conn, set_row)
        result['imported'] = len(validated)
        result['draft_survey'] = draft_survey
        result['questions'] = [_question_row(item) for item in _question_rows(conn, set_id)]
        result['max_score'] = max_score_of(result['questions'])
        return result
    finally:
        conn.close()


@router.post('/quizzes/import')
def import_quiz(payload: ImportPayload, current_user: Dict[str, Any] = Depends(get_current_staff)):
    """AI가 만든 문제지 초안을 한 번에 넣는다.

    `text` 에 줄글 초안이나 JSON을 그대로 넣거나, `questions` 에 문항 목록을 넣는다.
    set_id 가 없으면 새 문제지를 만들고, 있으면 그 문제지에 이어 붙인다.
    """
    meta = {
        'set_id': payload.set_id,
        'book_id': payload.book_id,
        'title': payload.title,
        'book_title': payload.book_title,
        'level_label': payload.level_label,
        'note': payload.note,
        'time_limit_minutes': payload.time_limit_minutes,
        'source_file_id': payload.source_file_id,
        'source_file_name': payload.source_file_name,
        'source_url': payload.source_url,
        'replace': payload.replace,
    }
    raw_questions = [item.model_dump() for item in payload.questions]
    if not raw_questions and payload.text.strip():
        try:
            parsed = quiz_draft.parse_any(payload.text)
        except quiz_draft.DraftError as error:
            raise HTTPException(status_code=400, detail=str(error))
        raw_questions = parsed['questions']
        for key in ('title', 'book_title', 'level_label'):
            if not str(meta.get(key) or '').strip():
                meta[key] = parsed.get(key, '')
        # `설문:` 절이 있으면 설문도 함께 만든다.
        if parsed.get('survey_questions'):
            meta['survey'] = {
                'title': parsed.get('survey_title', ''),
                'intro': parsed.get('survey_intro', ''),
                'questions': parsed['survey_questions'],
            }
    validated = validate_import_questions(raw_questions)
    return save_import(meta, validated, current_user)
