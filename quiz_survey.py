"""문제지를 풀기 전에 하는 설문.

설문은 문제지와 따로 만들어 두고 문제지에 하나를 붙인다. 같은 설문을 여러 문제지에
쓸 수 있고, 응답은 배포·응시자 기준으로 모인다. 설문 응답은 설문을 낸 그 순간
저장하므로, 문제를 풀지 않고 나가도 설문 답은 남는다.

설문에는 정답도 점수도 없다. 문항 유형은 하나 고르기·여러 개 고르기·1~5 단계·
한 줄 쓰기 네 가지다. 낼 때의 문항은 버전으로 남겨, 나중에 문항을 고쳐도 지난
응답의 분포가 흔들리지 않는다.
"""
import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import get_current_staff, get_current_user
from database import get_db_connection, write_audit_log

router = APIRouter(prefix='/api/user')

SURVEY_TYPES = ('choice', 'multi', 'scale', 'text')
TYPE_LABELS = {
    'choice': '하나 고르기',
    'multi': '여러 개 고르기',
    'scale': '1~5 단계',
    'text': '한 줄 쓰기',
}
SCALE_MIN = 1
SCALE_MAX = 5
DEFAULT_SCALE_MIN_LABEL = '전혀 아니다'
DEFAULT_SCALE_MAX_LABEL = '매우 그렇다'
MAX_QUESTIONS = 40
MAX_OPTIONS = 12
MAX_TEXT_ANSWER = 300
MAX_OPEN_ANSWERS = 300
STAFF_ROLES = ('admin', 'subadmin', 'manager')


# ---------------------------------------------------------------- 공통 도구

def _now() -> datetime:
    return datetime.now()


def _iso(value: Optional[datetime] = None) -> str:
    return (value or _now()).replace(microsecond=0).isoformat()


def _loads(raw: Any, default):
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _clean_text(value: Any, limit: int = 500) -> str:
    if value is None:
        return ''
    return str(value).strip()[:limit]


def _as_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _field(row, name: str, default=None):
    try:
        value = row[name]
    except (IndexError, KeyError):
        return default
    return default if value is None else value


def _table_columns(conn, table: str) -> set:
    return {row[1] for row in conn.execute('PRAGMA table_info(%s)' % table).fetchall()}


# ---------------------------------------------------------------- 테이블

def init_quiz_survey_tables(connection=None):
    """설문·설문 문항·버전·응답 테이블을 만들고, 문제지에 설문 자리를 붙인다."""
    conn = connection if connection is not None else get_db_connection()
    try:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS QuizSurveys (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          Title TEXT NOT NULL,
          Intro TEXT NOT NULL DEFAULT '',
          Note TEXT NOT NULL DEFAULT '',
          CreatedBy TEXT NOT NULL DEFAULT '',
          UpdatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL DEFAULT '',
          UpdatedAt TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS QuizSurveyQuestions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SurveyId INTEGER NOT NULL,
          OrderNo INTEGER NOT NULL DEFAULT 1,
          Type TEXT NOT NULL,
          Prompt TEXT NOT NULL DEFAULT '',
          OptionsJson TEXT NOT NULL DEFAULT '[]',
          ScaleMinLabel TEXT NOT NULL DEFAULT '',
          ScaleMaxLabel TEXT NOT NULL DEFAULT '',
          IsRequired INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_quiz_survey_questions
          ON QuizSurveyQuestions(SurveyId, OrderNo);
        CREATE TABLE IF NOT EXISTS QuizSurveyVersions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SurveyId INTEGER NOT NULL,
          VersionNo INTEGER NOT NULL DEFAULT 1,
          QuestionsJson TEXT NOT NULL DEFAULT '[]',
          QuestionCount INTEGER NOT NULL DEFAULT 0,
          ContentHash TEXT NOT NULL DEFAULT '',
          CreatedBy TEXT NOT NULL DEFAULT '',
          CreatedAt TEXT NOT NULL DEFAULT ''
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_survey_versions
          ON QuizSurveyVersions(SurveyId, VersionNo);
        CREATE TABLE IF NOT EXISTS QuizSurveyResponses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          SurveyId INTEGER NOT NULL,
          SurveyVersionId INTEGER NOT NULL DEFAULT 0,
          SetId INTEGER NOT NULL DEFAULT 0,
          DeploymentId INTEGER NOT NULL,
          StudentRowId INTEGER,
          StudentName TEXT NOT NULL DEFAULT '',
          IsAnonymous INTEGER NOT NULL DEFAULT 0,
          ExamDate TEXT NOT NULL DEFAULT '',
          IdentityKey TEXT NOT NULL DEFAULT '',
          SubmittedAt TEXT NOT NULL DEFAULT '',
          DurationSec INTEGER NOT NULL DEFAULT 0,
          AnswersJson TEXT NOT NULL DEFAULT '{}'
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_survey_response_unique
          ON QuizSurveyResponses(DeploymentId, IdentityKey);
        CREATE INDEX IF NOT EXISTS idx_quiz_survey_response_survey
          ON QuizSurveyResponses(SurveyId, id);
        ''')
        # 배포할 때 고른 설문 버전만 남긴다. 문제지에는 설문을 붙이지 않는다.
        if 'SurveyVersionId' not in _table_columns(conn, 'QuizDeployments'):
            conn.execute('ALTER TABLE QuizDeployments ADD COLUMN SurveyVersionId INTEGER NOT NULL DEFAULT 0')
        if 'SurveyId' in _table_columns(conn, 'QuizSets'):
            # 예전 판에서 문제지에 붙여 둔 값은 더 쓰지 않는다.
            conn.execute('UPDATE QuizSets SET SurveyId = 0 WHERE SurveyId <> 0')
        if connection is None:
            conn.commit()
    finally:
        if connection is None:
            conn.close()


# ---------------------------------------------------------------- 설문·문항 읽기

def _question_row(row) -> Dict[str, Any]:
    question_type = row['Type']
    scale_min = DEFAULT_SCALE_MIN_LABEL
    scale_max = DEFAULT_SCALE_MAX_LABEL
    if question_type == 'scale':
        scale_min = row['ScaleMinLabel'] or DEFAULT_SCALE_MIN_LABEL
        scale_max = row['ScaleMaxLabel'] or DEFAULT_SCALE_MAX_LABEL
    return {
        'id': row['id'],
        'survey_id': row['SurveyId'],
        'order_no': row['OrderNo'],
        'type': question_type,
        'type_label': TYPE_LABELS.get(question_type, question_type),
        'prompt': row['Prompt'],
        'options': _loads(row['OptionsJson'], []) if question_type in ('choice', 'multi') else [],
        'scale_min_label': scale_min if question_type == 'scale' else '',
        'scale_max_label': scale_max if question_type == 'scale' else '',
        'is_required': bool(row['IsRequired']),
    }


def public_question(question: Dict[str, Any]) -> Dict[str, Any]:
    """학생 화면에 내려 줄 문항. 설문에는 정답이 없으니 그대로 준다."""
    payload = {
        'id': question['id'],
        'order_no': question['order_no'],
        'type': question['type'],
        'type_label': question['type_label'],
        'prompt': question['prompt'],
        'options': list(question.get('options') or []),
        'is_required': bool(question.get('is_required')),
    }
    if question['type'] == 'scale':
        payload['scale'] = {'min': SCALE_MIN, 'max': SCALE_MAX,
                            'min_label': question.get('scale_min_label') or DEFAULT_SCALE_MIN_LABEL,
                            'max_label': question.get('scale_max_label') or DEFAULT_SCALE_MAX_LABEL}
    return payload


def survey_row(conn, survey_id: int):
    return conn.execute('SELECT * FROM QuizSurveys WHERE id = ?', (_as_int(survey_id),)).fetchone()


def require_survey(conn, survey_id: int):
    row = survey_row(conn, survey_id)
    if not row:
        raise HTTPException(status_code=404, detail='설문을 찾을 수 없습니다.')
    return row


def survey_questions(conn, survey_id: int) -> List[Dict[str, Any]]:
    rows = conn.execute(
        'SELECT * FROM QuizSurveyQuestions WHERE SurveyId = ? ORDER BY OrderNo, id',
        (_as_int(survey_id),),
    ).fetchall()
    return [_question_row(row) for row in rows]


def survey_meta(conn, survey_id: int) -> Dict[str, Any]:
    row = require_survey(conn, survey_id)
    responses = conn.execute(
        'SELECT COUNT(*) FROM QuizSurveyResponses WHERE SurveyId = ?', (row['id'],)
    ).fetchone()[0]
    return {
        'id': row['id'],
        'title': row['Title'],
        'intro': row['Intro'],
        'note': row['Note'],
        'question_count': conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyQuestions WHERE SurveyId = ?', (row['id'],)
        ).fetchone()[0],
        'response_count': responses,
        'deployment_count': _deployment_count(conn, row['id']),
        'created_by': row['CreatedBy'],
        'updated_by': row['UpdatedBy'],
        'created_at': row['CreatedAt'],
        'updated_at': row['UpdatedAt'],
    }


def survey_options(conn, limit: int = 200) -> List[Dict[str, Any]]:
    """낼 때 고를 수 있는 설문 목록."""
    rows = conn.execute(
        '''SELECT s.id, s.Title,
                  (SELECT COUNT(*) FROM QuizSurveyQuestions q WHERE q.SurveyId = s.id) AS QuestionCount,
                  (SELECT COUNT(*) FROM QuizSurveyResponses r WHERE r.SurveyId = s.id) AS ResponseCount
             FROM QuizSurveys s ORDER BY s.id DESC LIMIT ?''', (limit,),
    ).fetchall()
    return [{
        'id': item['id'],
        'title': item['Title'],
        'question_count': item['QuestionCount'],
        'response_count': item['ResponseCount'],
    } for item in rows]


def _deployment_count(conn, survey_id: int) -> int:
    """이 설문을 골라 낸 링크 수."""
    return conn.execute(
        '''SELECT COUNT(*) FROM QuizDeployments d
             JOIN QuizSurveyVersions v ON v.id = d.SurveyVersionId
            WHERE v.SurveyId = ?''', (_as_int(survey_id),),
    ).fetchone()[0]


def survey_summary_by_id(conn, survey_id: int) -> Optional[Dict[str, Any]]:
    row = survey_row(conn, survey_id)
    if not row:
        return None
    return {
        'id': row['id'],
        'title': row['Title'],
        'intro': row['Intro'],
        'question_count': conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyQuestions WHERE SurveyId = ?', (row['id'],)
        ).fetchone()[0],
    }


# ---------------------------------------------------------------- 버전

def _content_hash(questions: List[Dict[str, Any]]) -> str:
    import hashlib
    raw = json.dumps([
        [item['order_no'], item['type'], item['prompt'], item.get('options') or [],
         item.get('scale_min_label') or '', item.get('scale_max_label') or '',
         bool(item.get('is_required'))]
        for item in questions
    ], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()[:32]


def ensure_survey_version(conn, survey_id: int, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """낼 때의 설문 문항을 버전으로 남긴다. 문항이 그대로면 최근 버전을 다시 쓴다."""
    questions = survey_questions(conn, survey_id)
    if not questions:
        raise HTTPException(status_code=400, detail='문항이 없는 설문은 낼 수 없습니다.')
    digest = _content_hash(questions)
    latest = conn.execute(
        'SELECT * FROM QuizSurveyVersions WHERE SurveyId = ? ORDER BY VersionNo DESC LIMIT 1',
        (survey_id,),
    ).fetchone()
    if latest is not None and latest['ContentHash'] == digest:
        return {'id': latest['id'], 'version_no': latest['VersionNo'],
                'question_count': latest['QuestionCount']}
    number = (latest['VersionNo'] + 1) if latest is not None else 1
    cursor = conn.execute(
        '''INSERT INTO QuizSurveyVersions (SurveyId, VersionNo, QuestionsJson, QuestionCount,
               ContentHash, CreatedBy, CreatedAt)
           VALUES (?,?,?,?,?,?,?)''',
        (survey_id, number, json.dumps(questions, ensure_ascii=False), len(questions),
         digest, current_user.get('username', ''), _iso()),
    )
    write_audit_log('QuizSurveyVersions', cursor.lastrowid, 'INSERT', None,
                    {'SurveyId': survey_id, 'VersionNo': number, 'QuestionCount': len(questions)},
                    None, current_user.get('username', ''), current_user.get('role', ''),
                    connection=conn)
    return {'id': cursor.lastrowid, 'version_no': number, 'question_count': len(questions)}


def deployment_survey_version(conn, survey_id: Optional[int],
                             current_user: Dict[str, Any]) -> int:
    """낼 때 고른 설문을 버전으로 굳힌다. 0이거나 비었으면 설문 없이 낸다."""
    target = max(0, _as_int(survey_id))
    if not target:
        return 0
    if survey_row(conn, target) is None:
        raise HTTPException(status_code=404, detail='설문을 찾을 수 없습니다.')
    if not survey_questions(conn, target):
        raise HTTPException(status_code=400, detail='문항이 없는 설문은 낼 수 없습니다.')
    return ensure_survey_version(conn, target, current_user)['id']


def survey_of_version(conn, version_id: int) -> Optional[Dict[str, Any]]:
    """낼 때 굳힌 설문 버전이 가리키는 설문의 요약."""
    if not version_id:
        return None
    version = conn.execute('SELECT SurveyId FROM QuizSurveyVersions WHERE id = ?',
                           (_as_int(version_id),)).fetchone()
    if not version:
        return None
    return survey_summary_by_id(conn, version['SurveyId'])


def _version_questions(conn, version_id: int) -> List[Dict[str, Any]]:
    if not version_id:
        return []
    row = conn.execute('SELECT * FROM QuizSurveyVersions WHERE id = ?', (version_id,)).fetchone()
    if not row:
        return []
    return _loads(row['QuestionsJson'], [])


def deployment_survey(conn, deployment) -> Optional[Dict[str, Any]]:
    """이 링크가 낼 때 고정한 설문. 낼 때 설문이 없었으면 None."""
    version_id = _as_int(_field(deployment, 'SurveyVersionId'))
    if not version_id:
        return None
    version = conn.execute('SELECT * FROM QuizSurveyVersions WHERE id = ?', (version_id,)).fetchone()
    if not version:
        return None
    survey = survey_row(conn, version['SurveyId'])
    if not survey:
        return None
    questions = _loads(version['QuestionsJson'], [])
    if not questions:
        return None
    return {
        'id': survey['id'],
        'title': survey['Title'],
        'intro': survey['Intro'],
        'version_id': version['id'],
        'version_no': version['VersionNo'],
        'question_count': len(questions),
        'questions': questions,
    }


def public_survey(conn, deployment) -> Optional[Dict[str, Any]]:
    """학생 화면에 내려 줄 설문."""
    survey = deployment_survey(conn, deployment)
    if not survey:
        return None
    return {
        'id': survey['id'],
        'title': survey['title'],
        'intro': survey['intro'],
        'version_no': survey['version_no'],
        'question_count': survey['question_count'],
        'questions': [public_question(question) for question in survey['questions']],
    }


# ---------------------------------------------------------------- 응답 저장

def _validate_answers(questions: List[Dict[str, Any]], answers: Dict[str, Any]) -> Dict[str, Any]:
    clean: Dict[str, Any] = {}
    missing = []
    for question in questions:
        key = str(question['id'])
        raw = (answers or {}).get(key)
        question_type = question['type']
        value: Any = None
        if question_type == 'choice':
            index = _as_int(raw, -1)
            if 0 <= index < len(question.get('options') or []):
                value = index
        elif question_type == 'multi':
            picks = raw if isinstance(raw, list) else ([] if raw in (None, '') else [raw])
            labels = question.get('options') or []
            selected = []
            for pick in picks:
                index = _as_int(pick, -1)
                if 0 <= index < len(labels) and index not in selected:
                    selected.append(index)
            value = selected or None
        elif question_type == 'scale':
            number = _as_int(raw, 0)
            if SCALE_MIN <= number <= SCALE_MAX:
                value = number
        else:
            text = _clean_text(raw, MAX_TEXT_ANSWER)
            value = text or None
        if value is None:
            if question.get('is_required'):
                missing.append(question)
            continue
        clean[key] = value
    if missing:
        raise HTTPException(status_code=400,
                            detail='아직 답하지 않은 설문이 있어요. (%s)' % missing[0]['prompt'][:40])
    return clean


def save_response(conn, deployment, submitter: Dict[str, Any], identity_key: str,
                  answers: Dict[str, Any], duration_sec: int = 0) -> Optional[Dict[str, Any]]:
    """설문 응답을 저장한다. 설문이 없는 링크면 None."""
    survey = deployment_survey(conn, deployment)
    if not survey:
        return None
    existing = conn.execute(
        'SELECT id FROM QuizSurveyResponses WHERE DeploymentId = ? AND IdentityKey = ?',
        (deployment['id'], identity_key),
    ).fetchone()
    if existing:
        raise HTTPException(status_code=409, detail='이미 설문을 냈어요. 문제를 풀어 주세요.')
    clean = _validate_answers(survey['questions'], answers)
    student_row = submitter.get('student_row')
    cursor = conn.execute(
        '''INSERT INTO QuizSurveyResponses (SurveyId, SurveyVersionId, SetId, DeploymentId,
               StudentRowId, StudentName, IsAnonymous, ExamDate, IdentityKey, SubmittedAt,
               DurationSec, AnswersJson)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
        (survey['id'], survey['version_id'], deployment['SetId'], deployment['id'],
         student_row['RowId'] if student_row else None,
         _clean_text(submitter.get('name'), 40),
         0 if student_row else 1,
         _clean_text(submitter.get('exam_date'), 10), identity_key, _iso(),
         max(0, min(7200, _as_int(duration_sec))), json.dumps(clean, ensure_ascii=False)),
    )
    write_audit_log('QuizSurveyResponses', cursor.lastrowid, 'INSERT', None,
                    {'SurveyId': survey['id'], 'DeploymentId': deployment['id'],
                     'StudentName': _clean_text(submitter.get('name'), 40),
                     'SurveyVersionId': survey['version_id']},
                    None, '', '', connection=conn)
    conn.commit()
    return {'id': cursor.lastrowid, 'survey_id': survey['id'],
            'version_no': survey['version_no'], 'question_count': survey['question_count']}


def response_row(conn, deployment_id: int, identity_key: str):
    return conn.execute(
        'SELECT * FROM QuizSurveyResponses WHERE DeploymentId = ? AND IdentityKey = ?',
        (_as_int(deployment_id), identity_key),
    ).fetchone()


# ---------------------------------------------------------------- 결과

def _answer_text(question: Dict[str, Any], value: Any) -> str:
    if value is None or value == '' or value == []:
        return ''
    if question['type'] == 'choice':
        labels = question.get('options') or []
        index = _as_int(value, -1)
        return labels[index] if 0 <= index < len(labels) else ''
    if question['type'] == 'multi':
        labels = question.get('options') or []
        picked = [_as_int(item, -1) for item in (value if isinstance(value, list) else [value])]
        return ' · '.join(labels[index] for index in picked if 0 <= index < len(labels))
    if question['type'] == 'scale':
        return str(_as_int(value, 0))
    return _clean_text(value, MAX_TEXT_ANSWER)


def _distribution(questions: List[Dict[str, Any]], responses: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """문항별 응답 분포. 선택형은 보기별 인원, 한 줄 쓰기는 적은 답 목록."""
    items = []
    for question in questions:
        key = str(question['id'])
        values = [(response, response['answers'].get(key)) for response in responses]
        answered = [(response, value) for response, value in values
                    if value not in (None, '', [])]
        entry = {
            'id': question['id'],
            'order_no': question['order_no'],
            'type': question['type'],
            'type_label': question['type_label'],
            'prompt': question['prompt'],
            'is_required': bool(question.get('is_required')),
            'answered': len(answered),
            'total': len(responses),
        }
        if question['type'] == 'scale':
            counts = {number: 0 for number in range(SCALE_MIN, SCALE_MAX + 1)}
            for _, value in answered:
                number = _as_int(value, 0)
                if number in counts:
                    counts[number] += 1
            entry['scale'] = {
                'min': SCALE_MIN, 'max': SCALE_MAX,
                'min_label': question.get('scale_min_label') or DEFAULT_SCALE_MIN_LABEL,
                'max_label': question.get('scale_max_label') or DEFAULT_SCALE_MAX_LABEL,
            }
            entry['options'] = [{
                'label': str(number), 'count': counts[number],
                'percent': _percent(counts[number], len(answered)),
            } for number in range(SCALE_MIN, SCALE_MAX + 1)]
        elif question['type'] in ('choice', 'multi'):
            labels = question.get('options') or []
            counts = [0] * len(labels)
            for _, value in answered:
                picks = value if isinstance(value, list) else [value]
                for pick in picks:
                    index = _as_int(pick, -1)
                    if 0 <= index < len(counts):
                        counts[index] += 1
            entry['options'] = [{
                'label': label, 'count': counts[index],
                'percent': _percent(counts[index], len(answered)),
            } for index, label in enumerate(labels)]
            entry['multiple'] = question['type'] == 'multi'
        else:
            entry['texts'] = [{'name': response['name'],
                               'value': _clean_text(value, MAX_TEXT_ANSWER)}
                              for response, value in answered][:MAX_OPEN_ANSWERS]
        items.append(entry)
    return items


def _percent(count: int, total: int) -> int:
    if not total:
        return 0
    return int(round((count / total) * 100))


def deployment_responses(conn, deployment) -> List[Dict[str, Any]]:
    rows = conn.execute(
        'SELECT * FROM QuizSurveyResponses WHERE DeploymentId = ? ORDER BY id',
        (deployment['id'],),
    ).fetchall()
    return [{
        'id': row['id'],
        'name': row['StudentName'] or '이름 없음',
        'anonymous': bool(row['IsAnonymous']),
        'exam_date': row['ExamDate'] or '',
        'submitted_at': row['SubmittedAt'],
        'duration_sec': row['DurationSec'],
        'answers': _loads(row['AnswersJson'], {}),
    } for row in rows]


def deployment_results(conn, deployment) -> Optional[Dict[str, Any]]:
    """배포 하나의 설문 결과. 설문이 없는 링크면 None."""
    survey = deployment_survey(conn, deployment)
    if not survey:
        return None
    responses = deployment_responses(conn, deployment)
    version = conn.execute(
        'SELECT * FROM QuizSurveyVersions WHERE id = ?', (survey['version_id'],)
    ).fetchone()
    # 화면 표가 문항 × 학생으로 그려질 수 있게 답을 글자로 풀어 둔다.
    for response in responses:
        response['answer_texts'] = {
            str(question['id']): _answer_text(question, response['answers'].get(str(question['id'])))
            for question in survey['questions']
        }
    return {
        'survey_id': survey['id'],
        'title': survey['title'],
        'intro': survey['intro'],
        'version_id': survey['version_id'],
        'version_no': survey['version_no'],
        'version_created_at': version['CreatedAt'] if version else '',
        'question_count': survey['question_count'],
        'response_count': len(responses),
        'questions': _distribution(survey['questions'], responses),
        'responses': responses,
    }


def survey_results(conn, survey_id: int) -> Dict[str, Any]:
    """설문 하나의 누적 결과. 문항이 바뀐 버전은 따로 나눠 센다."""
    meta = survey_meta(conn, survey_id)
    rows = conn.execute(
        '''SELECT * FROM QuizSurveyResponses WHERE SurveyId = ? ORDER BY id''', (survey_id,)
    ).fetchall()
    by_version: Dict[int, List[Dict[str, Any]]] = {}
    for row in rows:
        by_version.setdefault(_as_int(row['SurveyVersionId']), []).append({
            'id': row['id'],
            'name': row['StudentName'] or '이름 없음',
            'anonymous': bool(row['IsAnonymous']),
            'exam_date': row['ExamDate'] or '',
            'submitted_at': row['SubmittedAt'],
            'duration_sec': row['DurationSec'],
            'answers': _loads(row['AnswersJson'], {}),
        })
    versions = []
    for version_id, responses in sorted(by_version.items()):
        version = conn.execute(
            'SELECT * FROM QuizSurveyVersions WHERE id = ?', (version_id,)
        ).fetchone()
        questions = _loads(version['QuestionsJson'], []) if version else []
        if not questions:
            questions = survey_questions(conn, survey_id)
        versions.append({
            'version_id': version_id,
            'version_no': version['VersionNo'] if version else 0,
            'created_at': version['CreatedAt'] if version else '',
            'response_count': len(responses),
            'questions': _distribution(questions, responses),
        })
    deployments = conn.execute(
        '''SELECT DeploymentId AS Id, COUNT(*) AS Responses, MAX(SubmittedAt) AS LastAt
             FROM QuizSurveyResponses WHERE SurveyId = ? GROUP BY DeploymentId ORDER BY Id DESC''',
        (survey_id,),
    ).fetchall()
    deployment_names = {}
    for item in deployments:
        row = conn.execute(
            'SELECT ClassName, CreatedAt FROM QuizDeployments WHERE id = ?', (item['Id'],)
        ).fetchone()
        deployment_names[item['Id']] = row
    return {
        'survey_id': meta['id'],
        'title': meta['title'],
        'intro': meta['intro'],
        'question_count': meta['question_count'],
        'response_count': meta['response_count'],
        'deployment_count': meta['deployment_count'],
        'versions': versions,
        'deployments': [{
            'deployment_id': item['Id'],
            'class_name': (deployment_names.get(item['Id'])['ClassName']
                           if deployment_names.get(item['Id']) else ''),
            'created_at': (deployment_names.get(item['Id'])['CreatedAt']
                           if deployment_names.get(item['Id']) else ''),
            'responses': item['Responses'],
            'last_at': item['LastAt'] or '',
        } for item in deployments],
    }


def _survey_version_bundle(conn, survey_id: int, version_id: int) -> Dict[str, Any]:
    """응답에 적힌 설문 버전의 문항. 버전이 없으면 지금 문항으로 대신한다."""
    version = None
    if version_id:
        version = conn.execute(
            'SELECT * FROM QuizSurveyVersions WHERE id = ?', (version_id,)).fetchone()
    questions = _loads(version['QuestionsJson'], []) if version else []
    if not questions:
        questions = survey_questions(conn, survey_id)
    clean = []
    for index, question in enumerate(questions):
        question_type = question.get('type') or ''
        clean.append({
            'id': question.get('id'),
            'order_no': question.get('order_no') or (index + 1),
            'type': question_type,
            'type_label': question.get('type_label') or TYPE_LABELS.get(question_type, question_type),
            'prompt': question.get('prompt') or '',
            'is_required': bool(question.get('is_required')),
            'options': list(question.get('options') or []),
        })
    return {
        'version_id': version_id,
        'version_no': version['VersionNo'] if version else 0,
        'created_at': version['CreatedAt'] if version else '',
        'questions': clean,
    }


def _survey_deployment_brief(conn, deployment_id: int) -> Dict[str, Any]:
    """원본 응답 CSV에 붙일 링크(배포) 정보."""
    row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
    if not row:
        return {'deployment_id': deployment_id, 'class_name': '', 'created_at': '', 'mode': ''}
    mode = _field(row, 'Mode', '') or ''
    if mode not in ('class', 'students', 'preview', 'open'):
        mode = 'class' if _as_int(_field(row, 'ClassId', 0)) > 0 else 'preview'
    return {
        'deployment_id': deployment_id,
        'class_name': _field(row, 'ClassName', '') or '',
        'created_at': _field(row, 'CreatedAt', '') or '',
        'mode': mode,
    }


def survey_raw_responses(conn, survey_id: int) -> Dict[str, Any]:
    """설문 원본 응답. 응답 하나가 한 줄이 되도록 모든 문항 답을 글자로 풀어 준다."""
    meta = survey_meta(conn, survey_id)
    rows = conn.execute(
        'SELECT * FROM QuizSurveyResponses WHERE SurveyId = ? ORDER BY SubmittedAt, id',
        (survey_id,),
    ).fetchall()
    bundles: Dict[int, Dict[str, Any]] = {}
    deployments: Dict[int, Dict[str, Any]] = {}
    responses = []
    for row in rows:
        version_id = _as_int(row['SurveyVersionId'])
        if version_id not in bundles:
            bundles[version_id] = _survey_version_bundle(conn, survey_id, version_id)
        deployment_id = _as_int(row['DeploymentId'])
        if deployment_id not in deployments:
            deployments[deployment_id] = _survey_deployment_brief(conn, deployment_id)
        bundle = bundles[version_id]
        answers = _loads(row['AnswersJson'], {})
        responses.append({
            'id': row['id'],
            'version_id': version_id,
            'version_no': bundle['version_no'],
            'deployment_id': deployment_id,
            'deployment_name': deployments[deployment_id]['class_name'],
            'name': row['StudentName'] or '이름 없음',
            'anonymous': bool(row['IsAnonymous']),
            'exam_date': row['ExamDate'] or '',
            'submitted_at': row['SubmittedAt'] or '',
            'duration_sec': row['DurationSec'] or 0,
            'answers': {str(question['id']): _answer_text(question, answers.get(str(question['id'])))
                        for question in bundle['questions']},
        })
    return {
        'survey_id': meta['id'],
        'title': meta['title'],
        'response_count': len(responses),
        'versions': sorted(bundles.values(),
                           key=lambda item: (item['version_no'] or 0, item['version_id'])),
        'deployments': list(deployments.values()),
        'responses': responses,
    }


def save_draft_survey(conn, draft: Dict[str, Any], current_user: Dict[str, Any],
                      fallback_title: str = '') -> int:
    """초안에 적힌 설문을 새 설문으로 만든다. 문제지에 붙이는 일은 부르는 쪽이 한다."""
    raw_questions = [item for item in (draft.get('questions') or []) if isinstance(item, dict)]
    if not raw_questions:
        return 0
    if len(raw_questions) > MAX_QUESTIONS:
        raise HTTPException(status_code=400,
                            detail='설문 문항은 %d개까지 쓸 수 있습니다.' % MAX_QUESTIONS)
    validated = []
    for index, item in enumerate(raw_questions, start=1):
        try:
            validated.append(_validate_question(SurveyQuestionPayload(**item)))
        except HTTPException as error:
            raise HTTPException(status_code=400,
                                detail='설문 %d번 문항: %s' % (index, error.detail))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400,
                                detail='설문 %d번 문항 형식이 맞지 않습니다.' % index)
    title = (_clean_text(draft.get('title'), 200)
             or ((_clean_text(fallback_title, 180) or '새 문제지') + ' 설문'))
    intro = _clean_text(draft.get('intro'), 500)
    now = _iso()
    username = current_user.get('username', '')
    cursor = conn.execute(
        '''INSERT INTO QuizSurveys (Title, Intro, Note, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
           VALUES (?,?,'',?,?,?,?)''',
        (title, intro, username, username, now, now))
    survey_id = cursor.lastrowid
    for position, data in enumerate(validated, start=1):
        conn.execute(
            '''INSERT INTO QuizSurveyQuestions (SurveyId, OrderNo, Type, Prompt, OptionsJson,
                   ScaleMinLabel, ScaleMaxLabel, IsRequired)
               VALUES (?,?,?,?,?,?,?,?)''',
            (survey_id, position, data['type'], data['prompt'],
             json.dumps(data['options'], ensure_ascii=False), data['scale_min_label'],
             data['scale_max_label'], data['is_required']))
    write_audit_log('QuizSurveys', survey_id, 'INSERT', None,
                    {'Title': title, 'QuestionCount': len(validated), 'from_draft': True}, None,
                    username, current_user.get('role', ''), connection=conn)
    return survey_id


# ---------------------------------------------------------------- 요청 모델

class SurveyCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    intro: str = Field('', max_length=500)
    note: str = Field('', max_length=1000)


class SurveyUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    intro: Optional[str] = Field(None, max_length=500)
    note: Optional[str] = Field(None, max_length=1000)


class SurveyQuestionPayload(BaseModel):
    type: str
    prompt: str = Field('', max_length=500)
    options: Optional[List[str]] = None
    scale_min_label: str = Field('', max_length=40)
    scale_max_label: str = Field('', max_length=40)
    is_required: bool = True


class SurveyMoveRequest(BaseModel):
    direction: str = 'up'


# ---------------------------------------------------------------- 설문 CRUD

def _validate_question(payload: SurveyQuestionPayload) -> Dict[str, Any]:
    if payload.type not in SURVEY_TYPES:
        raise HTTPException(status_code=400, detail='알 수 없는 설문 문항 유형입니다.')
    prompt = _clean_text(payload.prompt, 500)
    if not prompt:
        raise HTTPException(status_code=400, detail='설문 문항을 적어 주세요.')
    options: List[str] = []
    if payload.type in ('choice', 'multi'):
        seen = set()
        for item in payload.options or []:
            text = _clean_text(item, 200)
            if text and text not in seen:
                seen.add(text)
                options.append(text)
        if len(options) < 2:
            raise HTTPException(status_code=400, detail='보기를 두 개 이상 적어 주세요.')
        if len(options) > MAX_OPTIONS:
            raise HTTPException(status_code=400, detail='보기는 %d개까지 쓸 수 있습니다.' % MAX_OPTIONS)
    scale_min_label = ''
    scale_max_label = ''
    if payload.type == 'scale':
        scale_min_label = _clean_text(payload.scale_min_label, 40) or DEFAULT_SCALE_MIN_LABEL
        scale_max_label = _clean_text(payload.scale_max_label, 40) or DEFAULT_SCALE_MAX_LABEL
    return {
        'type': payload.type,
        'prompt': prompt,
        'options': options,
        'scale_min_label': scale_min_label,
        'scale_max_label': scale_max_label,
        'is_required': 1 if payload.is_required else 0,
    }


def _renumber(conn, survey_id: int) -> None:
    rows = conn.execute(
        'SELECT id, OrderNo FROM QuizSurveyQuestions WHERE SurveyId = ? ORDER BY OrderNo, id',
        (survey_id,),
    ).fetchall()
    for position, item in enumerate(rows, start=1):
        if item['OrderNo'] != position:
            conn.execute('UPDATE QuizSurveyQuestions SET OrderNo = ? WHERE id = ?',
                         (position, item['id']))


@router.get('/surveys')
def list_surveys(q: str = '', current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        sql = '''SELECT s.*,
                   (SELECT COUNT(*) FROM QuizSurveyQuestions qs WHERE qs.SurveyId = s.id) AS QuestionCount,
                   (SELECT COUNT(*) FROM QuizSurveyResponses r WHERE r.SurveyId = s.id) AS ResponseCount
                 FROM QuizSurveys s'''
        clauses, params = [], []
        if q.strip():
            clauses.append('(s.Title LIKE ? OR s.Intro LIKE ?)')
            like = '%' + q.strip() + '%'
            params.extend([like, like])
        if clauses:
            sql += ' WHERE ' + ' AND '.join(clauses)
        sql += ' ORDER BY s.id DESC'
        rows = conn.execute(sql, params).fetchall()
        return {'items': [{
            'id': item['id'],
            'title': item['Title'],
            'intro': item['Intro'],
            'question_count': item['QuestionCount'],
            'response_count': item['ResponseCount'],
            'deployment_count': _deployment_count(conn, item['id']),
            'updated_at': item['UpdatedAt'],
            'created_by': item['CreatedBy'],
        } for item in rows]}
    finally:
        conn.close()


@router.post('/surveys')
def create_survey(payload: SurveyCreate, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        now = _iso()
        cursor = conn.execute(
            '''INSERT INTO QuizSurveys (Title, Intro, Note, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?)''',
            (_clean_text(payload.title, 200) or '새 설문', _clean_text(payload.intro, 500),
             _clean_text(payload.note, 1000), current_user['username'],
             current_user['username'], now, now),
        )
        write_audit_log('QuizSurveys', cursor.lastrowid, 'INSERT', None,
                        {'Title': _clean_text(payload.title, 200) or '새 설문'}, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return survey_meta(conn, cursor.lastrowid)
    finally:
        conn.close()


@router.get('/surveys/{survey_id}')
def get_survey(survey_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        data = survey_meta(conn, survey_id)
        data['questions'] = survey_questions(conn, survey_id)
        return data
    finally:
        conn.close()


@router.put('/surveys/{survey_id}')
def update_survey(survey_id: int, payload: SurveyUpdate,
                  current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        before = survey_meta(conn, survey_id)
        fields, params = [], []
        if payload.title is not None:
            fields.append('Title = ?')
            params.append(_clean_text(payload.title, 200) or before['title'])
        if payload.intro is not None:
            fields.append('Intro = ?')
            params.append(_clean_text(payload.intro, 500))
        if payload.note is not None:
            fields.append('Note = ?')
            params.append(_clean_text(payload.note, 1000))
        if not fields:
            return before
        fields.append('UpdatedBy = ?')
        params.append(current_user['username'])
        fields.append('UpdatedAt = ?')
        params.append(_iso())
        params.append(survey_id)
        conn.execute('UPDATE QuizSurveys SET ' + ', '.join(fields) + ' WHERE id = ?', params)
        after = survey_meta(conn, survey_id)
        changed = [key for key in after if before.get(key) != after.get(key)]
        write_audit_log('QuizSurveys', survey_id, 'UPDATE', before, after, changed,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        after['questions'] = survey_questions(conn, survey_id)
        return after
    finally:
        conn.close()


@router.delete('/surveys/{survey_id}')
def delete_survey(survey_id: int, force: bool = False,
                  current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = require_survey(conn, survey_id)
        responses = conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyResponses WHERE SurveyId = ?', (survey_id,)
        ).fetchone()[0]
        deployments = _deployment_count(conn, survey_id)
        if not force and (responses or deployments):
            parts = []
            if deployments:
                parts.append('낸 링크가 %d개' % deployments)
            if responses:
                parts.append('응답이 %d건' % responses)
            raise HTTPException(
                status_code=400,
                detail='이 설문은 ' + ', '.join(parts) + ' 있습니다. 그래도 지우려면 확인이 필요합니다.')
        write_audit_log('QuizSurveys', survey_id, 'DELETE',
                        {'Title': row['Title'], 'responses': responses,
                         'deployments': deployments}, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.execute('DELETE FROM QuizSurveyResponses WHERE SurveyId = ?', (survey_id,))
        conn.execute('DELETE FROM QuizSurveyVersions WHERE SurveyId = ?', (survey_id,))
        conn.execute('DELETE FROM QuizSurveyQuestions WHERE SurveyId = ?', (survey_id,))
        conn.execute('DELETE FROM QuizSurveys WHERE id = ?', (survey_id,))
        conn.commit()
        return {'ok': True, 'deleted_responses': responses}
    finally:
        conn.close()


@router.post('/surveys/{survey_id}/duplicate')
def duplicate_survey(survey_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        source = require_survey(conn, survey_id)
        now = _iso()
        cursor = conn.execute(
            '''INSERT INTO QuizSurveys (Title, Intro, Note, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES (?,?,?,?,?,?,?)''',
            (_clean_text(source['Title'] + ' (복제)', 200), source['Intro'], source['Note'],
             current_user['username'], current_user['username'], now, now),
        )
        new_id = cursor.lastrowid
        for item in conn.execute(
            'SELECT * FROM QuizSurveyQuestions WHERE SurveyId = ? ORDER BY OrderNo, id', (survey_id,)
        ).fetchall():
            conn.execute(
                '''INSERT INTO QuizSurveyQuestions (SurveyId, OrderNo, Type, Prompt, OptionsJson,
                       ScaleMinLabel, ScaleMaxLabel, IsRequired)
                   VALUES (?,?,?,?,?,?,?,?)''',
                (new_id, item['OrderNo'], item['Type'], item['Prompt'], item['OptionsJson'],
                 item['ScaleMinLabel'], item['ScaleMaxLabel'], item['IsRequired']),
            )
        write_audit_log('QuizSurveys', new_id, 'INSERT', None,
                        {'Title': source['Title'], 'copied_from': survey_id}, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return survey_meta(conn, new_id)
    finally:
        conn.close()


# ---------------------------------------------------------------- 설문 문항 CRUD

@router.post('/surveys/{survey_id}/questions')
def add_survey_question(survey_id: int, payload: SurveyQuestionPayload,
                        current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        count = conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyQuestions WHERE SurveyId = ?', (survey_id,)
        ).fetchone()[0]
        if count >= MAX_QUESTIONS:
            raise HTTPException(status_code=400,
                                detail='설문 문항은 %d개까지 쓸 수 있습니다.' % MAX_QUESTIONS)
        data = _validate_question(payload)
        order_no = conn.execute(
            'SELECT COALESCE(MAX(OrderNo), 0) + 1 FROM QuizSurveyQuestions WHERE SurveyId = ?',
            (survey_id,),
        ).fetchone()[0]
        cursor = conn.execute(
            '''INSERT INTO QuizSurveyQuestions (SurveyId, OrderNo, Type, Prompt, OptionsJson,
                   ScaleMinLabel, ScaleMaxLabel, IsRequired)
               VALUES (?,?,?,?,?,?,?,?)''',
            (survey_id, order_no, data['type'], data['prompt'],
             json.dumps(data['options'], ensure_ascii=False), data['scale_min_label'],
             data['scale_max_label'], data['is_required']),
        )
        write_audit_log('QuizSurveyQuestions', cursor.lastrowid, 'INSERT', None,
                        {'SurveyId': survey_id, 'Type': data['type'], 'Prompt': data['prompt']},
                        None, current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        row = conn.execute('SELECT * FROM QuizSurveyQuestions WHERE id = ?',
                           (cursor.lastrowid,)).fetchone()
        return _question_row(row)
    finally:
        conn.close()


@router.put('/surveys/{survey_id}/questions/{question_id}')
def update_survey_question(survey_id: int, question_id: int, payload: SurveyQuestionPayload,
                           current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        row = conn.execute(
            'SELECT * FROM QuizSurveyQuestions WHERE id = ? AND SurveyId = ?',
            (question_id, survey_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='설문 문항을 찾을 수 없습니다.')
        before = _question_row(row)
        data = _validate_question(payload)
        conn.execute(
            '''UPDATE QuizSurveyQuestions SET Type = ?, Prompt = ?, OptionsJson = ?,
                   ScaleMinLabel = ?, ScaleMaxLabel = ?, IsRequired = ? WHERE id = ?''',
            (data['type'], data['prompt'], json.dumps(data['options'], ensure_ascii=False),
             data['scale_min_label'], data['scale_max_label'], data['is_required'], question_id),
        )
        after = _question_row(conn.execute(
            'SELECT * FROM QuizSurveyQuestions WHERE id = ?', (question_id,)).fetchone())
        changed = [key for key in after if before.get(key) != after.get(key)]
        write_audit_log('QuizSurveyQuestions', question_id, 'UPDATE', before, after, changed,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return after
    finally:
        conn.close()


@router.delete('/surveys/{survey_id}/questions/{question_id}')
def delete_survey_question(survey_id: int, question_id: int,
                           current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        row = conn.execute(
            'SELECT * FROM QuizSurveyQuestions WHERE id = ? AND SurveyId = ?',
            (question_id, survey_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='설문 문항을 찾을 수 없습니다.')
        before = _question_row(row)
        conn.execute('DELETE FROM QuizSurveyQuestions WHERE id = ?', (question_id,))
        _renumber(conn, survey_id)
        write_audit_log('QuizSurveyQuestions', question_id, 'DELETE', before, None, None,
                        current_user['username'], current_user.get('role', ''), connection=conn)
        conn.commit()
        return {'ok': True}
    finally:
        conn.close()


@router.post('/surveys/{survey_id}/questions/{question_id}/move')
def move_survey_question(survey_id: int, question_id: int, payload: SurveyMoveRequest,
                         current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        rows = conn.execute(
            'SELECT id FROM QuizSurveyQuestions WHERE SurveyId = ? ORDER BY OrderNo, id',
            (survey_id,),
        ).fetchall()
        ids = [item['id'] for item in rows]
        if question_id not in ids:
            raise HTTPException(status_code=404, detail='설문 문항을 찾을 수 없습니다.')
        index = ids.index(question_id)
        target = index - 1 if payload.direction == 'up' else index + 1
        if 0 <= target < len(ids):
            ids[index], ids[target] = ids[target], ids[index]
            for position, item_id in enumerate(ids, start=1):
                conn.execute('UPDATE QuizSurveyQuestions SET OrderNo = ? WHERE id = ?',
                             (position, item_id))
            write_audit_log('QuizSurveyQuestions', question_id, 'UPDATE', None,
                            {'SurveyId': survey_id, 'direction': payload.direction}, ['OrderNo'],
                            current_user['username'], current_user.get('role', ''), connection=conn)
            conn.commit()
        return {'ok': True, 'questions': survey_questions(conn, survey_id)}
    finally:
        conn.close()


@router.get('/surveys/{survey_id}/responses')
def get_survey_responses(survey_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        return survey_raw_responses(conn, survey_id)
    finally:
        conn.close()


@router.get('/surveys/{survey_id}/results')
def get_survey_results(survey_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        return survey_results(conn, survey_id)
    finally:
        conn.close()


# ---------------------------------------------------------------- 읽기 전·후 비교

def _survey_side(conn, deployment_id: int) -> Optional[Dict[str, Any]]:
    """배포 하나의 설문 문항과 응답. 비교 화면이 두 배포를 나란히 볼 때 쓴다."""
    row = conn.execute('SELECT * FROM QuizDeployments WHERE id = ?', (deployment_id,)).fetchone()
    if not row:
        return None
    version_id = _as_int(_field(row, 'SurveyVersionId'))
    version = conn.execute('SELECT * FROM QuizSurveyVersions WHERE id = ?', (version_id,)).fetchone()
    questions = _loads(version['QuestionsJson'], []) if version else []
    responses = [{
        'id': item['id'],
        'student_row_id': item['StudentRowId'],
        'name': item['StudentName'] or '이름 없음',
        'anonymous': bool(item['IsAnonymous']),
        'submitted_at': item['SubmittedAt'],
        'answers': _loads(item['AnswersJson'], {}),
    } for item in conn.execute(
        'SELECT * FROM QuizSurveyResponses WHERE DeploymentId = ? ORDER BY id', (deployment_id,)
    ).fetchall()]
    return {
        'deployment_id': deployment_id,
        'class_name': row['ClassName'] or '',
        'created_at': row['CreatedAt'],
        'closes_at': row['ClosesAt'],
        'version_id': version_id,
        'version_no': version['VersionNo'] if version else 0,
        'questions': questions,
        'responses': responses,
    }


def _compare_key(response: Dict[str, Any]) -> str:
    """같은 학생인지 맞추는 열쇠. 학생으로 낸 응답은 학생 번호로, 익명은 이름으로 맞춘다."""
    if response.get('student_row_id'):
        return 's:%s' % response['student_row_id']
    return 'a:%s' % (response.get('name') or '')


def survey_comparison(conn, survey_id: int, before_id: int = 0, after_id: int = 0) -> Dict[str, Any]:
    """같은 설문을 두 번 받았을 때 무엇이 달라졌는지 본다(읽기 전·후)."""
    meta = survey_meta(conn, survey_id)
    rows = conn.execute(
        '''SELECT DeploymentId, MIN(SubmittedAt) AS FirstAt, COUNT(*) AS Responses
             FROM QuizSurveyResponses WHERE SurveyId = ?
             GROUP BY DeploymentId ORDER BY FirstAt, DeploymentId''',
        (survey_id,),
    ).fetchall()
    options = []
    for item in rows:
        deployment = conn.execute(
            'SELECT ClassName, CreatedAt FROM QuizDeployments WHERE id = ?', (item['DeploymentId'],)
        ).fetchone()
        options.append({
            'deployment_id': item['DeploymentId'],
            'class_name': deployment['ClassName'] if deployment else '',
            'created_at': deployment['CreatedAt'] if deployment else item['FirstAt'],
            'response_count': item['Responses'],
            'first_at': item['FirstAt'],
        })
    available = [item['deployment_id'] for item in options]
    if not before_id or before_id not in available:
        before_id = available[0] if available else 0
    if not after_id or after_id not in available:
        after_id = available[-1] if available else 0

    before = _survey_side(conn, before_id) if before_id else None
    after = _survey_side(conn, after_id) if after_id else None
    result: Dict[str, Any] = {
        'survey_id': meta['id'],
        'title': meta['title'],
        'deployments': options,
        'before': None,
        'after': None,
        'same_version': False,
        'matched_count': 0,
        'only_before': [],
        'only_after': [],
        'questions': [],
        'students': [],
    }
    if not before or not after or before_id == after_id:
        return result

    def side_brief(side):
        return {
            'deployment_id': side['deployment_id'],
            'class_name': side['class_name'],
            'created_at': side['created_at'],
            'version_no': side['version_no'],
            'response_count': len(side['responses']),
        }

    result['before'] = side_brief(before)
    result['after'] = side_brief(after)
    result['same_version'] = bool(before['version_id']) and before['version_id'] == after['version_id']

    before_map = {_compare_key(item): item for item in before['responses']}
    after_map = {_compare_key(item): item for item in after['responses']}
    matched = [key for key in before_map if key in after_map]
    result['matched_count'] = len(matched)
    result['only_before'] = [before_map[key]['name'] for key in before_map if key not in after_map]
    result['only_after'] = [after_map[key]['name'] for key in after_map if key not in before_map]

    def answer_text(question, response):
        return _answer_text(question, (response or {}).get('answers', {}).get(str(question['id'])))

    if result['same_version']:
        for question in before['questions']:
            entry = {
                'id': question['id'],
                'prompt': question['prompt'],
                'type': question['type'],
                'type_label': TYPE_LABELS.get(question['type'], question['type']),
                'changed': sum(1 for key in matched
                               if answer_text(question, before_map[key])
                               != answer_text(question, after_map[key])),
            }
            if question['type'] in ('choice', 'multi', 'scale'):
                labels = ([str(number) for number in range(SCALE_MIN, SCALE_MAX + 1)]
                          if question['type'] == 'scale' else (question.get('options') or []))
                counts_before = [0] * len(labels)
                counts_after = [0] * len(labels)
                for side, counts in ((before, counts_before), (after, counts_after)):
                    for response in side['responses']:
                        value = response['answers'].get(str(question['id']))
                        if value in (None, '', []):
                            continue
                        picks = value if isinstance(value, list) else [value]
                        for pick in picks:
                            index = _as_int(pick, -1)
                            if question['type'] == 'scale':
                                index = index - SCALE_MIN
                            if 0 <= index < len(counts):
                                counts[index] += 1
                total_before = len(before['responses']) or 0
                total_after = len(after['responses']) or 0
                entry['options'] = [{
                    'label': label,
                    'before': counts_before[index],
                    'after': counts_after[index],
                    'before_percent': _percent(counts_before[index], total_before),
                    'after_percent': _percent(counts_after[index], total_after),
                } for index, label in enumerate(labels)]
            else:
                entry['texts'] = [{
                    'name': before_map[key]['name'],
                    'before': answer_text(question, before_map[key]),
                    'after': answer_text(question, after_map[key]),
                } for key in matched]
            result['questions'].append(entry)
        for key in matched:
            result['students'].append({
                'name': before_map[key]['name'],
                'anonymous': before_map[key]['anonymous'] or after_map[key]['anonymous'],
                'changed': sum(1 for question in before['questions']
                               if answer_text(question, before_map[key])
                               != answer_text(question, after_map[key])),
                'before': {str(question['id']): answer_text(question, before_map[key])
                            for question in before['questions']},
                'after': {str(question['id']): answer_text(question, after_map[key])
                           for question in before['questions']},
            })
    return result


@router.get('/surveys/{survey_id}/comparison')
def get_survey_comparison(survey_id: int, before_deployment_id: int = 0,
                          after_deployment_id: int = 0,
                          current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        require_survey(conn, survey_id)
        return survey_comparison(conn, survey_id, before_deployment_id, after_deployment_id)
    finally:
        conn.close()


# ---------------------------------------------------------------- 학생별 설문 응답

def _student_rowid(conn, student_id: int) -> Optional[int]:
    """학생 상세가 주는 값이 rowid 인지 Id 인지 둘 다 받아 준다(rowid 우선)."""
    target = _as_int(student_id)
    row = conn.execute(
        'SELECT rowid AS RowId FROM Students WHERE rowid = ? OR Id = ? '
        'ORDER BY (rowid = ?) DESC LIMIT 1',
        (target, target, target),
    ).fetchone()
    return row['RowId'] if row else None


@router.get('/students/{student_id}/survey-responses')
def student_survey_responses(student_id: int, limit: int = 10,
                             current_user: Dict[str, Any] = Depends(get_current_user)):
    """학생이 낸 설문 응답. 익명으로 냈다가 나중에 학생으로 연결한 응답도 함께 준다."""
    conn = get_db_connection()
    try:
        student_row_id = _student_rowid(conn, student_id)
        if student_row_id is None:
            raise HTTPException(status_code=404, detail='학생을 찾을 수 없습니다.')
        rows = conn.execute(
            '''SELECT r.* FROM QuizSurveyResponses r
               WHERE r.StudentRowId = ?
                  OR EXISTS (SELECT 1 FROM QuizAttempts a
                             WHERE a.DeploymentId = r.DeploymentId
                               AND a.LinkedStudentRowId = ? AND a.IsAnonymous = 1
                               AND a.StudentName = r.StudentName AND a.ExamDate = r.ExamDate)
               ORDER BY r.id DESC LIMIT ?''',
            (student_row_id, student_row_id, max(1, min(50, _as_int(limit, 10)))),
        ).fetchall()
        items = []
        for row in rows:
            survey = survey_row(conn, row['SurveyId'])
            version = conn.execute(
                'SELECT VersionNo, QuestionsJson FROM QuizSurveyVersions WHERE id = ?',
                (row['SurveyVersionId'],),
            ).fetchone()
            questions = _loads(version['QuestionsJson'], []) if version else []
            answers = _loads(row['AnswersJson'], {})
            deployment = conn.execute(
                'SELECT ClassName FROM QuizDeployments WHERE id = ?', (row['DeploymentId'],)
            ).fetchone()
            items.append({
                'id': row['id'],
                'survey_id': row['SurveyId'],
                'survey_title': survey['Title'] if survey else '',
                'deployment_id': row['DeploymentId'],
                'class_name': deployment['ClassName'] if deployment else '',
                'submitted_at': row['SubmittedAt'],
                'version_no': version['VersionNo'] if version else 0,
                'answers': [{
                    'question_id': question['id'],
                    'prompt': question['prompt'],
                    'type': question['type'],
                    'type_label': TYPE_LABELS.get(question['type'], question['type']),
                    'text': _answer_text(question, answers.get(str(question['id']))),
                } for question in questions],
            })
        return {'student_row_id': student_row_id, 'items': items}
    finally:
        conn.close()
