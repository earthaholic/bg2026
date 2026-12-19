import os
import io
import csv
import re
from lesson_sessions import lesson_session_key, group_payroll_sessions
from payroll_basis import load_payroll_basis
import json
import logging
import zipfile
from threading import RLock
from difflib import SequenceMatcher
from datetime import datetime, timedelta
from typing import Optional, Dict, Any, List, Literal
from fastapi import FastAPI, Depends, HTTPException, Query, Request, status, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.responses import HTMLResponse, PlainTextResponse, StreamingResponse, JSONResponse
from pydantic import BaseModel, StrictInt, StrictBool, StrictStr

from config import settings
from database import (
    init_system_tables,
    refresh_book_student_counts,
    advance_student_grades,
    get_user_by_username,
    verify_password,
    get_all_tables,
    get_table_schema,
    fetch_table_data,
    fetch_all_table_data_for_export,
    insert_table_row,
    update_table_row,
    delete_table_row,
    batch_delete_table_rows,
    execute_raw_sql,
    get_db_connection,
    list_all_users,
    get_user_by_id,
    create_user,
    update_user_password,
    update_user_role,
    delete_user,
    create_class,
    update_class,
    delete_class,
    get_class_by_id,
    search_classes,
    set_class_students,
    validate_class_student_assignments,
    move_class_student,
    get_class_students,
    _attach_student_record_coverage,
    student_record_coverage_filter,
    get_class_student_ids,
    get_teacher_options,
    write_audit_log,
    get_record_snapshot,
    get_audit_logs,
    get_audit_username_options
)
from auth import create_access_token, get_current_user, get_current_admin, get_current_staff
from studylog_permissions import (effective_teacher, mutation_permission,
                                  payroll_lesson_type_permission,
                                  payroll_record_delete_permission, validate_teacher_update)
from studylog_dates import ensure_not_future_studied_day, future_studied_day_message, is_future_studied_day, kst_today
from similarity import normalize_key, classify_match
from teacher_assignment import parse_assignment_file, assignment_context, assignment_candidates, match_assignment, fingerprint
from teacher_assignment import MAX_ASSIGNMENT_ROWS
from activity import router as activity_router, activity_middleware, init_activity_tables
from csv_class_links import router as csv_class_links_router
from studylog_completion import router as studylog_completion_router
from tuition_collection import router as tuition_collection_router, init_tuition_collection_tables
import gdrive
import quiz_guide
from quiz import router as quiz_router, public_router as quiz_public_router, init_quiz_tables
from quiz_survey import router as quiz_survey_router
from quiz_banner import router as quiz_banner_router
from consultation_payroll import router as consultation_router, payroll_consultation_rows, freeze_payroll_consultations
from jose import jwt
from mcp_read_api import router as mcp_read_router
from read_only_context import ReadOnlyContextMiddleware

app = FastAPI(
    title="한국토론교육연구협회 - 꿈꾸는봄결 데이터 관리 시스템",
    version="2.0.0"
)

app.middleware("http")(activity_middleware)
app.add_middleware(ReadOnlyContextMiddleware)
from mcp_tokens import router as mcp_token_router, init_mcp_token_tables, TokenNoStoreMiddleware
app.add_middleware(TokenNoStoreMiddleware)
app.include_router(mcp_token_router)
app.include_router(mcp_read_router)
app.include_router(consultation_router)
app.include_router(activity_router)
app.include_router(csv_class_links_router)
app.include_router(studylog_completion_router)
app.include_router(tuition_collection_router)
app.include_router(quiz_router)
app.include_router(quiz_survey_router)
app.include_router(quiz_banner_router)
app.include_router(quiz_public_router)

# Mount static & template files
base_dir = os.path.dirname(os.path.abspath(__file__))
static_dir = os.path.join(base_dir, "static")
templates_dir = os.path.join(base_dir, "templates")

os.makedirs(static_dir, exist_ok=True)
os.makedirs(os.path.join(static_dir, "css"), exist_ok=True)
os.makedirs(os.path.join(static_dir, "js"), exist_ok=True)
os.makedirs(templates_dir, exist_ok=True)

app.mount("/static", StaticFiles(directory=static_dir), name="static")
templates = Jinja2Templates(directory=templates_dir)

# Initialize System DB Tables on Startup
@app.on_event("startup")
def on_startup():
    init_system_tables()
    init_mcp_token_tables()
    init_activity_tables()
    init_tuition_collection_tables()
    init_tuition_refund_tables()
    init_quiz_tables()
    advance_student_grades()

# Pydantic Schemas



class LoginRequest(BaseModel):
    username: str
    password: str

class UserCreateRequest(BaseModel):
    name: str
    username: str
    password: str
    role: str

class UserNameUpdateRequest(BaseModel):
    name: str

class UserTeacherVisibilityRequest(BaseModel):
    hidden_from_teacher_options: StrictBool


class UserPayrollExclusionRequest(BaseModel):
    excluded_from_payroll: StrictBool


class UserPasswordResetRequest(BaseModel):
    password: str

class UserRoleUpdateRequest(BaseModel):
    role: str

class RowDataRequest(BaseModel):
    data: Dict[str, Any]


class StudyLogBulkDeleteRequest(BaseModel):
    log_ids: List[StrictInt]
    confirmation: str


class StudyLogBulkTransferRequest(BaseModel):
    log_ids: List[StrictInt]
    target_student_id: StrictInt
    confirmation: str

class RowUpdateRequest(BaseModel):
    pk_col: str
    pk_val: Any
    data: Dict[str, Any]

class RowDeleteRequest(BaseModel):
    pk_col: str
    pk_val: Any

class BatchDeleteRequest(BaseModel):
    pk_col: str
    pk_vals: List[Any]

class SQLExecuteRequest(BaseModel):
    query: str

class StudyLogCsvRow(BaseModel):
    row_number: int
    student_name: str
    book_title: str
    studied_day: str
    lesson_content: Optional[str] = ""
    student_id: Optional[int] = None
    book_id: Optional[int] = None

class StudyLogCsvRequest(BaseModel):
    source_file: Optional[str] = ""
    rows: List[StudyLogCsvRow]

class UserBookRegisterRequest(BaseModel):
    Title: str
    Author: Optional[str] = ""
    Publisher: Optional[str] = ""
    Subject: Optional[str] = ""
    Target: Optional[str] = ""
    BookLength: Optional[int] = 0
    Voca: Optional[int] = 0
    Metaphor: Optional[int] = 0
    HasQuiz: Optional[int] = 0
    HasReadingQuestion: Optional[int] = 0
    HasReadingAnswer: Optional[int] = 0
    HasWritingQuestion: Optional[int] = 0
    HasWritingAnswer: Optional[int] = 0
    HasAdvancedMaterial: Optional[int] = 0
    HasDebateMaterial: Optional[int] = 0
    IsPaperbookExist: Optional[int] = 0
    IsPdfExist: Literal[0, 1, 2] = 0
    IsYes24Exist: Optional[int] = 0
    IsMillieExist: Optional[int] = 0
    Desc: Optional[str] = ""

class BookMaterialRequestCreate(BaseModel):
    RequestType: str
    BookId: Optional[int] = None
    BookData: Optional[UserBookRegisterRequest] = None
    BookCategory: str
    MaterialFields: List[str]
    PdfStatus: Literal[1, 2] = 1

class BookMaterialRequestReview(BaseModel):
    Status: str
    RejectReason: Optional[str] = ""

class BookMaterialRequestReviewDate(BaseModel):
    ReviewedDate: str
    ExpectedReviewedAt: str

class BookMaterialPayRateRequest(BaseModel):
    BookCategory: str
    UnitAmount: int
    EffectiveFrom: str

class UserStudentRegisterRequest(BaseModel):
    Name: str
    Sex: Optional[str] = ""
    Birthday: Optional[str] = "1970-01-01"
    Grade: Optional[str] = ""
    School: Optional[str] = ""
    Referrer: Optional[str] = ""
    IsClassEnded: Optional[int] = 0
    Description: Optional[str] = ""

class UserStudyLogRegisterRequest(BaseModel):
    StudentId: Optional[int] = None
    StudentIds: Optional[List[int]] = []
    BookId: Optional[int] = None
    BookIds: Optional[List[int]] = []
    StudiedDay: str
    IsSpecial: Optional[bool] = False
    LessonContent: Optional[str] = ""
    Description: Optional[str] = ""
    ClassId: Optional[int] = None
    PayrollCategoryId: Optional[int] = None
    ActualTeacherUsername: Optional[str] = ""

class ClassRequest(BaseModel):
    ClassName: str
    TeacherUsername: str
    DayOfWeek: str
    StartTime: Optional[str] = ""
    StudentIds: List[int] = []
    StudentIsSpecial: Optional[Dict[int, bool]] = {}
    CategoryId: Optional[int] = None

class ClassCategoryRequest(BaseModel):
    CategoryId: int

class ClassStudentMoveRequest(BaseModel):
    StudentId: int
    TargetClassId: int

class StudentPauseRequest(BaseModel):
    IsPaused: bool

class TuitionRefundRequest(BaseModel):
    payment_id: int
    refund_date: str
    refund_lessons: int = 0
    refund_amount: int = 0
    reason: str = ""

class ClassEndedRequest(BaseModel):
    IsEnded: bool

class ClassStudyLogItem(BaseModel):
    StudentId: int
    include: bool = True
    is_special: bool = False
    Description: Optional[str] = ""
    AbsenceReason: Optional[str] = ""
    # 이 수업에 배정되지 않은 학생을 함께 등록할 때만 staff가 명시적으로 지정한다.
    allow_not_assigned: bool = False

class ClassStudyLogBatchRequest(BaseModel):
    BookId: Optional[int] = None
    BookIds: Optional[List[int]] = []
    StudiedDay: str
    LessonContent: Optional[str] = ""
    logs: List[ClassStudyLogItem] = []
    ActualTeacherUsername: Optional[str] = ""
    IsCancelled: bool = False
    CancellationReason: Optional[str] = ""

class PayRateRequest(BaseModel):
    CategoryId: int
    GradeGroup: str
    UnitAmount: int
    EffectiveFrom: str

class SpecialLessonPayRateRequest(BaseModel):
    UnitAmount: int
    EffectiveFrom: str

class PayrollClaimRequest(BaseModel):
    PayrollMonth: str
    ClaimDate: str
    ItemName: str
    Amount: int
    Description: Optional[str] = ""
    TeacherUsername: Optional[str] = ""

class PayrollSessionTransferItem(BaseModel):
    ClassId: int
    StudiedDay: str

class PayrollSessionTransferRequest(BaseModel):
    PayrollMonth: str
    SourceTeacherUsername: str
    TargetTeacherUsername: str
    Sessions: List[PayrollSessionTransferItem]

class PayrollExclusionRequest(BaseModel):
    PayrollMonth: str
    TeacherUsername: str
    StudentRowId: int
    StudiedDay: str
    LogIds: List[int]
    Excluded: bool
    Reason: str = ""

class PayrollRecordDeleteRequest(BaseModel):
    PayrollMonth: str
    TeacherUsername: str = ""
    LogIds: List[StrictInt]
    Confirmation: str = ""


class PayrollLessonTypeRequest(BaseModel):
    PayrollMonth: str
    TeacherUsername: str = ""
    LogIds: List[StrictInt]
    IsSpecial: bool
    Confirmation: str = ""


class TuitionFeeSettingRequest(BaseModel):
    ClassType: str
    PaidLessons: int
    DefaultFee: int

class TuitionPaymentRequest(BaseModel):
    StudentId: int
    ClassType: str
    PaidLessons: int
    ServiceLessons: int = 0
    StartDate: str = ""
    PaidDate: str
    FeeAmount: int
    Memo: Optional[str] = ""

TUITION_CLASS_TYPES = (
    "초등부 독서반", "초등부 기초글쓰기반", "초등부 토론반",
    "중등부 독서반", "중등부 기초글쓰기반", "중등부 토론반", "심화반"
)

def _validate_tuition_values(class_type: str, paid_lessons: int, service_lessons: int = 0, fee_amount: int = 0):
    if class_type not in TUITION_CLASS_TYPES:
        raise HTTPException(status_code=400, detail="올바른 반 정보를 선택해 주세요.")
    if paid_lessons not in (0, 10, 20, 30):
        raise HTTPException(status_code=400, detail="결제차시는 0, 10, 20, 30회 중에서 선택해 주세요.")
    if not 0 <= service_lessons <= 10:
        raise HTTPException(status_code=400, detail="서비스차시는 0~10회 사이로 입력해 주세요.")
    if fee_amount < 0:
        raise HTTPException(status_code=400, detail="수업료는 0원 이상으로 입력해 주세요.")

def _tuition_cycle_anchor(payment: Dict[str, Any]) -> str:
    """결제 주기의 기준일을 돌려준다.

    차시 시작일은 학습 기록으로 채워지기 전까지 비어 있으므로,
    그동안은 납부일을 주기 기준일로 사용한다.
    """
    start = (payment.get("StartDate") or "").strip()[:10]
    if start:
        return start
    return (payment.get("PaidDate") or "").strip()[:10]


def _tuition_cycle_anchor_sql(prefix: str = "") -> str:
    """SQL에서 같은 기준일을 계산한다. Python 쪽 `_tuition_cycle_anchor`와 같은 규칙이다."""
    return (f"COALESCE(NULLIF(TRIM(COALESCE({prefix}\"StartDate\", '')), ''), "
            f"SUBSTR(TRIM(COALESCE({prefix}\"PaidDate\", '')), 1, 10), '')")


def _first_general_lesson_day(
    cursor: Any,
    student_row_id: int,
    student_id: Any,
    student_name: str,
    start_date: str,
    end_date: str
) -> Optional[str]:
    """기간 안에서 실제 차시로 세는 첫 수업일을 찾는다. 특강·휴강은 세지 않는다."""
    days = _general_lesson_days(cursor, student_row_id, student_id, student_name, start_date, end_date)
    return days[0] if days else None


def _general_lesson_days(
    cursor: Any,
    student_row_id: int,
    student_id: Any,
    student_name: str,
    start_date: str,
    end_date: str,
    include_end: bool = True
) -> List[str]:
    """기간 안에서 차시로 세는 수업일을 순서대로 돌린다. 같은 날짜·같은 내용의 복수 도서는 한 차시다."""
    if not start_date or not end_date:
        return []
    end_operator = "<=" if include_end else "<"
    cursor.execute(f'''SELECT rowid AS row_id, "StudiedDay", COALESCE("LessonContent", '') AS "LessonContent"
                       FROM "StudyLogs"
                       WHERE ("StudentId" = ? OR "StudentId" = ? OR "StudentId" = ? OR "StudentId" = ?)
                         AND "StudiedDay" >= ? AND "StudiedDay" {end_operator} ?
                         AND COALESCE("IsSpecial", 0) = 0
                         AND NOT EXISTS (
                             SELECT 1 FROM "Books" b
                             WHERE (b.rowid = "StudyLogs"."BookId" OR b."Id" = "StudyLogs"."BookId")
                               AND TRIM(b."Title") IN ('휴일', '휴강')
                         )
                       ORDER BY "StudiedDay", rowid''',
                   (student_row_id, str(student_row_id), student_id, student_name, start_date, end_date))
    seen = set()
    days: List[str] = []
    for row in cursor.fetchall():
        lesson_content = (row["LessonContent"] or "").strip()
        key = (row["StudiedDay"], lesson_content) if lesson_content else ("__single__", row["row_id"])
        if key in seen:
            continue
        seen.add(key)
        days.append(str(row["StudiedDay"])[:10])
    return days


def _payment_provided_lessons(payment: Dict[str, Any]) -> int:
    return int(payment.get("PaidLessons") or 0) + int(payment.get("ServiceLessons") or 0)


# 잘못 입력된 아주 옛 날짜(예: 1970-01-01)는 차시 시작일 기준에서 뺀다.
TUITION_START_DATE_FLOOR = "2000-01-01"


def _resolve_tuition_cycle_starts(
    conn: Any,
    cursor: Any,
    student: Dict[str, Any],
    reference_day: str,
    persist: bool = True
) -> Dict[int, str]:
    """학생의 결제 주기 시작일을 오래된 결제부터 차례로 정한다.

    차시 시작일이 비어 있는 결제는 이전 결제 주기의 차시를 다 쓴 다음 첫 수업일로 기록한다.
    납부가 수업보다 늦어도 이미 진행한 차시가 새 주기의 1차시부터로 잡힌다.
    학생의 첫 결제는 그 학생의 첫 수업일을 쓰고, 학습 기록이 없으면 비워 둔다.
    """
    student_row_id = student["row_id"]
    student_id = student.get("Id", student_row_id)
    student_name = student.get("Name", "")
    anchor = _tuition_cycle_anchor_sql()
    cursor.execute(f'''SELECT rowid AS row_id, * FROM "TuitionPayments"
                       WHERE ("StudentId" = ? OR "StudentId" = ?)
                       ORDER BY {anchor}, rowid''',
                   (student_row_id, student_id))
    payments = [dict(row) for row in cursor.fetchall()]
    starts: Dict[int, str] = {}
    previous: Optional[Dict[str, Any]] = None
    for payment in payments:
        stored = (payment.get("StartDate") or "").strip()[:10]
        start = stored
        if not stored:
            if previous is None:
                # 첫 결제는 납부일과 상관없이 그 학생의 첫 수업일부터 시작한다.
                start = _first_general_lesson_day(
                    cursor, student_row_id, student_id, student_name,
                    TUITION_START_DATE_FLOOR, reference_day
                ) or ""
            else:
                previous_start = starts.get(previous["row_id"], "")
                previous_total = _payment_provided_lessons(previous)
                if previous_start:
                    days = _general_lesson_days(
                        cursor, student_row_id, student_id, student_name, previous_start, reference_day
                    )
                    # 이전 주기의 차시를 다 채운 다음 첫 수업일이 새 주기의 1차시다.
                    start = days[previous_total] if len(days) > previous_total else ""
                else:
                    start = ""
                if not start:
                    # 이전 주기의 차시를 아직 다 쓰지 않았으면 새 주기는 시작 전이다.
                    start = ""
            if start and persist:
                try:
                    cursor.execute('UPDATE "TuitionPayments" SET "StartDate" = ? WHERE rowid = ?',
                                   (start, payment["row_id"]))
                    conn.commit()
                    payment["StartDate"] = start
                except Exception:
                    # 기록에 실패해도 계산한 값은 그대로 쓴다.
                    try:
                        conn.rollback()
                    except Exception:
                        pass
        starts[payment["row_id"]] = start or stored
        previous = payment
    return starts


def _apply_payment_start_dates(conn: Any, payments: List[Dict[str, Any]], reference_day: str) -> None:
    """차시 시작일이 비어 있는 결제를 학습 기록 기준으로 채운다."""
    if not payments:
        return
    by_student: Dict[int, Dict[str, Any]] = {}
    for payment in payments:
        if (payment.get("StartDate") or "").strip():
            continue
        student_row_id = payment.get("StudentRowId")
        if student_row_id is None:
            continue
        by_student.setdefault(student_row_id, {
            "row_id": student_row_id,
            "Id": payment.get("StudentId"),
            "Name": payment.get("StudentName") or "",
        })
    if not by_student:
        return
    cursor = conn.cursor()
    for student_row_id, student in by_student.items():
        try:
            starts = _resolve_tuition_cycle_starts(conn, cursor, student, reference_day)
        except Exception:
            continue
        for payment in payments:
            if payment.get("StudentRowId") != student_row_id:
                continue
            if (payment.get("StartDate") or "").strip():
                continue
            payment["StartDate"] = starts.get(payment["row_id"], "")

def _count_general_lesson_sessions(
    cursor: Any,
    student_row_id: int,
    student_id: Any,
    student_name: str,
    start_date: str,
    end_date: str,
    include_end: bool = True,
    exclude_report_breaks: bool = False
) -> int:
    """특강·휴강을 제외하고 같은 날짜·수업 내용의 복수 도서를 한 차시로 계산한다."""
    end_operator = "<=" if include_end else "<"
    extra_columns = ''' , "Description", "ClassId", "PayrollCategoryId", "ActualTeacherUsername",
                       (SELECT c."TeacherUsername" FROM "Classes" c WHERE c."Id"="StudyLogs"."ClassId") AS "TeacherUsername",
                       (SELECT b."Title" FROM "Books" b
                       WHERE b.rowid = "StudyLogs"."BookId" OR b."Id" = "StudyLogs"."BookId"
                       LIMIT 1) AS "BookTitle"''' if exclude_report_breaks else ""
    cursor.execute(f'''SELECT rowid AS row_id, "StudiedDay", COALESCE("LessonContent", '') AS "LessonContent"
                       {extra_columns}
                       FROM "StudyLogs"
                       WHERE ("StudentId" = ? OR "StudentId" = ? OR "StudentId" = ? OR "StudentId" = ?)
                         AND "StudiedDay" >= ? AND "StudiedDay" {end_operator} ?
                         AND COALESCE("IsSpecial", 0) = 0
                         AND NOT EXISTS (
                             SELECT 1 FROM "Books" b
                             WHERE (b.rowid = "StudyLogs"."BookId" OR b."Id" = "StudyLogs"."BookId")
                               AND TRIM(b."Title") IN ('휴일', '휴강')
                         )
                       ORDER BY "StudiedDay", rowid''',
                   (student_row_id, str(student_row_id), student_id, student_name, start_date, end_date))
    seen_sessions = set()
    for row in cursor.fetchall():
        if exclude_report_breaks and _is_monthly_report_break(dict(row)):
            continue
        lesson_content = (row["LessonContent"] or "").strip()
        key = (lesson_session_key(dict(row), student_row_id) if exclude_report_breaks else
               ((row["StudiedDay"], lesson_content) if lesson_content else ("__single__", row["row_id"])))
        seen_sessions.add(key)
    return len(seen_sessions)

def _get_tuition_progress(student_id: int, as_of: Optional[str] = None, *, connection: Any = None) -> Dict[str, Any]:
    """조회일에 적용되는 최신 결제 건을 기준으로 수강 차시와 잔여 차시를 계산한다.

    결제 차시를 모두 쓴 뒤에 진행한 수업은 새 주기로 보고 1차시부터 다시 센다.
    (overage_lessons = 새 주기에서 이미 진행한 차시, next_cycle_lesson = 다음 수업의 새 주기 번호)
    """
    conn = connection if connection is not None else get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT rowid AS row_id, * FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id))
        student_row = cursor.fetchone()
        if not student_row:
            return {"has_payment": False, "total_lessons": 0, "refunded_lessons": 0, "used_lessons": 0,
                    "next_lesson": None, "remaining_lessons": 0, "overage_lessons": 0,
                    "next_cycle_lesson": None, "payments": []}
        student = dict(student_row)
        reference_day = as_of or datetime.now().strftime("%Y-%m-%d")
        anchor = _tuition_cycle_anchor_sql()
        cursor.execute(f'''SELECT rowid as row_id, * FROM "TuitionPayments"
                          WHERE ("StudentId" = ? OR "StudentId" = ?)
                            AND {anchor} <> '' AND {anchor} <= ?
                          ORDER BY {anchor} DESC, rowid DESC LIMIT 1''',
                       (student["row_id"], student.get("Id", student["row_id"]), reference_day))
        payments = [dict(r) for r in cursor.fetchall()]
        if not payments:
            return {"has_payment": False, "total_lessons": 0, "refunded_lessons": 0, "used_lessons": 0,
                    "next_lesson": None, "remaining_lessons": 0, "overage_lessons": 0,
                    "next_cycle_lesson": None, "payments": []}
        current_payment = payments[0]
        # 차시 시작일이 비어 있으면 이전 주기를 다 쓴 다음 첫 수업일로 기록하고 그 날부터 차시를 센다.
        try:
            starts = _resolve_tuition_cycle_starts(conn, cursor, student, reference_day)
        except Exception:
            starts = {}
        cycle_start = starts.get(current_payment["row_id"], "") or _tuition_cycle_anchor(current_payment)
        used = _count_general_lesson_sessions(
            cursor, student["row_id"], student.get("Id", student["row_id"]), student.get("Name", ""),
            cycle_start, reference_day
        )
        total = (current_payment.get("PaidLessons") or 0) + (current_payment.get("ServiceLessons") or 0)
        # 환불한 차시는 현재 결제의 제공 차시에서 빼고 잔여 차시와 새 주기를 계산한다.
        refunded = 0
        try:
            refund_row = cursor.execute(
                'SELECT COALESCE(SUM(refund_lessons), 0) AS lessons FROM "TuitionRefunds" WHERE payment_id = ?',
                (current_payment["row_id"],)
            ).fetchone()
            refunded = int((refund_row["lessons"] if refund_row else 0) or 0)
        except Exception:
            refunded = 0
        total = max(0, total - refunded)
        overage = max(0, used - total)
        return {"has_payment": True, "total_lessons": total, "refunded_lessons": refunded, "used_lessons": used,
                "next_lesson": used + 1, "remaining_lessons": total - used,
                "overage_lessons": overage, "next_cycle_lesson": overage + 1,
                "is_exhausted": used >= total, "payments": payments,
                "payment_start": cycle_start}
    finally:
        if connection is None:
            conn.close()

# --- Web UI Route ---

@app.get("/", response_class=HTMLResponse)
def index_page(request: Request):
    return templates.TemplateResponse(request=request, name="index.html")




@app.get("/manual", response_class=HTMLResponse)
def teacher_manual_page(request: Request):
    # 개인정보를 포함하지 않는 일반 선생님 안내 문서이다.
    return templates.TemplateResponse(request=request, name="teacher_manual.html")


@app.get("/quiz-guide", response_class=HTMLResponse)
def quiz_guide_page(request: Request):
    # AI가 문제지 초안을 만들 때 읽는 공개 규칙 문서. 로그인 없이 열린다.
    guide = quiz_guide.guide(str(request.base_url))
    return templates.TemplateResponse(request=request, name="quiz_guide.html",
                                      context={"guide_html": guide["html"], "url": guide["url"],
                                               "text_url": guide["text_url"]})


@app.get("/quiz-guide.txt", response_class=PlainTextResponse)
def quiz_guide_text():
    return quiz_guide.spec_text()


@app.get("/q/{token}", response_class=HTMLResponse)
def quiz_solve_page(request: Request, token: str):
    # 학생이 QR로 여는 문제 풀이 화면. 로그인 없이 열린다.
    return templates.TemplateResponse(request=request, name="quiz_solve.html", context={"token": token})


# --- Authentication APIs ---
@app.post("/api/auth/login")
def login(payload: LoginRequest, request: Request):
    request.state.activity_attempted_username = payload.username[:200]
    user = get_user_by_username(payload.username)
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="아이디 또는 비밀번호가 올바르지 않습니다."
        )
    
    token = create_access_token(data={"sub": user["username"], "role": user["role"]})
    request.state.activity_user = {"id": user["id"], "username": user["username"], "role": user["role"]}
    request.state.activity_session_id = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])["sid"]
    request.state.activity_attempted_username = ""
    return {
        "access_token": token,
        "token_type": "bearer",
        "username": user["username"],
        "name": user["name"],
        "role": user["role"]
    }

@app.get("/api/auth/me")
def get_me(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {
        "username": current_user["username"],
        "name": current_user["name"],
        "role": current_user["role"]
    }

# --- 도서·자료 제작 요청 / 승인 APIs ---
BOOK_MATERIAL_FIELDS = {
    "HasQuiz", "HasReadingQuestion", "HasReadingAnswer", "HasWritingQuestion",
    "HasWritingAnswer", "HasAdvancedMaterial", "HasDebateMaterial", "IsPdfExist"
}
BOOK_MATERIAL_CATEGORIES = {"picture": "그림책", "general": "일반 도서"}

def _book_material_request_dict(row: Any) -> Dict[str, Any]:
    data = dict(row)
    for key, default in (("BookData", {}), ("MaterialFields", [])):
        try:
            data[key] = json.loads(data.get(key) or json.dumps(default))
        except (TypeError, json.JSONDecodeError):
            data[key] = default
    data["BookCategoryLabel"] = BOOK_MATERIAL_CATEGORIES.get(data.get("BookCategory"), data.get("BookCategory", ""))
    return data

@app.get("/api/user/book-material-rates")
def get_book_material_rates(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        return {"rates": [dict(r) for r in conn.execute('SELECT * FROM "BookMaterialPayRates" ORDER BY "BookCategory", "EffectiveFrom" DESC').fetchall()]}
    finally:
        conn.close()

@app.post("/api/user/book-material-rates")
def save_book_material_rate(payload: BookMaterialPayRateRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.BookCategory not in BOOK_MATERIAL_CATEGORIES or payload.UnitAmount < 0 or not re.match(r'^\d{4}-\d{2}-\d{2}$', payload.EffectiveFrom):
        raise HTTPException(status_code=400, detail="자료 제작 단가 정보를 확인해 주세요.")
    conn = get_db_connection()
    try:
        conn.execute('INSERT OR REPLACE INTO "BookMaterialPayRates"("BookCategory","UnitAmount","EffectiveFrom") VALUES(?,?,?)', (payload.BookCategory, payload.UnitAmount, payload.EffectiveFrom))
        conn.commit()
        return {"status": "success", "message": "자료 제작 단가를 저장했습니다."}
    finally:
        conn.close()

@app.post("/api/user/book-material-requests")
def create_book_material_request(payload: BookMaterialRequestCreate, current_user: Dict[str, Any] = Depends(get_current_user)):
    if current_user.get("role") != "teacher":
        raise HTTPException(status_code=403, detail="도서·자료 요청은 일반 선생님 계정으로 등록해 주세요.")
    if payload.RequestType not in ("new_book", "material_add") or payload.BookCategory not in BOOK_MATERIAL_CATEGORIES:
        raise HTTPException(status_code=400, detail="요청 유형 또는 도서 분류를 확인해 주세요.")
    fields = sorted(set(payload.MaterialFields))
    if payload.RequestType == "material_add" and not fields:
        raise HTTPException(status_code=400, detail="추가할 자료 종류를 한 개 이상 선택해 주세요.")
    if any(field not in BOOK_MATERIAL_FIELDS for field in fields):
        raise HTTPException(status_code=400, detail="추가할 자료 종류를 확인해 주세요.")
    book_data: Dict[str, Any] = {}
    book_id = None
    if payload.RequestType == "new_book":
        if not payload.BookData or not payload.BookData.Title.strip():
            raise HTTPException(status_code=400, detail="새 도서 요청에는 도서명을 입력해 주세요.")
        book_data = payload.BookData.dict()
    else:
        if not payload.BookId or _resolve_domain_pk("Books", payload.BookId) is None:
            raise HTTPException(status_code=404, detail="자료를 추가할 도서를 찾을 수 없습니다.")
        book_id = _resolve_domain_pk("Books", payload.BookId)
    if "IsPdfExist" in fields:
        book_data["IsPdfExist"] = payload.PdfStatus
    conn = get_db_connection()
    try:
        cursor = conn.execute('''INSERT INTO "BookMaterialRequests"("RequestType","BookId","BookData","BookCategory","MaterialFields","RequestedBy")
                                 VALUES(?,?,?,?,?,?)''', (payload.RequestType, book_id, json.dumps(book_data, ensure_ascii=False), payload.BookCategory, json.dumps(fields), current_user["username"]))
        conn.commit()
        return {"status": "success", "id": cursor.lastrowid, "message": "도서·자료 요청을 등록했습니다. 승인 후 도서와 정산에 반영됩니다."}
    finally:
        conn.close()

@app.get("/api/user/book-material-requests")
def list_book_material_requests(status_filter: Optional[str] = Query(None, alias="status"), current_user: Dict[str, Any] = Depends(get_current_user)):
    if status_filter and status_filter not in ("pending", "approved", "rejected"):
        raise HTTPException(status_code=400, detail="요청 상태를 확인해 주세요.")
    conn = get_db_connection()
    try:
        sql = '''SELECT r.*, b."Title" AS "BookTitle" FROM "BookMaterialRequests" r
                 LEFT JOIN "Books" b ON r."BookId"=b.rowid OR r."BookId"=b."Id"'''
        conditions, params = [], []
        if current_user["role"] == "teacher":
            conditions.append('r."RequestedBy"=?'); params.append(current_user["username"])
        if status_filter:
            conditions.append('r."Status"=?'); params.append(status_filter)
        if conditions: sql += " WHERE " + " AND ".join(conditions)
        sql += ' ORDER BY CASE r."Status" WHEN \'pending\' THEN 0 ELSE 1 END, r."CreatedAt" DESC'
        return {"requests": [_book_material_request_dict(row) for row in conn.execute(sql, params).fetchall()]}
    finally:
        conn.close()

@app.delete("/api/user/book-material-requests/{request_id}")
def delete_book_material_request(request_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT * FROM "BookMaterialRequests" WHERE "Id"=?', (request_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="요청을 찾을 수 없습니다.")
        snapshot = dict(row)
        is_staff = current_user.get("role") in ("admin", "subadmin", "manager")
        if not is_staff and (row["RequestedBy"] != current_user["username"] or row["Status"] == "approved"):
            raise HTTPException(status_code=403, detail="본인의 대기·반려 요청만 삭제할 수 있습니다. 승인된 요청은 관리자에게 문의해 주세요.")
        if row["Status"] == "approved" and row["PayrollMonth"] and conn.execute(
            'SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
            (row["PayrollMonth"], row["RequestedBy"])
        ).fetchone():
            raise HTTPException(status_code=400, detail="마감된 정산에 포함된 자료 요청은 삭제할 수 없습니다.")
        conn.execute('DELETE FROM "BookMaterialRequests" WHERE "Id"=?', (request_id,))
        conn.commit()
    finally:
        conn.close()
    _audit_delete("BookMaterialRequests", request_id, snapshot, current_user["username"], current_user["role"])
    return {"status": "success", "message": "요청 내역을 삭제하고 제작비 정산에서 제외했습니다. 등록된 도서·자료는 유지됩니다."}


@app.put("/api/user/book-material-requests/{request_id}/review-date")
def update_book_material_review_date(request_id: int, payload: BookMaterialRequestReviewDate,
                                     current_user: Dict[str, Any] = Depends(get_current_staff)):
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", payload.ReviewedDate):
            raise ValueError()
        datetime.strptime(payload.ReviewedDate, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="처리 날짜를 YYYY-MM-DD 형식의 올바른 날짜로 입력해 주세요.")
    conn = get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT * FROM "BookMaterialRequests" WHERE "Id"=?', (request_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="요청을 찾을 수 없습니다.")
        old = dict(row)
        if old["Status"] == "pending":
            raise HTTPException(status_code=400, detail="승인 또는 반려된 요청만 처리 날짜를 변경할 수 있습니다.")
        if old["ReviewedAt"] != payload.ExpectedReviewedAt:
            raise HTTPException(status_code=409, detail="처리 내역이 변경되었습니다. 목록을 새로고침한 후 다시 시도해 주세요.")
        reviewed_at = payload.ReviewedDate + (old["ReviewedAt"][10:] or " 00:00:00")
        payroll_month, amount = old["PayrollMonth"], old["ApprovedAmount"]
        data = _book_material_request_dict(row)
        if old["Status"] == "approved" and not (old["RequestType"] == "new_book" and not data["MaterialFields"]):
            payroll_month = payload.ReviewedDate[:7]
            for month in {old["PayrollMonth"], payroll_month}:
                if month and conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                                          (month, old["RequestedBy"])).fetchone():
                    raise HTTPException(status_code=400, detail="기존 또는 변경할 처리월의 정산이 마감되어 처리 날짜를 변경할 수 없습니다.")
            rate = conn.execute('SELECT "UnitAmount" FROM "BookMaterialPayRates" WHERE "BookCategory"=? AND "EffectiveFrom"<=? ORDER BY "EffectiveFrom" DESC LIMIT 1',
                                (old["BookCategory"], payload.ReviewedDate)).fetchone()
            if not rate:
                raise HTTPException(status_code=400, detail="변경할 처리 날짜 기준 자료 제작 단가가 설정되어 있지 않습니다.")
            amount = rate[0]
        conn.execute('UPDATE "BookMaterialRequests" SET "ReviewedAt"=?,"PayrollMonth"=?,"ApprovedAmount"=? WHERE "Id"=?',
                     (reviewed_at, payroll_month, amount, request_id))
        new = dict(conn.execute('SELECT * FROM "BookMaterialRequests" WHERE "Id"=?', (request_id,)).fetchone())
        changed = [key for key in old if old[key] != new[key]]
        if changed:
            write_audit_log("BookMaterialRequests", request_id, "UPDATE", old, new, changed,
                            current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status": "success", "message": "처리 날짜를 변경했습니다. 승인된 자료 제작비는 변경한 날짜의 정산월과 단가를 반영했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.post("/api/user/book-material-requests/{request_id}/review")
def review_book_material_request(request_id: int, payload: BookMaterialRequestReview, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.Status not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="승인 또는 반려 상태를 선택해 주세요.")
    if payload.Status == "rejected" and not (payload.RejectReason or "").strip():
        raise HTTPException(status_code=400, detail="반려 사유를 입력해 주세요.")
    conn = get_db_connection()
    try:
        request_row = conn.execute('SELECT * FROM "BookMaterialRequests" WHERE "Id"=?', (request_id,)).fetchone()
        if not request_row: raise HTTPException(status_code=404, detail="요청을 찾을 수 없습니다.")
        request_data = _book_material_request_dict(request_row)
        if request_data["Status"] != "pending": raise HTTPException(status_code=400, detail="이미 처리된 요청입니다.")
        now = datetime.now()
        reviewed_at, payroll_month = now.strftime("%Y-%m-%d %H:%M:%S"), now.strftime("%Y-%m")
        if payload.Status == "rejected":
            conn.execute('UPDATE "BookMaterialRequests" SET "Status"=?,"ReviewedBy"=?,"ReviewedAt"=?,"RejectReason"=? WHERE "Id"=?', ("rejected", current_user["username"], reviewed_at, payload.RejectReason.strip(), request_id))
            conn.commit(); return {"status": "success", "message": "요청을 반려했습니다."}
        fields = request_data["MaterialFields"]
        book_only = request_data["RequestType"] == "new_book" and not fields
        approved_amount = 0
        if book_only:
            payroll_month = ""
        else:
            if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?', (payroll_month, request_data["RequestedBy"])).fetchone():
                raise HTTPException(status_code=400, detail="요청자의 승인월 정산이 이미 마감되어 승인할 수 없습니다.")
            rate = conn.execute('SELECT "UnitAmount" FROM "BookMaterialPayRates" WHERE "BookCategory"=? AND "EffectiveFrom"<=? ORDER BY "EffectiveFrom" DESC LIMIT 1', (request_data["BookCategory"], now.strftime("%Y-%m-%d"))).fetchone()
            if not rate: raise HTTPException(status_code=400, detail="승인일 기준 자료 제작 단가가 설정되어 있지 않습니다.")
            approved_amount = rate[0]
        material_values = {field: 1 for field in fields}
        if "IsPdfExist" in fields:
            material_values["IsPdfExist"] = request_data["BookData"].get("IsPdfExist") or 1
        if request_data["RequestType"] == "new_book":
            book_data = request_data["BookData"]
            book_data.update(material_values)
            book_data["CreatedBy"] = request_data["RequestedBy"]
            columns = list(book_data.keys()); placeholders = ", ".join("?" for _ in columns)
            cursor = conn.execute(f'INSERT INTO "Books" ({", ".join(chr(34)+c+chr(34) for c in columns)}) VALUES ({placeholders})', [book_data[c] for c in columns])
            book_id = cursor.lastrowid
            new_snapshot = None
        else:
            book_id = request_data["BookId"]
            old_snapshot = dict(conn.execute('SELECT rowid AS row_id, * FROM "Books" WHERE rowid=?', (book_id,)).fetchone() or {})
            if not old_snapshot: raise HTTPException(status_code=404, detail="자료를 추가할 도서를 찾을 수 없습니다.")
            assignments = ", ".join(f'"{field}"=?' for field in fields) + ', "UpdatedBy"=?, "UpdatedAt"=?'
            conn.execute(f'UPDATE "Books" SET {assignments} WHERE rowid=?', [material_values[field] for field in fields] + [current_user["username"], reviewed_at, book_id])
            new_snapshot = None
        conn.execute('''UPDATE "BookMaterialRequests" SET "BookId"=?,"Status"='approved',"ReviewedBy"=?,"ReviewedAt"=?,"ApprovedAmount"=?,"PayrollMonth"=? WHERE "Id"=?''', (book_id, current_user["username"], reviewed_at, approved_amount, payroll_month, request_id))
        conn.commit()
    finally:
        conn.close()
    snapshot = get_record_snapshot("Books", book_id)
    if request_data["RequestType"] == "new_book": _audit_insert("Books", book_id, snapshot, current_user["username"], current_user["role"])
    else: _audit_update("Books", book_id, old_snapshot, snapshot, current_user["username"], current_user["role"])
    if book_only:
        return {"status": "success", "message": "도서 등록 요청을 승인했습니다. 자료 제작비 정산 대상이 아닙니다."}
    return {"status": "success", "message": f"요청을 승인했습니다. {payroll_month} 정산에 {approved_amount:,}원이 반영됩니다."}

# --- User Book Registration & Search APIs ---
# 등록/수정/삭제: 관리 선생님(manager) 이상만 가능 / 조회: 모든 로그인 사용자 가능
@app.post("/api/user/books")
def user_register_book(
    payload: UserBookRegisterRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    for field, label in (("Title", "도서명"), ("Author", "저자"), ("Publisher", "출판사")):
        if not (getattr(payload, field) or "").strip():
            raise HTTPException(status_code=400, detail=f"{label}은(는) 필수 입력 항목입니다.")

    book_data = payload.dict()
    book_data["Title"] = book_data["Title"].strip()
    book_data["Author"] = book_data["Author"].strip()
    book_data["Publisher"] = book_data["Publisher"].strip()
    book_data["CreatedBy"] = current_user["username"]

    try:
        res = insert_table_row("Books", book_data)
        new_snapshot = get_record_snapshot("Books", res.get("id"))
        _audit_insert("Books", res.get("id"), new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": f"'{payload.Title}' 도서가 성공적으로 등록되었습니다.",
            "book_id": res.get("id")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"도서 등록 중 오류가 발생했습니다: {str(e)}")

@app.get("/api/user/recent-books")
def user_get_recent_books(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Books" ORDER BY rowid DESC LIMIT 5')
    rows = cursor.fetchall()
    conn.close()
    return {"books": [dict(r) for r in rows]}

# 도서 검색 정렬 기준: 노출하는 값만 정렬 열로 변환한다(그 밖의 값은 허용하지 않는다).
BOOK_SEARCH_SORT_COLUMNS = {
    'row_id': 'row_id',
    'StudyStudentCount': 'StudyStudentCount',
    'Title': 'COALESCE("Title", \'\') COLLATE NOCASE',
    'Author': 'COALESCE("Author", \'\') COLLATE NOCASE',
    'Publisher': 'COALESCE("Publisher", \'\') COLLATE NOCASE',
    'Target': 'COALESCE("Target", \'\') COLLATE NOCASE',
    'BookLength': 'COALESCE("BookLength", 0)',
    'HasReadingQuestion': 'COALESCE("HasReadingQuestion", 0)',
    'IsPdfExist': 'COALESCE("IsPdfExist", 0)',
}
BOOK_SEARCH_SORT_PATTERN = '^(' + '|'.join(BOOK_SEARCH_SORT_COLUMNS) + ')$'


@app.get("/api/user/books/search")
def user_search_books(
    q: Optional[str] = Query(None),
    target: Optional[str] = Query(None),
    voca_min: Optional[int] = Query(None),
    voca_max: Optional[int] = Query(None),
    length_min: Optional[int] = Query(None),
    length_max: Optional[int] = Query(None),
    has_quiz: Optional[int] = Query(None),
    has_reading: Optional[int] = Query(None),
    has_writing: Optional[int] = Query(None),
    has_pdf: Optional[int] = Query(None),
    pdf_status: Optional[int] = Query(None, ge=0, le=2),
    has_advanced: Optional[int] = Query(None),
    has_debate: Optional[int] = Query(None),
    material_mode: Optional[str] = Query(None),
    has_paperbook: Optional[int] = Query(None),
    has_yes24: Optional[int] = Query(None),
    has_millie: Optional[int] = Query(None),
    unstudied_student_ids: Optional[str] = Query(None),
    sort_by: str = Query("row_id", regex=BOOK_SEARCH_SORT_PATTERN),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    refresh_book_student_counts(conn)
    cursor = conn.cursor()

    conditions = []
    params = []

    if q and q.strip():
        search_pattern = f"%{q.strip()}%"
        conditions.append('("Title" LIKE ? OR "Author" LIKE ? OR "Publisher" LIKE ? OR "Subject" LIKE ? OR "Desc" LIKE ?)')
        params.extend([search_pattern] * 5)

    if target and target.strip():
        target_list = [t.strip() for t in target.split(',') if t.strip()]
        if target_list:
            or_conds = []
            for t in target_list:
                if t == '선택안함':
                    or_conds.append('("Target" IS NULL OR "Target" = \'\' OR TRIM("Target") = \'\')')
                else:
                    or_conds.append('"Target" LIKE ?')
                    params.append(f"%{t}%")
            if or_conds:
                conditions.append(f'({" OR ".join(or_conds)})')

    if voca_min is not None:
        conditions.append('COALESCE("Voca", 0) >= ?')
        params.append(voca_min)

    if voca_max is not None:
        conditions.append('COALESCE("Voca", 0) <= ?')
        params.append(voca_max)

    if length_min is not None:
        conditions.append('COALESCE("BookLength", 0) >= ?')
        params.append(length_min)

    if length_max is not None:
        conditions.append('COALESCE("BookLength", 0) <= ?')
        params.append(length_max)

    # 자료 구성: 선택한 자료는 반드시 있고, 선택하지 않은 자료는 없어야 한다.
    # 아무것도 선택하지 않아도 전체 도서를 검색할 수 있도록 material_mode=exact를
    # 명시했을 때만 적용하고, 자료를 하나라도 지정한 경우에는 기존 호출을 위해 적용한다.
    composition_flags = (has_quiz, has_reading, has_writing, has_advanced, has_debate)
    if material_mode == 'exact' or any(flag == 1 for flag in composition_flags):
        material_composition = (
            ('"HasQuiz" = 1', 'COALESCE("HasQuiz", 0) = 0', has_quiz),
            ('("HasReadingQuestion" = 1 OR "HasReadingAnswer" = 1)',
             'COALESCE("HasReadingQuestion", 0) = 0 AND COALESCE("HasReadingAnswer", 0) = 0', has_reading),
            ('("HasWritingQuestion" = 1 OR "HasWritingAnswer" = 1)',
             'COALESCE("HasWritingQuestion", 0) = 0 AND COALESCE("HasWritingAnswer", 0) = 0', has_writing),
            ('"HasAdvancedMaterial" = 1', 'COALESCE("HasAdvancedMaterial", 0) = 0', has_advanced),
            ('"HasDebateMaterial" = 1', 'COALESCE("HasDebateMaterial", 0) = 0', has_debate),
        )
        for present_condition, absent_condition, flag in material_composition:
            conditions.append(present_condition if flag == 1 else absent_condition)

    # 자료 보유: 선택한 자료만 반드시 갖고 있어야 하며, 선택하지 않은 자료는 조건이 없다.
    if pdf_status is not None:
        conditions.append('COALESCE("IsPdfExist", 0) = ?')
        params.append(pdf_status)
    elif has_pdf == 1:
        conditions.append('"IsPdfExist" IN (1, 2)')
    if has_paperbook == 1:
        conditions.append('"IsPaperbookExist" = 1')
    if has_yes24 == 1:
        conditions.append('"IsYes24Exist" = 1')
    if has_millie == 1:
        conditions.append('"IsMillieExist" = 1')

    # 선택된 학생 중 한 명이라도 학습한 도서는 제외한다. Students/StudyLogs가
    # rowid 또는 원본 Id를 참조하는 기존 데이터 모두를 지원한다.
    if unstudied_student_ids and unstudied_student_ids.strip():
        selected_rowids = [value.strip() for value in unstudied_student_ids.split(',') if value.strip().isdigit()]
        if selected_rowids:
            placeholders = ','.join('?' for _ in selected_rowids)
            cursor.execute(
                f'SELECT rowid AS row_id, "Id" FROM "Students" WHERE rowid IN ({placeholders})',
                selected_rowids
            )
            student_identity_values = []
            for student in cursor.fetchall():
                student_identity_values.extend([str(student['row_id']), str(student['Id'])])
            student_identity_values = list(dict.fromkeys(student_identity_values))
            if student_identity_values:
                identity_placeholders = ','.join('?' for _ in student_identity_values)
                conditions.append(
                    f'''NOT EXISTS (
                        SELECT 1 FROM "StudyLogs" sl
                        WHERE (sl."BookId" = "Books".rowid OR sl."BookId" = "Books"."Id")
                          AND CAST(sl."StudentId" AS TEXT) IN ({identity_placeholders})
                    )'''
                )
                params.extend(student_identity_values)

    where_str = ""
    if conditions:
        where_str = " WHERE " + " AND ".join(conditions)

    # Count total
    count_query = f'SELECT COUNT(*) as total FROM "Books"{where_str}'
    cursor.execute(count_query, params)
    total_count = cursor.fetchone()['total']

    # Paginated data
    offset = (page - 1) * limit
    # 정렬은 페이지 단위가 아니라 검색 조건에 맞는 전체 도서에 적용한다.
    order_column = BOOK_SEARCH_SORT_COLUMNS.get(sort_by, 'row_id')
    data_query = f'''SELECT rowid AS row_id, *,
        COALESCE((SELECT student_count FROM _app_book_student_counts c
                  WHERE c.book_rowid = Books.rowid), 0) AS StudyStudentCount
        FROM "Books"{where_str}
        ORDER BY {order_column} {sort_direction}, row_id DESC LIMIT ? OFFSET ?'''
    cursor.execute(data_query, params + [limit, offset])
    rows = [dict(row) for row in cursor.fetchall()]
    conn.close()

    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1

    return {
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages,
        "books": [dict(r) for r in rows]
    }

def get_gdrive_files_for_book(title: str) -> List[Dict[str, Any]]:
    """도서명으로 봄결드라이브 자료를 찾는다. 화면이 쓰는 이름으로 맞춰 돌려준다."""
    if not title or not title.strip():
        return []
    files = gdrive.search_files(title, limit=30)
    return [{
        'id': item['id'],
        'name': item['name'],
        'mimeType': item['mime_type'],
        'webViewLink': item['url'],
    } for item in files]


@app.get("/api/user/books/similar")
def user_get_similar_books(
    q: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    new_title = (q or "").strip()
    new_key = normalize_key(new_title)
    if not new_key:
        return {"total": 0, "summary": {"exact": 0, "contains": 0, "similar": 0}, "matches": []}

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Books"')
    rows = cursor.fetchall()
    conn.close()

    rank = {"exact": 0, "contains": 1, "similar": 2}
    results = []
    for r in rows:
        key = normalize_key(r["Title"] or "")
        mt = classify_match(new_key, key)
        if mt:
            results.append({"match_type": mt, "norm_len": len(key), "row": r})

    results.sort(key=lambda item: (rank[item["match_type"]], abs(len(new_key) - item["norm_len"]), item["row"]["row_id"]))

    summary = {"exact": 0, "contains": 0, "similar": 0}
    for item in results:
        summary[item["match_type"]] += 1

    matches = [
        {"row_id": item["row"]["row_id"], "Id": item["row"]["Id"], "Title": item["row"]["Title"],
         "Author": item["row"]["Author"], "Publisher": item["row"]["Publisher"],
         "match_type": item["match_type"]}
        for item in results[:30]
    ]
    return {"total": len(results), "summary": summary, "matches": matches}

@app.get("/api/user/books/{book_id}")
def user_get_book_detail(
    book_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Books" WHERE rowid = ? OR "Id" = ?', (book_id, book_id))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="해당 도서를 찾을 수 없습니다.")
    
    book_data = dict(row)
    gdrive_files = get_gdrive_files_for_book(book_data.get("Title", ""))
    return {"book": book_data, "gdrive_files": gdrive_files}



# DB 변경 버전별로 집계 결과를 공유한다. 시간 경과만으로 재계산하지 않는다.
_book_students_cache = {}
_book_students_cache_version = None
_book_students_cache_lock = RLock()

def get_cached_book_students(book_rowid, book_id):
    global _book_students_cache_version
    query = '''
            WITH matched AS (
                SELECT sl.rowid AS log_id, sl.StudiedDay, s.rowid AS student_row_id
                FROM "StudyLogs" sl JOIN "Students" s
                  ON (CAST(sl.StudentId AS TEXT) = CAST(s.rowid AS TEXT)
                      OR CAST(sl.StudentId AS TEXT) = CAST(s.Id AS TEXT)
                      OR (sl.StudentId = s.Name AND NOT EXISTS (
                          SELECT 1 FROM "Students" identified
                          WHERE CAST(sl.StudentId AS TEXT) = CAST(identified.rowid AS TEXT)
                             OR CAST(sl.StudentId AS TEXT) = CAST(identified.Id AS TEXT))))
                WHERE sl.BookId = ? OR sl.BookId = ?
            ), resolved AS (
                SELECT log_id, StudiedDay, MIN(student_row_id) AS student_row_id
                FROM matched GROUP BY log_id HAVING COUNT(*) = 1
            )
            SELECT s.rowid AS row_id, s.Name, s.Grade, s.School, s.IsClassEnded,
                   MAX(NULLIF(TRIM(r.StudiedDay), '')) AS latest_studied_day,
                   COUNT(*) AS study_count
            FROM resolved r JOIN "Students" s ON s.rowid = r.student_row_id
            GROUP BY s.rowid
        '''
    with _book_students_cache_lock:
        conn = get_db_connection()
        try:
            # 버전과 집계 데이터를 동일한 읽기 스냅샷에서 확인한다.
            conn.execute('BEGIN')
            version = tuple(conn.execute(
                'SELECT version FROM _app_book_students_version WHERE id = 1'
            ).fetchone()) + (conn.execute('PRAGMA schema_version').fetchone()[0],)
            if version != _book_students_cache_version:
                _book_students_cache.clear()
                _book_students_cache_version = version
            key = (book_rowid, book_id)
            if key not in _book_students_cache:
                rows = conn.execute(query + ' ORDER BY latest_studied_day DESC, s.Name, s.rowid',
                                    (book_rowid, book_id)).fetchall()
                _book_students_cache[key] = [dict(row) for row in rows]
            return _book_students_cache[key]
        finally:
            conn.close()


@app.get("/api/user/books/{book_id}/students")
def user_get_book_students(
    book_id: int,
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    advance_student_grades()
    conn = get_db_connection()
    try:
        book = conn.execute('SELECT rowid AS row_id, "Id" FROM "Books" WHERE rowid = ? OR "Id" = ?',
                            (book_id, book_id)).fetchone()
        if not book:
            raise HTTPException(status_code=404, detail="해당 도서를 찾을 수 없습니다.")
        # 식별자로 먼저 연결하고, 식별자가 없는 옛 기록만 유일한 이름으로 연결한다.
        # 여러 학생에 일치하는 모호한 기록은 제외해 중복 집계를 방지한다.
        students = get_cached_book_students(book['row_id'], book['Id'])
        offset = (page - 1) * limit
        return {"students": students[offset:offset + limit], "total": len(students), "page": page, "limit": limit}
    finally:
        conn.close()


# --- User Student Registration & Search APIs ---
@app.post("/api/user/students")
def user_register_student(
    payload: UserStudentRegisterRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    if not payload.Name or not payload.Name.strip():
        raise HTTPException(status_code=400, detail="학생 이름은 필수 입력 항목입니다.")

    student_data = payload.dict()
    student_data["Name"] = student_data["Name"].strip()
    student_data["Birthday"] = (student_data.get("Birthday") or "").strip()
    if not student_data["Birthday"]:
        student_data["Birthday"] = "1970-01-01"
        
    student_data["Grade"] = (student_data.get("Grade") or "").strip()
    student_data["School"] = (student_data.get("School") or "").strip()
    student_data["GradeAtRegistration"] = student_data["Grade"]
    student_data["RegistrationYear"] = datetime.now().year
    student_data["RegistrationMonth"] = datetime.now().month
    student_data["Referrer"] = (student_data.get("Referrer") or "").strip()
    student_data["IsClassEnded"] = 1 if student_data.get("IsClassEnded") else 0
    student_data["Sex"] = (student_data["Sex"] or "").strip()
    student_data["Description"] = (student_data["Description"] or "").strip()
    student_data["CreatedBy"] = current_user["username"]

    try:
        res = insert_table_row("Students", student_data)
        new_snapshot = get_record_snapshot("Students", res.get("id"))
        _audit_insert("Students", res.get("id"), new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": f"'{payload.Name}' 학생이 성공적으로 등록되었습니다.",
            "student_id": res.get("id")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"학생 등록 중 오류가 발생했습니다: {str(e)}")

@app.get("/api/user/recent-students")
def user_get_recent_students(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Students" WHERE (COALESCE("IsClassEnded", 0) = 0) ORDER BY rowid DESC LIMIT 5')
    rows = cursor.fetchall()
    conn.close()
    return {"students": [dict(r) for r in rows]}

# 학생 검색 정렬 기준: 화면 열과 실제 정렬 열을 연결한다.
STUDENT_SEARCH_SORT_COLUMNS = {
    'row_id': 'rowid',
    'Name': 'COALESCE("Name", \'\') COLLATE NOCASE',
    'Sex': 'COALESCE("Sex", \'\') COLLATE NOCASE',
    'Grade': 'COALESCE("Grade", \'\') COLLATE NOCASE',
    'Referrer': 'COALESCE("Referrer", \'\') COLLATE NOCASE',
    'Description': 'COALESCE("Description", \'\') COLLATE NOCASE',
    'IsClassEnded': 'COALESCE("IsClassEnded", 0)',
}
STUDENT_SEARCH_SORT_PATTERN = '^(' + '|'.join(STUDENT_SEARCH_SORT_COLUMNS) + ')$'


@app.get("/api/user/students/search")
def user_search_students(
    q: Optional[str] = Query(None),
    sex: Optional[str] = Query(None),
    teacher_record_state: Optional[Literal['empty', 'none', 'low', 'partial', 'complete']] = Query(None),
    content_record_state: Optional[Literal['empty', 'none', 'low', 'partial', 'complete']] = Query(None),
    include_ended: bool = Query(False),
    sort_by: Optional[str] = Query(None, regex=STUDENT_SEARCH_SORT_PATTERN),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    advance_student_grades()
    conn = get_db_connection()
    cursor = conn.cursor()

    conditions = []
    params = []

    if q and q.strip():
        search_pattern = f"%{q.strip()}%"
        conditions.append('("Name" LIKE ? OR "Grade" LIKE ? OR "Referrer" LIKE ? OR "Description" LIKE ?)')
        params.extend([search_pattern] * 4)

    if sex and sex.strip():
        s_val = sex.strip().upper()
        if sex.strip() == '__unspecified__':
            conditions.append('(\"Sex\" IS NULL OR TRIM(\"Sex\") = \'\')')
        elif s_val in ('남', '남성', 'M', 'MALE'):
            conditions.append('("Sex" = \'남\' OR "Sex" = \'남성\' OR "Sex" = \'M\' OR "Sex" = \'MALE\')')
        elif s_val in ('여', '여성', 'F', 'FEMALE'):
            conditions.append('("Sex" = \'여\' OR "Sex" = \'여성\' OR "Sex" = \'F\' OR "Sex" = \'FEMALE\')')
        else:
            conditions.append('"Sex" LIKE ?')
            params.append(f"%{sex.strip()}%")

    if not include_ended:
        conditions.append('(COALESCE("IsClassEnded", 0) = 0)')

    # 일반 선생님은 본인 수업에 배정된 학생만 조회할 수 있다.
    if current_user.get("role") == "teacher":
        conditions.append('''EXISTS (
            SELECT 1
            FROM "ClassStudents" cs
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            WHERE c."TeacherUsername" = ?
              AND (cs."StudentId" = "Students".rowid OR cs."StudentId" = "Students"."Id")
        )''')
        params.append(current_user["username"])

    where_str = ""
    if conditions:
        where_str = " WHERE " + " AND ".join(conditions)

    # 표시등 상태는 전체 학생 집합에 먼저 적용하여 결과 수와 페이지가 일치하게 한다.
    record_condition, record_params = student_record_coverage_filter(teacher_record_state, content_record_state)
    if record_condition:
        where_str += (' AND ' if conditions else ' WHERE ') + record_condition
        params.extend(record_params)

    # Count total
    count_query = f'SELECT COUNT(*) as total FROM "Students"{where_str}'
    cursor.execute(count_query, params)
    total_count = cursor.fetchone()['total']

    # Paginated data
    offset = (page - 1) * limit
    # 정렬은 페이지 단위가 아니라 검색 조건에 맞는 전체 학생에 적용한다.
    order_sql = 'rowid DESC'
    if isinstance(sort_by, str) and sort_by:
        order_sql = f'{STUDENT_SEARCH_SORT_COLUMNS[sort_by]} {sort_direction}, rowid DESC'
    data_query = f'SELECT rowid as row_id, * FROM "Students"{where_str} ORDER BY {order_sql} LIMIT {limit} OFFSET {offset}'
    cursor.execute(data_query, params)
    rows = [dict(row) for row in cursor.fetchall()]
    _attach_student_record_coverage(conn, rows)
    conn.close()

    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1

    return {
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages,
        "students": [dict(r) for r in rows]
    }

@app.get("/api/user/students/similar")
def user_get_similar_students(
    q: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    new_name = (q or "").strip()
    new_key = normalize_key(new_name)
    if not new_key:
        return {"total": 0, "summary": {"exact": 0, "contains": 0, "similar": 0}, "matches": []}

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Students"')
    rows = cursor.fetchall()
    conn.close()

    results = []
    for r in rows:
        if normalize_key(r["Name"] or "") == new_key:
            results.append(r)

    results.sort(key=lambda r: r["row_id"])

    return {
        "total": len(results),
        "summary": {"exact": len(results), "contains": 0, "similar": 0},
        "matches": [
            {"row_id": r["row_id"], "Id": r["Id"], "Name": r["Name"],
             "Sex": r["Sex"], "Birthday": r["Birthday"], "Grade": r["Grade"], "Referrer": r["Referrer"], "match_type": "exact"}
            for r in results[:30]
        ],
    }

@app.get("/api/user/students/{student_id}")
def user_get_student_detail(
    student_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    advance_student_grades()
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id))
    student_row = cursor.fetchone()
    if not student_row:
        conn.close()
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    
    student = dict(student_row)
    s_row_id = student['row_id']
    s_id = student.get('Id', s_row_id)
    s_name = student.get('Name', '')

    # Fetch all StudyLogs for this student joined with Books
    studylogs_query = '''
        SELECT sl.rowid as row_id, sl.*, 
               b.Title as BookTitle, b.Author as BookAuthor, b.Publisher as BookPublisher,
               b.Voca as BookVoca, b.BookLength as BookLength, b.Target as BookTarget
        FROM "StudyLogs" sl
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        WHERE sl.StudentId = ? OR sl.StudentId = ? OR sl.StudentId = ? OR sl.StudentId = ?
        ORDER BY sl.rowid DESC
    '''
    cursor.execute(studylogs_query, (s_row_id, str(s_row_id), s_id, s_name))
    logs_rows = cursor.fetchall()

    # 추천인 이름은 학생 등록 시 문자열로 저장되므로, 현재 학생 이름과 일치하는 학생을 조회한다.
    cursor.execute('''
        SELECT rowid AS row_id, "Id", "Name", "Sex", "Grade", "School", "IsClassEnded"
        FROM "Students"
        WHERE TRIM(COALESCE("Referrer", '')) = ?
          AND rowid <> ?
        ORDER BY "Name" ASC, rowid ASC
    ''', (s_name.strip(), s_row_id))
    referred_students_rows = cursor.fetchall()
    conn.close()

    studylogs = [dict(r) for r in logs_rows]
    referred_students = [dict(r) for r in referred_students_rows]

    result = {
        "student": student,
        "studylogs": studylogs,
        "total_studylogs": len(studylogs),
        "referred_students": referred_students,
    }
    if current_user.get("role") in ("admin", "subadmin", "manager"):
        result["tuition_progress"] = _get_tuition_progress(s_row_id)
    return result

class StudentDescriptionRequest(BaseModel):
    Description: StrictStr
    original_description: StrictStr

    class Config:
        extra = "forbid"


@app.put("/api/user/students/{student_id}/description")
def user_update_student_description(
    student_id: int,
    payload: StudentDescriptionRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """조회 가능한 학생의 특이사항만 수정하며 다른 학생 정보 권한은 유지한다."""
    conn = get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        # 이 전용 API는 상세 응답의 정확한 row_id만 받는다.
        row = conn.execute('SELECT rowid AS row_id, * FROM "Students" WHERE rowid = ?', (student_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
        old = dict(row)
        if (old.get('Description') or '') != payload.original_description:
            raise HTTPException(status_code=409, detail="다른 사용자가 특이사항을 수정했습니다. 입력 내용을 복사한 뒤 학생 상세를 다시 열어 주세요.")
        if (old.get('Description') or '') != payload.Description:
            conn.execute('UPDATE "Students" SET "Description" = ?, "UpdatedBy" = ?, "UpdatedAt" = ? WHERE rowid = ?',
                         (payload.Description, current_user['username'], datetime.now().strftime('%Y-%m-%d %H:%M:%S'), student_id))
            new = dict(conn.execute('SELECT rowid AS row_id, * FROM "Students" WHERE rowid = ?', (student_id,)).fetchone())
            write_audit_log('Students', student_id, 'UPDATE', old, new, ['Description'],
                            current_user['username'], current_user['role'], connection=conn)
        conn.commit()
        return {"message": "학습 특성 및 특이사항을 저장했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


class StudentClassesRequest(BaseModel):
    regular_class_id: Optional[int] = None
    special_class_id: Optional[int] = None


@app.get("/api/user/students/{student_id}/classes")
def user_get_student_classes(student_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    row_id = _resolve_domain_pk("Students", student_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    conn = get_db_connection()
    try:
        student = conn.execute('SELECT "Id" FROM "Students" WHERE rowid = ?', (row_id,)).fetchone()
        classes = conn.execute('SELECT "Id", "ClassName", "TeacherUsername", "DayOfWeek", "StartTime" FROM "Classes" ORDER BY "ClassName", "Id"').fetchall()
        assignments = conn.execute('SELECT "ClassId", "IsSpecial" FROM "ClassStudents" WHERE "StudentId" IN (?, ?)', (row_id, student['Id'])).fetchall()
        return {"classes": [dict(r) for r in classes], "assignments": [dict(r) for r in assignments]}
    finally:
        conn.close()


@app.put("/api/user/students/{student_id}/classes")
def user_update_student_classes(student_id: int, payload: StudentClassesRequest,
                               current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.regular_class_id is not None and payload.regular_class_id == payload.special_class_id:
        raise HTTPException(status_code=400, detail="같은 수업을 정규반과 특강에 동시에 배정할 수 없습니다.")
    conn = get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        student = conn.execute('SELECT rowid AS row_id, "Id" FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id)).fetchone()
        if student is None:
            raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
        new_assignments = []
        for class_id, special in ((payload.regular_class_id, 0), (payload.special_class_id, 1)):
            if class_id is not None:
                if not conn.execute('SELECT 1 FROM "Classes" WHERE "Id" = ?', (class_id,)).fetchone():
                    raise HTTPException(status_code=400, detail="선택한 수업이 존재하지 않습니다. 새로고침 후 다시 선택해 주세요.")
                new_assignments.append({"ClassId": class_id, "IsSpecial": special})
        keys = (student['row_id'], student['Id'])
        old_assignments = [dict(r) for r in conn.execute('SELECT "ClassId", "IsSpecial" FROM "ClassStudents" WHERE "StudentId" IN (?, ?) ORDER BY "IsSpecial", "ClassId"', keys)]
        if old_assignments != new_assignments:
            conn.execute('DELETE FROM "ClassStudents" WHERE "StudentId" IN (?, ?)', keys)
            for assignment in new_assignments:
                conn.execute('INSERT INTO "ClassStudents" ("ClassId", "StudentId", "IsSpecial") VALUES (?, ?, ?)', (assignment['ClassId'], student['row_id'], assignment['IsSpecial']))
            conn.execute('UPDATE "Students" SET "UpdatedBy" = ?, "UpdatedAt" = ? WHERE rowid = ?', (current_user['username'], datetime.now().strftime('%Y-%m-%d %H:%M:%S'), student['row_id']))
            # 배정 변경과 감사 이력을 같은 트랜잭션으로 저장한다.
            conn.execute('''INSERT INTO _app_audit_logs (table_name, record_id, action, old_data, new_data, changed_fields, username, user_role)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
                         ('Students', str(student['row_id']), 'UPDATE', json.dumps({'수업 배정': old_assignments}, ensure_ascii=False), json.dumps({'수업 배정': new_assignments}, ensure_ascii=False), json.dumps(['수업 배정'], ensure_ascii=False), current_user['username'], current_user['role']))
        conn.commit()
        return {"message": "정규반·특강 배정을 저장했습니다."}
    finally:
        conn.close()


# --- Options List APIs for Forms ---
@app.get("/api/user/students-options")
def user_get_students_options(
    include_ended: bool = Query(False),
    monthly_report_order: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    advance_student_grades()
    conn = get_db_connection()
    cursor = conn.cursor()
    conditions = []
    params = []
    if not include_ended:
        conditions.append('(COALESCE("IsClassEnded", 0) = 0)')
    # 일반 선생님은 본인 수업에 배정된 학생만 선택할 수 있다.
    if current_user.get("role") == "teacher":
        conditions.append('''EXISTS (
            SELECT 1
            FROM "ClassStudents" cs
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            WHERE c."TeacherUsername" = ?
              AND (cs."StudentId" = "Students".rowid OR cs."StudentId" = "Students"."Id")
        )''')
        params.append(current_user["username"])
    where_clause = f' WHERE {" AND ".join(conditions)}' if conditions else ''
    # 월말보고에서만 학생별 마지막 저장 시각을 우선한다. 미저장 학생은 맨 위다.
    report_column = ''
    order_by = '"Name" ASC, rowid ASC'
    if monthly_report_order:
        report_column = ''', (SELECT MAX(COALESCE(NULLIF(mr."UpdatedAt", ''), mr."CreatedAt"))
            FROM "MonthlyReports" mr WHERE mr."StudentId" = "Students".rowid) AS LastMonthlyReportAt'''
        order_by = 'LastMonthlyReportAt ASC, "Name" ASC, rowid ASC'
    cursor.execute(
        f'SELECT rowid as row_id, *{report_column} FROM "Students"{where_clause} ORDER BY {order_by}',
        params
    )
    rows = cursor.fetchall()
    conn.close()
    return {"students": [dict(r) for r in rows]}

@app.get("/api/user/books-options")
def user_get_books_options(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT rowid as row_id, * FROM "Books" ORDER BY "Title" ASC')
    rows = cursor.fetchall()
    conn.close()
    return {"books": [dict(r) for r in rows]}

# --- Picker Modal Search APIs ---
@app.get("/api/user/picker/students")
def picker_search_students(
    limit: int = Query(25, ge=1, le=10000),
    q: Optional[str] = Query(None),
    include_ended: bool = Query(False),
    class_id: Optional[int] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    conds = []
    params = []
    if not include_ended:
        conds.append('(COALESCE("IsClassEnded", 0) = 0)')
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        conds.append('("Name" LIKE ? OR "Grade" LIKE ? OR "Referrer" LIKE ? OR "Description" LIKE ?)')
        params.extend([pattern] * 4)

    if class_id is not None:
        _get_accessible_class(class_id, current_user)
        conds.append('''EXISTS (
            SELECT 1 FROM "ClassStudents" cs
            WHERE cs."ClassId" = ?
              AND (cs."StudentId" = "Students".rowid OR cs."StudentId" = "Students"."Id")
        )''')
        params.append(class_id)

    # 일반 선생님은 본인 수업에 배정된 학생만 검색할 수 있다.
    if current_user.get("role") == "teacher":
        conds.append('''EXISTS (
            SELECT 1
            FROM "ClassStudents" cs
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            WHERE c."TeacherUsername" = ?
              AND (cs."StudentId" = "Students".rowid OR cs."StudentId" = "Students"."Id")
        )''')
        params.append(current_user["username"])

    where_str = f' WHERE {" AND ".join(conds)}' if conds else ''
    # 학습 일자가 아닌 등록 순서로 최근 사용 항목을 중복 없이 우선 표시한다.
    recent_expr = '(SELECT MAX(sl.rowid) FROM "StudyLogs" sl WHERE sl."StudentId" = "Students".rowid OR sl."StudentId" = "Students"."Id")'
    searching = bool(q and q.strip())
    order_by = 'rowid DESC' if searching else 'RecentStudyLogId DESC, rowid DESC'
    cursor.execute(f'SELECT rowid as row_id, *, {recent_expr} AS RecentStudyLogId FROM "Students"{where_str} ORDER BY {order_by} LIMIT ?', params + [limit])
    rows = cursor.fetchall()
    conn.close()
    return {"students": [dict(r) for r in rows]}

@app.post("/api/user/monthly-report/recent-students/{student_id}")
def remember_monthly_student(student_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        student = _get_monthly_report_student(conn.cursor(), student_id, current_user)
        conn.execute('DELETE FROM _app_monthly_student_selections WHERE username = ? AND student_id = ?',
                     (current_user["username"], student["row_id"]))
        conn.execute('INSERT INTO _app_monthly_student_selections (username, student_id) VALUES (?, ?)',
                     (current_user["username"], student["row_id"]))
        conn.commit()
        return {"status": "success"}
    finally:
        conn.close()


@app.get("/api/user/monthly-report/recent-students")
def get_monthly_recent_students(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        rows = conn.execute('''SELECT s.rowid AS row_id, s.*
            FROM _app_monthly_student_selections r JOIN "Students" s ON s.rowid = r.student_id
            WHERE r.username = ? AND COALESCE(s."IsClassEnded", 0) = 0
              AND EXISTS (SELECT 1 FROM "StudyLogs" sl LEFT JOIN "Classes" c ON c."Id" = sl."ClassId"
                  WHERE (sl."StudentId" = s.rowid OR sl."StudentId" = s."Id")
                    AND COALESCE(NULLIF(TRIM(sl."ActualTeacherUsername"), ''),
                                 NULLIF(TRIM(c."TeacherUsername"), '')) = ?)
            ORDER BY r.id DESC''', (current_user["username"], current_user["username"])).fetchall()
        students = []
        for row in rows:
            try:
                _get_monthly_report_student(conn.cursor(), row["row_id"], current_user)
            except HTTPException as exc:
                if exc.status_code == 403:
                    continue
                raise
            students.append(dict(row))
            if len(students) == 25:
                break
        return {"students": students}
    finally:
        conn.close()


@app.get("/api/user/picker/books")
def picker_search_books(
    q: Optional[str] = Query(None),
    class_id: Optional[int] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    if class_id is not None:
        _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    cursor = conn.cursor()
    where_str = ""
    params = []
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        where_str = ' WHERE ("Title" LIKE ? OR "Author" LIKE ? OR "Publisher" LIKE ? OR "Subject" LIKE ?)'
        params = [pattern] * 4

    # 학습 일자가 아닌 등록 순서로 최근 사용 항목을 중복 없이 우선 표시한다.
    # 모든 역할에서 실제 진행 선생님을 기준으로 한다. 대리 등록한 계정은 수업 주체가 아니다.
    # 실제 진행 정보가 없는 과거 이력만 수업 담당 선생님으로 보완하며, 둘 다 없으면 제외한다.
    recent_expr = '''(SELECT MAX(sl.rowid) FROM "StudyLogs" sl
        LEFT JOIN "Classes" c ON c."Id" = sl."ClassId"
        WHERE (sl."BookId" = "Books".rowid OR sl."BookId" = "Books"."Id")
          AND COALESCE(NULLIF(TRIM(sl."ActualTeacherUsername"), ''),
                       NULLIF(TRIM(c."TeacherUsername"), '')) = ?)'''
    select_params = [current_user["username"]]
    # 검색 결과와 추천 목록을 따로 조회하여 검색어와 결과 제한에 서로 영향을 주지 않는다.
    base_query = f'SELECT rowid as row_id, *, {recent_expr} AS RecentStudyLogId FROM "Books"'
    try:
        books = cursor.execute(base_query + where_str + ' ORDER BY rowid DESC LIMIT 25', select_params + params).fetchall()
        recent = cursor.execute(base_query + ' WHERE RecentStudyLogId IS NOT NULL ORDER BY RecentStudyLogId DESC, rowid DESC LIMIT 25', select_params).fetchall()
        return {
            "books": [dict(r) for r in books],
            "recent_books": [dict(r) for r in recent],
        }
    finally:
        conn.close()

# --- 수업료 결제 관리 APIs (관리 선생님 이상 전용) ---
@app.get("/api/user/tuition-fee-settings")
def get_tuition_fee_settings(current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT rowid as row_id, * FROM "TuitionFeeSettings" ORDER BY "ClassType", "PaidLessons"')
        return {"settings": [dict(r) for r in cursor.fetchall()]}
    finally:
        conn.close()

@app.post("/api/user/tuition-fee-settings")
def save_tuition_fee_setting(payload: TuitionFeeSettingRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.PaidLessons == 0:
        raise HTTPException(status_code=400, detail="기본 수업료는 10, 20, 30회에만 설정할 수 있습니다.")
    _validate_tuition_values(payload.ClassType, payload.PaidLessons, 0, payload.DefaultFee)
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT rowid FROM "TuitionFeeSettings" WHERE "ClassType" = ? AND "PaidLessons" = ?', (payload.ClassType, payload.PaidLessons))
        row = cursor.fetchone()
        if row:
            record_id = row[0]
            old = get_record_snapshot("TuitionFeeSettings", record_id)
            cursor.execute('''UPDATE "TuitionFeeSettings" SET "DefaultFee" = ?, "UpdatedBy" = ?,
                              "UpdatedAt" = datetime('now','localtime') WHERE rowid = ?''',
                           (payload.DefaultFee, current_user["username"], record_id))
            conn.commit()
            _audit_update("TuitionFeeSettings", record_id, old, get_record_snapshot("TuitionFeeSettings", record_id), current_user["username"], current_user["role"])
        else:
            cursor.execute('''INSERT INTO "TuitionFeeSettings" ("ClassType", "PaidLessons", "DefaultFee", "CreatedBy")
                              VALUES (?, ?, ?, ?)''', (payload.ClassType, payload.PaidLessons, payload.DefaultFee, current_user["username"]))
            record_id = cursor.lastrowid
            conn.commit()
            _audit_insert("TuitionFeeSettings", record_id, get_record_snapshot("TuitionFeeSettings", record_id), current_user["username"], current_user["role"])
        return {"status": "success", "id": record_id, "message": "기본 수업료가 저장되었습니다."}
    finally:
        conn.close()

def _tuition_payment_stage(payment: Dict[str, Any]) -> str:
    """현재 결제의 잔여 차시 경고 단계와 과거·예정 결제를 구분한다."""
    state = payment["ProgressState"]
    if state != "current":
        return state
    remaining = payment["TuitionProgress"]["remaining_lessons"]
    return "exhausted" if remaining <= 0 else "low" if remaining < 5 else "normal"


TUITION_REFUND_AGGREGATE_SQL = '''COALESCE((SELECT SUM(r."refund_amount") FROM "TuitionRefunds" r WHERE r."payment_id" = p.rowid), 0) AS "RefundAmount",
                           COALESCE((SELECT SUM(r."refund_lessons") FROM "TuitionRefunds" r WHERE r."payment_id" = p.rowid), 0) AS "RefundLessons",
                           COALESCE((SELECT COUNT(*) FROM "TuitionRefunds" r WHERE r."payment_id" = p.rowid), 0) AS "RefundCount"'''


def init_tuition_refund_tables(connection: Any = None) -> None:
    """결제 건에 붙는 환불 이력 테이블을 보완한다."""
    conn = connection if connection is not None else get_db_connection()
    try:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS TuitionRefunds (
          id INTEGER PRIMARY KEY,
          payment_id INTEGER NOT NULL,
          student_id INTEGER NOT NULL DEFAULT 0,
          refund_date TEXT NOT NULL,
          refund_lessons INTEGER NOT NULL DEFAULT 0,
          refund_amount INTEGER NOT NULL DEFAULT 0,
          reason TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT '',
          updated_by TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT '');
        CREATE INDEX IF NOT EXISTS idx_refund_payment ON TuitionRefunds(payment_id);
        ''')
        conn.commit()
    finally:
        if connection is None:
            conn.close()


def _tuition_refund_columns(cursor: Any) -> str:
    """조회 시점에 환불 테이블이 있으면 집계 열을, 없으면 0을 돌려준다(조회는 DB를 바꾸지 않는다)."""
    exists = cursor.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'TuitionRefunds'").fetchone()
    if exists:
        return TUITION_REFUND_AGGREGATE_SQL
    return '0 AS "RefundAmount", 0 AS "RefundLessons", 0 AS "RefundCount"'


def _payment_refund_totals(cursor: Any, payment_row_id: int) -> Dict[str, int]:
    row = cursor.execute(
        'SELECT COALESCE(SUM(refund_lessons), 0) AS lessons, COALESCE(SUM(refund_amount), 0) AS amount, COUNT(*) AS cnt FROM TuitionRefunds WHERE payment_id = ?',
        (payment_row_id,)
    ).fetchone()
    if not row:
        return {"lessons": 0, "amount": 0, "count": 0}
    return {"lessons": int(row["lessons"] or 0), "amount": int(row["amount"] or 0), "count": int(row["cnt"] or 0)}


@app.get("/api/user/tuition-refunds")
def list_tuition_refunds(payment_id: int = Query(...), current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        init_tuition_refund_tables(connection=conn)
        rows = conn.execute(
            'SELECT * FROM TuitionRefunds WHERE payment_id = ? ORDER BY refund_date, id', (payment_id,)
        ).fetchall()
        refunds = [dict(r) for r in rows]
        return {
            "refunds": refunds,
            "total_lessons": sum(int(r.get("refund_lessons") or 0) for r in refunds),
            "total_amount": sum(int(r.get("refund_amount") or 0) for r in refunds),
        }
    finally:
        conn.close()


@app.post("/api/user/tuition-refunds")
def create_tuition_refund(payload: TuitionRefundRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    refund_date = (payload.refund_date or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", refund_date):
        raise HTTPException(status_code=400, detail="환불일을 올바르게 입력해 주세요.")
    lessons = max(0, int(payload.refund_lessons or 0))
    amount = max(0, int(payload.refund_amount or 0))
    if lessons == 0 and amount == 0:
        raise HTTPException(status_code=400, detail="환불 차시나 환불 금액을 하나 이상 입력해 주세요.")
    conn = get_db_connection()
    try:
        init_tuition_refund_tables(connection=conn)
        cursor = conn.cursor()
        payment_row = cursor.execute('SELECT rowid AS row_id, * FROM "TuitionPayments" WHERE rowid = ? OR "Id" = ?', (payload.payment_id, payload.payment_id)).fetchone()
        if not payment_row:
            raise HTTPException(status_code=404, detail="해당 결제 정보를 찾을 수 없습니다.")
        payment = dict(payment_row)
        paid_date = (payment.get("PaidDate") or payment.get("StartDate") or "").strip()[:10]
        if paid_date and refund_date < paid_date:
            raise HTTPException(status_code=400, detail="환불일은 납부일보다 이를 수 없습니다.")
        totals = _payment_refund_totals(cursor, payment["row_id"])
        total_lessons = int(payment.get("PaidLessons") or 0) + int(payment.get("ServiceLessons") or 0)
        fee_amount = int(payment.get("FeeAmount") or 0)
        if amount + totals["amount"] > fee_amount:
            remaining_amount = fee_amount - totals["amount"]
            raise HTTPException(status_code=400, detail=f"환불 금액이 결제 금액을 넘습니다. 남은 금액은 {remaining_amount:,}원입니다.")
        if lessons + totals["lessons"] > total_lessons:
            remaining_lessons = total_lessons - totals["lessons"]
            raise HTTPException(status_code=400, detail=f"환불 차시가 결제 차시를 넘습니다. 남은 차시는 {remaining_lessons}회입니다.")
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            '''INSERT INTO TuitionRefunds (payment_id, student_id, refund_date, refund_lessons, refund_amount, reason, created_by, created_at, updated_by, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?)''',
            (payment["row_id"], int(payment.get("StudentId") or 0), refund_date, lessons, amount,
             (payload.reason or "").strip(), current_user["username"], now, current_user["username"], now)
        )
        refund_id = cursor.lastrowid
        conn.commit()
        _audit_insert("TuitionRefunds", refund_id, get_record_snapshot("TuitionRefunds", refund_id),
                      current_user["username"], current_user["role"])
    finally:
        conn.close()
    return {"status": "success", "refund_id": refund_id,
            "remaining_lessons": total_lessons - totals["lessons"] - lessons,
            "message": "환불을 등록했습니다."}


@app.delete("/api/user/tuition-refunds/{refund_id}")
def delete_tuition_refund(refund_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        init_tuition_refund_tables(connection=conn)
        row = conn.execute('SELECT * FROM TuitionRefunds WHERE id = ?', (refund_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="해당 환불 기록을 찾을 수 없습니다.")
        old_snapshot = get_record_snapshot("TuitionRefunds", refund_id)
        conn.execute('DELETE FROM TuitionRefunds WHERE id = ?', (refund_id,))
        conn.commit()
    finally:
        conn.close()
    _audit_delete("TuitionRefunds", refund_id, old_snapshot, current_user["username"], current_user["role"])
    return {"status": "success", "message": "환불 기록을 삭제했습니다."}


@app.get("/api/user/tuition-payments")


def get_tuition_payments(q: Optional[str] = None, class_type: Optional[str] = None, student_id: Optional[int] = None, current_user: Dict[str, Any] = Depends(get_current_staff), include_progress: bool = False, progress_state: Optional[str] = None, include_ended: bool = False):
    if progress_state and progress_state not in {"normal", "low", "exhausted", "previous", "upcoming", "unknown"}:
        raise HTTPException(status_code=400, detail="올바른 차시 상태를 선택해 주세요.")
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        conditions, params = [], []
        if student_id:
            conditions.append('p."StudentId" = ?'); params.append(student_id)
        if q and q.strip():
            conditions.append('s."Name" LIKE ?'); params.append(f'%{q.strip()}%')
        if class_type and class_type.strip():
            conditions.append('p."ClassType" = ?'); params.append(class_type.strip())
        if not include_ended:
            conditions.append('COALESCE(s."IsClassEnded", 0) = 0')
        where = f" WHERE {' AND '.join(conditions)}" if conditions else ''
        cursor.execute(f'''SELECT p.rowid as row_id, p.*, s."Name" AS "StudentName", s.rowid AS "StudentRowId",
                           {_tuition_refund_columns(cursor)}
                           FROM "TuitionPayments" p LEFT JOIN "Students" s ON p."StudentId" = s.rowid OR p."StudentId" = s."Id"
                           {where} ORDER BY {_tuition_cycle_anchor_sql('p.')} DESC, p.rowid DESC''', params)
        payments = [dict(r) for r in cursor.fetchall()]
        # 차시 시작일이 비어 있는 결제는 학습 기록의 첫 수업일로 채운다.
        _apply_payment_start_dates(conn, payments, datetime.now().strftime("%Y-%m-%d"))
        if include_progress or progress_state:
            reference_day = datetime.now().strftime("%Y-%m-%d")
            progress_by_student = {}
            for payment in payments:
                student_row_id = payment["StudentRowId"]
                payment["ProgressState"] = "unknown"
                payment["TuitionProgress"] = None
                if student_row_id is None:
                    continue
                if student_row_id not in progress_by_student:
                    progress_by_student[student_row_id] = _get_tuition_progress(
                        student_row_id, reference_day, connection=conn
                    )
                progress = progress_by_student[student_row_id]
                if _tuition_cycle_anchor(payment) > reference_day:
                    payment["ProgressState"] = "upcoming"
                elif progress["has_payment"]:
                    current_id = progress["payments"][0]["row_id"]
                    if payment["row_id"] == current_id:
                        payment["ProgressState"] = "current"
                        payment["TuitionProgress"] = {
                            key: progress[key] for key in (
                                "total_lessons", "used_lessons", "remaining_lessons",
                                "overage_lessons", "next_cycle_lesson"
                            )
                        }
                    else:
                        payment["ProgressState"] = "previous"
        if progress_state:
            payments = [payment for payment in payments
                        if _tuition_payment_stage(payment) == progress_state]
        return {"payments": payments}
    finally:
        conn.close()

@app.post("/api/user/tuition-payments")
def create_tuition_payment(payload: TuitionPaymentRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    _validate_tuition_values(payload.ClassType, payload.PaidLessons, payload.ServiceLessons, payload.FeeAmount)
    # 차시 시작일은 비워 두고, 학습 기록이 생기면 그 첫 수업일로 기록한다.
    start_date = (payload.StartDate or "").strip()[:10]
    if start_date:
        try:
            datetime.strptime(start_date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="차시 시작일은 YYYY-MM-DD 형식이어야 합니다.")
    try:
        datetime.strptime(payload.PaidDate, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="납부일은 YYYY-MM-DD 형식이어야 합니다.")
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT rowid FROM "Students" WHERE rowid = ? OR "Id" = ?', (payload.StudentId, payload.StudentId))
        if not cursor.fetchone():
            raise HTTPException(status_code=400, detail="해당 학생을 찾을 수 없습니다.")
        cursor.execute('''INSERT INTO "TuitionPayments" ("StudentId", "ClassType", "PaidLessons", "ServiceLessons", "StartDate", "PaidDate", "FeeAmount", "Memo", "CreatedBy")
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''', (payload.StudentId, payload.ClassType, payload.PaidLessons, payload.ServiceLessons, start_date, payload.PaidDate, payload.FeeAmount, (payload.Memo or '').strip(), current_user["username"]))
        payment_id = cursor.lastrowid
        conn.commit()
        _audit_insert("TuitionPayments", payment_id, get_record_snapshot("TuitionPayments", payment_id), current_user["username"], current_user["role"])
        return {"status": "success", "id": payment_id, "message": "학생 결제 정보가 등록되었습니다."}
    finally:
        conn.close()

@app.get("/api/user/tuition-payments/{payment_id}")
def get_tuition_payment_detail(payment_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(f'''SELECT p.rowid as row_id, p.*, s."Name" AS "StudentName", s."Grade" AS "StudentGrade",
                          s.rowid AS "StudentRowId",
                          {_tuition_refund_columns(cursor)}
                          FROM "TuitionPayments" p LEFT JOIN "Students" s ON p."StudentId" = s.rowid OR p."StudentId" = s."Id"
                          WHERE p.rowid = ? OR p."Id" = ?''', (payment_id, payment_id))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="해당 결제 정보를 찾을 수 없습니다.")
        payment = dict(row)
        # 상세 화면에서도 학습 기록으로 채운 차시 시작일을 보여 준다.
        _apply_payment_start_dates(conn, [payment], datetime.now().strftime("%Y-%m-%d"))
        return {"payment": payment}
    finally:
        conn.close()

@app.put("/api/user/tuition-payments/{payment_id}")
def update_tuition_payment(payment_id: int, payload: TuitionPaymentRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    _validate_tuition_values(payload.ClassType, payload.PaidLessons, payload.ServiceLessons, payload.FeeAmount)
    # 비워서 보내면 학습 기록에서 다시 기록하게 두고, 값이 있으면 그 날짜를 쓴다.
    start_date = (payload.StartDate or "").strip()[:10]
    if start_date:
        try:
            datetime.strptime(start_date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="차시 시작일은 YYYY-MM-DD 형식이어야 합니다.")
    try:
        datetime.strptime(payload.PaidDate, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="납부일은 YYYY-MM-DD 형식이어야 합니다.")
    row_id = _resolve_domain_pk("TuitionPayments", payment_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 결제 정보를 찾을 수 없습니다.")
    old = get_record_snapshot("TuitionPayments", row_id)
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('''UPDATE "TuitionPayments" SET "StudentId"=?, "ClassType"=?, "PaidLessons"=?, "ServiceLessons"=?,
                          "StartDate"=?, "PaidDate"=?, "FeeAmount"=?, "Memo"=?, "UpdatedBy"=?, "UpdatedAt"=datetime('now','localtime') WHERE rowid=?''',
                       (payload.StudentId, payload.ClassType, payload.PaidLessons, payload.ServiceLessons, start_date, payload.PaidDate, payload.FeeAmount, (payload.Memo or '').strip(), current_user["username"], row_id))
        conn.commit()
    finally:
        conn.close()
    _audit_update("TuitionPayments", row_id, old, get_record_snapshot("TuitionPayments", row_id), current_user["username"], current_user["role"])
    return {"status": "success", "message": "결제 정보가 수정되었습니다."}

@app.delete("/api/user/tuition-payments/{payment_id}")
def delete_tuition_payment(payment_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    row_id = _resolve_domain_pk("TuitionPayments", payment_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 결제 정보를 찾을 수 없습니다.")
    old = get_record_snapshot("TuitionPayments", row_id)
    delete_table_row("TuitionPayments", "rowid", row_id)
    _audit_delete("TuitionPayments", row_id, old, current_user["username"], current_user["role"])
    return {"status": "success", "message": "결제 정보가 삭제되었습니다."}

@app.get("/api/user/students/{student_id}/tuition-progress")
def get_student_tuition_progress(student_id: int, studied_day: Optional[str] = None, current_user: Dict[str, Any] = Depends(get_current_staff)):
    return _get_tuition_progress(student_id, studied_day)

# --- User StudyLog Registration & Search APIs ---
def _find_duplicate_studylog(conn, student_id, book_id, studied_day, teacher_username):
    """학생·도서의 원본 ID/rowid와 실제 진행 교사를 기준으로 중복을 찾는다."""
    return conn.execute('''
        SELECT sl.rowid FROM "StudyLogs" sl
        LEFT JOIN "Classes" c ON c."Id" = sl."ClassId"
        WHERE sl."StudentId" IN (
            SELECT rowid FROM "Students" WHERE rowid=? OR "Id"=?
            UNION SELECT "Id" FROM "Students" WHERE rowid=? OR "Id"=?
        ) AND sl."BookId" IN (
            SELECT rowid FROM "Books" WHERE rowid=? OR "Id"=?
            UNION SELECT "Id" FROM "Books" WHERE rowid=? OR "Id"=?
        ) AND SUBSTR(TRIM(sl."StudiedDay"), 1, 10) = ?
          AND COALESCE(NULLIF(TRIM(sl."ActualTeacherUsername"), ''),
                       TRIM(c."TeacherUsername"), '') = ?
        LIMIT 1
    ''', (student_id, student_id, student_id, student_id,
          book_id, book_id, book_id, book_id, studied_day, teacher_username)).fetchone()


@app.post("/api/user/studylogs")
def user_register_studylog(
    payload: UserStudyLogRegisterRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    target_student_ids = []
    if payload.StudentIds:
        for sid in payload.StudentIds:
            if isinstance(sid, int) and sid > 0 and sid not in target_student_ids:
                target_student_ids.append(sid)
    if payload.StudentId and payload.StudentId > 0 and payload.StudentId not in target_student_ids:
        target_student_ids.append(payload.StudentId)

    if not target_student_ids:
        raise HTTPException(status_code=400, detail="학습할 학생을 1명 이상 선택해 주세요.")
    target_book_ids = []
    for book_id in payload.BookIds or ([payload.BookId] if payload.BookId else []):
        if isinstance(book_id, int) and book_id > 0 and book_id not in target_book_ids:
            target_book_ids.append(book_id)
    if not target_book_ids:
        raise HTTPException(status_code=400, detail="학습할 도서를 1권 이상 선택해 주세요.")
    for book_id in target_book_ids:
        if _resolve_domain_pk("Books", book_id) is None:
            raise HTTPException(status_code=400, detail=f"해당 도서를 찾을 수 없습니다. (도서 #{book_id})")
    if not payload.StudiedDay or not payload.StudiedDay.strip():
        raise HTTPException(status_code=400, detail="학습 일자를 입력해 주세요.")

    studied_day = payload.StudiedDay.strip()
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', studied_day):
        raise HTTPException(status_code=400, detail="학습 일자는 YYYY-MM-DD 형식이어야 합니다.")
    # 학습 이력은 실제 진행한 수업 기록이므로 한국 시간 기준 오늘 이후로는 등록할 수 없다.
    ensure_not_future_studied_day(studied_day)
    class_row = None
    actual_teacher = ""
    payroll_category_id = None
    if payload.ClassId:
        class_row = _get_accessible_class(payload.ClassId, current_user)
        allowed_student_ids = {
            student_id
            for student in get_class_students(payload.ClassId)
            for student_id in (student.get("row_id"), student.get("Id"))
            if student_id is not None
        }
        invalid_students = [sid for sid in target_student_ids if sid not in allowed_student_ids]
        if invalid_students:
            raise HTTPException(status_code=400, detail="선택한 수업에 배정되지 않은 학생이 포함되어 있습니다.")
        actual_teacher = (payload.ActualTeacherUsername or "").strip() or class_row["TeacherUsername"]
        teacher = get_user_by_username(actual_teacher)
        if not teacher or teacher.get("role") not in ("teacher", "manager", "subadmin"):
            raise HTTPException(status_code=400, detail="실제 진행 선생님 계정을 확인해 주세요.")
        conn = get_db_connection()
        try:
            if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                            (studied_day[:7], actual_teacher)).fetchone():
                raise HTTPException(status_code=409, detail="실제 진행 선생님의 해당 월 정산이 마감되어 학습 이력을 등록할 수 없습니다.")
        finally:
            conn.close()
    else:
        actual_teacher = (payload.ActualTeacherUsername or "").strip()
        if actual_teacher:
            teacher = get_user_by_username(actual_teacher)
            if not teacher or teacher.get("role") not in ("teacher", "manager", "subadmin"):
                raise HTTPException(status_code=400, detail="실제 진행 선생님 계정을 확인해 주세요.")
        if payload.PayrollCategoryId:
            conn = get_db_connection()
            try:
                category = conn.execute(
                    'SELECT "Id" FROM "ClassCategories" WHERE "Id" = ? AND "IsActive" = 1',
                    (payload.PayrollCategoryId,)
                ).fetchone()
            finally:
                conn.close()
            if not category:
                raise HTTPException(status_code=400, detail="사용 가능한 정산 카테고리를 선택해 주세요.")
            if not actual_teacher:
                raise HTTPException(status_code=400, detail="정산 카테고리를 지정하려면 실제 진행 선생님을 선택해 주세요.")
            payroll_category_id = payload.PayrollCategoryId
            conn = get_db_connection()
            try:
                if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                                (studied_day[:7], actual_teacher)).fetchone():
                    raise HTTPException(status_code=409, detail="실제 진행 선생님의 해당 월 정산이 마감되어 학습 이력을 등록할 수 없습니다.")
            finally:
                conn.close()

    created_log_ids = []
    conn = get_db_connection()
    try:
        # 중복 검사·여러 학생/도서 등록·감사를 함께 잠그고 전부 성공할 때만 저장한다.
        conn.execute('BEGIN IMMEDIATE')
        for s_id in target_student_ids:
            for book_id in target_book_ids:
                if _find_duplicate_studylog(conn, s_id, book_id, studied_day, actual_teacher):
                    raise HTTPException(status_code=409, detail="학생·수업 교사·도서·날짜가 모두 같은 학습 기록이 이미 등록되어 있습니다. 기존 기록을 확인해 주세요. 이번 등록은 전체 취소되었습니다.")
                log_data = {
                    "StudentId": s_id,
                    "BookId": book_id,
                    "StudiedDay": studied_day,
                    "IsSpecial": 1 if payload.IsSpecial else 0,
                    "LessonContent": (payload.LessonContent or "").strip(),
                    "Description": (payload.Description or "").strip(),
                    "ClassId": payload.ClassId if class_row else None,
                    "PayrollCategoryId": payroll_category_id,
                    "ActualTeacherUsername": actual_teacher,
                    "SubstituteStatus": "approved" if class_row or payroll_category_id else "",
                    "GradeSnapshot": _student_grade(s_id) if class_row or payroll_category_id else "",
                    "CreatedBy": current_user["username"]
                }
                columns = ', '.join('"' + column + '"' for column in log_data)
                placeholders = ', '.join('?' for _ in log_data)
                log_id = conn.execute(f'INSERT INTO "StudyLogs" ({columns}) VALUES ({placeholders})',
                                      list(log_data.values())).lastrowid
                if log_id:
                    created_log_ids.append(log_id)
                    new_snapshot = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (log_id,)).fetchone())
                    write_audit_log("StudyLogs", log_id, "INSERT", None, new_snapshot, None,
                                    current_user["username"], current_user["role"], connection=conn)

        conn.commit()
        count = len(created_log_ids)
        return {
            "status": "success",
            "message": f"학습 기록 {count}건이 성공적으로 수록되었습니다.",
            "log_id": created_log_ids[0] if created_log_ids else None,
            "log_ids": created_log_ids,
            "count": count
        }
    except HTTPException:
        conn.rollback()
        raise
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=400, detail=f"학습 기록 등록 중 오류가 발생했습니다: {str(e)}")
    finally:
        conn.close()

@app.get("/api/user/recent-studylogs")
def user_get_recent_studylogs(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    cursor = conn.cursor()
    query = '''
        SELECT sl.rowid as row_id, sl.*, 
               s.Name as StudentName, s.Sex as StudentSex, s.Birthday as StudentBirthday,
               s.Grade as StudentGrade, s.Referrer as StudentReferrer,
               b.Title as BookTitle, b.Author as BookAuthor, b.Publisher as BookPublisher
        FROM "StudyLogs" sl
        LEFT JOIN "Students" s ON sl.StudentId = s.rowid OR sl.StudentId = s.Id
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        ORDER BY sl.rowid DESC LIMIT 5
    '''
    cursor.execute(query)
    rows = cursor.fetchall()
    conn.close()
    return {"studylogs": [dict(r) for r in rows]}

@app.get("/api/user/studylogs/search")
def user_search_studylogs(
    q: Optional[str] = Query(None),
    studied_day: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=50),
    sort_by: str = Query("row_id", regex="^(row_id|StudiedDay|StudentName|TeacherName|BookTitle|IsSpecial|LessonContent|Description)$"),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()

    conditions = []
    params = []

    if q and q.strip():
        search_pattern = f"%{q.strip()}%"
        conditions.append('(s.Name LIKE ? OR b.Title LIKE ? OR b.Author LIKE ? OR b.Publisher LIKE ?)')
        params.extend([search_pattern] * 4)

    if studied_day and studied_day.strip():
        conditions.append('sl.StudiedDay LIKE ?')
        params.append(f"%{studied_day.strip()}%")

    # 담당 학생의 조회 범위를 유지하면서, 반 이동 후에도 본인 진행 기록을 찾을 수 있게 한다.
    if current_user.get("role") == "teacher":
        conditions.append('''(EXISTS (
            SELECT 1
            FROM "ClassStudents" cs
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            WHERE c."TeacherUsername" = ?
              AND (cs."StudentId" = sl."StudentId"
                   OR cs."StudentId" = s.rowid
                   OR cs."StudentId" = s."Id")
        ) OR TRIM(sl."ActualTeacherUsername") = ?
          OR (COALESCE(TRIM(sl."ActualTeacherUsername"), '') = '' AND EXISTS (
              SELECT 1 FROM "Classes" own_class
              WHERE own_class."Id" = sl."ClassId" AND own_class."TeacherUsername" = ?
          )))''')
        params.extend([current_user["username"]] * 3)

    where_str = ""
    if conditions:
        where_str = " WHERE " + " AND ".join(conditions)

    count_query = f'''
        SELECT COUNT(*) as total 
        FROM "StudyLogs" sl
        LEFT JOIN "Students" s ON sl.StudentId = s.rowid OR sl.StudentId = s.Id
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        {where_str}
    '''
    cursor.execute(count_query, params)
    total_count = cursor.fetchone()['total']

    # 허용된 컬럼만 사용하여 전체 검색 결과를 정렬한 뒤 페이지를 나눈다.
    sort_columns = {
        "row_id": "sl.rowid",
        "StudiedDay": "sl.StudiedDay",
        "StudentName": "s.Name",
        "TeacherName": "TeacherName",
        "BookTitle": "b.Title",
        "IsSpecial": "sl.IsSpecial",
        "LessonContent": "sl.LessonContent",
        "Description": "sl.Description",
    }
    sort_column = sort_columns[sort_by]
    order_by = f"{sort_column} COLLATE NOCASE {sort_direction.upper()}, sl.rowid DESC"
    offset = (page - 1) * limit
    data_query = f'''
        SELECT sl.rowid as row_id, sl.*, 
               s.Name as StudentName, s.Sex as StudentSex, s.Birthday as StudentBirthday,
               s.Grade as StudentGrade, s.Referrer as StudentReferrer,
               b.Title as BookTitle, b.Author as BookAuthor, b.Publisher as BookPublisher, b.Subject as BookSubject,
               COALESCE(NULLIF(TRIM(u.name), ''), NULLIF(TRIM(sl."ActualTeacherUsername"), ''),
                        NULLIF(TRIM(c."TeacherUsername"), ''), '미지정') AS TeacherName
        FROM "StudyLogs" sl
        LEFT JOIN "Students" s ON sl.StudentId = s.rowid OR sl.StudentId = s.Id
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        LEFT JOIN "Classes" c ON c."Id" = sl."ClassId"
        LEFT JOIN _app_users u ON u.username = COALESCE(NULLIF(TRIM(sl."ActualTeacherUsername"), ''),
                                                       NULLIF(TRIM(c."TeacherUsername"), ''))
        {where_str}
        ORDER BY {order_by} LIMIT {limit} OFFSET {offset}
    '''
    try:
        cursor.execute(data_query, params)
        studylogs = []
        for row in cursor.fetchall():
            log = dict(row)
            blocked = mutation_permission(conn, log, log["row_id"], current_user)
            log.update(CanEdit=blocked is None, CanDelete=blocked is None,
                       MutationBlockedReason=blocked[1] if blocked else "")
            studylogs.append(log)
    finally:
        conn.close()

    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1

    return {
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages,
        "studylogs": studylogs
    }

@app.get("/api/user/studylogs/{log_id}")
def user_get_studylog_detail(
    log_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    query = '''
        SELECT sl.rowid as row_id, sl.*, 
               s.Name as StudentName, s.Sex as StudentSex, s.Birthday as StudentBirthday, s.Description as StudentDescription,
               s.Grade as StudentGrade, s.Referrer as StudentReferrer,
               b.Title as BookTitle, b.Author as BookAuthor, b.Publisher as BookPublisher, b.Subject as BookSubject, b.Target as BookTarget,
               b.BookLength, b.Voca, b.Metaphor, b.HasQuiz, b.HasReadingQuestion, b.HasReadingAnswer, b.HasWritingQuestion, b.HasWritingAnswer,
               b.HasAdvancedMaterial, b.HasDebateMaterial, b.IsPaperbookExist, b.IsPdfExist, b.IsYes24Exist, b.IsMillieExist, b.Desc as BookDesc,
               c."ClassName", COALESCE(cc."Name", pc."Name") AS "PayrollCategoryName"
        FROM "StudyLogs" sl
        LEFT JOIN "Students" s ON sl.StudentId = s.rowid OR sl.StudentId = s.Id
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        LEFT JOIN "Classes" c ON sl."ClassId" = c."Id"
        LEFT JOIN "ClassCategories" cc ON c."CategoryId" = cc."Id"
        LEFT JOIN "ClassCategories" pc ON sl."PayrollCategoryId" = pc."Id"
        WHERE sl.rowid = ? OR sl.Id = ?
    '''
    try:
        cursor.execute(query, (log_id, log_id))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="해당 학습 기록을 찾을 수 없습니다.")
        log = dict(row)
        blocked = mutation_permission(conn, log, log["row_id"], current_user)
        log.update(CanEdit=blocked is None, CanDelete=blocked is None,
                   MutationBlockedReason=blocked[1] if blocked else "")
        return {"studylog": log}
    finally:
        conn.close()

# --- 월말 보고 문자 양식 생성 APIs ---

# 완료(completed)로 저장한 월말보고는 실수로 덮어쓰지 않도록 잠그고, 사이트 관리자(admin)만 수정할 수 있다.
MONTHLY_REPORT_LOCK_BYPASS_ROLES = ("admin",)
MONTHLY_REPORT_LOCK_MESSAGE = "완료로 저장한 월말보고는 사이트 관리자만 수정할 수 있습니다. 문구를 고쳐야 하면 사이트 관리자에게 요청해 주세요."

class MonthlyReportPreviewPayload(BaseModel):
    student_name: str
    period_label: Optional[str] = ""
    report_month: Optional[str] = ""
    start_lecture_num: Optional[int] = 1
    special_teacher_name: Optional[str] = ""
    logs: List[Dict[str, Any]] = []

class MonthlyReportSavePayload(BaseModel):
    student_id: int
    report_year_month: str
    period_label: Optional[str] = ""
    report_month_label: Optional[str] = ""
    start_lecture_num: Optional[int] = 1
    special_teacher_name: Optional[str] = ""
    logs: List[Dict[str, Any]] = []
    content: str
    status: str = "draft"

def _get_monthly_report_student(cursor, student_id: int, current_user: Dict[str, Any]):
    cursor.execute('SELECT rowid AS row_id, * FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id))
    student = cursor.fetchone()
    if not student:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    student_data = dict(student)
    if current_user.get("role") == "teacher":
        cursor.execute('''SELECT 1 FROM "ClassStudents" cs JOIN "Classes" c ON c."Id" = cs."ClassId"
                          WHERE c."TeacherUsername" = ? AND (cs."StudentId" = ? OR cs."StudentId" = ?) LIMIT 1''',
                       (current_user["username"], student_data["row_id"], student_data.get("Id", student_data["row_id"])))
        if not cursor.fetchone():
            raise HTTPException(status_code=403, detail="본인 수업에 배정된 학생의 월말보고만 이용할 수 있습니다.")
    return student_data

def _monthly_report_response(row: Any) -> Dict[str, Any]:
    item = dict(row)
    try:
        item["StudyLogSnapshot"] = json.loads(item.get("StudyLogSnapshot") or "[]")
    except (TypeError, json.JSONDecodeError):
        item["StudyLogSnapshot"] = []
    return item

def _get_monthly_report_start_lecture(
    student: Dict[str, Any],
    first_studied_day: str,
    last_studied_day: Optional[str] = None
) -> Dict[str, Any]:
    """보고 기간의 결제 주기별 시작 번호를 계산한다.

    기간 안에서 새 결제 주기가 시작되면 그 주기부터 1강으로 다시 세고,
    그 이전 수업은 이전 결제 주기의 번호를 이어서 매긴다.
    차시 시작일이 비어 있으면 납부일을 주기 기준일로 쓴다.
    """
    try:
        datetime.strptime(first_studied_day, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="학습 일자가 올바르지 않습니다.")
    last_day = last_studied_day or first_studied_day
    try:
        datetime.strptime(last_day, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="학습 일자가 올바르지 않습니다.")
    if last_day < first_studied_day:
        last_day = first_studied_day

    student_row_id = student["row_id"]
    student_id = student.get("Id", student_row_id)
    student_name = student.get("Name", "")
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        # 보고 기간 마지막 수업일까지 적용되는 결제를 모두 모아 주기 경계를 만든다.
        anchor = _tuition_cycle_anchor_sql()
        cursor.execute(f'''SELECT rowid AS row_id, *, {anchor} AS "CycleAnchor" FROM "TuitionPayments"
                          WHERE ("StudentId" = ? OR "StudentId" = ?)
                            AND {anchor} <> '' AND {anchor} <= ?
                          ORDER BY "CycleAnchor", rowid''',
                       (student_row_id, student_id, last_day))
        payments = [dict(row) for row in cursor.fetchall()]
        if not payments:
            return {"has_payment": False, "start_lecture_num": None, "used_before": 0, "cycles": []}
        # 보고 기간까지의 학습 기록으로 비어 있는 차시 시작일을 정한 뒤 주기 경계를 다시 읽는다.
        try:
            starts = _resolve_tuition_cycle_starts(
                conn, cursor, student, last_day
            )
        except Exception:
            starts = {}
        for payment in payments:
            payment["CycleAnchor"] = starts.get(payment["row_id"], "") or _tuition_cycle_anchor(payment)
        payments.sort(key=lambda payment: (payment["CycleAnchor"], payment["row_id"]))

        cycles = []
        for index, payment in enumerate(payments):
            payment_start = payment["CycleAnchor"]
            next_start = payments[index + 1]["CycleAnchor"] if index + 1 < len(payments) else None
            total_lessons = int(payment.get("PaidLessons") or 0) + int(payment.get("ServiceLessons") or 0)
            used_before = 0
            if payment_start < first_studied_day:
                used_before = _count_general_lesson_sessions(
                    cursor, student_row_id, student_id, student_name,
                    payment_start, first_studied_day,
                    include_end=False, exclude_report_breaks=True
                )
            cycles.append({
                "payment_start": payment_start,
                "next_payment_start": next_start,
                "start_num": used_before + 1,
                "used_before": used_before,
                "total_lessons": total_lessons,
            })

        # 보고 기간에 걸친 주기만 남긴다.
        relevant = [c for c in cycles
                    if c["next_payment_start"] is None or c["next_payment_start"] > first_studied_day]
        if not relevant:
            relevant = [cycles[-1]]
        first_cycle = relevant[0]
        return {
            "has_payment": True,
            "start_lecture_num": first_cycle["start_num"],
            "used_before": first_cycle["used_before"],
            "total_lessons": first_cycle["total_lessons"],
            "payment_start": first_cycle["payment_start"],
            "cycles": [
                {
                    "payment_start": c["payment_start"],
                    "start_num": c["start_num"],
                    "used_before": c["used_before"],
                    "total_lessons": c["total_lessons"],
                }
                for c in relevant
            ],
        }
    finally:
        conn.close()

def _get_korean_name_with_yi(name: str) -> str:
    if not name or len(name) == 0:
        return ""
    last_char_code = ord(name[-1])
    if 0xAC00 <= last_char_code <= 0xD7A3:
        has_patchim = (last_char_code - 0xAC00) % 28 > 0
        return name + "이" if has_patchim else name
    return name

def _format_date_korean(studied_day: str) -> str:
    """StudiedDay (e.g. 2026-07-02) -> 7/2(목)"""
    if not studied_day:
        return ""
    clean_date = str(studied_day).strip().split('T')[0].split(' ')[0]
    parts = clean_date.replace('.', '-').replace('/', '-').split('-')
    if len(parts) >= 3:
        try:
            year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
            import datetime
            dt = datetime.date(year, month, day)
            days_kr = ['월', '화', '수', '목', '금', '토', '일']
            dow = days_kr[dt.weekday()]
            return f"{month}/{day}({dow})"
        except Exception:
            pass
    return studied_day

def _is_monthly_report_break(log: Dict[str, Any]) -> bool:
    """도서로 표시한 휴강과 도서 없이 내용만 저장한 과거 휴강을 함께 판별한다."""
    title = str(log.get("BookTitle") or log.get("book_title") or log.get("Title") or "").strip()
    content = str(log.get("LessonContent") or log.get("lesson_content") or log.get("Description") or "").strip()
    return title in ("휴일", "휴강") or (not title and bool(re.search(r"(?:^|\s)(?:휴일|휴강)[.!。]*$", content)))


def build_monthly_report_text(
    student_name: str,
    period_label: str,
    report_month: str,
    start_lecture_num: int,
    special_teacher_name: str,
    logs: List[Dict[str, Any]]
) -> str:
    student_name = re.sub(r"\([^()]*\)|（[^（）]*）", "", student_name or "").strip()
    names = [name.strip() for name in student_name.split(",") if name.strip()]
    given_name = ", ".join(name[1:] if len(name) > 1 else name for name in names)
    name_yi = _get_korean_name_with_yi(given_name)
    lines = []
    lines.append(f"{name_yi} 어머님")
    lines.append("안녕하세요")

    period_str = (period_label or "").strip()
    month_str = (report_month or "").strip()
    if period_str and month_str:
        lines.append(f"{period_str}중 {month_str} 수업보고드립니다^^")
    elif month_str:
        lines.append(f"{month_str} 수업보고드립니다^^")
    elif period_str:
        lines.append(f"{period_str} 수업보고드립니다^^")
    else:
        lines.append("수업보고드립니다^^")

    lines.append("")

    # 학생·날짜·교사·수업·일반/특강·내용이 같으면 여러 도서를 한 강으로 묶는다.
    grouped_logs: List[Dict[str, Any]] = []
    grouped_by_key: Dict[Any, Dict[str, Any]] = {}
    sorted_logs = sorted(logs, key=lambda log: str(log.get("StudiedDay") or log.get("studied_day") or ""))
    for log_index, log in enumerate(sorted_logs):
        if log.get("IsAbsence"):
            grouped_logs.append(dict(log))
            continue
        studied_day = str(log.get("StudiedDay") or log.get("studied_day") or "").strip()
        lesson_content = str(log.get("LessonContent") or log.get("lesson_content") or log.get("Description") or "").strip()
        is_break = _is_monthly_report_break(log)
        key = (lesson_session_key(log), is_break, lesson_content if is_break else '') if studied_day else ("__single__", log_index)
        if key not in grouped_by_key:
            grouped = dict(log)
            grouped["_book_titles"] = []
            grouped["_lesson_contents"] = []
            grouped["_is_break"] = is_break
            grouped_by_key[key] = grouped
            grouped_logs.append(grouped)
        title = str(log.get("BookTitle") or log.get("book_title") or log.get("Title") or "").strip()
        if title and title not in grouped_by_key[key]["_book_titles"]:
            grouped_by_key[key]["_book_titles"].append(title)
        if lesson_content and lesson_content not in grouped_by_key[key]["_lesson_contents"]:
            grouped_by_key[key]["_lesson_contents"].append(lesson_content)

    current_lecture = start_lecture_num or 1
    teacher_suffix = (special_teacher_name or "").strip()
    if teacher_suffix and not teacher_suffix.endswith("선생님"):
        teacher_suffix += " 선생님"

    for i, log in enumerate(grouped_logs):
        if log.get("IsAbsence"):
            if i > 0:
                lines.append("")
            date_str = _format_date_korean(log.get("StudiedDay") or log.get("studied_day") or "")
            reason = " ".join(str(log.get("AbsenceReason") or "").split())
            # 완성 문구를 입력한 경우 '수업 불참'을 중복해서 붙이지 않는다.
            message = reason if reason.endswith("수업 불참") else f"{reason} 수업 불참".strip()
            lines.append(f"{date_str} {message}".strip())
            continue
        if log.get("_is_break"):
            date_str = _format_date_korean(log.get("StudiedDay") or log.get("studied_day") or "")
            reason = str(log.get("LessonContent") or log.get("lesson_content") or log.get("Description") or "").strip()
            lines.append(" ".join(f"{date_str} {reason or '휴강'}".split()))
            continue
        if i > 0:
            lines.append("")

        is_special = str(log.get("IsSpecial", log.get("is_special", 0)) or 0).lower() in ('1', 'true')
        if is_special:
            if teacher_suffix:
                lines.append(f"<특강> {teacher_suffix}")
            else:
                lines.append("<특강>")
        else:
            lines.append(f"<{current_lecture}강>")
            current_lecture += 1

        book_titles = log.get("_book_titles") or []
        lines.append(f"도서 : {', '.join(book_titles)}")

        date_str = _format_date_korean(log.get("StudiedDay") or log.get("studied_day") or "")
        lesson_content = '\n'.join(log.get('_lesson_contents') or [])
        if date_str and lesson_content:
            lines.append(f"{date_str} {lesson_content}")
        elif date_str:
            lines.append(f"{date_str}")
        elif lesson_content:
            lines.append(f"{lesson_content}")

    return "\n".join(lines)

@app.get("/api/user/monthly-report/default-period")
def user_get_monthly_report_default_period(
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """서버 날짜에 따라 월말에는 이번 달, 그 외에는 지난달 기간을 반환한다."""
    today = datetime.now().date()
    first_day_of_this_month = today.replace(day=1)
    last_day_of_this_month = (first_day_of_this_month + timedelta(days=32)).replace(day=1) - timedelta(days=1)
    is_month_end = today >= last_day_of_this_month - timedelta(days=3)

    if is_month_end:
        date_from = first_day_of_this_month
        date_to = last_day_of_this_month
    else:
        date_to = first_day_of_this_month - timedelta(days=1)
        date_from = date_to.replace(day=1)

    return {
        "date_from": date_from.isoformat(),
        "date_to": date_to.isoformat()
    }

@app.get("/api/user/monthly-report/studylogs")
def user_get_monthly_report_studylogs(
    student_id: int = Query(...),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    cursor.execute('SELECT rowid as row_id, * FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id))
    student_row = cursor.fetchone()
    if not student_row:
        conn.close()
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    student = dict(student_row)
    s_row_id = student['row_id']
    s_id = student.get('Id', s_row_id)
    s_name = student.get('Name', '')

    # 일반 선생님은 본인 수업에 배정된 학생의 월말보고만 조회할 수 있다.
    if current_user.get("role") == "teacher":
        cursor.execute('''
            SELECT 1
            FROM "ClassStudents" cs
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            WHERE c."TeacherUsername" = ?
              AND (cs."StudentId" = ? OR cs."StudentId" = ?)
            LIMIT 1
        ''', (current_user["username"], s_row_id, s_id))
        if not cursor.fetchone():
            conn.close()
            raise HTTPException(status_code=403, detail="본인 수업에 배정된 학생의 월말보고만 조회할 수 있습니다.")

    query = '''
        SELECT sl.rowid as row_id, sl.*, 
               b.Title as BookTitle, b.Author as BookAuthor, b.Publisher as BookPublisher,
               COALESCE(NULLIF(TRIM(sl."ActualTeacherUsername"), ''), c."TeacherUsername", '') AS "EffectiveTeacherUsername"
        FROM "StudyLogs" sl
        LEFT JOIN "Books" b ON sl.BookId = b.rowid OR sl.BookId = b.Id
        LEFT JOIN "Classes" c ON c."Id"=sl."ClassId"
        WHERE (sl.StudentId = ? OR sl.StudentId = ? OR sl.StudentId = ? OR sl.StudentId = ?)
    '''
    params = [s_row_id, str(s_row_id), s_id, s_name]
    if date_from:
        query += ' AND sl.StudiedDay >= ?'
        params.append(date_from)
    if date_to:
        query += ' AND sl.StudiedDay <= ?'
        params.append(date_to)
    query += ' ORDER BY sl.StudiedDay DESC, sl.rowid DESC'
    cursor.execute(query, params)
    rows = cursor.fetchall()
    logs = []
    for row in rows:
        log = dict(row)
        blocked = mutation_permission(conn, log, log["row_id"], current_user)
        log.update(StudentRowId=s_row_id, CanEdit=blocked is None,
                   MutationBlockedReason=blocked[1] if blocked else "")
        logs.append(log)
    absence_query = '''
        SELECT a.* FROM "StudentAbsences" a
        WHERE (a."StudentId" = ? OR a."StudentId" = ?)
    '''
    absence_params = [s_row_id, s_id]
    if current_user.get("role") == "teacher":
        absence_query += ' AND EXISTS (SELECT 1 FROM "Classes" c WHERE c."Id" = a."ClassId" AND c."TeacherUsername" = ?)'
        absence_params.append(current_user["username"])
    if date_from:
        absence_query += ' AND a."StudiedDay" >= ?'
        absence_params.append(date_from)
    if date_to:
        absence_query += ' AND a."StudiedDay" <= ?'
        absence_params.append(date_to)
    absence_query += ' ORDER BY a."StudiedDay" DESC, a."Id" DESC'
    absences = [dict(row) for row in cursor.execute(absence_query, absence_params).fetchall()]
    conn.close()

    return {
        "student": student,
        "logs": logs,
        "absences": absences,
        "total_count": len(logs),
        "absence_count": len(absences)
    }

@app.post("/api/user/monthly-report/preview")
def user_generate_monthly_report_preview(
    payload: MonthlyReportPreviewPayload,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    text = build_monthly_report_text(
        student_name=payload.student_name,
        period_label=payload.period_label or "2학기(5, 6, 7월)",
        report_month=payload.report_month or "7월",
        start_lecture_num=payload.start_lecture_num or 23,
        special_teacher_name=payload.special_teacher_name or "",
        logs=payload.logs
    )
    return {"text": text}

@app.get("/api/user/monthly-reports")
def user_list_monthly_reports(
    student_id: Optional[int] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    params: List[Any] = []
    where = []
    if student_id is not None:
        student = _get_monthly_report_student(cursor, student_id, current_user)
        where.append('mr."StudentId" = ?')
        params.append(student["row_id"])
    if current_user.get("role") == "teacher":
        where.append('EXISTS (SELECT 1 FROM "ClassStudents" cs JOIN "Classes" c ON c."Id" = cs."ClassId" WHERE c."TeacherUsername" = ? AND (cs."StudentId" = s.rowid OR cs."StudentId" = s."Id"))')
        params.append(current_user["username"])
    sql = '''SELECT mr.*, s."Name" AS "StudentName" FROM "MonthlyReports" mr
             LEFT JOIN "Students" s ON mr."StudentId" = s.rowid'''
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += ' ORDER BY mr."ReportYearMonth" DESC, mr."UpdatedAt" DESC, mr."Id" DESC LIMIT 100'
    cursor.execute(sql, params)
    reports = [_monthly_report_response(row) for row in cursor.fetchall()]
    conn.close()
    return {"reports": reports}

@app.get("/api/user/monthly-reports/{report_id}")
def user_get_monthly_report(report_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('SELECT mr.*, s."Name" AS "StudentName" FROM "MonthlyReports" mr LEFT JOIN "Students" s ON mr."StudentId" = s.rowid WHERE mr."Id" = ?', (report_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="저장된 월말보고를 찾을 수 없습니다.")
    _get_monthly_report_student(cursor, row["StudentId"], current_user)
    result = _monthly_report_response(row)
    # 저장 당시 권한 대신 현재 원본과 로그인 계정으로 수정 가능 여부를 판별한다.
    for log in result["StudyLogSnapshot"]:
        if not isinstance(log, dict) or log.get("IsAbsence"):
            continue
        row_id = log.get("row_id")
        original = cursor.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone() if type(row_id) is int and row_id > 0 else None
        blocked = mutation_permission(conn, dict(original), row_id, current_user) if original else (404, "원본 학습 기록을 찾을 수 없습니다. 기록을 다시 불러와 주세요.")
        log.update(CanEdit=blocked is None, MutationBlockedReason=blocked[1] if blocked else "")
    conn.close()
    return {"report": result}

@app.post("/api/user/monthly-reports")
def user_save_monthly_report(payload: MonthlyReportSavePayload, current_user: Dict[str, Any] = Depends(get_current_user)):
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", (payload.report_year_month or "").strip()):
        raise HTTPException(status_code=400, detail="보고 월을 올바르게 선택해 주세요.")
    if payload.status not in ("draft", "completed"):
        raise HTTPException(status_code=400, detail="저장 상태가 올바르지 않습니다.")
    if not payload.content.strip():
        raise HTTPException(status_code=400, detail="저장할 문자 내용을 입력해 주세요.")
    conn = get_db_connection()
    cursor = conn.cursor()
    student = _get_monthly_report_student(cursor, payload.student_id, current_user)
    student_id = student["row_id"]
    cursor.execute('SELECT * FROM "MonthlyReports" WHERE "StudentId" = ? AND "ReportYearMonth" = ?', (student_id, payload.report_year_month))
    old_row = cursor.fetchone()
    if old_row and (old_row["Status"] or "").strip() == "completed" and current_user.get("role") not in MONTHLY_REPORT_LOCK_BYPASS_ROLES:
        conn.close()
        raise HTTPException(status_code=403, detail=MONTHLY_REPORT_LOCK_MESSAGE)
    old_data = dict(old_row) if old_row else None
    snapshot = json.dumps(payload.logs, ensure_ascii=False)
    username = current_user["username"]
    if old_row:
        cursor.execute('''UPDATE "MonthlyReports" SET "PeriodLabel"=?, "ReportMonthLabel"=?, "StartLectureNum"=?,
                          "SpecialTeacherName"=?, "StudyLogSnapshot"=?, "Content"=?, "Status"=?, "UpdatedBy"=?,
                          "UpdatedAt"=datetime('now','localtime') WHERE "Id"=?''',
                       (payload.period_label, payload.report_month_label, max(1, payload.start_lecture_num or 1),
                        payload.special_teacher_name, snapshot, payload.content, payload.status, username, old_row["Id"]))
        report_id = old_row["Id"]
        action = "UPDATE"
    else:
        cursor.execute('''INSERT INTO "MonthlyReports" ("StudentId","ReportYearMonth","PeriodLabel","ReportMonthLabel",
                          "StartLectureNum","SpecialTeacherName","StudyLogSnapshot","Content","Status","CreatedBy","UpdatedBy","UpdatedAt")
                          VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now','localtime'))''',
                       (student_id, payload.report_year_month, payload.period_label, payload.report_month_label,
                        max(1, payload.start_lecture_num or 1), payload.special_teacher_name, snapshot, payload.content,
                        payload.status, username, username))
        report_id = cursor.lastrowid
        action = "INSERT"
    conn.commit()
    cursor.execute('SELECT mr.*, s."Name" AS "StudentName" FROM "MonthlyReports" mr LEFT JOIN "Students" s ON mr."StudentId" = s.rowid WHERE mr."Id"=?', (report_id,))
    new_data = dict(cursor.fetchone())
    conn.close()
    changed = [key for key in new_data if not old_data or old_data.get(key) != new_data.get(key)]
    write_audit_log("MonthlyReports", report_id, action, old_data, new_data, changed if action == "UPDATE" else None,
                    username, current_user.get("role", ""))
    return {"report": _monthly_report_response(new_data), "message": "월말보고가 저장되었습니다."}

# --- 수업(Classes) 관리 APIs ---
# 조회: 모든 로그인 사용자 (선생님은 본인 수업만)
# 등록/수정/삭제: staff 전체 + 일반 선생님은 본인이 담당한 수업만 / 일괄 학습 이력 등록: staff + 본인 수업 선생님

DAY_OF_WEEK_VALUES = ['월', '화', '수', '목', '금', '토', '일']

def _get_accessible_class(class_id: int, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """수업을 조회한다. 선생님(teacher)은 본인 수업만 접근 가능."""
    class_row = get_class_by_id(class_id)
    if not class_row:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    if current_user["role"] == "teacher" and class_row["TeacherUsername"] != current_user["username"]:
        raise HTTPException(status_code=403, detail="본인 수업만 조회할 수 있습니다.")
    return class_row

def _validate_class_payload(payload: ClassRequest) -> None:
    """수업 등록/수정 공통 검증 (오류 시 HTTPException 발생)."""
    if not payload.ClassName or not payload.ClassName.strip():
        raise HTTPException(status_code=400, detail="수업명은 필수 입력 항목입니다.")

    teacher = get_user_by_username(payload.TeacherUsername)
    if not teacher or teacher["role"] not in ("teacher", "manager", "subadmin"):
        raise HTTPException(status_code=400, detail="담당 선생님 계정을 확인해 주세요.")

    if payload.DayOfWeek not in DAY_OF_WEEK_VALUES:
        raise HTTPException(status_code=400, detail="요일은 월~일 중 하나여야 합니다.")

    if payload.StartTime and not re.match(r'^\d{2}:\d{2}$', payload.StartTime):
        raise HTTPException(status_code=400, detail="시간은 HH:MM 형식으로 입력해 주세요.")

    if payload.CategoryId is None:
        raise HTTPException(status_code=400, detail="수업 카테고리를 선택해 주세요.")
    conn = get_db_connection()
    try:
        category = conn.execute(
            'SELECT 1 FROM "ClassCategories" WHERE "Id" = ? AND "IsActive" = 1',
            (payload.CategoryId,)
        ).fetchone()
        if not category:
            raise HTTPException(status_code=400, detail="사용 가능한 수업 카테고리를 선택해 주세요.")
    finally:
        conn.close()

def _resolve_student_row_id(student_id: int) -> Optional[int]:
    """학생의 rowid 또는 Id 중 실제 행의 rowid를 반환한다. 없으면 None."""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT rowid FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id))
        row = cursor.fetchone()
        return row[0] if row else None
    finally:
        conn.close()

def _class_student_items(payload: ClassRequest) -> List[dict]:
    """수업 배정 학생 목록을 ClassStudents 행 구조(StudentId + IsSpecial)로 변환한다."""
    special_map = payload.StudentIsSpecial or {}
    return [
        {"StudentId": sid, "IsSpecial": 1 if special_map.get(sid) else 0}
        for sid in payload.StudentIds
    ]

@app.get("/api/user/classes")
def user_list_classes(
    q: Optional[str] = Query(None),
    sort_by: Optional[str] = Query(None, regex="^(Id|ClassName|DayOfWeek|StartTime|TeacherUsername|CategoryName)$"),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=100),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    teacher_username = current_user["username"] if current_user["role"] == "teacher" else None
    rows, total_count = search_classes(q=q, page=page, limit=limit, teacher_username=teacher_username,
                                      sort_by=sort_by, sort_direction=sort_direction)
    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1
    return {
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages,
        "classes": rows
    }

@app.get("/api/user/classes/{class_id}")
def user_get_class_detail(
    class_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    class_row = _get_accessible_class(class_id, current_user)
    students = get_class_students(class_id, include_record_coverage=True)
    return {"class_": class_row, "students": students, "planned_books": _get_class_planned_books(class_id)}

class ClassPlannedBooksRequest(BaseModel):
    BookIds: List[int]


def _get_class_planned_books(class_id: int):
    conn = get_db_connection()
    try:
        return [dict(row) for row in conn.execute('''
            SELECT p."Id" AS "PlannedId", p."BookId", p."PlannedDay", p."IsBreak", b."Title", b."Author", b."Publisher"
            FROM "ClassPlannedBooks" p LEFT JOIN "Books" b ON b.rowid = p."BookId"
            WHERE p."ClassId" = ? ORDER BY p."SortOrder", p."Id"
        ''', (class_id,))]
    finally:
        conn.close()


@app.post("/api/user/classes/{class_id}/planned-books")
def user_add_class_planned_books(class_id: int, payload: ClassPlannedBooksRequest,
                                 current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    if not payload.BookIds or len(payload.BookIds) > 500:
        raise HTTPException(status_code=400, detail="도서를 1~500권 선택해 주세요.")
    conn = get_db_connection()
    try:
        with conn:
            book_ids = set()
            for book_id in payload.BookIds:
                row = conn.execute('SELECT rowid FROM "Books" WHERE rowid = ? OR "Id" = ? ORDER BY (rowid = ?) DESC LIMIT 1',
                                   (book_id, book_id, book_id)).fetchone()
                if not row:
                    raise HTTPException(status_code=404, detail="선택한 도서를 찾을 수 없습니다. 다시 검색해 주세요.")
                book_ids.add(row[0])
            added = 0
            created = []
            for book_id in sorted(book_ids):
                cursor = conn.execute('INSERT OR IGNORE INTO "ClassPlannedBooks" ("ClassId", "BookId", "SortOrder") SELECT ?, ?, COALESCE(MAX("SortOrder"), 0) + 1 FROM "ClassPlannedBooks" WHERE "ClassId" = ?',
                                      (class_id, book_id, class_id))
                added += cursor.rowcount
                if cursor.rowcount:
                    created.append({"Id": cursor.lastrowid, "ClassId": class_id, "BookId": book_id})
        for row in created:
            _audit_insert("ClassPlannedBooks", row["Id"], row, current_user["username"], current_user["role"])
        return {"added_count": added, "duplicate_count": len(book_ids) - added}
    finally:
        conn.close()


@app.post("/api/user/classes/{class_id}/planned-books/breaks")
def user_add_planned_break(class_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    try:
        with conn:
            cursor = conn.execute('''
                INSERT INTO "ClassPlannedBooks" ("ClassId", "BookId", "IsBreak", "SortOrder")
                SELECT ?, NULL, 1, COALESCE(MAX("SortOrder"), 0) + 1 FROM "ClassPlannedBooks" WHERE "ClassId" = ?
            ''', (class_id, class_id))
            row = dict(conn.execute('SELECT * FROM "ClassPlannedBooks" WHERE "Id" = ?', (cursor.lastrowid,)).fetchone())
        _audit_insert("ClassPlannedBooks", row["Id"], row, current_user["username"], current_user["role"])
        return {"status": "success", "PlannedId": row["Id"]}
    finally:
        conn.close()


class PlannedBookDateRequest(BaseModel):
    PlannedDay: str = ""


class PlannedBookOrderRequest(BaseModel):
    PlannedIds: List[int]


@app.put("/api/user/classes/{class_id}/planned-books/order")
def user_reorder_class_planned_books(class_id: int, payload: PlannedBookOrderRequest,
                                     current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            rows = conn.execute('SELECT * FROM "ClassPlannedBooks" WHERE "ClassId" = ? ORDER BY "SortOrder", "Id"', (class_id,)).fetchall()
            ids = payload.PlannedIds
            if len(ids) != len(set(ids)) or set(ids) != {row["Id"] for row in rows}:
                raise HTTPException(status_code=409, detail="예정 수업 내역이 변경되었습니다. 수업 상세를 다시 열어 주세요.")
            # 날짜는 도서가 아닌 기존 순서의 슬롯에 유지한다.
            slot_dates = [row["PlannedDay"] for row in rows]
            conn.executemany('UPDATE "ClassPlannedBooks" SET "SortOrder" = ?, "PlannedDay" = ? WHERE "ClassId" = ? AND "Id" = ?',
                             [(index, slot_dates[index], class_id, planned_id) for index, planned_id in enumerate(ids)])
        positions = {planned_id: index for index, planned_id in enumerate(ids)}
        for row in rows:
            old = dict(row)
            new = dict(old, SortOrder=positions[row["Id"]], PlannedDay=slot_dates[positions[row["Id"]]])
            if old != new:
                _audit_update("ClassPlannedBooks", row["Id"], old, new, current_user["username"], current_user["role"])
        return {"status": "success", "dates": [{"PlannedId": planned_id, "PlannedDay": slot_dates[index]} for index, planned_id in enumerate(ids)]}
    finally:
        conn.close()


class PlannedBookWeeklyDatesRequest(BaseModel):
    AnchorId: int
    PlannedIds: List[int]
    AnchorDay: str


@app.put("/api/user/classes/{class_id}/planned-books/weekly-dates")
def user_fill_planned_book_weekly_dates(class_id: int, payload: PlannedBookWeeklyDatesRequest,
                                        current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            rows = conn.execute('SELECT * FROM "ClassPlannedBooks" WHERE "ClassId" = ? ORDER BY "SortOrder", "Id"', (class_id,)).fetchall()
            ids = [row["Id"] for row in rows]
            if ids != payload.PlannedIds or payload.AnchorId not in ids:
                raise HTTPException(status_code=409, detail="예정 수업 내역이 변경되었습니다. 수업 상세를 다시 열어 주세요.")
            index = ids.index(payload.AnchorId)
            anchor = rows[index]
            if anchor["PlannedDay"] != payload.AnchorDay:
                raise HTTPException(status_code=409, detail="기준 날짜가 변경되었습니다. 수업 상세를 다시 열어 주세요.")
            try:
                day = datetime.strptime(anchor["PlannedDay"] or "", "%Y-%m-%d").date()
                updates = [(row, (day + timedelta(weeks=offset)).isoformat())
                           for offset, row in enumerate(rows[index + 1:], 1)]
            except (ValueError, OverflowError):
                raise HTTPException(status_code=400, detail="기준 항목의 예정일을 확인해 주세요. 자동 입력 날짜는 9999년을 넘을 수 없습니다.")
            conn.executemany('UPDATE "ClassPlannedBooks" SET "PlannedDay" = ? WHERE "Id" = ?',
                             [(day_text, row["Id"]) for row, day_text in updates])
        for row, day_text in updates:
            old = dict(row)
            if old["PlannedDay"] != day_text:
                _audit_update("ClassPlannedBooks", row["Id"], old, dict(old, PlannedDay=day_text), current_user["username"], current_user["role"])
        return {"dates": [{"PlannedId": row["Id"], "PlannedDay": day_text} for row, day_text in updates]}
    finally:
        conn.close()


@app.put("/api/user/classes/{class_id}/planned-books/{planned_id}")
def user_update_class_planned_book(class_id: int, planned_id: int, payload: PlannedBookDateRequest,
                                   current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    day = payload.PlannedDay
    if day:
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                raise ValueError()
            datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="올바른 수업 예정일을 입력해 주세요.")
    conn = get_db_connection()
    try:
        with conn:
            old = conn.execute('SELECT * FROM "ClassPlannedBooks" WHERE "ClassId" = ? AND "Id" = ?', (class_id, planned_id)).fetchone()
            if not old:
                raise HTTPException(status_code=404, detail="예정 수업 내역을 찾을 수 없습니다.")
            conn.execute('UPDATE "ClassPlannedBooks" SET "PlannedDay" = ? WHERE "Id" = ?', (day, planned_id))
        new = dict(old)
        new["PlannedDay"] = day
        _audit_update("ClassPlannedBooks", planned_id, dict(old), new, current_user["username"], current_user["role"])
        return {"status": "success", "PlannedDay": day}
    finally:
        conn.close()


@app.delete("/api/user/classes/{class_id}/planned-books/{planned_id}")
def user_delete_class_planned_book(class_id: int, planned_id: int,
                                   current_user: Dict[str, Any] = Depends(get_current_user)):
    _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    try:
        with conn:
            old = conn.execute('SELECT * FROM "ClassPlannedBooks" WHERE "ClassId" = ? AND "Id" = ?', (class_id, planned_id)).fetchone()
            count = conn.execute('DELETE FROM "ClassPlannedBooks" WHERE "ClassId" = ? AND "Id" = ?',
                                 (class_id, planned_id)).rowcount
        if not count:
            raise HTTPException(status_code=404, detail="예정 수업 내역을 찾을 수 없습니다.")
        _audit_delete("ClassPlannedBooks", planned_id, dict(old), current_user["username"], current_user["role"])
        return {"status": "success"}
    finally:
        conn.close()


@app.post("/api/user/classes")
def user_register_class(
    payload: ClassRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    # 일반 선생님은 본인을 담당 선생님으로 하는 수업만 만들 수 있다.
    if current_user["role"] == "teacher":
        payload.TeacherUsername = current_user["username"]
    _validate_class_payload(payload)
    try:
        validate_class_student_assignments(None, _class_student_items(payload))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    try:
        payload_data = payload.dict()
        payload_data["CreatedBy"] = current_user["username"]
        res = create_class(payload_data)
        class_id = res.get("id")
        set_class_students(class_id, _class_student_items(payload))
        new_snapshot = get_record_snapshot("Classes", class_id)
        _audit_insert("Classes", class_id, new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": f"'{payload.ClassName.strip()}' 수업이 성공적으로 등록되었습니다.",
            "class_id": class_id
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"수업 등록 중 오류가 발생했습니다: {str(e)}")

@app.put("/api/user/classes/{class_id}")
def user_update_class(
    class_id: int,
    payload: ClassRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    class_row = get_class_by_id(class_id)
    if not class_row:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    # 일반 선생님은 본인이 담당한 수업만 수정하고, 담당 선생님은 본인으로 유지한다.
    if current_user["role"] == "teacher":
        if (class_row.get("TeacherUsername") or "") != current_user["username"]:
            raise HTTPException(status_code=403, detail="본인이 담당한 수업만 수정할 수 있습니다.")
        payload.TeacherUsername = current_user["username"]
    _validate_class_payload(payload)
    try:
        validate_class_student_assignments(class_id, _class_student_items(payload))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    try:
        old_snapshot = get_record_snapshot("Classes", class_id)
        payload_data = payload.dict()
        payload_data["UpdatedBy"] = current_user["username"]
        payload_data["UpdatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        update_class(class_id, payload_data)
        set_class_students(class_id, _class_student_items(payload))
        new_snapshot = get_record_snapshot("Classes", class_id)
        _audit_update("Classes", class_id, old_snapshot, new_snapshot,
                      current_user["username"], current_user["role"])
        return {"status": "success", "message": "수업 정보가 성공적으로 수정되었습니다."}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"수업 수정 중 오류가 발생했습니다: {str(e)}")

@app.post("/api/user/classes/{class_id}/students/move")
def user_move_class_student(
    class_id: int,
    payload: ClassStudentMoveRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """학생의 수업 배정을 원 수업에서 다른 수업으로 옮긴다."""
    source = get_class_by_id(class_id)
    if not source:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    if payload.TargetClassId == class_id:
        raise HTTPException(status_code=400, detail="같은 수업으로는 이동할 수 없습니다.")
    target = get_class_by_id(payload.TargetClassId)
    if not target:
        raise HTTPException(status_code=404, detail="이동할 수업을 찾을 수 없습니다.")
    # 일반 선생님은 본인이 담당한 두 수업 사이에서만 이동할 수 있다.
    if current_user["role"] == "teacher":
        for cls in (source, target):
            if (cls.get("TeacherUsername") or "") != current_user["username"]:
                raise HTTPException(status_code=403, detail="본인이 담당한 수업 사이에서만 학생을 이동할 수 있습니다.")
    if target.get("IsEnded"):
        raise HTTPException(status_code=400, detail="종강 처리된 수업으로는 학생을 이동할 수 없습니다.")
    try:
        result = move_class_student(class_id, payload.TargetClassId, payload.StudentId)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    old_data = {"ClassId": class_id, "IsSpecial": result["is_special"], "StudentId": result["student_key"]}
    new_data = {"ClassId": payload.TargetClassId, "IsSpecial": result["is_special"], "StudentId": result["student_key"]}
    _audit_update("ClassStudents", result["student_row_id"], old_data, new_data,
                  current_user["username"], current_user["role"])
    kind = "특강" if result["is_special"] else "정규 수업"
    return {
        "status": "success",
        "message": (
            f'「{result["student_name"] or "학생"}」 학생을 '
            f'「{source.get("ClassName") or "원 수업"}」에서 「{target.get("ClassName") or "이동 수업"}」({kind})으로 옮겼습니다.'
        ),
        "source_class_id": class_id,
        "target_class_id": payload.TargetClassId,
        "student_row_id": result["student_row_id"],
        "is_special": result["is_special"],
    }

@app.put("/api/user/classes/{class_id}/category")
def user_update_class_category(
    class_id: int,
    payload: ClassCategoryRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    class_row = get_class_by_id(class_id)
    if not class_row:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    conn = get_db_connection()
    try:
        category = conn.execute(
            'SELECT "Name" FROM "ClassCategories" WHERE "Id" = ? AND "IsActive" = 1',
            (payload.CategoryId,)
        ).fetchone()
        if not category:
            raise HTTPException(status_code=400, detail="사용 가능한 수업 카테고리를 선택해 주세요.")
    finally:
        conn.close()
    old_snapshot = get_record_snapshot("Classes", class_id)
    update_class(class_id, {
        "CategoryId": payload.CategoryId,
        "UpdatedBy": current_user["username"],
        "UpdatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    })
    new_snapshot = get_record_snapshot("Classes", class_id)
    _audit_update("Classes", class_id, old_snapshot, new_snapshot,
                  current_user["username"], current_user["role"])
    return {"status": "success", "message": f"'{class_row['ClassName']}' 수업의 카테고리를 '{category['Name']}'(으)로 저장했습니다."}

@app.put("/api/user/classes/{class_id}/ended")
def user_update_class_ended(
    class_id: int,
    payload: ClassEndedRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    """수업 종료(종강) 여부만 변경한다."""
    class_row = get_class_by_id(class_id)
    if not class_row:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    ended_value = 1 if payload.IsEnded else 0
    old_snapshot = get_record_snapshot("Classes", class_id)
    update_class(class_id, {
        "IsEnded": ended_value,
        "UpdatedBy": current_user["username"],
        "UpdatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    })
    new_snapshot = get_record_snapshot("Classes", class_id)
    _audit_update("Classes", class_id, old_snapshot, new_snapshot,
                  current_user["username"], current_user["role"])
    message = f"'{class_row['ClassName']}' 수업을 종강 처리했습니다." if ended_value else f"'{class_row['ClassName']}' 수업을 다시 진행 중으로 변경했습니다."
    return {"status": "success", "IsEnded": ended_value, "message": message}

@app.delete("/api/user/classes/{class_id}")
def user_delete_class(
    class_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    class_row = get_class_by_id(class_id)
    if not class_row:
        raise HTTPException(status_code=404, detail="해당 수업을 찾을 수 없습니다.")
    # 일반 선생님은 본인이 담당한 수업만 삭제할 수 있다.
    if current_user["role"] == "teacher" and (class_row.get("TeacherUsername") or "") != current_user["username"]:
        raise HTTPException(status_code=403, detail="본인이 담당한 수업만 삭제할 수 있습니다.")
    try:
        old_snapshot = get_record_snapshot("Classes", class_id)
        delete_class(class_id)
        _audit_delete("Classes", class_id, old_snapshot,
                      current_user["username"], current_user["role"])
        return {"status": "success", "message": "수업이 성공적으로 삭제되었습니다."}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"수업 삭제 중 오류가 발생했습니다: {str(e)}")

@app.get("/api/user/teachers-options")
def user_get_teachers_options(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {"teachers": get_teacher_options()}

@app.get("/api/user/classes/{class_id}/batch-form")
def user_get_class_batch_form(
    class_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    class_row = _get_accessible_class(class_id, current_user)
    students = get_class_students(class_id)
    return {"class_": class_row, "students": students, "planned_books": _get_class_planned_books(class_id)}

@app.get("/api/user/classes/{class_id}/student-candidates")
def user_search_class_student_candidates(
    class_id: int,
    q: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    """현재 이 수업에 배정되지 않은 학생을 찾는다. 일괄 등록에 학생을 직접 추가할 때 사용한다(staff 전용)."""
    _get_accessible_class(class_id, current_user)
    keyword = (q or "").strip()
    params: List[Any] = [class_id, class_id, class_id]
    where = ['''NOT EXISTS (
            SELECT 1 FROM "ClassStudents" cs
            WHERE cs."ClassId" = ?
              AND (cs."StudentId" = s.rowid OR cs."StudentId" = s."Id"))''']
    if keyword:
        pattern = f"%{keyword}%"
        where.append('(s."Name" LIKE ? OR s."Grade" LIKE ?)')
        params.extend([pattern, pattern])
    params.append(limit)
    conn = get_db_connection()
    try:
        rows = conn.execute(f'''
            SELECT s.rowid AS row_id, s.*,
                   (SELECT COUNT(*) FROM "StudyLogs" sl
                     WHERE (sl."StudentId" = s.rowid OR sl."StudentId" = s."Id")
                       AND sl."ClassId" = ?) AS PastRecordCount,
                   (SELECT COUNT(*) FROM "StudyLogs" sl
                     WHERE (sl."StudentId" = s.rowid OR sl."StudentId" = s."Id")
                       AND sl."ClassId" = ? AND COALESCE(sl."IsSpecial", 0) = 1) AS PastSpecialCount,
                   (SELECT MAX(sl.rowid) FROM "StudyLogs" sl
                     WHERE sl."StudentId" = s.rowid OR sl."StudentId" = s."Id") AS RecentStudyLogId
            FROM "Students" s
            WHERE {" AND ".join(where)}
            ORDER BY PastRecordCount DESC, RecentStudyLogId DESC, s."Name" ASC
            LIMIT ?
        ''', params).fetchall()
    finally:
        conn.close()
    students = []
    for row in rows:
        item = dict(row)
        past_count = item.get("PastRecordCount") or 0
        special_count = item.get("PastSpecialCount") or 0
        # 과거 기록의 특강 비율로만 추천하고, 기록이 없으면 미체크로 둔다.
        item["SuggestedIsSpecial"] = None if past_count == 0 else bool(special_count * 2 > past_count)
        students.append(item)
    return {"students": students}

@app.get("/api/user/recent-lesson-contents")
def user_get_recent_lesson_contents(
    book_ids: List[int] = Query(...),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """선택한 도서별로 중복을 제외한 최근 수업 내용 5개를 반환한다."""
    unique_book_ids = list(dict.fromkeys(book_ids))
    if not unique_book_ids:
        return {"books": []}
    if len(unique_book_ids) > 30:
        raise HTTPException(status_code=400, detail="한 번에 조회할 수 있는 도서는 최대 30권입니다.")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        books = []
        for requested_id in unique_book_ids:
            book = cursor.execute(
                'SELECT rowid AS row_id, "Id", "Title" FROM "Books" WHERE rowid = ? OR "Id" = ? LIMIT 1',
                (requested_id, requested_id)
            ).fetchone()
            if not book:
                continue
            contents = cursor.execute('''
                SELECT TRIM(COALESCE("LessonContent", '')) AS lesson_content,
                       MAX("StudiedDay") AS studied_day,
                       MAX(rowid) AS latest_row_id
                FROM "StudyLogs"
                WHERE ("BookId" = ? OR "BookId" = ? OR "BookId" = ?)
                  AND TRIM(COALESCE("LessonContent", '')) <> ''
                GROUP BY TRIM(COALESCE("LessonContent", ''))
                ORDER BY studied_day DESC, latest_row_id DESC
                LIMIT 5
            ''', (requested_id, book["row_id"], book["Id"])).fetchall()
            books.append({
                "book_id": requested_id,
                "title": book["Title"] or f"도서 #{requested_id}",
                "contents": [
                    {"lesson_content": row["lesson_content"], "studied_day": row["studied_day"] or ""}
                    for row in contents
                ]
            })
        return {"books": books}
    finally:
        conn.close()

@app.get("/api/user/classes/{class_id}/studylog-calendar")
def user_get_class_studylog_calendar(
    class_id: int,
    month: str = Query(...),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """수업 배정 학생의 월별 학습 이력을 일괄 등록 달력에 제공한다."""
    class_row = _get_accessible_class(class_id, current_user)
    if not re.match(r"^\d{4}-\d{2}$", month):
        raise HTTPException(status_code=400, detail="조회할 월은 YYYY-MM 형식이어야 합니다.")
    students = get_class_students(class_id)
    student_ids = set()
    for student in students:
        for key in ("row_id", "Id"):
            value = student.get(key)
            if value is not None:
                student_ids.add(value)

    if not student_ids:
        return {"month": month, "days": {}}

    conn = get_db_connection()
    try:
        placeholders = ", ".join("?" for _ in student_ids)
        query = f'''
            SELECT sl."StudiedDay", sl."LessonContent", sl."Description",
                   s."Name" AS "StudentName", b."Title" AS "BookTitle"
            FROM "StudyLogs" sl
            LEFT JOIN "Students" s ON sl."StudentId" = s.rowid OR sl."StudentId" = s."Id"
            LEFT JOIN "Books" b ON sl."BookId" = b.rowid OR sl."BookId" = b."Id"
            WHERE sl."StudentId" IN ({placeholders})
              AND substr(sl."StudiedDay", 1, 7) = ?
            ORDER BY sl."StudiedDay", sl.rowid DESC
        '''
        cursor = conn.cursor()
        cursor.execute(query, [*student_ids, month])
        days: Dict[str, List[Dict[str, Any]]] = {}
        for row in cursor.fetchall():
            record = dict(row)
            days.setdefault(record["StudiedDay"], []).append({
                "student_name": record.get("StudentName") or "학생 정보 없음",
                "book_title": record.get("BookTitle") or "도서 정보 없음",
                "lesson_content": record.get("LessonContent") or "",
                "description": record.get("Description") or ""
            })
        cancellation_rows = cursor.execute('''
            SELECT "Id", "CancelledDay", "Reason", "CreatedAt", "CreatedBy"
            FROM "ClassCancellations"
            WHERE "ClassId" = ? AND substr("CancelledDay", 1, 7) = ?
            ORDER BY "CancelledDay", "Id" DESC
        ''', (class_id, month)).fetchall()
        cancellations = {
            row["CancelledDay"]: dict(row)
            for row in cancellation_rows
        }
        return {"month": month, "days": days, "cancellations": cancellations}
    finally:
        conn.close()

@app.get("/api/user/classes/{class_id}/studylog-date-warning")
def user_get_class_studylog_date_warning(
    class_id: int,
    studied_day: str = Query(...),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """일괄 등록일의 주차 오입력 가능성을 확인한다."""
    _get_accessible_class(class_id, current_user)
    try:
        selected_day = datetime.strptime(studied_day, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="학습 일자는 YYYY-MM-DD 형식이어야 합니다.")

    student_ids = set(get_class_student_ids(class_id))
    previous_week_day = (selected_day - timedelta(days=7)).isoformat()
    two_weeks_ago_day = (selected_day - timedelta(days=14)).isoformat()
    if not student_ids:
        return {"should_warn": False}

    conn = get_db_connection()
    try:
        placeholders = ", ".join("?" for _ in student_ids)
        query = f'''
            SELECT "StudiedDay", COUNT(*) AS count
            FROM "StudyLogs"
            WHERE "StudentId" IN ({placeholders})
              AND "StudiedDay" IN (?, ?)
            GROUP BY "StudiedDay"
        '''
        rows = conn.execute(query, [*student_ids, previous_week_day, two_weeks_ago_day]).fetchall()
        counts = {row["StudiedDay"]: row["count"] for row in rows}
        previous_week_count = counts.get(previous_week_day, 0)
        two_weeks_ago_count = counts.get(two_weeks_ago_day, 0)
        return {
            "should_warn": two_weeks_ago_count > 0 and previous_week_count == 0,
            "previous_week_day": previous_week_day,
            "previous_week_count": previous_week_count,
            "two_weeks_ago_day": two_weeks_ago_day,
            "two_weeks_ago_count": two_weeks_ago_count
        }
    finally:
        conn.close()

@app.post("/api/user/classes/{class_id}/studylogs")
def user_batch_register_class_studylogs(
    class_id: int,
    payload: ClassStudyLogBatchRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    class_row = _get_accessible_class(class_id, current_user)

    day = (payload.StudiedDay or "").strip()
    if not day or not re.match(r'^\d{4}-\d{2}-\d{2}$', day):
        raise HTTPException(status_code=400, detail="학습 일자는 YYYY-MM-DD 형식이어야 합니다.")
    try:
        datetime.strptime(day, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="존재하는 학습 일자를 입력해 주세요.")

    if payload.IsCancelled:
        conn = get_db_connection()
        try:
            cursor = conn.cursor()
            existing = cursor.execute(
                'SELECT "Id" FROM "ClassCancellations" WHERE "ClassId" = ? AND "CancelledDay" = ?',
                (class_id, day)
            ).fetchone()
            if existing:
                raise HTTPException(status_code=409, detail="해당 날짜는 이미 휴강으로 등록되어 있습니다.")
            studylog_exists = cursor.execute(
                'SELECT 1 FROM "StudyLogs" WHERE "ClassId" = ? AND "StudiedDay" = ? LIMIT 1',
                (class_id, day)
            ).fetchone()
            if studylog_exists:
                raise HTTPException(status_code=409, detail="해당 날짜에 이미 학습 이력이 등록되어 있어 휴강으로 바꿀 수 없습니다.")
            if cursor.execute('SELECT 1 FROM "StudentAbsences" WHERE "ClassId"=? AND "StudiedDay"=? LIMIT 1', (class_id, day)).fetchone():
                raise HTTPException(status_code=409, detail="해당 날짜에 결석 기록이 있어 휴강으로 바꿀 수 없습니다.")
            cursor.execute('''
                INSERT INTO "ClassCancellations" ("ClassId", "CancelledDay", "Reason", "CreatedBy")
                VALUES (?, ?, ?, ?)
            ''', (class_id, day, (payload.CancellationReason or "").strip(), current_user["username"]))
            cancellation_id = cursor.lastrowid
            conn.commit()
        finally:
            conn.close()
        _audit_insert("ClassCancellations", cancellation_id,
                      get_record_snapshot("ClassCancellations", cancellation_id),
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": f"{day} 휴강이 등록되었습니다.",
            "is_cancelled": True,
            "cancellation_id": cancellation_id,
            "created_count": 0,
            "skipped_count": 0,
            "results": []
        }

    # 휴강 일정은 미리 등록할 수 있지만, 학생 학습 이력은 한국 시간 기준 오늘까지만 등록한다.
    ensure_not_future_studied_day(day)

    book_ids = list(dict.fromkeys(
        book_id for book_id in (payload.BookIds or ([payload.BookId] if payload.BookId else []))
        if book_id and book_id > 0
    ))
    if not book_ids and any(item.include for item in payload.logs):
        raise HTTPException(status_code=400, detail="도서를 선택해 주세요.")
    if not payload.logs:
        raise HTTPException(status_code=400, detail="등록할 학생이 없습니다.")
    conn = get_db_connection()
    try:
        is_cancelled_day = conn.execute(
            'SELECT 1 FROM "ClassCancellations" WHERE "ClassId" = ? AND "CancelledDay" = ?',
            (class_id, day)
        ).fetchone()
        if is_cancelled_day:
            raise HTTPException(status_code=409, detail="해당 날짜는 휴강으로 등록되어 있어 학습 이력을 추가할 수 없습니다.")
    finally:
        conn.close()
    lesson_content = (payload.LessonContent or "").strip()
    actual_teacher = (payload.ActualTeacherUsername or "").strip()
    if actual_teacher and actual_teacher != class_row["TeacherUsername"]:
        teacher = get_user_by_username(actual_teacher)
        if not teacher or teacher["role"] not in ("teacher", "manager", "subadmin"):
            raise HTTPException(status_code=400, detail="대체 진행 선생님 계정을 확인해 주세요.")
        if current_user["role"] not in ("admin", "subadmin", "manager"):
            raise HTTPException(status_code=403, detail="다른 선생님을 실제 진행자로 지정하는 작업은 관리 선생님 이상만 가능합니다.")
    else:
        actual_teacher = class_row["TeacherUsername"]
    conn = get_db_connection()
    try:
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                        (day[:7], actual_teacher)).fetchone():
            raise HTTPException(status_code=409, detail="실제 진행 선생님의 해당 월 정산이 마감되어 학습 이력을 등록할 수 없습니다.")
    finally:
        conn.close()
    book_names: Dict[int, str] = {}
    for book_id in book_ids:
        book_row = _resolve_domain_pk("Books", book_id)
        if book_row is None:
            raise HTTPException(status_code=400, detail=f"해당 도서를 찾을 수 없습니다. (도서 #{book_id})")
        snapshot = get_record_snapshot("Books", book_row) or {}
        book_names[book_id] = snapshot.get("Title") or f"도서 #{book_id}"

    allowed_student_ids = set(get_class_student_ids(class_id))

    # 학생 이름 lookup 캐시
    name_cache: Dict[int, str] = {}

    def student_name(sid: int) -> str:
        if sid not in name_cache:
            conn = get_db_connection()
            try:
                cursor = conn.cursor()
                cursor.execute('SELECT "Name", "Grade" FROM "Students" WHERE rowid = ? OR "Id" = ?', (sid, sid))
                row = cursor.fetchone()
                name_cache[sid] = row[0] if row else f"학생 #{sid}"
            finally:
                conn.close()
        return name_cache[sid]

    created_count = 0
    skipped_count = 0
    absence_count = 0
    paused_count = 0
    results = []

    for item in payload.logs:
        sid = item.StudentId
        name = student_name(sid)
        # 현재 배정되지 않은 학생도 staff가 명시적으로 요청한 경우에만 함께 등록한다.
        unassigned_class_student = sid not in allowed_student_ids
        if unassigned_class_student:
            if not item.allow_not_assigned or current_user["role"] not in ("admin", "subadmin", "manager"):
                results.append({"StudentId": sid, "Name": name, "status": "error", "message": "해당 수업에 배정되지 않은 학생입니다."})
                continue
            if _resolve_student_row_id(sid) is None:
                results.append({"StudentId": sid, "Name": name, "status": "error", "message": "학생 정보를 확인할 수 없습니다."})
                continue
            if not item.include:
                results.append({"StudentId": sid, "Name": name, "status": "error", "message": "수업에 배정되지 않은 학생은 결석으로 등록할 수 없습니다. 참석으로 선택해 주세요."})
                continue

        conn = get_db_connection()
        student_results = []
        student_created = 0
        student_skipped = 0
        try:
            # 결석 변경과 감사 기록, 참석 전환은 학생별 한 트랜잭션으로 처리한다.
            conn.execute('BEGIN IMMEDIATE')
            old_row = conn.execute('SELECT * FROM "StudentAbsences" WHERE "StudentId"=? AND "ClassId"=? AND "StudiedDay"=?',
                                   (sid, class_id, day)).fetchone()
            old_absence = dict(old_row) if old_row else None
            if not item.include:
                # 휴강 중인 학생의 미체크는 결석이 아니라 '휴강'이므로 아무 기록도 남기지 않는다.
                # (체크하면 보강 수업으로 정상 등록된다.)
                paused_row = conn.execute(
                    'SELECT 1 FROM "Students" WHERE (rowid = ? OR "Id" = ?) AND COALESCE("IsPaused", 0) = 1 LIMIT 1',
                    (sid, sid)
                ).fetchone()
                if paused_row:
                    conn.commit()
                    paused_count += 1
                    results.append({"StudentId": sid, "Name": name, "status": "paused",
                                    "message": "휴강 중인 학생이라 결석으로 저장하지 않았습니다."})
                    continue
                if conn.execute('SELECT 1 FROM "StudyLogs" WHERE "StudentId"=? AND "ClassId"=? AND "StudiedDay"=? LIMIT 1',
                                (sid, class_id, day)).fetchone():
                    raise ValueError("해당 날짜에 참석 학습 기록이 있어 결석으로 등록할 수 없습니다. 기존 기록을 먼저 확인해 주세요.")
                reason = " ".join((item.AbsenceReason or "").split())
                if old_absence:
                    absence_id = old_absence["Id"]
                    conn.execute('UPDATE "StudentAbsences" SET "AbsenceReason"=?, "IsSpecial"=?, "UpdatedBy"=?, "UpdatedAt"=datetime(\'now\',\'localtime\') WHERE "Id"=?',
                                 (reason, int(item.is_special), current_user["username"], absence_id))
                else:
                    absence_id = conn.execute('INSERT INTO "StudentAbsences" ("StudentId", "ClassId", "StudiedDay", "AbsenceReason", "IsSpecial", "CreatedBy") VALUES (?, ?, ?, ?, ?, ?)',
                                              (sid, class_id, day, reason, int(item.is_special), current_user["username"])).lastrowid
                new_absence = dict(conn.execute('SELECT * FROM "StudentAbsences" WHERE "Id"=?', (absence_id,)).fetchone())
                changed = [key for key in new_absence if (old_absence or {}).get(key) != new_absence[key]]
                write_audit_log("StudentAbsences", absence_id, "UPDATE" if old_absence else "INSERT", old_absence, new_absence,
                                changed if old_absence else None, current_user["username"], current_user["role"], connection=conn)
                conn.commit()
                absence_count += 1
                results.append({"StudentId": sid, "Name": name, "status": "absent", "message": "결석 사유 저장 완료"})
                continue

            grade = _student_grade(sid)
            for book_id in book_ids:
                result = {"StudentId": sid, "Name": name, "BookId": book_id, "BookTitle": book_names[book_id]}
                exists = _find_duplicate_studylog(conn, sid, book_id, day, actual_teacher)
                if exists:
                    student_skipped += 1
                    student_results.append(dict(result, status="duplicate", message="학생·수업 교사·도서·날짜가 모두 같은 학습 기록이 이미 등록되어 있습니다."))
                    continue
                data = {
                    "StudentId": sid, "BookId": book_id, "StudiedDay": day,
                    "LessonContent": lesson_content, "Description": (item.Description or "").strip(),
                    "IsSpecial": int(item.is_special), "ClassId": class_id,
                    "ActualTeacherUsername": actual_teacher, "SubstituteStatus": "approved",
                    "GradeSnapshot": grade, "CreatedBy": current_user["username"]
                }
                columns = ', '.join('"' + column + '"' for column in data)
                placeholders = ', '.join('?' for _ in data)
                record_id = conn.execute(f'INSERT INTO "StudyLogs" ({columns}) VALUES ({placeholders})', list(data.values())).lastrowid
                new_snapshot = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (record_id,)).fetchone())
                write_audit_log("StudyLogs", record_id, "INSERT", None, new_snapshot, None,
                                current_user["username"], current_user["role"], connection=conn)
                student_created += 1
                student_results.append(dict(result, status="created",
                                            message="등록 완료 (수업 미배정 학생)" if unassigned_class_student else "등록 완료"))
            # 실제로 같은 수업에 참석 기록이 존재할 때만 결석을 해제한다.
            if old_absence and conn.execute('SELECT 1 FROM "StudyLogs" WHERE "StudentId"=? AND "ClassId"=? AND "StudiedDay"=? LIMIT 1',
                                            (sid, class_id, day)).fetchone():
                conn.execute('DELETE FROM "StudentAbsences" WHERE "Id"=?', (old_absence["Id"],))
                write_audit_log("StudentAbsences", old_absence["Id"], "DELETE", old_absence, None, None,
                                current_user["username"], current_user["role"], connection=conn)
            conn.commit()
            created_count += student_created
            skipped_count += student_skipped
            results.extend(student_results)
        except Exception as e:
            conn.rollback()
            results.append({"StudentId": sid, "Name": name, "status": "error", "message": f"등록 실패: {str(e)}"})
        finally:
            conn.close()

    summary = f"학습 이력 일괄 등록이 완료되었습니다. (등록 {created_count}건 / 결석 {absence_count}건 / 건너뜀 {skipped_count}건"
    if paused_count:
        summary += f" / 휴강 {paused_count}건"
    return {
        "status": "success",
        "message": summary + ")",
        "created_count": created_count,
        "absence_count": absence_count,
        "skipped_count": skipped_count,
        "paused_count": paused_count,
        "results": results
    }

@app.get("/api/user/monthly-report/start-lecture")
def user_get_monthly_report_start_lecture(
    student_id: int = Query(...),
    first_studied_day: str = Query(...),
    last_studied_day: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = get_db_connection()
    try:
        student = _get_monthly_report_student(conn.cursor(), student_id, current_user)
    finally:
        conn.close()
    return _get_monthly_report_start_lecture(student, first_studied_day, last_studied_day)

@app.delete("/api/user/classes/{class_id}/cancellations/{cancellation_id}")
def user_delete_class_cancellation(
    class_id: int,
    cancellation_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """잘못 등록한 휴강을 해제한다. 선생님은 본인 수업만 해제할 수 있다."""
    _get_accessible_class(class_id, current_user)
    conn = get_db_connection()
    try:
        row = conn.execute(
            'SELECT rowid FROM "ClassCancellations" WHERE "Id" = ? AND "ClassId" = ?',
            (cancellation_id, class_id)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="해당 휴강 기록을 찾을 수 없습니다.")
        old_snapshot = get_record_snapshot("ClassCancellations", row["rowid"])
        conn.execute('DELETE FROM "ClassCancellations" WHERE rowid = ?', (row["rowid"],))
        conn.commit()
    finally:
        conn.close()
    _audit_delete("ClassCancellations", cancellation_id, old_snapshot,
                  current_user["username"], current_user["role"])
    return {"status": "success", "message": "휴강 등록이 해제되었습니다."}

# --- 선생님 급여 정산 API ---
@app.get("/api/user/payroll/categories")
def payroll_categories(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn=get_db_connection()
    try: return {"categories":[dict(r) for r in conn.execute('SELECT * FROM "ClassCategories" WHERE "IsActive"=1 ORDER BY "Name"').fetchall()]}
    finally: conn.close()

@app.post("/api/user/payroll/categories")
def create_payroll_category(name: str, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if not name.strip(): raise HTTPException(status_code=400, detail="카테고리명을 입력해 주세요.")
    conn=get_db_connection()
    try:
        conn.execute('INSERT INTO "ClassCategories"("Name") VALUES(?)',(name.strip(),)); conn.commit()
        return {"status":"success"}
    except Exception: raise HTTPException(status_code=400, detail="이미 등록된 카테고리입니다.")
    finally: conn.close()

@app.post("/api/user/payroll/rates")
def create_payroll_rate(payload: PayRateRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.GradeGroup not in ("초등", "중등", "기타") or payload.UnitAmount < 0 or not re.match(r'^\d{4}-\d{2}-\d{2}$', payload.EffectiveFrom): raise HTTPException(status_code=400, detail="단가 정보를 확인해 주세요.")
    conn=get_db_connection()
    try:
        conn.execute('INSERT OR REPLACE INTO "TeacherPayRates"("CategoryId","GradeGroup","UnitAmount","EffectiveFrom") VALUES(?,?,?,?)',(payload.CategoryId,payload.GradeGroup,payload.UnitAmount,payload.EffectiveFrom)); conn.commit(); return {"status":"success"}
    finally: conn.close()

@app.get("/api/user/payroll/rates")
def get_payroll_rates(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn=get_db_connection()
    try:
        rows=conn.execute('''SELECT r.*, c."Name" AS "CategoryName" FROM "TeacherPayRates" r
                             JOIN "ClassCategories" c ON c."Id"=r."CategoryId"
                             ORDER BY r."EffectiveFrom" DESC, c."Name", r."GradeGroup"''').fetchall()
        return {"rates":[dict(r) for r in rows]}
    finally: conn.close()

@app.post("/api/user/payroll/special-rates")
def create_special_pay_rate(payload: SpecialLessonPayRateRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    if payload.UnitAmount < 0 or not re.match(r'^\d{4}-\d{2}-\d{2}$', payload.EffectiveFrom):
        raise HTTPException(status_code=400, detail="특강 학생수당 단가 정보를 확인해 주세요.")
    conn=get_db_connection()
    try:
        conn.execute('INSERT OR REPLACE INTO "SpecialLessonPayRates"("UnitAmount","EffectiveFrom") VALUES(?,?)',(payload.UnitAmount,payload.EffectiveFrom)); conn.commit()
        return {"status":"success"}
    finally: conn.close()

@app.get("/api/user/payroll/special-rates")
def get_special_pay_rates(current_user: Dict[str, Any] = Depends(get_current_user)):
    conn=get_db_connection()
    try:
        rows=conn.execute('SELECT * FROM "SpecialLessonPayRates" ORDER BY "EffectiveFrom" DESC').fetchall()
        return {"rates":[dict(r) for r in rows]}
    finally: conn.close()

def _attach_payroll_record_info(conn, rows, excluded_rows, all_rows, current_user):
    """차시별 삭제 가능 여부와 원본 기록의 도서명을 정산 응답에 붙인다."""
    log_ids = sorted({int(row["StudyLogId"]) for row in all_rows})
    book_titles = {}
    if log_ids:
        placeholders = ','.join('?' for _ in log_ids)
        for item in conn.execute(f'''SELECT sl.rowid AS "StudyLogId",
                                            COALESCE(b."Title", '도서 정보 없음') AS "BookTitle"
                                     FROM "StudyLogs" sl LEFT JOIN "Books" b ON b.rowid=sl."BookId" OR b."Id"=sl."BookId"
                                     WHERE sl.rowid IN ({placeholders})''', log_ids).fetchall():
            book_titles[int(item["StudyLogId"])] = item["BookTitle"]
    permissions = {}
    type_permissions = {}
    for row in all_rows:
        row_id = int(row["StudyLogId"])
        if row.get("IsPayrollClosed"):
            permissions[row_id] = (False, "정산이 마감되어 학습 기록을 삭제할 수 없습니다.")
            type_permissions[row_id] = (False, "정산이 마감되어 수업 구분을 바꿀 수 없습니다.")
            continue
        blocked = payroll_record_delete_permission(conn, row, row_id, current_user)
        permissions[row_id] = (False, blocked[1]) if blocked else (True, "")
        type_blocked = payroll_lesson_type_permission(conn, row, row_id, current_user)
        type_permissions[row_id] = (False, type_blocked[1]) if type_blocked else (True, "")
    for line in list(rows) + list(excluded_rows):
        ids = [int(item) for item in (line.get("StudyLogIds") or [line.get("StudyLogId")])]
        line["RecordBooks"] = [{"StudyLogId": item, "BookTitle": book_titles.get(item, "도서 정보 없음")}
                               for item in ids]
        results = [permissions.get(item, (False, "학습 기록을 찾을 수 없습니다.")) for item in ids]
        line["CanDelete"] = all(allowed for allowed, _ in results)
        line["DeleteBlockedReason"] = next((reason for allowed, reason in results if not allowed), "")
        type_results = [type_permissions.get(item, (False, "학습 기록을 찾을 수 없습니다.")) for item in ids]
        line["CanChangeLessonType"] = all(allowed for allowed, _ in type_results)
        line["LessonTypeBlockedReason"] = next((reason for allowed, reason in type_results if not allowed), "")


@app.get("/api/user/payroll")
def get_payroll(month: str = Query(...), teacher_username: Optional[str] = Query(None), current_user: Dict[str, Any] = Depends(get_current_user)):
    if not re.match(r'^\d{4}-\d{2}$', month): raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    teacher = current_user["username"] if current_user["role"] == "teacher" else (teacher_username or None)
    all_rows=_payroll_rows(month, teacher, include_excluded=True)
    rows=group_payroll_sessions([row for row in all_rows if not row.get("IsExcluded")])
    excluded_rows=[row for row in all_rows if row.get("IsExcluded")]
    totals={}
    for r in rows: totals[r["TeacherUsername"]]=totals.get(r["TeacherUsername"],0)+r["Amount"]
    conn=get_db_connection()
    try:
        team_students = []
        class_ids = sorted({r["ClassId"] for r in rows if r.get("ClassId") is not None})
        if class_ids:
            placeholders = ','.join('?' for _ in class_ids)
            # 마감 여부와 관계없이 현재 수업 일정으로 화면의 팀 순서를 정한다.
            schedules = {r['Id']: dict(r) for r in conn.execute(f'''
                SELECT * FROM "Classes"
                WHERE "Id" IN ({placeholders})
            ''', class_ids).fetchall()}
            for row in rows:
                schedule = schedules.get(row.get('ClassId'), {})
                row['DayOfWeek'] = schedule.get('DayOfWeek')
                row['StartTime'] = schedule.get('StartTime')
            team_students = [dict(r) for r in conn.execute(f'''
                SELECT DISTINCT cs."ClassId", s.rowid AS "StudentRowId",
                       s."Name" AS "StudentName", s."Grade" AS "CurrentGrade",
                       COALESCE(cs."IsSpecial", 0) AS "IsSpecial"
                FROM "ClassStudents" cs
                JOIN "Students" s ON cs."StudentId"=s.rowid OR cs."StudentId"=s."Id"
                WHERE cs."ClassId" IN ({placeholders})
            ''', class_ids).fetchall()]
        closed=bool(teacher and conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',(month, teacher)).fetchone())
        claim_sql = 'SELECT * FROM "TeacherPayrollClaims" WHERE "PayrollMonth"=?'
        claim_params = [month]
        if teacher:
            claim_sql += ' AND "TeacherUsername"=?'; claim_params.append(teacher)
        claim_sql += ' ORDER BY "ClaimDate" DESC, "Id" DESC'
        claims = [dict(r) for r in conn.execute(claim_sql, claim_params).fetchall()]
        material_sql = 'SELECT r.*, b."Title" AS "BookTitle" FROM "BookMaterialRequests" r LEFT JOIN "Books" b ON r."BookId"=b.rowid OR r."BookId"=b."Id" WHERE r."Status"=\'approved\' AND r."PayrollMonth"=?'
        material_params = [month]
        if teacher:
            material_sql += ' AND r."RequestedBy"=?'; material_params.append(teacher)
        material_requests = [_book_material_request_dict(r) for r in conn.execute(material_sql, material_params).fetchall()]
        consultation_rows = payroll_consultation_rows(conn, month, teacher)
        _attach_payroll_record_info(conn, rows, excluded_rows, all_rows, current_user)
    finally: conn.close()
    # 추가 청구는 별도 승인 없이 등록 즉시 해당 월 정산에 포함한다.
    for claim in claims:
        totals[claim["TeacherUsername"]] = totals.get(claim["TeacherUsername"], 0) + claim["Amount"]
    for item in material_requests:
        totals[item["RequestedBy"]] = totals.get(item["RequestedBy"], 0) + (item["ApprovedAmount"] or 0)
    consultation_lines = [r for r in consultation_rows if not r["IsExcluded"]]
    excluded_consultations = [r for r in consultation_rows if r["IsExcluded"]]
    for item in consultation_lines:
        totals[item["TeacherUsername"]] = totals.get(item["TeacherUsername"], 0) + item["Amount"]
    return {"month":month,"closed":closed,"lines":rows,"excluded_lines":excluded_rows,"team_students":team_students,"claims":claims,"material_requests":material_requests,"consultation_lines":consultation_lines,"excluded_consultations":excluded_consultations,"totals":totals}


PAYROLL_SUMMARY_AMOUNTS = ("lessons", "consultations", "claims", "materials")


def _empty_payroll_summary_cell(month: str) -> Dict[str, Any]:
    """정산 종합 조회의 선생님·월 칸 기본값."""
    return {"month": month, "lessons": 0, "lesson_sessions": 0, "unconfigured": 0,
            "consultations": 0, "consultation_count": 0, "claims": 0, "claim_count": 0,
            "materials": 0, "material_count": 0, "total": 0, "closed": False,
            "has_activity": False}


def _payroll_summary_month(conn, month: str) -> Dict[str, Dict[str, Any]]:
    """한 달의 선생님별 정산액을 월급 정산 화면과 같은 기준으로 집계한다.

    마감된 선생님은 확정 저장된 금액을, 마감 전 선생님은 현재 단가를 사용한다.
    수업·상담·추가 청구·자료 제작비를 모두 합치며 정산 제외 건은 빼고 계산한다.
    """
    cells: Dict[str, Dict[str, Any]] = {}

    def cell(teacher: str) -> Dict[str, Any]:
        if teacher not in cells:
            cells[teacher] = _empty_payroll_summary_cell(month)
        return cells[teacher]

    seen_sessions = set()
    for row in _payroll_rows(month, None, connection=conn, include_excluded=False):
        teacher = str(row.get("TeacherUsername") or "").strip()
        if not teacher:
            continue
        target = cell(teacher)
        if row.get("IsRateConfigured") is False:
            target["unconfigured"] += 1
            continue
        target["lessons"] += int(row.get("Amount") or 0)
        # 같은 날짜·수업의 복수 도서는 한 차시로 센다.
        session = (teacher, row.get("SessionKey") or f'log:{row.get("StudyLogId")}')
        if session not in seen_sessions:
            seen_sessions.add(session)
            target["lesson_sessions"] += 1
    for row in payroll_consultation_rows(conn, month):
        teacher = str(row.get("TeacherUsername") or "").strip()
        if not teacher or row.get("IsExcluded"):
            continue
        target = cell(teacher)
        target["consultations"] += int(row.get("Amount") or 0)
        target["consultation_count"] += 1
    for row in conn.execute('''SELECT "TeacherUsername", COUNT(*) AS "Count", COALESCE(SUM("Amount"), 0) AS "Amount"
                               FROM "TeacherPayrollClaims" WHERE "PayrollMonth"=? GROUP BY "TeacherUsername"''',
                            (month,)).fetchall():
        teacher = str(row["TeacherUsername"] or "").strip()
        if not teacher:
            continue
        target = cell(teacher)
        target["claims"] += int(row["Amount"] or 0)
        target["claim_count"] += int(row["Count"] or 0)
    for row in conn.execute('''SELECT "RequestedBy", COUNT(*) AS "Count", COALESCE(SUM("ApprovedAmount"), 0) AS "Amount"
                               FROM "BookMaterialRequests" WHERE "Status"='approved' AND "PayrollMonth"=?
                               GROUP BY "RequestedBy"''', (month,)).fetchall():
        teacher = str(row["RequestedBy"] or "").strip()
        if not teacher:
            continue
        target = cell(teacher)
        target["materials"] += int(row["Amount"] or 0)
        target["material_count"] += int(row["Count"] or 0)
    for row in conn.execute('SELECT "TeacherUsername" FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=?',
                            (month,)).fetchall():
        teacher = str(row["TeacherUsername"] or "").strip()
        if teacher:
            cell(teacher)["closed"] = True
    for target in cells.values():
        target["total"] = sum(int(target[key] or 0) for key in PAYROLL_SUMMARY_AMOUNTS)
        target["has_activity"] = bool(target["lesson_sessions"] or target["consultation_count"]
                                      or target["claim_count"] or target["material_count"]
                                      or target["unconfigured"])
    return cells


def _payroll_summary_years(conn, current_year: int) -> List[int]:
    """정산 대상 기록이 있는 연도를 최신순으로 돌려준다."""
    queries = [
        # 월급 정산 조회와 같은 연결 조건을 쓴다.
        '''SELECT DISTINCT substr(sl."StudiedDay",1,4) AS "Year" FROM "StudyLogs" sl
           LEFT JOIN "Classes" c ON sl."ClassId"=c."Id"
           WHERE length(sl."StudiedDay")>=7
             AND (c."Id" IS NOT NULL OR (sl."ClassId" IS NULL AND sl."PayrollCategoryId" IS NOT NULL
                  AND COALESCE(sl."ActualTeacherUsername", '') != ''))''',
        'SELECT DISTINCT substr("ConsultationDate",1,4) AS "Year" FROM "StudentConsultations"',
        'SELECT DISTINCT substr("PayrollMonth",1,4) AS "Year" FROM "TeacherPayrollClaims"',
        'SELECT DISTINCT substr("PayrollMonth",1,4) AS "Year" FROM "BookMaterialRequests"',
        'SELECT DISTINCT substr("PayrollMonth",1,4) AS "Year" FROM "TeacherPayrollClosures"',
    ]
    years = {current_year}
    for query in queries:
        try:
            years.update(int(str(row[0]).strip()) for row in conn.execute(query).fetchall()
                         if row[0] and str(row[0]).strip().isdigit())
        except Exception:
            # 구버전 DB에 없는 테이블·컬럼은 건너뛴다.
            continue
    return sorted((year for year in years if 1900 <= year <= 2100), reverse=True)


@app.get("/api/user/payroll/summary")
def get_payroll_summary(year: Optional[str] = Query(None),
                        current_user: Dict[str, Any] = Depends(get_current_staff)):
    """관리 선생님 이상이 선생님별 월 정산액을 한 해 단위로 종합해 본다."""
    current_year = int(kst_today()[:4])
    value = (year or "").strip()
    if value and not re.fullmatch(r'\d{4}', value):
        raise HTTPException(status_code=400, detail="정산 연도는 4자리 연도로 입력해 주세요.")
    target_year = int(value) if value else current_year
    if not 1900 <= target_year <= 2100:
        raise HTTPException(status_code=400, detail="정산 연도는 1900~2100 사이여야 합니다.")
    months = [f"{target_year}-{number:02d}" for number in range(1, 13)]
    conn = get_db_connection()
    try:
        month_cells = {month: _payroll_summary_month(conn, month) for month in months}
        years = _payroll_summary_years(conn, current_year)
        roles = {row[0]: row[1] for row in conn.execute('SELECT username, role FROM _app_users').fetchall()}
        hidden_teachers = {row[0] for row in conn.execute(
            'SELECT username FROM _app_users WHERE COALESCE(hidden_from_teacher_options, 0)=1').fetchall()}
        excluded_teachers = {row[0] for row in conn.execute(
            'SELECT username FROM _app_users WHERE COALESCE(excluded_from_payroll, 0)=1').fetchall()}
    finally:
        conn.close()
    # 선택 목록에서 숨긴 계정과 정산 제외 계정은 종합 조회 목록에도 남기지 않는다.
    all_teachers = {name for cells in month_cells.values() for name in cells}
    omitted_teachers = sorted(name for name in all_teachers
                              if name in hidden_teachers or name in excluded_teachers)
    teachers = []
    totals = {key: 0 for key in PAYROLL_SUMMARY_AMOUNTS}
    for teacher in sorted(all_teachers - set(omitted_teachers)):
        cells = [dict(month_cells[month].get(teacher) or _empty_payroll_summary_cell(month))
                 for month in months]
        row_totals = {key: sum(int(cell[key] or 0) for cell in cells) for key in PAYROLL_SUMMARY_AMOUNTS}
        active_cells = [cell for cell in cells if cell["has_activity"]]
        teachers.append({
            "username": teacher,
            "role": roles.get(teacher, ""),
            "cells": cells,
            "totals": row_totals,
            "total": sum(int(cell["total"] or 0) for cell in cells),
            "closed_count": sum(1 for cell in active_cells if cell["closed"]),
            "open_count": sum(1 for cell in active_cells if not cell["closed"]),
            "unconfigured_count": sum(int(cell["unconfigured"] or 0) for cell in cells),
        })
        for key in PAYROLL_SUMMARY_AMOUNTS:
            totals[key] += row_totals[key]
    month_totals = []
    for index, month in enumerate(months):
        entry = {"month": month, "lessons": 0, "consultations": 0, "claims": 0,
                 "materials": 0, "total": 0, "closed_count": 0, "teacher_count": 0}
        for row in teachers:
            cell = row["cells"][index]
            for key in PAYROLL_SUMMARY_AMOUNTS:
                entry[key] += int(cell[key] or 0)
            entry["total"] += int(cell["total"] or 0)
            if cell["has_activity"]:
                entry["teacher_count"] += 1
                if cell["closed"]:
                    entry["closed_count"] += 1
        month_totals.append(entry)
    # 목록에서 뺀 선생님의 금액은 합계에 넣지 않으나, 화면에서 빠진 금액을 알 수 있게 함께 돌려준다.
    omitted_total = sum(int((month_cells[month].get(name) or _empty_payroll_summary_cell(month))["total"] or 0)
                        for name in omitted_teachers for month in months)
    active_cells = [cell for row in teachers for cell in row["cells"] if cell["has_activity"]]
    return {
        "year": target_year,
        "years": years,
        "months": months,
        "teachers": teachers,
        "month_totals": month_totals,
        "totals": totals,
        "grand_total": sum(row["total"] for row in teachers),
        "closed_count": sum(1 for cell in active_cells if cell["closed"]),
        "open_count": sum(1 for cell in active_cells if not cell["closed"]),
        "unconfigured_count": sum(row["unconfigured_count"] for row in teachers),
        "omitted_count": len(omitted_teachers),
        "omitted_total": omitted_total,
    }


@app.post("/api/user/payroll/exclusions")
def set_payroll_exclusions(payload: PayrollExclusionRequest,
                           current_user: Dict[str, Any] = Depends(get_current_staff)):
    """학생별 날짜의 선택 내역을 정산에서만 제외하거나 다시 포함한다."""
    month, teacher = payload.PayrollMonth.strip(), payload.TeacherUsername.strip()
    try:
        if datetime.strptime(month, "%Y-%m").strftime("%Y-%m") != month:
            raise ValueError()
        if datetime.strptime(payload.StudiedDay, "%Y-%m-%d").strftime("%Y-%m-%d") != payload.StudiedDay:
            raise ValueError()
    except ValueError:
        raise HTTPException(status_code=400, detail="정산월과 수업 날짜를 확인해 주세요.")
    ids = payload.LogIds
    if (not teacher or not payload.StudiedDay.startswith(month + '-') or payload.StudentRowId <= 0
            or not 1 <= len(ids) <= 50 or len(set(ids)) != len(ids) or any(i <= 0 for i in ids)):
        raise HTTPException(status_code=400, detail="같은 학생·날짜의 서로 다른 학습 기록 1~50건을 선택해 주세요.")
    reason = payload.Reason.strip()
    if len(reason) > 500:
        raise HTTPException(status_code=400, detail="제외 사유는 500자 이내로 입력해 주세요.")
    conn = get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                        (month, teacher)).fetchone():
            raise HTTPException(status_code=409, detail="마감된 정산의 제외 여부는 변경할 수 없습니다.")
        rows = {row['StudyLogId']: row for row in _payroll_rows(month, teacher, connection=conn, include_excluded=True)}
        for log_id in ids:
            row = rows.get(log_id)
            if not row or row['StudentRowId'] != payload.StudentRowId or row['StudiedDay'] != payload.StudiedDay:
                raise HTTPException(status_code=409, detail="선택한 수업의 학생·날짜·진행 선생님이 변경되었거나 정산 대상이 아닙니다. 새로고침 후 다시 선택해 주세요.")
            if row.get('IsTeacherExcluded'):
                raise HTTPException(status_code=409, detail="선생님 계정 관리에서 모든 수업 정산 제외를 먼저 해제해 주세요.")
            if bool(row.get('IsExcluded')) == payload.Excluded:
                raise HTTPException(status_code=409, detail="정산 포함 여부가 이미 변경되었습니다. 새로고침 후 다시 확인해 주세요.")
            if conn.execute('SELECT 1 FROM "TeacherPayrollLines" WHERE "StudyLogId"=?', (log_id,)).fetchone():
                raise HTTPException(status_code=409, detail="확정 정산에 포함된 기록은 제외 여부를 변경할 수 없습니다.")
        for log_id in ids:
            row = rows[log_id]
            old_row = conn.execute('SELECT * FROM "TeacherPayrollExclusions" WHERE "PayrollMonth"=? AND "TeacherUsername"=? AND "StudyLogId"=?',
                                   (month, teacher, log_id)).fetchone()
            old = dict(old_row) if old_row else None
            if payload.Excluded:
                # 날짜·학생·도서가 바뀌거나 삭제된 번호가 재사용되면 과거 제외를 적용하지 않는다.
                conn.execute('''INSERT INTO "TeacherPayrollExclusions"
                    ("PayrollMonth", "TeacherUsername", "StudyLogId", "StudentId", "BookId", "StudiedDay", "Reason", "ExcludedBy")
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT("PayrollMonth", "TeacherUsername", "StudyLogId") DO UPDATE SET
                    "StudentId"=excluded."StudentId", "BookId"=excluded."BookId", "StudiedDay"=excluded."StudiedDay",
                    "Reason"=excluded."Reason", "ExcludedBy"=excluded."ExcludedBy", "ExcludedAt"=datetime('now','localtime')''',
                    (month, teacher, log_id, str(row['StudentId']), str(row['BookId']), row['StudiedDay'], reason, current_user['username']))
                new = dict(conn.execute('SELECT * FROM "TeacherPayrollExclusions" WHERE "PayrollMonth"=? AND "TeacherUsername"=? AND "StudyLogId"=?',
                                        (month, teacher, log_id)).fetchone())
                exclusion_id = new['Id']
                write_audit_log("TeacherPayrollExclusions", exclusion_id, "UPDATE" if old else "INSERT", old, new, None,
                                current_user['username'], current_user['role'], connection=conn)
            else:
                conn.execute('DELETE FROM "TeacherPayrollExclusions" WHERE "Id"=?', (old['Id'],))
                write_audit_log("TeacherPayrollExclusions", old['Id'], "DELETE", old, None, None,
                                current_user['username'], current_user['role'], connection=conn)
        conn.commit()
        return {"status": "success", "message": f"선택한 {len(ids)}건을 정산에서 제외했습니다." if payload.Excluded else f"선택한 {len(ids)}건을 정산에 다시 포함했습니다."}
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logging.exception("정산 제외 변경 실패")
        raise HTTPException(status_code=500, detail="정산 제외 여부를 저장하지 못하여 전체 변경을 취소했습니다.")
    finally:
        conn.close()

@app.post("/api/user/payroll/records/delete")
def payroll_delete_records(
    payload: PayrollRecordDeleteRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """정산 화면에서 잘못 기록한 학습 기록을 한 트랜잭션으로 삭제한다."""
    if payload.Confirmation != "학습 기록 삭제":
        raise HTTPException(status_code=400, detail="삭제 확인 절차를 다시 진행해 주세요.")
    if not re.match(r'^\d{4}-\d{2}$', payload.PayrollMonth or ''):
        raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    log_ids = payload.LogIds
    if not 1 <= len(log_ids) <= 50 or any(log_id <= 0 for log_id in log_ids):
        raise HTTPException(status_code=400, detail="삭제할 학습 기록을 1개 이상 50개 이하로 선택해 주세요.")
    if len(set(log_ids)) != len(log_ids):
        raise HTTPException(status_code=400, detail="삭제 대상에 중복된 학습 기록이 있습니다. 정산을 다시 조회해 주세요.")
    teacher = (payload.TeacherUsername or '').strip()
    if not teacher:
        raise HTTPException(status_code=400, detail="삭제할 기록의 진행 선생님을 확인해 주세요.")
    if current_user["role"] == "teacher" and teacher != current_user["username"]:
        raise HTTPException(status_code=403, detail="본인이 진행한 학습 기록만 삭제할 수 있습니다.")

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        snapshots = []
        for row_id in log_ids:
            row = conn.execute('SELECT rowid AS _row_id, * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail=f"학습 기록 #{row_id}을 찾을 수 없어 삭제를 취소했습니다. 정산을 다시 조회해 주세요.")
            log = dict(row)
            log.pop("_row_id", None)
            if str(log.get("StudiedDay") or "")[:7] != payload.PayrollMonth:
                raise HTTPException(status_code=409, detail=f"학습 기록 #{row_id}은(는) {payload.PayrollMonth} 정산 대상이 아니어서 삭제를 취소했습니다. 정산을 다시 조회해 주세요.")
            effective_teacher = str(log.get("ActualTeacherUsername") or "").strip()
            if not effective_teacher and log.get("ClassId"):
                class_row = conn.execute('SELECT "TeacherUsername" FROM "Classes" WHERE "Id"=?', (log["ClassId"],)).fetchone()
                effective_teacher = str(class_row["TeacherUsername"] or "").strip() if class_row else ""
            if effective_teacher != teacher:
                raise HTTPException(status_code=409, detail=f"학습 기록 #{row_id}의 진행 선생님이 달라 삭제를 취소했습니다. 정산을 다시 조회해 주세요.")
            blocked = payroll_record_delete_permission(conn, log, row_id, current_user)
            if blocked:
                raise HTTPException(status_code=blocked[0], detail=f"학습 기록 #{row_id}: {blocked[1]} 삭제를 취소했습니다.")
            snapshots.append((row_id, log))

        for row_id, log in snapshots:
            conn.execute('DELETE FROM "StudyLogs" WHERE rowid=?', (row_id,))
            write_audit_log("StudyLogs", row_id, "DELETE", log, None, None,
                            current_user["username"], current_user["role"], connection=conn)
            # 삭제한 기록의 남은 정산 제외 설정을 정리해 번호 재사용 시 다른 기록에 적용되지 않게 한다.
            for exclusion in conn.execute('SELECT * FROM "TeacherPayrollExclusions" WHERE "StudyLogId"=?', (row_id,)).fetchall():
                old_exclusion = dict(exclusion)
                conn.execute('DELETE FROM "TeacherPayrollExclusions" WHERE "Id"=?', (old_exclusion["Id"],))
                write_audit_log("TeacherPayrollExclusions", old_exclusion["Id"], "DELETE", old_exclusion, None, None,
                                current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status": "success", "deleted_rows": len(snapshots),
                "message": f"학습 기록 {len(snapshots)}건을 삭제했습니다. 정산에서도 제외됩니다."}
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logging.exception("정산 화면 학습 기록 삭제 실패")
        raise HTTPException(status_code=500, detail="학습 기록 삭제 처리 중 오류가 발생하여 전체 삭제를 취소했습니다.")
    finally:
        conn.close()


@app.post("/api/user/payroll/lesson-type")
def payroll_change_lesson_type(
    payload: PayrollLessonTypeRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """정산 화면에서 잘못 기록한 수업 구분(특강·일반)을 한 트랜잭션으로 정정한다."""
    if payload.Confirmation != "수업 구분 변경":
        raise HTTPException(status_code=400, detail="수업 구분 변경 확인 절차를 다시 진행해 주세요.")
    if not re.match(r'^\d{4}-\d{2}$', payload.PayrollMonth or ''):
        raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    log_ids = payload.LogIds
    if not 1 <= len(log_ids) <= 50 or any(log_id <= 0 for log_id in log_ids):
        raise HTTPException(status_code=400, detail="변경할 학습 기록을 1개 이상 50개 이하로 선택해 주세요.")
    if len(set(log_ids)) != len(log_ids):
        raise HTTPException(status_code=400, detail="변경 대상에 중복된 학습 기록이 있습니다. 정산을 다시 조회해 주세요.")
    teacher = (payload.TeacherUsername or '').strip()
    if not teacher:
        raise HTTPException(status_code=400, detail="변경할 기록의 진행 선생님을 확인해 주세요.")
    if current_user["role"] == "teacher" and teacher != current_user["username"]:
        raise HTTPException(status_code=403, detail="본인이 진행한 학습 기록만 수업 구분을 바꿀 수 있습니다.")
    target = 1 if payload.IsSpecial else 0

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        snapshots = []
        for row_id in log_ids:
            row = conn.execute('SELECT rowid AS _row_id, * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail=f"학습 기록 #{row_id}을 찾을 수 없어 변경을 취소했습니다. 정산을 다시 조회해 주세요.")
            log = dict(row)
            log.pop("_row_id", None)
            if str(log.get("StudiedDay") or "")[:7] != payload.PayrollMonth:
                raise HTTPException(status_code=409, detail=f"학습 기록 #{row_id}은(는) {payload.PayrollMonth} 정산 대상이 아니어서 변경을 취소했습니다. 정산을 다시 조회해 주세요.")
            if effective_teacher(conn, log) != teacher:
                raise HTTPException(status_code=409, detail=f"학습 기록 #{row_id}의 진행 선생님이 달라 변경을 취소했습니다. 정산을 다시 조회해 주세요.")
            blocked = payroll_lesson_type_permission(conn, log, row_id, current_user)
            if blocked:
                raise HTTPException(status_code=blocked[0], detail=f"학습 기록 #{row_id}: {blocked[1]} 변경을 취소했습니다.")
            snapshots.append((row_id, log))

        # 이미 같은 구분인 기록은 건드리지 않는다.
        changed = [(row_id, log) for row_id, log in snapshots if int(log.get("IsSpecial") or 0) != target]
        for row_id, log in changed:
            conn.execute('UPDATE "StudyLogs" SET "IsSpecial"=?, "UpdatedBy"=?, "UpdatedAt"=? WHERE rowid=?',
                         (target, current_user["username"], datetime.now().strftime("%Y-%m-%d %H:%M:%S"), row_id))
            new_log = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone())
            changed_fields = [key for key in new_log if log.get(key) != new_log.get(key)]
            write_audit_log("StudyLogs", row_id, "UPDATE", log, new_log, changed_fields,
                            current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        label = "특강" if target else "일반"
        if not changed:
            return {"status": "success", "changed_rows": 0,
                    "message": f"이미 모든 기록이 {label}으로 되어 있습니다."}
        return {"status": "success", "changed_rows": len(changed),
                "message": f"학습 기록 {len(changed)}건의 수업 구분을 {label}으로 바꾸고 정산 금액을 다시 계산했습니다."}
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logging.exception("정산 수업 구분 변경 실패")
        raise HTTPException(status_code=500, detail="수업 구분 변경 중 오류가 발생하여 전체 변경을 취소했습니다.")
    finally:
        conn.close()


@app.post("/api/user/payroll/backfill-class-links")
def backfill_payroll_class_links(
    month: str = Query(...),
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    """수업 연결이 누락된 과거 일괄 등록 이력을 현재 배정 규칙으로 보정한다.

    학생에게 같은 특강 여부의 수업이 정확히 하나일 때만 연결하므로, 기존 연결값이나
    여러 수업 후보가 있는 기록은 절대 변경하지 않는다.
    """
    if not re.match(r'^\d{4}-\d{2}$', month):
        raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")

    conn = get_db_connection()
    try:
        candidates = conn.execute('''
            SELECT sl.rowid AS "StudyLogId", cs."ClassId", c."TeacherUsername", s."Grade"
            FROM "StudyLogs" sl
            JOIN "ClassStudents" cs
              ON cs."StudentId" = sl."StudentId"
             AND COALESCE(cs."IsSpecial", 0) = COALESCE(sl."IsSpecial", 0)
            JOIN "Classes" c ON c."Id" = cs."ClassId"
            LEFT JOIN "Students" s ON s.rowid = sl."StudentId" OR s."Id" = sl."StudentId"
            WHERE sl."ClassId" IS NULL
              AND substr(sl."StudiedDay", 1, 7) = ?
              AND 1 = (
                  SELECT COUNT(*)
                  FROM "ClassStudents" cs2
                  WHERE cs2."StudentId" = sl."StudentId"
                    AND COALESCE(cs2."IsSpecial", 0) = COALESCE(sl."IsSpecial", 0)
              )
        ''', (month,)).fetchall()
        unmatched = conn.execute('''
            SELECT COUNT(*)
            FROM "StudyLogs" sl
            WHERE sl."ClassId" IS NULL AND substr(sl."StudiedDay", 1, 7) = ?
        ''', (month,)).fetchone()[0] - len(candidates)

        if not candidates:
            return {"status": "success", "linked_count": 0, "unmatched_count": unmatched,
                    "message": "자동 연결할 수 있는 누락 학습 이력이 없습니다."}

        before_snapshots = {
            row["StudyLogId"]: get_record_snapshot("StudyLogs", row["StudyLogId"])
            for row in candidates
        }
        for row in candidates:
            conn.execute('''
                UPDATE "StudyLogs"
                SET "ClassId" = ?, "ActualTeacherUsername" = ?, "SubstituteStatus" = 'approved',
                    "GradeSnapshot" = CASE WHEN COALESCE("GradeSnapshot", '') = '' THEN COALESCE(?, '') ELSE "GradeSnapshot" END,
                    "UpdatedBy" = ?, "UpdatedAt" = datetime('now', 'localtime')
                WHERE rowid = ? AND "ClassId" IS NULL
            ''', (row["ClassId"], row["TeacherUsername"], row["Grade"], current_user["username"], row["StudyLogId"]))
        conn.commit()
    finally:
        conn.close()

    for row in candidates:
        log_id = row["StudyLogId"]
        _audit_update("StudyLogs", log_id, before_snapshots[log_id], get_record_snapshot("StudyLogs", log_id),
                      current_user["username"], current_user["role"])
    return {"status": "success", "linked_count": len(candidates), "unmatched_count": unmatched,
            "message": f"{len(candidates)}건의 누락 학습 이력을 수업에 연결했습니다."}


class TeacherAssignmentApplyRequest(BaseModel):
    tokens: List[str]


def _assignment_teacher(conn, username):
    teacher = conn.execute('SELECT username, name, role FROM _app_users WHERE username=?', (username,)).fetchone()
    if not teacher or teacher['role'] not in ('teacher', 'manager', 'subadmin'):
        raise HTTPException(status_code=400, detail='운영에 등록된 실제 진행 선생님 계정을 선택해 주세요.')
    return dict(teacher)


@app.post('/api/user/utilities/teacher-assignment/preview')
def preview_teacher_assignment(
    file: UploadFile = File(...), teacher_username: str = Form(...), month: str = Form(''),
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    content = file.file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail='파일은 5MB 이하로 준비해 주세요.')
    try:
        sources = parse_assignment_file(content, file.filename or '', month)
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail='정상적인 XLSX 파일이 아닙니다. 파일 확장자만 바꾸지 말고 Google Sheets에서 Microsoft Excel(.xlsx)로 내려받아 주세요.')
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        logging.getLogger(__name__).exception('교사 지정 차시표 읽기 실패')
        raise HTTPException(status_code=400, detail='차시표 처리 중 오류가 발생했습니다. 관리자에게 서버 로그의 «교사 지정 차시표 읽기 실패» 항목을 확인하도록 요청해 주세요.')
    conn = get_db_connection()
    try:
        conn.execute('BEGIN')
        teacher = _assignment_teacher(conn, teacher_username)
        context = assignment_context(conn)
        results, seen = [], {}
        for source in sources:
            students, candidates = assignment_candidates(source, context) if not source.get('error') else ([], [])
            review_required = len(students) > 1 or len(candidates) > 1
            if not candidates:
                _, message = match_assignment(source, teacher_username, context)
                results.append({**source, 'message': message, 'ready': False, 'token': '',
                                'studylog_id': None, 'book_title': '', 'current_teacher': '',
                                'server_student_name': ' / '.join(student['Name'] for student in students),
                                'server_student_id': None, 'auto_select': False})
                continue
            for student, candidate in candidates:
                matched_source = {**source, 'matched_student_id': student['_rowid'], 'matched_log_id': candidate['_rowid']}
                record, message = match_assignment(matched_source, teacher_username, context)
                result = {**source, 'message': message, 'ready': False, 'token': '', 'auto_select': False,
                          'server_student_name': student['Name'], 'server_student_id': student['_rowid'],
                          'studylog_id': candidate['_rowid'],
                          'book_title': ' / '.join(sorted(context[5].get(str(candidate.get('BookId')), []))),
                          'current_teacher': candidate.get('ActualTeacherUsername') or ''}
                row_id = candidate['_rowid']
                if row_id in seen:
                    result['message'] = f'같은 서버 학습 기록 #{row_id} 항목이 파일에서 반복됩니다. {seen[row_id]} 항목에서 한 번만 선택해 주세요.'
                elif record and not message:
                    seen[row_id] = f"{source['sheet']} {source['row_number']}행 {source['column']}"
                    result['ready'] = True
                    result['auto_select'] = not review_required
                    reasons = []
                    if len(students) > 1:
                        reasons.append('괄호 제외 이름이 같은 서버 학생이 있습니다. 서버 학생명·ID를 확인해 선택해 주세요.')
                    if len(candidates) > 1:
                        reasons.append('같은 날짜의 기록 후보입니다. 학생·도서·기록 ID를 확인하고 해당 기록을 선택해 주세요.')
                    result['message'] = ' '.join(reasons) or '지정 가능'
                    result['token'] = jwt.encode({
                        'purpose': 'teacher-assignment', 'actor': current_user['username'],
                        'teacher': teacher_username, 'row_id': row_id, 'source': matched_source,
                        'fingerprint': fingerprint(record),
                        'exp': datetime.utcnow() + timedelta(minutes=30)
                    }, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
                results.append(result)
                if len(results) > MAX_ASSIGNMENT_ROWS:
                    raise HTTPException(status_code=400, detail=f'기록 후보는 {MAX_ASSIGNMENT_ROWS:,}건까지 표시할 수 있습니다. 대상 월로 범위를 줄여 주세요.')
        return {'rows': results, 'teacher': teacher, 'ready_count': sum(r['ready'] for r in results),
                'source_count': len(sources), 'total_count': len(results)}
    finally:
        conn.close()


@app.post('/api/user/utilities/teacher-assignment/apply')
def apply_teacher_assignment(payload: TeacherAssignmentApplyRequest, request: Request,
                             current_user: Dict[str, Any] = Depends(get_current_staff)):
    if not payload.tokens or len(payload.tokens) > MAX_ASSIGNMENT_ROWS:
        raise HTTPException(status_code=400, detail=f'적용할 학습 기록을 1~{MAX_ASSIGNMENT_ROWS:,}건 선택해 주세요.')
    claims = []
    try:
        for token_value in payload.tokens:
            claim = jwt.decode(token_value, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
            if claim.get('purpose') != 'teacher-assignment' or claim.get('actor') != current_user['username']:
                raise ValueError('잘못된 미리보기')
            claims.append(claim)
        if len({c['teacher'] for c in claims}) != 1 or len({c['row_id'] for c in claims}) != len(claims):
            raise ValueError('중복 또는 다른 선생님의 미리보기')
    except Exception:
        raise HTTPException(status_code=400, detail='미리보기가 만료되었거나 유효하지 않습니다. 다시 미리보기 해 주세요.')
    conn = get_db_connection()
    try:
        # 재검증·변경·감사 기록을 하나의 트랜잭션으로 처리한다.
        conn.execute('BEGIN IMMEDIATE')
        teacher = _assignment_teacher(conn, claims[0]['teacher'])
        context = assignment_context(conn)
        records = []
        for claim in claims:
            record, message = match_assignment(claim['source'], teacher['username'], context)
            if message or not record or record['_rowid'] != claim['row_id'] or fingerprint(record) != claim['fingerprint']:
                raise HTTPException(status_code=409, detail='미리보기 이후 대상 기록이나 정산 상태가 바뀌었습니다. 다시 미리보기 해 주세요. 적용된 기록은 없습니다.')
            records.append(record)
        now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        for record in records:
            row_id = record['_rowid']
            old = {key: value for key, value in record.items() if key != '_rowid'}
            conn.execute('''UPDATE "StudyLogs" SET "ActualTeacherUsername"=?, "UpdatedBy"=?, "UpdatedAt"=?
                            WHERE rowid=?''', (teacher['username'], current_user['username'], now, row_id))
            new = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone())
            write_audit_log('StudyLogs', row_id, 'UPDATE', old, new,
                            [key for key in new if old.get(key) != new[key]],
                            current_user['username'], current_user['role'],
                            request.client.host if request.client else '', connection=conn)
        conn.commit()
        return {'success_count': len(records), 'message': f'{len(records)}건의 실제 진행 선생님을 지정했습니다.'}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _duplicate_book_groups(conn) -> List[Dict[str, Any]]:
    """도서명·저자·출판사가 완전히 같은 중복 도서 그룹을 반환한다."""
    rows = conn.execute('''
        SELECT COALESCE("Title", '') AS "Title",
               COALESCE("Author", '') AS "Author",
               COALESCE("Publisher", '') AS "Publisher",
               COUNT(*) AS "BookCount",
               MIN(rowid) AS "SurvivorRowId",
               GROUP_CONCAT(rowid) AS "RowIds"
        FROM "Books"
        GROUP BY COALESCE("Title", ''), COALESCE("Author", ''), COALESCE("Publisher", '')
        HAVING COUNT(*) > 1
        ORDER BY "Title", "Author", "Publisher"
    ''').fetchall()
    return [dict(row) for row in rows]


def _book_reference_tables(conn) -> List[str]:
    """BookId 컬럼이 있는 모든 로컬 테이블을 찾아 참조 누락을 방지한다."""
    table_names = [row[0] for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()]
    result = []
    for table_name in table_names:
        columns = [column[1] for column in conn.execute(
            f'PRAGMA table_info("{table_name.replace(chr(34), chr(34) * 2)}")'
        ).fetchall()]
        if table_name != "Books" and "BookId" in columns:
            result.append(table_name)
    return result


@app.get("/api/user/utilities/duplicate-books")
def preview_duplicate_books(current_user: Dict[str, Any] = Depends(get_current_staff)):
    """병합 전에 중복 그룹과 이동될 참조 건수를 미리 보여준다."""
    conn = get_db_connection()
    try:
        groups = _duplicate_book_groups(conn)
        reference_tables = _book_reference_tables(conn)
        total_references = 0
        for group in groups:
            row_ids = [int(value) for value in group["RowIds"].split(",")]
            duplicate_ids = [row_id for row_id in row_ids if row_id != group["SurvivorRowId"]]
            placeholders = ",".join("?" for _ in row_ids)
            books = [dict(row) for row in conn.execute(
                f'SELECT rowid AS "RowId", "Id" FROM "Books" WHERE rowid IN ({placeholders}) ORDER BY rowid',
                row_ids
            ).fetchall()]
            aliases = set(duplicate_ids)
            if duplicate_ids:
                placeholders = ",".join("?" for _ in duplicate_ids)
                aliases.update(row[0] for row in conn.execute(
                    f'SELECT "Id" FROM "Books" WHERE rowid IN ({placeholders})', duplicate_ids
                ).fetchall())
            references_by_table = {}
            for table_name in reference_tables:
                if not aliases:
                    continue
                placeholders = ",".join("?" for _ in aliases)
                quoted_table = table_name.replace('"', '""')
                count = conn.execute(
                    f'SELECT COUNT(*) FROM "{quoted_table}" WHERE "BookId" IN ({placeholders})',
                    list(aliases)
                ).fetchone()[0]
                if count:
                    references_by_table[table_name] = count
            reference_count = sum(references_by_table.values())
            group["ReferenceCount"] = reference_count
            group["ReferencesByTable"] = references_by_table
            group["SurvivorBook"] = next(book for book in books if book["RowId"] == group["SurvivorRowId"])
            group["RemovedBooks"] = [book for book in books if book["RowId"] != group["SurvivorRowId"]]
            group["DuplicateCount"] = group.pop("BookCount") - 1
            group.pop("RowIds")
            total_references += reference_count
        return {
            "groups": groups,
            "group_count": len(groups),
            "duplicate_count": sum(group["DuplicateCount"] for group in groups),
            "reference_count": total_references,
            "reference_tables": reference_tables
        }
    finally:
        conn.close()


def _csv_book_score(source: str, target: str) -> float:
    """표기 차이를 허용하되 과도한 자동 연결은 피하는 도서명 유사도 점수."""
    source_key, target_key = normalize_key(source), normalize_key(target)
    if not source_key or not target_key:
        return 0.0
    if source_key == target_key:
        return 1.0
    sequence = SequenceMatcher(None, source_key, target_key).ratio()
    kind = classify_match(source_key, target_key)
    if kind == "contains":
        sequence = max(sequence, min(len(source_key), len(target_key)) / max(len(source_key), len(target_key)))
    return round(sequence, 4)


@app.post("/api/user/utilities/studylog-csv/preview")
def preview_studylog_csv(payload: StudyLogCsvRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    """CSV 행별 학생·도서 후보를 판정한다. 이 단계에서는 데이터를 변경하지 않는다."""
    if not payload.rows or len(payload.rows) > 500:
        raise HTTPException(status_code=400, detail="CSV는 한 번에 1~500개의 데이터 행만 처리할 수 있습니다.")
    conn = get_db_connection()
    try:
        students = [dict(row) for row in conn.execute('SELECT rowid AS row_id, "Id", "Name" FROM "Students"').fetchall()]
        books = [dict(row) for row in conn.execute('SELECT rowid AS row_id, "Id", "Title", "Author", "Publisher" FROM "Books"').fetchall()]
        existing = {(str(row[0]), str(row[1]), row[2]) for row in conn.execute('SELECT "StudentId", "BookId", "StudiedDay" FROM "StudyLogs"').fetchall()}
    finally:
        conn.close()
    student_map = {}
    for student in students:
        student_map.setdefault(normalize_key(student.get("Name") or ""), []).append(student)
    results = []
    for source in payload.rows:
        errors, warnings = [], []
        matched_students = student_map.get(normalize_key(source.student_name), [])
        student = matched_students[0] if len(matched_students) == 1 else None
        if not matched_students:
            errors.append("일치하는 학생을 찾을 수 없습니다.")
        elif len(matched_students) > 1:
            errors.append("동명이인 학생이 있어 자동 선택할 수 없습니다.")
        try:
            datetime.strptime(source.studied_day.strip(), "%Y-%m-%d")
        except ValueError:
            errors.append("일자는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.")
        if is_future_studied_day(source.studied_day):
            errors.append(future_studied_day_message(source.studied_day))
        ranked = sorted(
            [(_csv_book_score(source.book_title, book.get("Title") or ""), book) for book in books],
            key=lambda item: (-item[0], item[1]["row_id"])
        )
        candidates = [{
            "book_id": item[1]["row_id"], "title": item[1].get("Title") or "",
            "author": item[1].get("Author") or "", "publisher": item[1].get("Publisher") or "",
            "score": item[0]
        } for item in ranked[:5] if item[0] >= 0.35]
        selected_book_id = None
        match_type = "none"
        if ranked:
            top_score = ranked[0][0]
            second_score = ranked[1][0] if len(ranked) > 1 else 0.0
            exact_count = sum(1 for score, _ in ranked if score == 1.0)
            if top_score == 1.0 and exact_count == 1:
                selected_book_id, match_type = ranked[0][1]["row_id"], "exact"
            elif top_score >= 0.85 and top_score - second_score >= 0.08:
                selected_book_id, match_type = ranked[0][1]["row_id"], "similar"
                warnings.append(f"도서명을 유사도 {top_score * 100:.1f}%로 자동 연결했습니다.")
            else:
                errors.append("도서 후보가 불확실합니다. 후보에서 직접 선택해 주세요.")
        else:
            errors.append("등록된 도서가 없습니다.")
        duplicate = False
        if student and selected_book_id:
            aliases = {str(student["row_id"]), str(student.get("Id"))}
            duplicate = any((sid, str(selected_book_id), source.studied_day.strip()) in existing for sid in aliases)
            if duplicate:
                errors.append("같은 학생·도서·일자의 학습 기록이 이미 있습니다.")
        results.append({
            **source.dict(), "student_id": student["row_id"] if student else None,
            "book_id": selected_book_id, "book_match_type": match_type,
            "book_candidates": candidates, "errors": errors, "warnings": warnings,
            "ready": not errors
        })
    return {"rows": results, "total_count": len(results), "ready_count": sum(1 for row in results if row["ready"])}


@app.post("/api/user/utilities/studylog-csv/import")
def import_studylog_csv(payload: StudyLogCsvRequest, current_user: Dict[str, Any] = Depends(get_current_staff)):
    """확정된 CSV 행을 수업·정산·진행 선생님 연결 없이 등록하고 실행 결과를 보존한다."""
    if not payload.rows or len(payload.rows) > 500:
        raise HTTPException(status_code=400, detail="가져올 행은 1~500개여야 합니다.")
    results, audit_items = [], []
    conn = get_db_connection()
    try:
        columns = {row[1] for row in conn.execute('PRAGMA table_info("StudyLogs")').fetchall()}
        for source in payload.rows:
            result = {"row_number": source.row_number, "student_name": source.student_name,
                      "book_title": source.book_title, "studied_day": source.studied_day}
            try:
                datetime.strptime(source.studied_day.strip(), "%Y-%m-%d")
                if is_future_studied_day(source.studied_day):
                    raise ValueError(future_studied_day_message(source.studied_day))
                if not source.student_id or not conn.execute('SELECT 1 FROM "Students" WHERE rowid=? OR "Id"=?', (source.student_id, source.student_id)).fetchone():
                    raise ValueError("학생을 확인할 수 없습니다.")
                if not source.book_id or not conn.execute('SELECT 1 FROM "Books" WHERE rowid=? OR "Id"=?', (source.book_id, source.book_id)).fetchone():
                    raise ValueError("도서를 확인할 수 없습니다.")
                if conn.execute('SELECT 1 FROM "StudyLogs" WHERE "StudentId"=? AND "BookId"=? AND "StudiedDay"=? LIMIT 1',
                                (source.student_id, source.book_id, source.studied_day.strip())).fetchone():
                    raise ValueError("같은 학생·도서·일자의 학습 기록이 이미 있습니다.")
                values = {
                    "StudentId": source.student_id, "BookId": source.book_id,
                    "StudiedDay": source.studied_day.strip(), "LessonContent": (source.lesson_content or "").strip(),
                    "Description": "", "IsSpecial": 0, "ClassId": None, "PayrollCategoryId": None,
                    "ActualTeacherUsername": "", "SubstituteStatus": "", "GradeSnapshot": "",
                    "CreatedBy": current_user["username"]
                }
                values = {key: value for key, value in values.items() if key in columns}
                names = list(values)
                cursor = conn.execute(
                    f'INSERT INTO "StudyLogs" ({", ".join(chr(34) + name + chr(34) for name in names)}) VALUES ({", ".join("?" for _ in names)})',
                    [values[name] for name in names]
                )
                log_id = cursor.lastrowid
                conn.commit()
                snapshot = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (log_id,)).fetchone())
                audit_items.append((log_id, snapshot))
                result.update({"status": "success", "studylog_id": log_id, "message": "등록 완료"})
            except Exception as exc:
                conn.rollback()
                result.update({"status": "failure", "message": str(exc)})
            results.append(result)
        success_count = sum(1 for item in results if item["status"] == "success")
        conn.execute('''INSERT INTO _app_studylog_import_runs
                        (source_file,total_count,success_count,failure_count,results_json,username)
                        VALUES (?,?,?,?,?,?)''',
                     ((payload.source_file or "")[:255], len(results), success_count, len(results) - success_count,
                      json.dumps(results, ensure_ascii=False), current_user["username"]))
        run_id = conn.execute('SELECT last_insert_rowid()').fetchone()[0]
        conn.commit()
    finally:
        conn.close()
    for log_id, snapshot in audit_items:
        _audit_insert("StudyLogs", log_id, snapshot, current_user["username"], current_user["role"])
    return {"status": "success", "run_id": run_id, "total_count": len(results),
            "success_count": success_count, "failure_count": len(results) - success_count, "results": results,
            "message": f"{success_count}건을 등록했고 {len(results) - success_count}건은 실패했습니다."}


@app.get("/api/user/utilities/studylog-csv/runs")
def list_studylog_csv_runs(all_runs: bool = Query(False), current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        query = '''SELECT id,source_file,total_count,success_count,failure_count,username,created_at
                   FROM _app_studylog_import_runs ORDER BY id DESC'''
        rows = conn.execute(query if all_runs else query + ' LIMIT 20').fetchall()
        return {"runs": [dict(row) for row in rows]}
    finally:
        conn.close()


@app.get("/api/user/utilities/studylog-csv/runs/{run_id}")
def get_studylog_csv_run(run_id: int, current_user: Dict[str, Any] = Depends(get_current_staff)):
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT * FROM _app_studylog_import_runs WHERE id=?', (run_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="CSV 실행 이력을 찾을 수 없습니다.")
        result = dict(row)
        result["results"] = json.loads(result.pop("results_json") or "[]")
        return result
    finally:
        conn.close()


@app.post("/api/user/utilities/merge-duplicate-books")
def merge_duplicate_books(current_user: Dict[str, Any] = Depends(get_current_staff)):
    """중복 도서의 모든 BookId 참조를 대표 도서로 옮기고 중복 행을 삭제한다."""
    conn = get_db_connection()
    deleted_snapshots = []
    updated_studylog_snapshots = []
    try:
        conn.execute("BEGIN IMMEDIATE")
        groups = _duplicate_book_groups(conn)
        reference_tables = _book_reference_tables(conn)
        moved_by_table = {table_name: 0 for table_name in reference_tables}
        deleted_count = 0

        for group in groups:
            title, author, publisher = group["Title"], group["Author"], group["Publisher"]
            books = conn.execute('''
                SELECT rowid AS row_id, * FROM "Books"
                WHERE COALESCE("Title", '') = ? AND COALESCE("Author", '') = ?
                  AND COALESCE("Publisher", '') = ?
                ORDER BY rowid
            ''', (title, author, publisher)).fetchall()
            survivor_id = books[0]["row_id"]
            duplicates = books[1:]
            aliases = {value for book in duplicates for value in (book["row_id"], book["Id"])}
            if aliases:
                placeholders = ",".join("?" for _ in aliases)
                for table_name in reference_tables:
                    quoted_table = table_name.replace('"', '""')
                    if table_name == "ClassPlannedBooks":
                        conn.execute(
                            f'UPDATE OR IGNORE "ClassPlannedBooks" SET "BookId" = ? WHERE "BookId" IN ({placeholders})',
                            [survivor_id, *aliases]
                        )
                        conn.execute(f'DELETE FROM "ClassPlannedBooks" WHERE "BookId" IN ({placeholders})', list(aliases))
                        continue
                    if table_name == "StudyLogs":
                        affected_logs = conn.execute(
                            f'SELECT rowid AS row_id, * FROM "StudyLogs" WHERE "BookId" IN ({placeholders})',
                            list(aliases)
                        ).fetchall()
                        updated_studylog_snapshots.extend(
                            (row["row_id"], dict(row)) for row in affected_logs
                        )
                    cursor = conn.execute(
                        f'UPDATE "{quoted_table}" SET "BookId" = ? WHERE "BookId" IN ({placeholders})',
                        [survivor_id, *aliases]
                    )
                    moved_by_table[table_name] += cursor.rowcount
            for book in duplicates:
                deleted_snapshots.append((book["row_id"], dict(book)))
                conn.execute('DELETE FROM "Books" WHERE rowid = ?', (book["row_id"],))
                deleted_count += 1
        conn.commit()
    except Exception as exc:
        conn.rollback()
        raise HTTPException(status_code=400, detail=f"중복 도서 병합 중 오류가 발생했습니다: {exc}")
    finally:
        conn.close()

    for row_id, snapshot in deleted_snapshots:
        _audit_delete("Books", row_id, snapshot, current_user["username"], current_user["role"])
    for row_id, snapshot in updated_studylog_snapshots:
        _audit_update("StudyLogs", row_id, snapshot, get_record_snapshot("StudyLogs", row_id),
                      current_user["username"], current_user["role"])
    moved_count = sum(moved_by_table.values())
    return {
        "status": "success",
        "group_count": len(groups),
        "deleted_count": deleted_count,
        "moved_reference_count": moved_count,
        "moved_by_table": moved_by_table,
        "message": f"중복 도서 {deleted_count}권을 병합하고 참조 {moved_count}건을 이동했습니다."
    }

@app.post("/api/user/payroll/transfer-sessions")
def transfer_payroll_sessions(
    payload: PayrollSessionTransferRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    """정산 마감 전 선택 차시 전체를 다른 선생님의 정산으로 이전한다."""
    month = (payload.PayrollMonth or "").strip()
    source_teacher = (payload.SourceTeacherUsername or "").strip()
    target_teacher = (payload.TargetTeacherUsername or "").strip()
    if not re.match(r'^\d{4}-\d{2}$', month):
        raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    if not source_teacher or not target_teacher or source_teacher == target_teacher:
        raise HTTPException(status_code=400, detail="현재 담당자와 다른 이전 대상 선생님을 선택해 주세요.")
    if not payload.Sessions:
        raise HTTPException(status_code=400, detail="이전할 차시를 하나 이상 선택해 주세요.")
    if len(payload.Sessions) > 50:
        raise HTTPException(status_code=400, detail="차시는 한 번에 최대 50개까지 이전할 수 있습니다.")

    for username, label in ((source_teacher, "현재 담당"), (target_teacher, "이전 대상")):
        user = get_user_by_username(username)
        if not user or user.get("role") not in ("teacher", "manager", "subadmin"):
            raise HTTPException(status_code=400, detail=f"{label} 선생님 계정을 확인해 주세요.")

    unique_sessions = []
    seen_sessions = set()
    for session in payload.Sessions:
        day = (session.StudiedDay or "").strip()
        key = (session.ClassId, day)
        if session.ClassId <= 0 or not re.match(r'^\d{4}-\d{2}-\d{2}$', day) or not day.startswith(f"{month}-"):
            raise HTTPException(status_code=400, detail="선택한 차시의 수업 또는 날짜 정보가 올바르지 않습니다.")
        if key not in seen_sessions:
            seen_sessions.add(key)
            unique_sessions.append(key)

    conn = get_db_connection()
    old_snapshots: Dict[int, Dict[str, Any]] = {}
    updated_ids: List[int] = []
    try:
        # 마감 처리와 동시에 실행되어 중간 상태가 생기지 않도록 쓰기 잠금을 먼저 확보한다.
        conn.execute("BEGIN IMMEDIATE")
        closed_rows = conn.execute('''
            SELECT "TeacherUsername" FROM "TeacherPayrollClosures"
            WHERE "PayrollMonth" = ? AND "TeacherUsername" IN (?, ?)
        ''', (month, source_teacher, target_teacher)).fetchall()
        closed_teachers = {row["TeacherUsername"] for row in closed_rows}
        if closed_teachers:
            names = ", ".join(sorted(closed_teachers))
            raise HTTPException(status_code=409, detail=f"{names} 선생님의 {month} 정산이 이미 마감되어 차시를 이전할 수 없습니다.")

        for class_id, studied_day in unique_sessions:
            class_row = conn.execute(
                'SELECT "Id", "ClassName", "TeacherUsername" FROM "Classes" WHERE "Id" = ?',
                (class_id,)
            ).fetchone()
            if not class_row:
                raise HTTPException(status_code=404, detail="선택한 차시의 수업 정보를 찾을 수 없습니다.")

            rows = conn.execute('''
                SELECT sl.rowid AS "StudyLogRowId", sl.*,
                       CASE
                           WHEN COALESCE(sl."ActualTeacherUsername", '') != '' THEN sl."ActualTeacherUsername"
                           ELSE c."TeacherUsername"
                       END AS "EffectiveTeacherUsername"
                FROM "StudyLogs" sl
                JOIN "Classes" c ON c."Id" = sl."ClassId"
                WHERE sl."ClassId" = ? AND sl."StudiedDay" = ?
            ''', (class_id, studied_day)).fetchall()
            if not rows:
                raise HTTPException(status_code=404, detail=f"{class_row['ClassName']} {studied_day} 차시의 학습 이력을 찾을 수 없습니다.")
            if any((row["SubstituteStatus"] or "") == "pending" for row in rows):
                raise HTTPException(status_code=409, detail=f"{class_row['ClassName']} {studied_day} 차시에 처리 대기 중인 대체수업 기록이 있습니다.")
            effective_teachers = {row["EffectiveTeacherUsername"] for row in rows}
            if effective_teachers != {source_teacher}:
                raise HTTPException(
                    status_code=409,
                    detail=f"{class_row['ClassName']} {studied_day} 차시의 현재 담당자가 조회한 선생님과 일치하지 않습니다. 새로고침 후 다시 선택해 주세요."
                )

            for row in rows:
                row_id = row["StudyLogRowId"]
                old_snapshots[row_id] = {key: row[key] for key in row.keys() if key not in ("StudyLogRowId", "EffectiveTeacherUsername")}
                conn.execute('''
                    UPDATE "StudyLogs"
                    SET "ActualTeacherUsername" = ?, "SubstituteStatus" = 'approved',
                        "UpdatedBy" = ?, "UpdatedAt" = datetime('now', 'localtime')
                    WHERE rowid = ?
                ''', (target_teacher, current_user["username"], row_id))
                updated_ids.append(row_id)
        conn.commit()
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        raise HTTPException(status_code=500, detail="차시 담당 선생님 이전 중 오류가 발생했습니다.")
    finally:
        conn.close()

    for row_id in updated_ids:
        _audit_update("StudyLogs", row_id, old_snapshots[row_id], get_record_snapshot("StudyLogs", row_id),
                      current_user["username"], current_user["role"])
    return {
        "status": "success",
        "message": f"선택한 {len(unique_sessions)}개 차시를 {target_teacher} 선생님에게 이전했습니다.",
        "transferred_session_count": len(unique_sessions),
        "updated_log_count": len(updated_ids)
    }

@app.post("/api/user/payroll/claims")
def create_payroll_claim(payload: PayrollClaimRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    if (not re.match(r'^\d{4}-\d{2}$', payload.PayrollMonth) or not re.match(r'^\d{4}-\d{2}-\d{2}$', payload.ClaimDate)
            or not payload.ClaimDate.startswith(payload.PayrollMonth) or not payload.ItemName.strip() or payload.Amount < 0):
        raise HTTPException(status_code=400, detail="청구월에 맞는 청구일, 항목명, 금액을 확인해 주세요.")
    teacher_username = (payload.TeacherUsername or '').strip() if current_user["role"] in ("admin", "subadmin", "manager") else current_user["username"]
    if not teacher_username:
        raise HTTPException(status_code=400, detail="추가 청구를 등록할 선생님을 선택해 주세요.")
    target_user = get_user_by_username(teacher_username)
    if not target_user or target_user.get("role") not in ("teacher", "manager", "subadmin"):
        raise HTTPException(status_code=404, detail="선생님 계정을 찾을 수 없습니다.")
    conn=get_db_connection()
    try:
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',(payload.PayrollMonth,teacher_username)).fetchone():
            raise HTTPException(status_code=400, detail="마감된 정산월에는 청구할 수 없습니다.")
        values = {"PayrollMonth": payload.PayrollMonth, "TeacherUsername": teacher_username,
                  "ClaimDate": payload.ClaimDate, "ItemName": payload.ItemName.strip(),
                  "Amount": payload.Amount, "Description": (payload.Description or '').strip()}
        cursor = conn.execute('''INSERT INTO "TeacherPayrollClaims"
                        ("PayrollMonth","TeacherUsername","ClaimDate","ItemName","Amount","Description")
                        VALUES(?,?,?,?,?,?)''',
                     (values["PayrollMonth"], values["TeacherUsername"], values["ClaimDate"],
                      values["ItemName"], values["Amount"], values["Description"]))
        write_audit_log("TeacherPayrollClaims", cursor.lastrowid, "INSERT", None,
                        dict(values, Id=cursor.lastrowid), None,
                        current_user["username"], current_user["role"], connection=conn)
        conn.commit(); return {"status":"success","message":"추가 청구를 등록하고 정산에 반영했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally: conn.close()

def _get_manageable_payroll_claim(conn, claim_id: int, current_user: Dict[str, Any]):
    claim = conn.execute('SELECT * FROM "TeacherPayrollClaims" WHERE "Id"=?', (claim_id,)).fetchone()
    if not claim:
        raise HTTPException(status_code=404, detail="추가 청구 항목을 찾을 수 없습니다.")
    if current_user["role"] not in ("admin", "subadmin", "manager") and claim["TeacherUsername"] != current_user["username"]:
        raise HTTPException(status_code=403, detail="다른 선생님의 추가 청구 항목을 변경할 권한이 없습니다.")
    return claim

@app.put("/api/user/payroll/claims/{claim_id}")
def update_payroll_claim(claim_id: int, payload: PayrollClaimRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    if (not re.match(r'^\d{4}-\d{2}$', payload.PayrollMonth) or not re.match(r'^\d{4}-\d{2}-\d{2}$', payload.ClaimDate)
            or not payload.ClaimDate.startswith(payload.PayrollMonth) or not payload.ItemName.strip() or payload.Amount < 0):
        raise HTTPException(status_code=400, detail="청구월에 맞는 청구일, 항목명, 금액을 확인해 주세요.")
    conn = get_db_connection()
    try:
        claim = _get_manageable_payroll_claim(conn, claim_id, current_user)
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                        (claim["PayrollMonth"], claim["TeacherUsername"])).fetchone():
            raise HTTPException(status_code=400, detail="마감된 정산월의 추가 청구는 수정할 수 없습니다.")
        if payload.PayrollMonth != claim["PayrollMonth"]:
            if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                            (payload.PayrollMonth, claim["TeacherUsername"])).fetchone():
                raise HTTPException(status_code=400, detail="이동할 정산월이 이미 마감되었습니다.")
        conn.execute('''UPDATE "TeacherPayrollClaims"
                        SET "PayrollMonth"=?, "ClaimDate"=?, "ItemName"=?, "Amount"=?, "Description"=? WHERE "Id"=?''',
                     (payload.PayrollMonth, payload.ClaimDate, payload.ItemName.strip(), payload.Amount,
                      (payload.Description or '').strip(), claim_id))
        write_audit_log("TeacherPayrollClaims", claim_id, "UPDATE", dict(claim),
                        dict(claim, PayrollMonth=payload.PayrollMonth, ClaimDate=payload.ClaimDate,
                             ItemName=payload.ItemName.strip(), Amount=payload.Amount,
                             Description=(payload.Description or '').strip()),
                        None, current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status":"success", "message":"추가 청구를 수정하고 정산에 반영했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.delete("/api/user/payroll/claims/{claim_id}")
def delete_payroll_claim(claim_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        claim = _get_manageable_payroll_claim(conn, claim_id, current_user)
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                        (claim["PayrollMonth"], claim["TeacherUsername"])).fetchone():
            raise HTTPException(status_code=400, detail="마감된 정산월의 추가 청구는 삭제할 수 없습니다.")
        conn.execute('DELETE FROM "TeacherPayrollClaims" WHERE "Id"=?', (claim_id,))
        write_audit_log("TeacherPayrollClaims", claim_id, "DELETE", dict(claim), None, None,
                        current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status":"success", "message":"추가 청구를 삭제하고 정산에서 제외했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

@app.post("/api/user/payroll/{month}/close")
def close_payroll(month: str, teacher_username: str = Query(...), current_user: Dict[str, Any] = Depends(get_current_staff)):
    if not re.match(r'^\d{4}-\d{2}$', month): raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    if not get_user_by_username(teacher_username): raise HTTPException(status_code=404, detail="선생님 계정을 찾을 수 없습니다.")
    conn=get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',(month,teacher_username)).fetchone(): raise HTTPException(status_code=400, detail="이미 마감된 선생님 정산입니다.")
        rows=_payroll_rows(month, teacher_username, connection=conn)
        if any(not row.get("IsRateConfigured", True) for row in rows):
            raise HTTPException(status_code=400, detail="단가가 설정되지 않은 수업 내역이 있어 정산을 마감할 수 없습니다.")
        freeze_payroll_consultations(conn, month, teacher_username)
        for r in rows: conn.execute('INSERT INTO "TeacherPayrollLines"("PayrollMonth","StudyLogId","TeacherUsername","UnitAmount","Amount","Reason","SessionKey") VALUES(?,?,?,?,?,?,?)',(month,r['StudyLogId'],r['TeacherUsername'],r['UnitAmount'],r['Amount'],r['Reason'],r.get('SessionKey', '')))
        conn.execute('INSERT INTO "TeacherPayrollClosures"("PayrollMonth","TeacherUsername","ClosedBy") VALUES(?,?,?)',(month,teacher_username,current_user['username'])); conn.commit()
        return {"status":"success","message":f"{month} 급여 정산을 마감했습니다."}
    except Exception:
        conn.rollback()
        raise
    finally: conn.close()

@app.post("/api/user/payroll/{month}/reopen")
def reopen_payroll(month: str, teacher_username: str = Query(...), current_user: Dict[str, Any] = Depends(get_current_staff)):
    """관리 선생님 이상이 마감한 정산을 다시 연다.

    마감 때 확정 저장한 수업·상담 금액은 삭제하고 현재 단가 기준으로 다시 계산한다.
    삭제한 확정 금액은 감사 이력에 남겨 무엇을 풀었는지 확인할 수 있게 한다.
    """
    if not re.match(r'^\d{4}-\d{2}$', month): raise HTTPException(status_code=400, detail="정산월은 YYYY-MM 형식이어야 합니다.")
    teacher = (teacher_username or '').strip()
    if not get_user_by_username(teacher): raise HTTPException(status_code=404, detail="선생님 계정을 찾을 수 없습니다.")
    conn=get_db_connection()
    try:
        conn.execute('BEGIN IMMEDIATE')
        closure = conn.execute('SELECT rowid AS "RowId", * FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                               (month, teacher)).fetchone()
        if not closure: raise HTTPException(status_code=404, detail="마감된 정산이 없습니다.")
        frozen_lines = [dict(r) for r in conn.execute('SELECT * FROM "TeacherPayrollLines" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                                                      (month, teacher)).fetchall()]
        frozen_consultations = [dict(r) for r in conn.execute('SELECT * FROM "TeacherPayrollConsultationLines" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                                                              (month, teacher)).fetchall()]
        conn.execute('DELETE FROM "TeacherPayrollLines" WHERE "PayrollMonth"=? AND "TeacherUsername"=?', (month, teacher))
        conn.execute('DELETE FROM "TeacherPayrollConsultationLines" WHERE "PayrollMonth"=? AND "TeacherUsername"=?', (month, teacher))
        conn.execute('DELETE FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?', (month, teacher))
        frozen_amount = sum(int(row.get('Amount') or 0) for row in frozen_lines)
        write_audit_log(
            "TeacherPayrollClosures", closure["RowId"], "DELETE",
            dict(dict(closure), DeletedLineCount=len(frozen_lines), DeletedAmount=frozen_amount,
                 DeletedConsultationCount=len(frozen_consultations),
                 DeletedConsultationAmount=sum(int(row.get('Amount') or 0) for row in frozen_consultations)),
            None, None, current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status":"success", "month": month, "teacher_username": teacher,
                "deleted_line_count": len(frozen_lines), "deleted_amount": frozen_amount,
                "deleted_consultation_count": len(frozen_consultations),
                "message": f"{month} 정산 마감을 해제했습니다. 확정 금액 {frozen_amount:,}원을 삭제하고 현재 기준으로 다시 계산합니다."}
    except Exception:
        conn.rollback()
        raise
    finally: conn.close()

# --- Domain Data Update/Delete APIs (관리 선생님 이상 전용) ---
def _resolve_domain_pk(table_name: str, id_val: Any) -> Optional[int]:
    """rowid 또는 Id 중 실제 행의 rowid를 찾는다. 없으면 None.
    INTEGER PRIMARY KEY 컬럼(Id)이 rowid 별칭이므로 결과 키가 'Id'로 나올 수 있어
    컬럼명 대신 인덱스(0)로 접근한다."""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(f'SELECT rowid FROM "{table_name}" WHERE rowid = ? OR "Id" = ?', (id_val, id_val))
        row = cursor.fetchone()
        return row[0] if row else None
    finally:
        conn.close()

def _student_grade(student_id: int) -> str:
    conn = get_db_connection()
    try:
        row = conn.execute('SELECT "Grade" FROM "Students" WHERE rowid = ? OR "Id" = ?', (student_id, student_id)).fetchone()
        return (row[0] or "") if row else ""
    finally:
        conn.close()

def _grade_group(grade: str) -> str:
    normalized = (grade or "").strip()
    if normalized.startswith("초"):
        return "초등"
    if normalized.startswith("중"):
        return "중등"
    if re.fullmatch(r"[1-6]", normalized):
        return "초등"
    if re.fullmatch(r"[7-9]", normalized):
        return "중등"
    return "기타"

def _payroll_rows(month: str, teacher_username: Optional[str] = None, connection=None,
                  include_excluded=False) -> List[Dict[str, Any]]:
    """마감 전에는 해당 일자에 유효한 단가를, 마감 후에는 확정 단가를 반환한다."""
    conn = connection or get_db_connection()
    try:
        frozen_rows = []
        closed_teachers = {r[0] for r in conn.execute('SELECT "TeacherUsername" FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=?', (month,))}
        if closed_teachers and (not teacher_username or teacher_username in closed_teachers):
            sql = '''SELECT pl.*, sl."StudiedDay", sl."ClassId", s.rowid AS "StudentRowId", s."Name" AS "StudentName", s."Grade" AS "CurrentGrade",
                            sl."GradeSnapshot", sl."LessonContent", COALESCE(c."ClassName", '수업 없음 · ' || pc."Name") AS "ClassName",
                            CASE WHEN pl."Reason" LIKE '특강%' THEN 1 ELSE 0 END AS "IsSpecial"
                     FROM "TeacherPayrollLines" pl JOIN "StudyLogs" sl ON sl.rowid=pl."StudyLogId"
                     LEFT JOIN "Students" s ON sl."StudentId"=s.rowid OR sl."StudentId"=s."Id"
                     LEFT JOIN "Classes" c ON sl."ClassId"=c."Id"
                     LEFT JOIN "ClassCategories" pc ON sl."PayrollCategoryId"=pc."Id"
                     WHERE pl."PayrollMonth"=? AND EXISTS (SELECT 1 FROM "TeacherPayrollClosures" cl
                         WHERE cl."PayrollMonth"=pl."PayrollMonth" AND cl."TeacherUsername"=pl."TeacherUsername")'''
            params = [month]
            if teacher_username: sql += ' AND pl."TeacherUsername"=?'; params.append(teacher_username)
            frozen_rows = [dict(r, IsPayrollClosed=True) for r in conn.execute(sql, params).fetchall()]
            if teacher_username and not include_excluded:
                return frozen_rows
        exclusion_rows = conn.execute('SELECT * FROM "TeacherPayrollExclusions" WHERE "PayrollMonth"=?', (month,)).fetchall()
        excluded_teachers = {r[0] for r in conn.execute('SELECT username FROM _app_users WHERE excluded_from_payroll=1')}
        exclusions = {(r['TeacherUsername'], r['StudyLogId']): dict(r) for r in exclusion_rows}
        sql = '''SELECT sl.rowid AS "StudyLogId", sl."StudentId", sl."BookId", sl."StudiedDay", sl."ClassId", sl."PayrollCategoryId", sl."LessonContent", sl."IsSpecial", sl."GradeSnapshot",
                        sl."ActualTeacherUsername", sl."SubstituteStatus",
                        s.rowid AS "StudentRowId", s."Name" AS "StudentName", s."Grade" AS "CurrentGrade",
                        COALESCE(c."ClassName", '수업 없음 · ' || pc."Name") AS "ClassName",
                        COALESCE(c."CategoryId", sl."PayrollCategoryId") AS "CategoryId", c."TeacherUsername"
                 FROM "StudyLogs" sl LEFT JOIN "Classes" c ON sl."ClassId"=c."Id"
                 LEFT JOIN "ClassCategories" pc ON sl."PayrollCategoryId"=pc."Id"
                 LEFT JOIN "Students" s ON sl."StudentId"=s.rowid OR sl."StudentId"=s."Id"
                 WHERE substr(sl."StudiedDay",1,7)=?
                   AND (sl."SubstituteStatus" IN ('','approved') OR sl."SubstituteStatus" IS NULL)
                   AND (c."Id" IS NOT NULL OR (sl."ClassId" IS NULL AND sl."PayrollCategoryId" IS NOT NULL
                                                AND COALESCE(sl."ActualTeacherUsername", '') != ''))'''
        rows=[]
        saved_bases = load_payroll_basis(conn, month)
        for row in conn.execute(sql, (month,)).fetchall():
            r=dict(row); teacher=str(r["ActualTeacherUsername"] or '').strip() or r["TeacherUsername"]
            if teacher_username and teacher != teacher_username: continue
            exclusion = exclusions.get((teacher, r['StudyLogId']))
            if exclusion and (exclusion['StudentId'], exclusion['BookId'], exclusion['StudiedDay']) != (str(r['StudentId']), str(r['BookId']), r['StudiedDay']):
                exclusion = None
            teacher_excluded = teacher in excluded_teachers and teacher not in closed_teachers
            if ((exclusion or teacher_excluded) and not include_excluded) or (teacher in closed_teachers and not exclusion):
                continue
            r.update(IsExcluded=bool(exclusion or teacher_excluded), IsTeacherExcluded=teacher_excluded,
                     ExclusionReason='선생님 계정 설정 · 모든 수업 정산 제외' if teacher_excluded else (exclusion['Reason'] if exclusion else ''),
                     IsPayrollClosed=teacher in closed_teachers)
            # 과거 학습 이력에 학년 스냅샷이 없으면 현재 학생 학년을 사용한다.
            payroll_grade = (r["GradeSnapshot"] or "").strip() or (r["CurrentGrade"] or "").strip()
            if r["IsSpecial"]:
                rate=conn.execute('SELECT "UnitAmount" FROM "SpecialLessonPayRates" WHERE "EffectiveFrom"<=? ORDER BY "EffectiveFrom" DESC LIMIT 1',(r["StudiedDay"],)).fetchone()
                reason="특강 학생수당" if rate else "특강 학생수당 단가 미설정"
            else:
                grade_group = _grade_group(payroll_grade)
                rate=conn.execute('SELECT "UnitAmount" FROM "TeacherPayRates" WHERE "CategoryId"=? AND "GradeGroup"=? AND "EffectiveFrom"<=? ORDER BY "EffectiveFrom" DESC LIMIT 1',(r["CategoryId"],grade_group,r["StudiedDay"])).fetchone()
                if r["CategoryId"] is None:
                    reason="수업 카테고리 미설정"
                elif not rate:
                    reason=f'{grade_group} 일반 수업 단가 미설정'
                else:
                    reason=f'{grade_group} 일반 수업'
            basis = saved_bases.get(r['StudyLogId'])
            if basis and basis.get('PayBasisSource'):
                r.update(basis)
                r['CategoryId'] = basis['PayCategoryId']
                r['CategoryName'] = basis['PayCategoryName']
                rate = (basis['PayUnitAmount'],) if basis['PayUnitAmount'] is not None else None
                reason = '특강 학생수당' if r['IsSpecial'] else '{} 일반 수업'.format(basis['PayGradeGroup'])
                if not rate:
                    reason += ' 단가 미설정'
                r['PayrollBasisLabel'] = ('도입 시점 기준 보존' if basis['PayBasisSource'] == 'legacy' else '종류 보완 시점 기준 보존' if basis['PayBasisSource'] == 'completed' else '수업별 기준 보존')
            r.update({
                "TeacherUsername": teacher,
                "UnitAmount": rate[0] if rate else 0,
                "Amount": rate[0] if rate else 0,
                "Reason": reason,
                "IsRateConfigured": bool(rate)
            })
            rows.append(r)
        # 제외한 도서는 따로 유지하고, 포함된 도서는 같은 차시당 한 번만 수당을 계산한다.
        seen_sessions = set()
        for row in sorted(rows, key=lambda r: r['StudyLogId']):
            key = lesson_session_key(row)
            row['SessionKey'] = key
            if row['IsExcluded']:
                continue
            if key in seen_sessions:
                row['Amount'] = 0
            else:
                seen_sessions.add(key)
        return frozen_rows + rows
    finally:
        if connection is None:
            conn.close()

# --- 감사 로그(Audit Trail) 헬퍼 ---

def _audit_insert(table_name: str, record_id: Any, new_data: Optional[Dict[str, Any]],
                  username: str, role: str) -> None:
    """등록(INSERT) 감사 로그를 기록한다."""
    write_audit_log(table_name, record_id, "INSERT", None, new_data, None, username, role)

def _audit_update(table_name: str, record_id: Any, old_data: Optional[Dict[str, Any]],
                  new_data: Optional[Dict[str, Any]], username: str, role: str) -> None:
    """수정(UPDATE) 감사 로그를 기록한다. 변경된 필드 목록을 자동 추출한다."""
    changed = [k for k in (new_data or {}) if (old_data or {}).get(k) != (new_data or {}).get(k)]
    write_audit_log(table_name, record_id, "UPDATE", old_data, new_data, changed, username, role)

def _audit_delete(table_name: str, record_id: Any, old_data: Optional[Dict[str, Any]],
                  username: str, role: str) -> None:
    """삭제(DELETE) 감사 로그를 기록한다."""
    write_audit_log(table_name, record_id, "DELETE", old_data, None, None, username, role)

def _strip_user_password(user_dict: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """계정 정보에서 비밀번호 해시 등 민감정보를 제외한 데이터를 반환한다."""
    if not user_dict:
        return None
    return {k: v for k, v in user_dict.items() if k != "password_hash"}

def _parse_json_field(value: Any) -> Any:
    """감사 로그의 JSON 문자열 필드를 파싱한다. 파싱 불가 시 원본을 반환한다."""
    if not value:
        return None
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except Exception:
        return value

@app.put("/api/user/books/{book_id}")
def user_update_book(
    book_id: int,
    payload: RowDataRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    if "IsPdfExist" in payload.data:
        pdf_status = payload.data["IsPdfExist"]
        if type(pdf_status) is not int or pdf_status not in (0, 1, 2):
            raise HTTPException(status_code=400, detail="PDF 상태는 0, 1, 2 중 하나여야 합니다.")
    row_id = _resolve_domain_pk("Books", book_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 도서를 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("Books", row_id)
        update_data = dict(payload.data)
        update_data["UpdatedBy"] = current_user["username"]
        update_data["UpdatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        res = update_table_row("Books", "rowid", row_id, update_data)
        new_snapshot = get_record_snapshot("Books", row_id)
        _audit_update("Books", row_id, old_snapshot, new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "도서 정보가 성공적으로 수정되었습니다.",
            "updated_rows": res.get("updated_rows")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"도서 수정 중 오류가 발생했습니다: {str(e)}")

@app.delete("/api/user/books/{book_id}")
def user_delete_book(
    book_id: int,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    row_id = _resolve_domain_pk("Books", book_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 도서를 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("Books", row_id)
        res = delete_table_row("Books", "rowid", row_id)
        _audit_delete("Books", row_id, old_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "도서가 성공적으로 삭제되었습니다.",
            "deleted_rows": res.get("deleted_rows")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"도서 삭제 중 오류가 발생했습니다: {str(e)}")

@app.post("/api/user/students/{student_id}/pause")
def user_set_student_pause(
    student_id: int,
    payload: StudentPauseRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """학생 휴강 여부를 바꿉니다. 일반 선생님은 본인 수업에 배정된 학생만 바꿀 수 있다."""
    row_id = _resolve_domain_pk("Students", student_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    if current_user["role"] == "teacher":
        conn = get_db_connection()
        try:
            allowed = conn.execute('''
                SELECT 1 FROM "ClassStudents" cs
                JOIN "Classes" c ON c."Id" = cs."ClassId"
                WHERE (cs."StudentId" = ? OR cs."StudentId" = ?)
                  AND c."TeacherUsername" = ?
                LIMIT 1
            ''', (row_id, student_id, current_user["username"])).fetchone()
        finally:
            conn.close()
        if not allowed:
            raise HTTPException(status_code=403, detail="본인 수업에 배정된 학생만 휴강을 바꿀 수 있습니다.")
    paused = 1 if payload.IsPaused else 0
    old_snapshot = get_record_snapshot("Students", row_id)
    if not old_snapshot:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    update_table_row("Students", "rowid", row_id, {
        "IsPaused": paused,
        "UpdatedBy": current_user["username"],
        "UpdatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    })
    new_snapshot = get_record_snapshot("Students", row_id)
    _audit_update("Students", row_id, old_snapshot, new_snapshot,
                  current_user["username"], current_user["role"])
    name = (new_snapshot or {}).get("Name") or "학생"
    return {
        "status": "success",
        "student_row_id": row_id,
        "IsPaused": paused,
        "message": f"「{name}」 학생을 휴강으로 바꿨습니다." if paused else f"「{name}」 학생의 휴강을 해제했습니다."
    }

@app.put("/api/user/students/{student_id}")
def user_update_student(
    student_id: int,
    payload: RowDataRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    row_id = _resolve_domain_pk("Students", student_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("Students", row_id)
        update_data = dict(payload.data)
        update_data["UpdatedBy"] = current_user["username"]
        update_data["UpdatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        res = update_table_row("Students", "rowid", row_id, update_data)
        new_snapshot = get_record_snapshot("Students", row_id)
        _audit_update("Students", row_id, old_snapshot, new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "학생 정보가 성공적으로 수정되었습니다.",
            "updated_rows": res.get("updated_rows")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"학생 수정 중 오류가 발생했습니다: {str(e)}")

@app.delete("/api/user/students/{student_id}")
def user_delete_student(
    student_id: int,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    row_id = _resolve_domain_pk("Students", student_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학생을 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("Students", row_id)
        res = delete_table_row("Students", "rowid", row_id)
        _audit_delete("Students", row_id, old_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "학생이 성공적으로 삭제되었습니다.",
            "deleted_rows": res.get("deleted_rows")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"학생 삭제 중 오류가 발생했습니다: {str(e)}")

@app.post("/api/user/studylogs/bulk-delete")
def user_bulk_delete_studylogs(
    payload: StudyLogBulkDeleteRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """목록의 row_id로 선택한 기록을 전부 검증한 뒤 감사 이력과 함께 삭제한다."""
    if payload.confirmation != "선택한 기록 삭제":
        raise HTTPException(status_code=400, detail="삭제 확인란에 '선택한 기록 삭제'를 정확히 입력해 주세요.")
    log_ids = payload.log_ids
    if not 1 <= len(log_ids) <= 50 or any(log_id <= 0 for log_id in log_ids):
        raise HTTPException(status_code=400, detail="삭제할 학습 기록을 1개 이상 50개 이하로 선택해 주세요.")
    if len(set(log_ids)) != len(log_ids):
        raise HTTPException(status_code=400, detail="삭제 대상에 중복된 학습 기록이 있습니다. 목록을 새로고침해 주세요.")

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        snapshots = []
        for row_id in log_ids:
            # 검색 응답의 row_id만 사용하여 원본 Id와의 충돌로 다른 기록이 삭제되지 않게 한다.
            row = conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail=f"학습 기록 #{row_id}을 찾을 수 없어 전체 삭제를 취소했습니다. 목록을 새로고침해 주세요.")
            log = dict(row)
            blocked = mutation_permission(conn, log, row_id, current_user)
            if blocked:
                raise HTTPException(status_code=blocked[0], detail=f"학습 기록 #{row_id}: {blocked[1]} 전체 삭제를 취소했습니다.")
            snapshots.append((row_id, log))

        for row_id, log in snapshots:
            conn.execute('DELETE FROM "StudyLogs" WHERE rowid=?', (row_id,))
            write_audit_log("StudyLogs", row_id, "DELETE", log, None, None,
                            current_user["username"], current_user["role"], connection=conn)
        conn.commit()
        return {"status": "success", "deleted_rows": len(snapshots),
                "message": f"선택한 학습 기록 {len(snapshots)}건을 삭제했습니다."}
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logging.exception("학습 기록 선택 삭제 실패")
        raise HTTPException(status_code=500, detail="선택 삭제 처리 중 오류가 발생하여 전체 삭제를 취소했습니다.")
    finally:
        conn.close()


def _resolve_transfer_identity(conn, table, value, label):
    """원본 Id와 rowid 중 어느 별칭으로 조회해도 같은 한 행이어야 한다."""
    if table not in ("Students", "Books"):
        raise ValueError("허용되지 않은 테이블입니다.")
    rows = conn.execute(f'SELECT rowid AS _row_id, * FROM "{table}" WHERE rowid=? OR "Id"=?',
                        (value, value)).fetchall()
    if not rows:
        raise HTTPException(status_code=404, detail=f"{label} 정보를 찾을 수 없어 전체 이동을 취소했습니다.")
    if len(rows) != 1:
        raise HTTPException(status_code=409, detail=f"{label} 식별자가 중복되어 전체 이동을 취소했습니다.")
    record = dict(rows[0])
    aliases = tuple(dict.fromkeys(v for v in (record['_row_id'], record['Id']) if v is not None))
    marks = ','.join('?' for _ in aliases)
    matches = conn.execute(f'SELECT rowid FROM "{table}" WHERE rowid IN ({marks}) OR "Id" IN ({marks})',
                           aliases + aliases).fetchall()
    if len(matches) != 1:
        raise HTTPException(status_code=409, detail=f"{label}의 원본 ID와 행 식별자가 충돌하여 전체 이동을 취소했습니다.")
    return record, aliases


@app.post("/api/user/studylogs/bulk-transfer")
def user_bulk_transfer_studylogs(
    payload: StudyLogBulkTransferRequest,
    current_user: Dict[str, Any] = Depends(get_current_staff)
):
    """학생 귀속만 원자적으로 이동한다. 과거 학년 스냅샷도 그대로 보존한다.

    현재 반 소속은 과거 수업의 소속을 보장하지 않으므로 이동 조건으로 사용하지 않는다.
    """
    if payload.confirmation != "선택한 기록 이동":
        raise HTTPException(status_code=400, detail="이동 확인란에 '선택한 기록 이동'을 정확히 입력해 주세요.")
    log_ids = payload.log_ids
    if not 1 <= len(log_ids) <= 50 or any(row_id <= 0 for row_id in log_ids):
        raise HTTPException(status_code=400, detail="이동할 학습 기록을 1개 이상 50개 이하로 선택해 주세요.")
    if len(set(log_ids)) != len(log_ids):
        raise HTTPException(status_code=400, detail="이동 대상에 중복된 학습 기록이 있습니다.")
    if payload.target_student_id <= 0:
        raise HTTPException(status_code=400, detail="이동할 학생을 올바르게 선택해 주세요.")

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        target, student_aliases = _resolve_transfer_identity(conn, "Students", payload.target_student_id, "이동할 학생")
        student_marks = ','.join('?' for _ in student_aliases)
        snapshots = []
        batch_keys = set()
        for row_id in log_ids:
            # 입력은 검색 결과의 row_id이며 원본 Id로 대체 조회하지 않는다.
            row = conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail=f"학습 기록 #{row_id}을 찾을 수 없어 전체 이동을 취소했습니다.")
            old = dict(row)
            source, _ = _resolve_transfer_identity(conn, "Students", old['StudentId'], "기존 학생")
            if source['_row_id'] == target['_row_id']:
                raise HTTPException(status_code=400, detail=f"학습 기록 #{row_id}은 이미 선택한 학생의 기록입니다.")
            book, book_aliases = _resolve_transfer_identity(conn, "Books", old['BookId'], "학습 도서")
            day = old['StudiedDay']
            key = (book['_row_id'], day)
            book_marks = ','.join('?' for _ in book_aliases)
            if key in batch_keys or conn.execute(
                    f'''SELECT 1 FROM "StudyLogs" WHERE "StudentId" IN ({student_marks})
                        AND "BookId" IN ({book_marks}) AND "StudiedDay"=? LIMIT 1''',
                    student_aliases + book_aliases + (day,)).fetchone():
                raise HTTPException(status_code=409, detail="이동 후 같은 학생·도서·날짜의 학습 기록이 중복되어 전체 이동을 취소했습니다.")
            batch_keys.add(key)
            if conn.execute('SELECT 1 FROM "TeacherPayrollLines" WHERE "StudyLogId"=?', (row_id,)).fetchone():
                raise HTTPException(status_code=409, detail=f"학습 기록 #{row_id}은 마감 정산에 포함되어 이동할 수 없습니다.")
            teacher = str(old.get('ActualTeacherUsername') or '').strip()
            class_id = old.get('ClassId')
            if class_id:
                if not teacher:
                    class_row = conn.execute('SELECT "TeacherUsername" FROM "Classes" WHERE "Id"=?', (class_id,)).fetchone()
                    teacher = str(class_row['TeacherUsername'] or '').strip() if class_row else ''
                if conn.execute('SELECT 1 FROM "ClassCancellations" WHERE "ClassId"=? AND "CancelledDay"=?',
                                (class_id, day)).fetchone():
                    raise HTTPException(status_code=409, detail="해당 수업·날짜가 휴강으로 등록되어 전체 이동을 취소했습니다.")
                if conn.execute(f'''SELECT 1 FROM "StudentAbsences" WHERE "ClassId"=? AND "StudiedDay"=?
                                    AND "StudentId" IN ({student_marks})''',
                                (class_id, day) + student_aliases).fetchone():
                    raise HTTPException(status_code=409, detail="이동할 학생의 해당 수업·날짜에 결석 기록이 있어 전체 이동을 취소했습니다.")
            if teacher and conn.execute(
                    'SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                    (str(day or '')[:7], teacher)).fetchone():
                raise HTTPException(status_code=409, detail="진행 선생님의 해당 월 정산이 마감되어 전체 이동을 취소했습니다.")
            snapshots.append((row_id, old))

        now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        for row_id, old in snapshots:
            conn.execute('''UPDATE "StudyLogs" SET "StudentId"=?, "UpdatedBy"=?, "UpdatedAt"=? WHERE rowid=?''',
                         (target['_row_id'], current_user['username'], now, row_id))
            new = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone())
            write_audit_log("StudyLogs", row_id, "UPDATE", old, new,
                            [field for field in new if old.get(field) != new[field]],
                            current_user['username'], current_user['role'], connection=conn)
        conn.commit()
        return {"status": "success", "updated_rows": len(snapshots),
                "message": f"선택한 학습 기록 {len(snapshots)}건을 다른 학생에게 이동했습니다."}
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logging.exception("학습 기록 선택 이동 실패")
        raise HTTPException(status_code=500, detail="선택 이동 처리 중 오류가 발생하여 전체 이동을 취소했습니다.")
    finally:
        conn.close()


def _mutate_teacher_studylog(log_id, current_user, data=None):
    """소유권 검사부터 변경·감사 기록까지 하나의 트랜잭션으로 처리한다."""
    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute('SELECT rowid AS _row_id, * FROM "StudyLogs" WHERE rowid=? OR "Id"=?',
                           (log_id, log_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="해당 학습 기록을 찾을 수 없습니다.")
        old = dict(row)
        row_id = old.pop("_row_id")
        blocked = mutation_permission(conn, old, row_id, current_user)
        if blocked:
            raise HTTPException(status_code=blocked[0], detail=blocked[1])
        if data is not None:
            updates = validate_teacher_update(conn, data)
            blocked = mutation_permission(conn, old, row_id, current_user, updates.get("StudiedDay"))
            if blocked:
                raise HTTPException(status_code=blocked[0], detail=blocked[1])
            target_day = updates.get("StudiedDay", old.get("StudiedDay"))
            target_book = updates.get("BookId", old.get("BookId"))
            if target_day != old.get("StudiedDay") or target_book != old.get("BookId"):
                if old.get("ClassId") and conn.execute(
                        'SELECT 1 FROM "ClassCancellations" WHERE "ClassId"=? AND "CancelledDay"=?',
                        (old["ClassId"], target_day)).fetchone():
                    raise HTTPException(status_code=409, detail="휴강으로 등록된 날짜로 변경할 수 없습니다.")
                if conn.execute('''SELECT 1 FROM "StudyLogs" WHERE "StudentId"=? AND "BookId"=?
                                   AND "StudiedDay"=? AND rowid!=?''',
                                (old.get("StudentId"), target_book, target_day, row_id)).fetchone():
                    raise HTTPException(status_code=409, detail="같은 학생·도서·날짜의 학습 기록이 이미 있습니다.")
            updates["UpdatedBy"] = current_user["username"]
            updates["UpdatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            columns = ', '.join(f'"{field}"=?' for field in updates)
            conn.execute(f'UPDATE "StudyLogs" SET {columns} WHERE rowid=?', list(updates.values()) + [row_id])
            new = dict(conn.execute('SELECT * FROM "StudyLogs" WHERE rowid=?', (row_id,)).fetchone())
            changed = [field for field in new if old.get(field) != new[field]]
            write_audit_log("StudyLogs", row_id, "UPDATE", old, new, changed,
                            current_user["username"], current_user["role"], connection=conn)
            result = {"status": "success", "message": "학습 기록이 성공적으로 수정되었습니다.", "updated_rows": 1}
        else:
            conn.execute('DELETE FROM "StudyLogs" WHERE rowid=?', (row_id,))
            write_audit_log("StudyLogs", row_id, "DELETE", old, None, None,
                            current_user["username"], current_user["role"], connection=conn)
            result = {"status": "success", "message": "학습 기록이 성공적으로 삭제되었습니다.", "deleted_rows": 1}
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@app.put("/api/user/studylogs/{log_id}")
def user_update_studylog(
    log_id: int,
    payload: RowDataRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    if current_user["role"] not in ("admin", "subadmin", "manager"):
        return _mutate_teacher_studylog(log_id, current_user, payload.data)
    row_id = _resolve_domain_pk("StudyLogs", log_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학습 기록을 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("StudyLogs", row_id)
        update_data = dict(payload.data)
        if "StudiedDay" in update_data:
            studied_day = str(update_data["StudiedDay"] or "").strip()
            if not studied_day:
                raise HTTPException(status_code=400, detail="학습 수행 일자를 입력해 주세요.")
            try:
                datetime.strptime(studied_day, "%Y-%m-%d")
            except ValueError:
                raise HTTPException(status_code=400, detail="학습 수행 일자는 YYYY-MM-DD 형식으로 입력해 주세요.")
            ensure_not_future_studied_day(studied_day)
            update_data["StudiedDay"] = studied_day

        assignment_fields = {"ClassId", "ActualTeacherUsername", "PayrollCategoryId"}
        assignment_requested = assignment_fields.intersection(update_data)
        assignment_changed = any(
            (str((update_data.get(field) or "")).strip() != str((old_snapshot.get(field) or "")).strip())
            for field in assignment_requested
        )
        if assignment_changed:
            conn = get_db_connection()
            try:
                if conn.execute('SELECT 1 FROM "TeacherPayrollLines" WHERE "StudyLogId" = ?', (row_id,)).fetchone():
                    raise HTTPException(status_code=409, detail="이미 마감된 정산에 포함된 학습 기록의 수업·선생님·카테고리는 수정할 수 없습니다.")
                original_teacher = str(old_snapshot.get("ActualTeacherUsername") or "").strip()
                if not original_teacher and old_snapshot.get("ClassId"):
                    original_class = conn.execute('SELECT "TeacherUsername" FROM "Classes" WHERE "Id"=?',
                                                  (old_snapshot["ClassId"],)).fetchone()
                    original_teacher = str(original_class["TeacherUsername"] or "").strip() if original_class else ""
                if original_teacher and conn.execute(
                        'SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                        (str(old_snapshot.get("StudiedDay") or "")[:7], original_teacher)).fetchone():
                    raise HTTPException(status_code=409, detail="기존 진행 선생님의 해당 월 정산이 마감되어 수업 연결을 정정할 수 없습니다.")
            finally:
                conn.close()

            target_class_id = (update_data.get("ClassId") if "ClassId" in update_data else old_snapshot.get("ClassId")) or None
            target_teacher_value = (update_data.get("ActualTeacherUsername") if "ActualTeacherUsername" in update_data
                                    else old_snapshot.get("ActualTeacherUsername"))
            target_teacher = str(target_teacher_value or "").strip()
            target_category_id = (update_data.get("PayrollCategoryId") if "PayrollCategoryId" in update_data
                                  else old_snapshot.get("PayrollCategoryId")) or None
            target_day = str(update_data.get("StudiedDay") or old_snapshot.get("StudiedDay") or "").strip()
            student_id = old_snapshot.get("StudentId")

            if target_class_id:
                class_row = get_class_by_id(int(target_class_id))
                if not class_row:
                    raise HTTPException(status_code=400, detail="정산에 연결할 수업 정보를 찾을 수 없습니다.")
                # 과거 기록 정정은 현재 반 소속과 무관하며 학생 배정은 변경하지 않는다.
                target_teacher = target_teacher or class_row["TeacherUsername"]
                target_category_id = None
            elif target_category_id:
                conn = get_db_connection()
                try:
                    category = conn.execute(
                        'SELECT "Id" FROM "ClassCategories" WHERE "Id" = ? AND "IsActive" = 1',
                        (target_category_id,)
                    ).fetchone()
                finally:
                    conn.close()
                if not category:
                    raise HTTPException(status_code=400, detail="사용 가능한 정산 카테고리를 선택해 주세요.")
                if not target_teacher:
                    raise HTTPException(status_code=400, detail="정산 카테고리를 지정하려면 실제 진행 선생님을 선택해 주세요.")

            if target_teacher:
                teacher = get_user_by_username(target_teacher)
                if not teacher or teacher.get("role") not in ("teacher", "manager", "subadmin"):
                    raise HTTPException(status_code=400, detail="실제 진행 선생님 계정을 확인해 주세요.")
            if target_teacher and (target_class_id or target_category_id):
                conn = get_db_connection()
                try:
                    if conn.execute('SELECT 1 FROM "TeacherPayrollClosures" WHERE "PayrollMonth"=? AND "TeacherUsername"=?',
                                    (target_day[:7], target_teacher)).fetchone():
                        raise HTTPException(status_code=409, detail="실제 진행 선생님의 해당 월 정산이 마감되어 학습 기록을 수정할 수 없습니다.")
                finally:
                    conn.close()

            update_data["ClassId"] = int(target_class_id) if target_class_id else None
            update_data["PayrollCategoryId"] = int(target_category_id) if target_category_id else None
            update_data["ActualTeacherUsername"] = target_teacher
            update_data["SubstituteStatus"] = "approved" if target_class_id or target_category_id else ""
            if (target_class_id or target_category_id) and not str(old_snapshot.get("GradeSnapshot") or "").strip():
                update_data["GradeSnapshot"] = _student_grade(student_id)
        update_data["UpdatedBy"] = current_user["username"]
        update_data["UpdatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        res = update_table_row("StudyLogs", "rowid", row_id, update_data)
        new_snapshot = get_record_snapshot("StudyLogs", row_id)
        _audit_update("StudyLogs", row_id, old_snapshot, new_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "학습 기록이 성공적으로 수정되었습니다.",
            "updated_rows": res.get("updated_rows")
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"학습 기록 수정 중 오류가 발생했습니다: {str(e)}")

@app.delete("/api/user/studylogs/{log_id}")
def user_delete_studylog(
    log_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    if current_user["role"] not in ("admin", "subadmin", "manager"):
        return _mutate_teacher_studylog(log_id, current_user)
    row_id = _resolve_domain_pk("StudyLogs", log_id)
    if row_id is None:
        raise HTTPException(status_code=404, detail="해당 학습 기록을 찾을 수 없습니다.")
    try:
        old_snapshot = get_record_snapshot("StudyLogs", row_id)
        res = delete_table_row("StudyLogs", "rowid", row_id)
        _audit_delete("StudyLogs", row_id, old_snapshot,
                      current_user["username"], current_user["role"])
        return {
            "status": "success",
            "message": "학습 기록이 성공적으로 삭제되었습니다.",
            "deleted_rows": res.get("deleted_rows")
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"학습 기록 삭제 중 오류가 발생했습니다: {str(e)}")

# --- Database & Table Metadata APIs (Admin Only) ---


@app.get("/api/tables")
def list_tables(current_user: Dict[str, Any] = Depends(get_current_user)):
    if current_user["role"] not in ("admin", "subadmin"):
        return {"tables": []}
    tables = get_all_tables()
    return {"tables": tables}

@app.get("/api/tables/{table_name}/schema")
def table_schema(table_name: str, current_user: Dict[str, Any] = Depends(get_current_admin)):
    schema = get_table_schema(table_name)
    if not schema:
        raise HTTPException(status_code=404, detail="테이블을 찾을 수 없습니다.")
    return {"table_name": table_name, "columns": schema}

@app.get("/api/tables/{table_name}/data")
def table_data(
    table_name: str,
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=100),
    q: Optional[str] = Query(None),
    sort_by: Optional[str] = Query(None, max_length=100),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    schema = get_table_schema(table_name) or []
    if isinstance(sort_by, str) and sort_by and sort_by not in [col['name'] for col in schema]:
        raise HTTPException(status_code=400, detail="정렬할 수 없는 열입니다.")
    rows, total_count = fetch_table_data(table_name, page, limit, q, sort_by=sort_by, sort_direction=sort_direction)
    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1
    return {
        "table_name": table_name,
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages,
        "rows": rows
    }

# --- CSV Export for Table ---
@app.get("/api/tables/{table_name}/export-csv")
def export_table_csv(
    table_name: str,
    q: Optional[str] = Query(None),
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    schema = get_table_schema(table_name)
    if not schema:
        raise HTTPException(status_code=404, detail="테이블을 찾을 수 없습니다.")
    
    col_names = [col['name'] for col in schema]
    rows = fetch_all_table_data_for_export(table_name, q)

    output = io.StringIO()
    # Add UTF-8 BOM for Excel compatibility
    output.write('\ufeff')
    writer = csv.writer(output)
    writer.writerow(col_names)
    for r in rows:
        writer.writerow([r.get(c, '') for c in col_names])
    
    output.seek(0)
    filename = f"{table_name}_export.csv"
    return StreamingResponse(
        io.BytesIO(output.getvalue().encode('utf-8')),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

# --- Data CRUD Operations (Admin only for C/U/D & Batch Delete) ---
@app.post("/api/tables/{table_name}/row")
def create_row(
    table_name: str,
    payload: RowDataRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = insert_table_row(table_name, payload.data)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"데이터 추가 실패: {str(e)}")

@app.put("/api/tables/{table_name}/row")
def update_row(
    table_name: str,
    payload: RowUpdateRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = update_table_row(table_name, payload.pk_col, payload.pk_val, payload.data)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"데이터 수정 실패: {str(e)}")

@app.delete("/api/tables/{table_name}/row")
def delete_row(
    table_name: str,
    payload: RowDeleteRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = delete_table_row(table_name, payload.pk_col, payload.pk_val)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"데이터 삭제 실패: {str(e)}")

@app.post("/api/tables/{table_name}/rows/batch-delete")
def batch_delete_rows(
    table_name: str,
    payload: BatchDeleteRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = batch_delete_table_rows(table_name, payload.pk_col, payload.pk_vals)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"다중 삭제 실패: {str(e)}")

# --- Admin Raw SQL Runner & CSV Export ---
@app.post("/api/admin/sql/execute")
def run_sql(
    payload: SQLExecuteRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = execute_raw_sql(payload.query)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/api/admin/sql/export-csv")
def export_sql_csv(
    payload: SQLExecuteRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    try:
        res = execute_raw_sql(payload.query)
        if not res.get("is_select"):
            raise HTTPException(status_code=400, detail="SELECT 쿼리만 CSV로 내보낼 수 있습니다.")
        
        columns = res.get("columns", [])
        rows = res.get("rows", [])

        output = io.StringIO()
        # Add UTF-8 BOM
        output.write('\ufeff')
        writer = csv.writer(output)
        writer.writerow(columns)
        for r in rows:
            writer.writerow([r.get(c, '') for c in columns])
        
        output.seek(0)
        return StreamingResponse(
            io.BytesIO(output.getvalue().encode('utf-8')),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=sql_query_result.csv"}
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# --- Admin User Management APIs (Admin Only) ---

def _resolve_target_user(user_id: int) -> Dict[str, Any]:
    user = get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="해당 계정을 찾을 수 없습니다.")
    return user


def _validated_user_name(name: str) -> str:
    name = name.strip()
    if not name or len(name) > 100:
        raise HTTPException(status_code=400, detail="이름은 1자 이상 100자 이하로 입력해 주세요.")
    return name


@app.get("/api/user/display-names")
def user_display_names(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {"names": {u["username"]: u["name"] for u in list_all_users()}}


@app.put("/api/admin/users/{user_id}/name")
def admin_update_user_name(user_id: int, payload: UserNameUpdateRequest,
                           current_admin: Dict[str, Any] = Depends(get_current_admin)):
    name = _validated_user_name(payload.name)
    old = _strip_user_password(_resolve_target_user(user_id))
    with get_db_connection() as conn:
        conn.execute("UPDATE _app_users SET name = ? WHERE id = ?", (name, user_id))
    _audit_update("_app_users", user_id, old, _strip_user_password(get_user_by_id(user_id)),
                  current_admin["username"], current_admin["role"])
    return {"status": "success", "message": "이름이 변경되었습니다."}


@app.put("/api/admin/users/{user_id}/teacher-visibility")
def admin_update_teacher_visibility(
    user_id: int,
    payload: UserTeacherVisibilityRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    """선택 목록의 표시 여부만 변경하며 감사 이력도 같은 트랜잭션에 저장한다."""
    conn = get_db_connection()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM _app_users WHERE id = ?", (user_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="해당 계정을 찾을 수 없습니다.")
            old = _strip_user_password(dict(row))
            if old['role'] == 'admin':
                raise HTTPException(status_code=400, detail="사이트 관리자는 선생님 선택 목록에 표시되지 않습니다.")
            hidden = int(payload.hidden_from_teacher_options)
            if old['hidden_from_teacher_options'] != hidden:
                conn.execute("UPDATE _app_users SET hidden_from_teacher_options = ? WHERE id = ?", (hidden, user_id))
                new = dict(old, hidden_from_teacher_options=hidden)
                write_audit_log("_app_users", user_id, "UPDATE", old, new,
                                ["hidden_from_teacher_options"], current_admin['username'],
                                current_admin['role'], connection=conn)
        return {"status": "success", "hidden_from_teacher_options": bool(hidden),
                "message": "선생님 선택 목록에서 숨겼습니다." if hidden else "선생님 선택 목록에 다시 표시합니다."}
    finally:
        conn.close()


@app.put("/api/admin/users/{user_id}/payroll-exclusion")
def admin_update_payroll_exclusion(user_id: int, payload: UserPayrollExclusionRequest,
                                   current_admin: Dict[str, Any] = Depends(get_current_admin)):
    """미마감 수업의 계정별 정산 제외 설정과 감사 이력을 함께 저장한다."""
    conn = get_db_connection()
    try:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            row = conn.execute('SELECT * FROM _app_users WHERE id=?', (user_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="해당 계정을 찾을 수 없습니다.")
            old = _strip_user_password(dict(row))
            if old['role'] == 'admin':
                raise HTTPException(status_code=400, detail="사이트 관리자 계정은 여기서 변경할 수 없습니다.")
            excluded = int(payload.excluded_from_payroll)
            if old['excluded_from_payroll'] != excluded:
                conn.execute('UPDATE _app_users SET excluded_from_payroll=? WHERE id=?', (excluded, user_id))
                write_audit_log('_app_users', user_id, 'UPDATE', old, dict(old, excluded_from_payroll=excluded),
                                ['excluded_from_payroll'], current_admin['username'], current_admin['role'], connection=conn)
        return {'status': 'success', 'excluded_from_payroll': bool(excluded),
                'message': '미마감된 모든 수업을 정산에서 제외합니다.' if excluded else '수업 정산 제외 설정을 해제했습니다.'}
    finally:
        conn.close()


@app.get("/api/admin/users")
def admin_list_users(current_admin: Dict[str, Any] = Depends(get_current_admin)):
    users = list_all_users()
    return {"users": users}


@app.post("/api/admin/users")
def admin_create_user(
    payload: UserCreateRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="아이디는 필수 입력 항목입니다.")
    if len(payload.password) < 4:
        raise HTTPException(status_code=400, detail="비밀번호는 4자 이상 입력해 주세요.")
    if payload.role not in ("subadmin", "manager", "teacher"):
        raise HTTPException(
            status_code=400,
            detail="발급 가능한 역할은 부관리자, 관리 선생님, 선생님입니다."
        )

    try:
        res = create_user(username, payload.password, payload.role, _validated_user_name(payload.name))
        user_row = _strip_user_password(get_user_by_id(res.get("id")))
        _audit_insert("_app_users", res.get("id"), user_row,
                      current_admin["username"], current_admin["role"])
        return {
            "status": "success",
            "message": "계정이 성공적으로 발급되었습니다.",
            "id": res.get("id")
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/admin/users/{user_id}/password")
def admin_reset_user_password(
    user_id: int,
    payload: UserPasswordResetRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    if len(payload.password) < 4:
        raise HTTPException(status_code=400, detail="비밀번호는 4자 이상 입력해 주세요.")

    user = _resolve_target_user(user_id)
    if user["role"] == "admin":
        raise HTTPException(status_code=400, detail="관리자 계정은 비밀번호를 변경할 수 없습니다.")

    update_user_password(user_id, payload.password)
    write_audit_log("_app_users", user_id, "UPDATE", None, None, ["password_hash"],
                    current_admin["username"], current_admin["role"])
    return {"status": "success", "message": "비밀번호가 성공적으로 초기화되었습니다."}


@app.put("/api/admin/users/{user_id}/role")
def admin_update_user_role(
    user_id: int,
    payload: UserRoleUpdateRequest,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    if payload.role not in ("subadmin", "manager", "teacher"):
        raise HTTPException(
            status_code=400,
            detail="변경 가능한 역할은 부관리자, 관리 선생님, 선생님입니다."
        )

    user = _resolve_target_user(user_id)
    if user["role"] == "admin":
        raise HTTPException(status_code=400, detail="관리자 계정의 역할은 변경할 수 없습니다.")

    update_user_role(user_id, payload.role)
    _audit_update("_app_users", user_id,
                  _strip_user_password(user),
                  _strip_user_password(get_user_by_id(user_id)),
                  current_admin["username"], current_admin["role"])
    return {"status": "success", "message": "계정 역할이 성공적으로 변경되었습니다."}


@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(
    user_id: int,
    current_admin: Dict[str, Any] = Depends(get_current_admin)
):
    user = _resolve_target_user(user_id)
    if user["role"] == "admin":
        raise HTTPException(status_code=400, detail="관리자 계정은 삭제할 수 없습니다.")
    if current_admin["id"] == user_id:
        raise HTTPException(status_code=400, detail="자신의 계정은 삭제할 수 없습니다.")

    delete_user(user_id)
    _audit_delete("_app_users", user_id, _strip_user_password(user),
                  current_admin["username"], current_admin["role"])
    return {"status": "success", "message": "계정이 성공적으로 삭제되었습니다."}


# --- 감사 로그(Audit Trail) 조회 APIs (Staff Only) ---

@app.get("/api/admin/audit-logs/users")
def admin_audit_username_options(current_staff: Dict[str, Any] = Depends(get_current_staff)):
    """감사 로그 필터용 계정 목록을 반환한다."""
    return {"users": get_audit_username_options()}


@app.get("/api/admin/audit-logs")
def admin_list_audit_logs(
    username: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    table_name: Optional[str] = Query(None),
    action: Optional[str] = Query(None),
    record_id: Optional[str] = Query(None),
    sort_by: Optional[str] = Query(None, regex="^(created_at|username|table_name|record_id|action)$"),
    sort_direction: str = Query("desc", regex="^(asc|desc)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=100),
    current_staff: Dict[str, Any] = Depends(get_current_staff)
):
    """계정별 변경 이력을 필터링해 조회한다. (계정·기간 필수 조합 지원)"""
    rows, total_count = get_audit_logs(
        table_name=table_name,
        record_id=record_id,
        username=username,
        action=action,
        date_from=date_from,
        date_to=date_to,
        page=page,
        limit=limit,
        sort_by=sort_by,
        sort_direction=sort_direction
    )
    for r in rows:
        r["old_data"] = _parse_json_field(r.get("old_data"))
        r["new_data"] = _parse_json_field(r.get("new_data"))
        r["changed_fields"] = _parse_json_field(r.get("changed_fields"))

    total_pages = (total_count + limit - 1) // limit if total_count > 0 else 1
    return {
        "logs": rows,
        "page": page,
        "limit": limit,
        "total_count": total_count,
        "total_pages": total_pages
    }


# Python 3.9.13에서도 최신 SDK 없이 웹 서버와 같은 포트로 MCP를 제공한다.
from mcp_http import install_mcp_http
install_mcp_http(app)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
