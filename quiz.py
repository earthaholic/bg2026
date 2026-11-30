"""도서 문제지와 모바일 응답 기록.

문제지는 미리 만들어 두고 여러 수업에서 반복해서 쓴다.
배포는 수업 하나에 링크 하나이며, 학생은 로그인 없이 /q/{토큰}으로 들어와
한 문항씩 풀고 제출한다. 정답은 학생 화면에 보여 주지 않는다.
"""
import json
import random
import secrets
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from auth import get_current_staff, get_current_user
from database import get_db_connection, write_audit_log

router = APIRouter(prefix='/api/user')
public_router = APIRouter(prefix='/api/quiz')

QUESTION_TYPES = ('choice', 'match', 'blank', 'order', 'short', 'essay')
AUTO_TYPES = ('choice', 'match', 'blank', 'order', 'short')
TYPE_LABELS = {
    'choice': '객관식',
    'match': '짝 연결',
    'blank': '빈칸 채우기',
    'order': '순서 배열',
    'short': '짧은 답',
    'essay': '서술형',
}
DEFAULT_SECTIONS = ['어휘 복습하기', '이야기의 흐름 파악하기', '갈래별 글쓰기']
MAX_QUESTIONS = 60
MAX_ANSWER_LENGTH = 2000
DEFAULT_MINUTES = 20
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
        ''')
        if connection is None:
            conn.commit()
    finally:
        if connection is None:
            conn.close()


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
    data = _question_row(row)
    payload = {
        'id': data['id'],
        'section_index': data['section_index'],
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
    return sum(q['points'] for q in questions if q['type'] in AUTO_TYPES)


def grade_answers(questions: List[Dict[str, Any]], answers: Dict[str, Any]):
    """문항별 채점 결과와 점수를 돌려준다. 서술형은 채점하지 않는다."""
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
        elif question['type'] == 'short':
            received = normalize_answer(given)
            accepted = set(_normalize_list(question['answer']))
            correct = bool(received) and received in accepted
        if correct:
            score += question['points']
        detail[str(question['id'])] = {
            'correct': correct,
            'given': given,
            'expected': question['answer'],
        }
    return score, detail


def _set_row(conn, row) -> Dict[str, Any]:
    question_count = conn.execute(
        'SELECT COUNT(*) FROM QuizQuestions WHERE SetId = ?', (row['id'],)
    ).fetchone()[0]
    used = conn.execute(
        'SELECT COUNT(*) FROM QuizDeployments WHERE SetId = ?', (row['id'],)
    ).fetchone()[0]
    return {
        'id': row['id'],
        'book_id': row['BookId'],
        'book_title': row['BookTitle'],
        'title': row['Title'],
        'level_label': row['LevelLabel'],
        'sections': _loads(row['SectionsJson'], list(DEFAULT_SECTIONS)),
        'note': row['Note'],
        'question_count': question_count,
        'use_count': used,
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


def _question_rows(conn, set_id: int):
    return conn.execute(
        'SELECT * FROM QuizQuestions WHERE SetId = ? ORDER BY SectionIndex, OrderNo, id',
        (set_id,),
    ).fetchall()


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
    sections: Optional[List[str]] = None
    note: str = Field('', max_length=1000)


class SetUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    level_label: Optional[str] = Field(None, max_length=30)
    book_title: Optional[str] = Field(None, max_length=300)
    sections: Optional[List[str]] = None
    note: Optional[str] = Field(None, max_length=1000)


class QuestionPayload(BaseModel):
    section_index: int = 0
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
    class_id: int
    minutes: int = DEFAULT_MINUTES


class PublicSubmit(BaseModel):
    student_id: Optional[int] = None
    student_name: str = Field('', max_length=60)
    anonymous: bool = False
    duration_sec: int = 0
    answers: Dict[str, Any] = Field(default_factory=dict)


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
                   (SELECT MAX(d.CreatedAt) FROM QuizDeployments d WHERE d.SetId = s.id) AS LastUsedAt,
                   (SELECT d.ClassName FROM QuizDeployments d WHERE d.SetId = s.id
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
    sections = [s.strip()[:60] for s in (payload.sections or DEFAULT_SECTIONS) if s and s.strip()]
    if not sections:
        sections = list(DEFAULT_SECTIONS)
    now = _iso()
    conn = get_db_connection()
    try:
        cursor = conn.execute(
            '''INSERT INTO QuizSets (BookId, BookTitle, Title, LevelLabel, SectionsJson, Note,
                                    CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?,?,?,?)''',
            (payload.book_id, _clean_text(payload.book_title, 300), _clean_text(payload.title, 200),
             _clean_text(payload.level_label, 30), json.dumps(sections, ensure_ascii=False),
             _clean_text(payload.note, 1000), current_user['username'], current_user['username'], now, now),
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
        usages = conn.execute(
            '''SELECT d.*, (SELECT COUNT(*) FROM QuizAttempts a WHERE a.DeploymentId = d.id) AS Attempts
               FROM QuizDeployments d WHERE d.SetId = ? ORDER BY d.id DESC LIMIT 12''',
            (set_id,),
        ).fetchall()
        data['usages'] = [{
            'id': item['id'],
            'class_id': item['ClassId'],
            'class_name': item['ClassName'],
            'status': _deployment_status(item),
            'created_at': item['CreatedAt'],
            'closes_at': item['ClosesAt'],
            'attempts': item['Attempts'],
        } for item in usages]
        return data
    finally:
        conn.close()


@router.put('/quizzes/{set_id}')
def update_quiz(set_id: int, payload: SetUpdate, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = _require_set(conn, set_id)
        before = _set_row(conn, row)
        fields, params = [], []
        if payload.title is not None:
            fields.append('Title = ?')
            params.append(_clean_text(payload.title, 200))
        if payload.level_label is not None:
            fields.append('LevelLabel = ?')
            params.append(_clean_text(payload.level_label, 30))
        if payload.book_title is not None:
            fields.append('BookTitle = ?')
            params.append(_clean_text(payload.book_title, 300))
        if payload.sections is not None:
            sections = [s.strip()[:60] for s in payload.sections if s and s.strip()] or list(DEFAULT_SECTIONS)
            fields.append('SectionsJson = ?')
            params.append(json.dumps(sections, ensure_ascii=False))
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
def delete_quiz(set_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = _require_set(conn, set_id)
        used = conn.execute('SELECT COUNT(*) FROM QuizDeployments WHERE SetId = ?', (set_id,)).fetchone()[0]
        if used:
            raise HTTPException(status_code=409,
                                detail='이미 배포한 문제지는 삭제할 수 없습니다. 복제해서 새로 만들어 주세요.')
        before = _set_row(conn, row)
        conn.execute('DELETE FROM QuizQuestions WHERE SetId = ?', (set_id,))
        conn.execute('DELETE FROM QuizSets WHERE id = ?', (set_id,))
        write_audit_log('QuizSets', set_id, 'DELETE', before, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return {'ok': True}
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
                                    CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?,?,?,?)''',
            (source['BookId'], source['BookTitle'], _clean_text(source['Title'] + ' (복제)', 200),
             source['LevelLabel'], source['SectionsJson'], source['Note'],
             current_user['username'], current_user['username'], now, now),
        )
        new_id = cursor.lastrowid
        for item in _question_rows(conn, set_id):
            conn.execute(
                '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                       AnswerJson, Points, SampleAnswer, Explanation, IsRequired)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
                (new_id, item['SectionIndex'], item['OrderNo'], item['Type'], item['Prompt'],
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
    points = 0 if payload.type == 'essay' else max(0, min(20, _as_int(payload.points, 1)))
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
    elif payload.type == 'order':
        if len(options) < 2:
            raise HTTPException(status_code=400, detail='순서 배열은 항목이 2개 이상 필요합니다.')
    elif payload.type == 'short':
        if not answer:
            raise HTTPException(status_code=400, detail='짧은 답은 정답이 필요합니다.')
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
        section_index = max(0, _as_int(payload.section_index, 0))
        order_no = conn.execute(
            'SELECT COALESCE(MAX(OrderNo), 0) + 1 FROM QuizQuestions WHERE SetId = ? AND SectionIndex = ?',
            (set_id, section_index),
        ).fetchone()[0]
        cursor = conn.execute(
            '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                   AnswerJson, Points, SampleAnswer, Explanation, IsRequired)
               VALUES (?,?,?,?,?,?,?,?,?,?,1)''',
            (set_id, section_index, order_no, data['type'], data['prompt'],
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
            (max(0, _as_int(payload.section_index, 0)), data['type'], data['prompt'],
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
            'SELECT id, OrderNo FROM QuizQuestions WHERE SetId = ? AND SectionIndex = ? ORDER BY OrderNo, id',
            (set_id, row['SectionIndex']),
        ).fetchall()
        ids = [item['id'] for item in siblings]
        index = ids.index(question_id)
        target = index - 1 if payload.direction == 'up' else index + 1
        if 0 <= target < len(ids):
            ids[index], ids[target] = ids[target], ids[index]
            for position, item_id in enumerate(ids, start=1):
                conn.execute('UPDATE QuizQuestions SET OrderNo = ? WHERE id = ?', (position, item_id))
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


@router.post('/quizzes/{set_id}/deploy')
def deploy_quiz(set_id: int, payload: DeployRequest, request: Request,
                current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        _require_set(conn, set_id)
        questions = _question_rows(conn, set_id)
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지는 낼 수 없습니다.')
        class_row = _class_row(conn, payload.class_id)
        if not class_row:
            raise HTTPException(status_code=404, detail='수업을 찾을 수 없습니다.')
        if not _can_use_class(current_user, class_row):
            raise HTTPException(status_code=403, detail='이 수업에는 문제지를 낼 수 없습니다.')
        minutes = payload.minutes if payload.minutes in (5, 10, 15, 20, 30, 40, 60) else DEFAULT_MINUTES
        students = _class_students(conn, payload.class_id)
        if not students:
            raise HTTPException(status_code=400, detail='학생이 없는 수업에는 낼 수 없습니다.')
        opened = _now()
        token = secrets.token_urlsafe(12)
        cursor = conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt)
               VALUES (?,?,?,?,?,'active',?,?,?,?)''',
            (set_id, payload.class_id, class_row['ClassName'], class_row['TeacherUsername'] or '',
             token, _iso(opened), _iso(opened + timedelta(minutes=minutes)),
             current_user['username'], _iso(opened)),
        )
        deployment_id = cursor.lastrowid
        write_audit_log('QuizDeployments', deployment_id, 'INSERT', None,
                        {'SetId': set_id, 'ClassId': payload.class_id, 'minutes': minutes},
                        None, current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        base = str(request.base_url).rstrip('/')
        return {
            'id': deployment_id,
            'set_id': set_id,
            'class_id': payload.class_id,
            'class_name': class_row['ClassName'],
            'token': token,
            'url': base + '/q/' + token,
            'closes_at': _iso(opened + timedelta(minutes=minutes)),
            'minutes': minutes,
            'student_count': len(students),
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
        class_row = _class_row(conn, row['ClassId'])
        if class_row and not _can_use_class(current_user, class_row):
            raise HTTPException(status_code=403, detail='이 수업의 배포를 볼 수 없습니다.')
        students = _class_students(conn, row['ClassId'])
        attempts = conn.execute(
            'SELECT * FROM QuizAttempts WHERE DeploymentId = ? ORDER BY id', (deployment_id,)
        ).fetchall()
        by_student = {item['StudentRowId']: item for item in attempts if item['StudentRowId']}
        roster = []
        for student in students:
            attempt = by_student.get(student['RowId'])
            roster.append({
                'student_id': student['RowId'],
                'name': student['Name'],
                'submitted': bool(attempt),
                'submitted_at': attempt['SubmittedAt'] if attempt else '',
                'score': attempt['AutoScore'] if attempt else None,
            })
        closes = _parse_iso(row['ClosesAt'])
        remaining = int((closes - _now()).total_seconds()) if closes else 0
        return {
            'id': row['id'],
            'set_id': row['SetId'],
            'class_id': row['ClassId'],
            'class_name': row['ClassName'],
            'status': _deployment_status(row),
            'closes_at': row['ClosesAt'],
            'remaining_sec': max(0, remaining),
            'submitted': len(attempts),
            'student_count': len(students),
            'roster': roster,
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
        if class_row and not _can_use_class(current_user, class_row):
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


@router.get('/quiz-deployments/{deployment_id}/results')
def deployment_results(deployment_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        class_row = _class_row(conn, row['ClassId'])
        if class_row and not _can_use_class(current_user, class_row):
            raise HTTPException(status_code=403, detail='이 수업의 결과를 볼 수 없습니다.')
        set_row = _require_set(conn, row['SetId'])
        questions = [_question_row(item) for item in _question_rows(conn, row['SetId'])]
        students = _class_students(conn, row['ClassId'])
        attempts = conn.execute('SELECT * FROM QuizAttempts WHERE DeploymentId = ? ORDER BY id',
                                (deployment_id,)).fetchall()
        by_student = {item['StudentRowId']: item for item in attempts if item['StudentRowId']}
        max_score = max_score_of(questions)
        rows = []
        for student in students:
            attempt = by_student.get(student['RowId'])
            rows.append({
                'student_id': student['RowId'],
                'name': student['Name'],
                'submitted': bool(attempt),
                'submitted_at': attempt['SubmittedAt'] if attempt else '',
                'duration_sec': attempt['DurationSec'] if attempt else 0,
                'score': attempt['AutoScore'] if attempt else None,
                'max_score': attempt['MaxScore'] if attempt else max_score,
                'anonymous': bool(attempt['IsAnonymous']) if attempt else False,
            })
        per_question = []
        for question in questions:
            if question['type'] not in AUTO_TYPES:
                per_question.append({
                    'id': question['id'], 'type': question['type'], 'type_label': question['type_label'],
                    'prompt': question['prompt'], 'correct': None, 'answered': 0, 'total': len(attempts),
                })
                continue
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
                'total': len(attempts),
            })
        submitted = [item for item in rows if item['submitted']]
        average = round(sum(item['score'] for item in submitted) / len(submitted), 1) if submitted else 0
        return {
            'id': row['id'],
            'set_id': row['SetId'],
            'set_title': set_row['Title'],
            'class_name': row['ClassName'],
            'status': _deployment_status(row),
            'created_at': row['CreatedAt'],
            'closes_at': row['ClosesAt'],
            'max_score': max_score,
            'average': average,
            'submitted': len(submitted),
            'student_count': len(rows),
            'students': rows,
            'questions': per_question,
        }
    finally:
        conn.close()


@router.get('/quiz-deployments/{deployment_id}/attempts/{student_id}')
def attempt_detail(deployment_id: int, student_id: int,
                   current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='배포를 찾을 수 없습니다.')
        class_row = _class_row(conn, row['ClassId'])
        if class_row and not _can_use_class(current_user, class_row):
            raise HTTPException(status_code=403, detail='이 응답을 볼 수 없습니다.')
        attempt = conn.execute(
            'SELECT * FROM QuizAttempts WHERE DeploymentId = ? AND StudentRowId = ?',
            (deployment_id, student_id),
        ).fetchone()
        if not attempt:
            raise HTTPException(status_code=404, detail='제출한 응답이 없습니다.')
        questions = [_question_row(item) for item in _question_rows(conn, row['SetId'])]
        answers = _loads(attempt['AnswersJson'], {})
        detail = _loads(attempt['DetailJson'], {})
        items = []
        for question in questions:
            key = str(question['id'])
            items.append({
                **question,
                'given': answers.get(key),
                'correct': (detail.get(key) or {}).get('correct'),
            })
        return {
            'deployment_id': deployment_id,
            'student_id': student_id,
            'student_name': attempt['StudentName'],
            'submitted_at': attempt['SubmittedAt'],
            'duration_sec': attempt['DurationSec'],
            'score': attempt['AutoScore'],
            'max_score': attempt['MaxScore'],
            'questions': items,
        }
    finally:
        conn.close()


# ---------------------------------------------------------------- 학생용(공개)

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
        questions = [_public_question(item) for item in _question_rows(conn, deployment['SetId'])]
        students = _class_students(conn, deployment['ClassId'])
        submitted_ids = {item['StudentRowId'] for item in conn.execute(
            'SELECT StudentRowId FROM QuizAttempts WHERE DeploymentId = ?', (deployment['id'],)
        ).fetchall() if item['StudentRowId']}
        closes = _parse_iso(deployment['ClosesAt'])
        remaining = int((closes - _now()).total_seconds()) if closes else 0
        return {
            'token': token,
            'title': set_row['Title'],
            'book_title': set_row['BookTitle'],
            'level_label': set_row['LevelLabel'],
            'sections': _loads(set_row['SectionsJson'], list(DEFAULT_SECTIONS)),
            'class_name': deployment['ClassName'],
            'closes_at': deployment['ClosesAt'],
            'remaining_sec': max(0, remaining),
            'questions': questions,
            'students': [
                {'id': item['RowId'], 'name': item['Name'], 'submitted': item['RowId'] in submitted_ids}
                for item in students
            ],
        }
    finally:
        conn.close()


@public_router.post('/{token}/submit')
def public_submit(token: str, payload: PublicSubmit):
    conn = get_db_connection()
    try:
        deployment = _active_deployment(conn, token)
        set_row = _require_set(conn, deployment['SetId'])
        questions = [_question_row(item) for item in _question_rows(conn, deployment['SetId'])]
        if not questions:
            raise HTTPException(status_code=400, detail='문항이 없는 문제지입니다.')

        student_row = None
        student_name = ''
        anonymous = bool(payload.anonymous)
        if payload.student_id is not None:
            student_row = conn.execute(
                'SELECT s.rowid AS RowId, s.Name AS Name FROM ClassStudents cs '
                'JOIN Students s ON s.rowid = cs.StudentId OR s.Id = cs.StudentId '
                'WHERE cs.ClassId = ? AND s.rowid = ? GROUP BY s.rowid',
                (deployment['ClassId'], payload.student_id),
            ).fetchone()
            if not student_row:
                raise HTTPException(status_code=400, detail='이 수업의 학생이 아닙니다.')
            student_name = student_row['Name']
            if conn.execute('SELECT 1 FROM QuizAttempts WHERE DeploymentId = ? AND StudentRowId = ?',
                            (deployment['id'], student_row['RowId'])).fetchone():
                raise HTTPException(status_code=409, detail='이미 제출했어요. 한 번만 낼 수 있습니다.')
        elif anonymous:
            student_name = _clean_text(payload.student_name, 40) or '익명'
            if not student_name:
                student_name = '익명'
        else:
            raise HTTPException(status_code=400, detail='이름을 골라 주세요.')

        # 응답은 문항 id 기준으로만 받는다.
        allowed = {str(q['id']): q for q in questions}
        answers = {}
        for key, value in (payload.answers or {}).items():
            if key not in allowed:
                continue
            question = allowed[key]
            if question['type'] == 'essay':
                answers[key] = _clean_text(value, MAX_ANSWER_LENGTH)
            elif question['type'] == 'choice':
                answers[key] = _as_int(value, -1)
            elif question['type'] == 'match' and isinstance(value, dict):
                answers[key] = {str(k): _clean_text(v, 200) for k, v in value.items()}
            elif isinstance(value, list):
                answers[key] = [_clean_text(item, 200) for item in value][:20]
            else:
                answers[key] = _clean_text(value, 200)

        missing = [q for q in questions if q['is_required'] and q['type'] != 'essay'
                   and not answers.get(str(q['id'])) and answers.get(str(q['id'])) != 0]
        if missing:
            raise HTTPException(status_code=400, detail='아직 풀지 않은 문제가 있어요.')

        score, detail = grade_answers(questions, answers)
        max_score = max_score_of(questions)
        now = _iso()
        conn.execute(
            '''INSERT INTO QuizAttempts (DeploymentId, StudentRowId, StudentName, IsAnonymous,
                   SubmittedAt, DurationSec, AutoScore, MaxScore, AnswersJson, DetailJson)
               VALUES (?,?,?,?,?,?,?,?,?,?)''',
            (deployment['id'], student_row['RowId'] if student_row else None, student_name,
             1 if student_row is None else 0, now,
             max(0, min(7200, _as_int(payload.duration_sec, 0))), score, max_score,
             json.dumps(answers, ensure_ascii=False), json.dumps(detail, ensure_ascii=False)),
        )
        conn.commit()
        return {'ok': True, 'submitted_at': now, 'student_name': student_name}
    finally:
        conn.close()
