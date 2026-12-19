# AGENTS.md

## Overview
FastAPI + SQLite app for 꿈꾸는봄결 (reading/debate tutoring): manages students, books, and study logs.
No tests, no lint/typecheck, no CI. Frontend is a single Jinja2 SPA (vanilla JS + CSS, no build step).

## AI가 바로 할 수 있는 일
- 문제지 만들기·배포·삭제: `python quiz_cli.py --sample` 로 초안 견본을 보고 `--file` 로 넣는다. 절차는 `.agents/skills/quiz-creation/SKILL.md` 와 `docs/문제지_운영안내.md`.
- 문제지 초안 규칙 공개 문서는 `/quiz-guide`(HTML)와 `/quiz-guide.txt`(텍스트)다. 원본은 `docs/문제지_초안_규칙.md` 하나이며 `quiz_guide.py`가 그대로 내려 준다.
- 화면의 **AI에게 맡기기**가 만드는 요청 문구를 받으면 이 경로로 처리한다.

## 사용자 요구사항
- 모든 사용자 대상 답변(작업 요약, 진행 상황, 질문에 대한 답변, 제안 등)은 반드시 한국어로 작성할 것.
- 코드/파일 안의 주석·메시지 등 사용자에게 노출되는 텍스트 역시 한국어를 기본으로 한다 (기존 UI 문자열, 에러 메시지가 전부 한국어임).

## Run / Verify
- Dev server: `python main.py` (uvicorn reload at `http://127.0.0.1:8000`) or `uvicorn main:app --reload`.
- Use the `.venv` virtualenv (Python 3.9 ~ 3.11 호환, 가비아 파이썬 3.9 환경 지원); deps in `requirements.txt` (`pip install -r requirements.txt`).
- No automated tests — verify manually in the web UI after starting the server.
- `python oracle_sync.py` runs the Oracle→SQLite migration standalone and prints the result.

### 에이전트 검증 및 백그라운드 서버 기동 루틴 (필수)
코드 변경 후 사용자가 UI/백엔드 동작을 즉시 확인할 수 있도록, 에이전트는 항상 다음 루틴을 준수하여 백그라운드 데몬 서버를 재기동하고 정상 기동 여부를 검증한다:

1. **기존 서버 확인 및 정지**: 포트 8000의 수신 프로세스를 확인(`Get-NetTCPConnection -LocalPort 8000 -State Listen`)하고, 이전 uvicorn 프로세스가 있으면 `Stop-Process`로 정지한다.
2. **백그라운드 데몬 서버 기동**: 반드시 `python server_daemon.py` 로 기동한다 (프로젝트 루트, `.venv` 환경).
   - ⚠️ `Start-Process -RedirectStandardOutput/-RedirectStandardError`(또는 `run_command` 데몬 방식)로 uvicorn을 직접 띄우면 **자식 프로세스가 셸의 출력 핸들을 붙들어 셸/에이전트 실행 도구가 종료를 기다리며 멈춘다.** 금지.
   - `server_daemon.py`는 uvicorn을 `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`으로 완전 분리 실행하고 즉시 종료하므로 셸이 멈추지 않는다.
3. **기동 로그 검증**: `logs/uvicorn.log`(서버 데몬 로그)를 확인하여 `Uvicorn running on http://127.0.0.1:8000` 문구가 정상 출력되었는지 및 런타임/구문 에러가 없는지 반드시 검증한다. `logs/`는 gitignore 대상이다.

## Architecture
- `main.py` = all routes (user + admin APIs). `database.py` = SQLite helpers, raw SQL. `auth.py` = JWT (python-jose HS256, roles `admin`/`manager`/`teacher`); `get_current_admin` gates admin APIs (테이블 CRUD, raw SQL runner, CSV export), `get_current_staff`(admin/manager) gates 도메인 등록·수정·삭제. `config.py` = settings from `.env`.
- Backing store is SQLite `data.db` (gitignored). Oracle ADB (`.env`) is the upstream source.
- Domain tables `Books`, `Students`, `StudyLogs` are NOT created by app code — they must pre-exist in `data.db` (created by `oracle_sync.py` or manually). If `data.db` is deleted, re-run `python oracle_sync.py`.
- 시작 시점 동작(`init_system_tables()`): (a) `_app_users` 인증 테이블 생성 + **admin 계정만 시드**(manager/teacher 기본 계정은 시드하지 않음 — 배포 시 admin만 존재, staff는 admin이 계정 관리 UI에서 발급), (b) 수업용 `Classes`/`ClassStudents` 테이블 생성(기존 DB면 `ClassStudents.IsSpecial` 컬럼을 ALTER로 보완), (c) `StudyLogs`에 앱 전용 컬럼(`LessonContent`, `Description`, `IsSpecial`)이 없으면 `ALTER TABLE ... ADD COLUMN`으로 보완, (d) 감사 추적 테이블 `_app_audit_logs` + 인덱스 3개 생성, (e) `Books`/`Students`/`StudyLogs`/`Classes`에 감사 인라인 컬럼(`CreatedBy`/`UpdatedBy`/`UpdatedAt`, TEXT DEFAULT '')이 없으면 ALTER로 보완.
- 수업 기능: `Classes`(Id/ClassName/TeacherUsername/DayOfWeek/StartTime)와 `ClassStudents`(ClassId↔StudentId, UNIQUE, `IsSpecial`=특강 여부 기본 0)로 구성. 수업-학생 관계는 `set_class_students()`로 전체 교체 방식이며, 수업 등록/수정 시 학생별로 이 수업이 특강인지(`StudentIsSpecial` 맵, `POST/PUT /api/user/classes`에 `StudentIds`와 함께 전송) 저장한다. `get_class_students()`는 학생마다 `IsSpecial`을 포함해 반환하므로, 일괄 학습 이력 등록 폼의 특강 체크박스가 이 값으로 미리 체크된다. `StudyLogs`에는 시간 컬럼이 없다(시간 미저장).
- `StudyLogs` 스키마(실사용): `Id`, `StudentId`, `BookId`, `StudiedDay`, `LessonContent`(수업 내용), `Description`(수업 내용 메모), `IsSpecial`(특강 여부, INTEGER 0/1, 기본 0=FALSE). 개별 등록 `POST /api/user/studylogs`는 `IsSpecial`(bool, 기본 false)/`LessonContent`/`Description`을 수용. 일괄 등록 `POST /api/user/classes/{id}/studylogs`는 **단일 `StudiedDay` + `LessonContent` + `Description` + `logs:[{StudentId, include, is_special}]`** 구조(학생별 날짜 없음, 결석은 include=false, 특강은 is_special=true). UI상 개별 등록 입력 순서는 학습 일자 → 특강 여부 → 수업 내용 → 수업 내용 메모, 일괄 등록은 수업 내용 → 수업 내용 메모 → 학생별 참석/특강 체크박스.

## 프론트엔드 스타일 가이드 (Frontend Style Guide)
- **단일 SPA 구조**: 프론트엔드는 `templates/index.html`(마크업 + 모든 JS)과 `static/css/styles.css`(모든 스타일) 두 파일이 전부다. 번들러·트랜스파일러 등 빌드 도구가 없으므로 npm 패키지나 프레임워크를 도입하지 말고 vanilla JS/CSS로 유지한다.
- **표준 검색 뷰 구조**: 검색형 뷰는 `<section class="workspace-view">` 안에 `<div class="book-search-layout">` 래퍼를 둔다. 이 래퍼(`display:flex`, `flex-direction:column`, `gap:1rem`, `flex:1`, `overflow:hidden` — `static/css/styles.css:969-975`)가 뷰 내 카드 간 수직 간격의 표준이다. 래퍼 안 순서는 `search-filter-card`(필터 패널, `padding:1.25rem`, `styles.css:977-982`) → `results-bar` → 결과 영역(카드 그리드 또는 테이블) → `search-pagination-bar`. 이 래퍼를 빼먹으면 카드들이 서로 붙어버린다.
- **카드 변형 용도 구분**: `search-filter-card`는 필터 패널(padding 1.25rem), `form-card`는 등록 폼(padding 1.5rem, `overflow-y:auto`), `table-card`는 테이블 컨테이너(flex-fill, 내부 padding 없음, `styles.css:1399-1409`)에 쓴다. 테이블을 담으려고 `form-card`에 `style="padding:0"`을 얹는 방식은 금지 — 반드시 `.table-card`를 사용한다.
- **뷰 레이아웃·간격 인라인 스타일 금지**: 간격(`margin`/`padding`/`gap`), 정렬(`justify-content`/`align-items`), 그리드(`grid-template-columns`), 높이(`max-height`) 등 레이아웃 속성을 `style="..."`로 박아 넣지 않는다. 공용 클래스로 빼거나 `#view-xxx` 뷰 스코프 CSS로 승격한다. 단, 모달·삭제 확인·픽커처럼 1회성 컴포넌트의 인라인 스타일은 예외로 허용한다.
- **뷰별 예외는 `#view-xxx` 스코프 CSS로**: 공용 클래스 값을 특정 뷰에서만 다르게 써야 하면 `#view-xxx .selector` 형태로 오버라이드한다. 선례는 `#view-monthly-report`(`styles.css:2214-2227`, `overflow-y:auto` + `.card` padding + `.page-title-box` margin)와 `#view-class-studylog-reg`(`styles.css:2177-2185`, `overflow-y:auto` 오버라이드).
- **신규 뷰 작성 템플릿**: 검색형 뷰를 새로 만들 때는 아래 골격을 그대로 복사해 쓴다.

```html
<section id="view-xxx" class="workspace-view">
  <div class="book-search-layout">
    <div class="card search-filter-card">
      <!-- 필터 폼 -->
    </div>
    <div class="results-bar">...</div>
    <!-- 결과 영역 (book-cards-grid 또는 table-card) -->
    <div class="search-pagination-bar">...</div>
  </div>
</section>
```

## 권한 체계 (Roles)
JWT `role` 클레임 / `_app_users.role` 기준 4단계:

| 역할 | role 값 | 권한 |
|---|---|---|
| 사이트 관리자 | `admin` | 전체 권한 + 시스템 데이터 Studio (데이터 그리드, SQL 콘솔 & CSV, 테이블 CRUD) |
| 부관리자 | `subadmin` | 사이트 관리자와 동일한 기능 권한. 계정 관리에서 발급·변경·삭제할 수 있고 담당·실제 진행 선생님으로 지정 가능 |
| 관리 선생님 | `manager` | 도서/학생/학습기록 등록·수정·삭제 + 전체 조회 (Studio 제외) |
| 선생님 | `teacher` | 각 섹션 검색 & 상세 조회 + 본인 수업 조회·등록·수정·삭제·일괄 등록, 본인 수업 사이 학생 이동 |

- 백엔드 가드: `get_current_admin`(admin+subadmin) → `/api/tables/*`, `/api/admin/sql/*`, 계정 관리. `get_current_staff`(admin+subadmin+manager) → `/api/user/*`의 등록·수정·삭제(POST/PUT/DELETE). 조회 GET은 모든 로그인 사용자 허용.
- 도메인 수정/삭제는 전용 엔드포인트 `PUT/DELETE /api/user/books/{id}`, `PUT/DELETE /api/user/students/{id}`, `DELETE /api/user/studylogs/{id}`를 사용 (manager 이상 권한). `/api/tables/*`의 행 CRUD는 admin/subadmin 전용.
- 수업: `GET /api/user/classes*` 조회는 teacher에게 `TeacherUsername = 본인 username`으로만 필터링(타인 수업 403). 수업 CRUD(`POST/PUT/DELETE /api/user/classes*`)는 staff 전체 + 본인 수업 teacher만 허용하며, teacher가 보낸 `TeacherUsername`은 서버가 본인으로 고정하고 남의 수업 수정·삭제는 403으로 거부한다. 종강 여부(`/ended`)는 계속 staff 전용. `POST /api/user/classes/{id}/studylogs`(일괄 등록)는 staff + 본인 수업 teacher 허용.
- 프론트 가드: `.admin-only`(Studio·계정 관리 메뉴)는 admin+subadmin만, `.staff-only`(등록 메뉴, `studylog-reg` 포함)는 admin+subadmin+manager만 표시. `class-reg`(새 수업 등록)는 공통 업무 그룹의 공통 메뉴라 teacher도 들어가며, 폼에서 담당 선생님이 본인으로 고정된다. `switchView()`는 권한 없는 뷰를 `studylog-search`로 리다이렉트. 상세 모달의 수정/삭제 버튼도 `isStaff()` 기준.
- `새 학습 기록 등록`(개별 등록, `POST /api/user/studylogs`)은 staff 전용이다. 메뉴는 운영 관리 → 등록·승인에 두고 `STAFF_ONLY_VIEWS`에도 등록한다. 일반 선생님은 `학습 이력 일괄 등록`으로 본인 수업 기록을 남기고, 빠진 기록은 관리 선생님에게 요청한다.
- `init_system_tables()`가 구버전 스키마(`role IN ('admin','user')`)를 감지하면 데이터 보존 재생성 후 기존 `user` 계정을 `teacher`로 전환한다. (구버전 마이그레이션 전용 — 신규 배포에서는 manager/teacher가 시드되지 않으므로 발생하지 않는다.)

## 감사 추적 (Audit Trail)
- **테이블**: `_app_audit_logs` (id / table_name / record_id / action[INSERT|UPDATE|DELETE] / old_data JSON / new_data JSON / changed_fields JSON / username / user_role / ip_address / created_at). `_app_` 접두사라 `oracle_sync.py` DROP 대상과 Studio 목록에서 제외되며, 도메인 테이블이 재생성되어도 이력은 보존된다. 인덱스: `idx_audit_table_record`, `idx_audit_username`, `idx_audit_created_at`.
- **인라인 컬럼**: `Books`/`Students`/`StudyLogs`/`Classes`에 `CreatedBy`(등록자), `UpdatedBy`(최종 수정자), `UpdatedAt`(최종 수정 시각, TEXT DEFAULT '') 존재. `oracle_sync.py` 실행 시 인라인 데이터는 리셋되지만 `init_system_tables()`가 스키마를 다시 보완하고, `_app_audit_logs` 이력은 보존된다.
- **기록 방식**: `database.write_audit_log()`/`get_record_snapshot()`/`get_audit_logs()` 사용. main.py의 도메인 변경 엔드포인트(`/api/user/books|students|studylogs|classes*`, `/api/admin/users*`)에서 INSERT/UPDATE/DELETE마다 호출되며, UPDATE는 old/new 스냅샷을 비교해 `changed_fields`를 자동 추출한다. 일괄 등록(`POST /api/user/classes/{id}/studylogs`)은 학생별로 개별 기록. `_app_users` 감사 시 `password_hash`는 제외(`_strip_user_password`). **Studio(`/api/tables/*`, `/api/admin/sql/*`) 직접 조작은 추적하지 않는다.**
- **조회 API (admin 전용)**: `GET /api/admin/audit-logs?username=&date_from=&date_to=&table_name=&action=&record_id=&page=&limit=` — 계정·기간 조합 필터 지원, `GET /api/admin/audit-logs/users`는 필터용 계정 목록. UI: 좌측 "변경 이력 조회"(admin-only) 메뉴 → 필터 패널(계정/시작일/종료일/테이블/액션 체크박스) + 목록 + 상세 모달(변경 전/후 diff, 변경 필드 하이라이트). 필터는 URL 쿼리 파라미터에 반영되어 공유·새로고침 시 유지된다.

## Gotchas
- `oracle_sync.py` DROPS every user table and rebuilds from Oracle; it falls back to demo tables (EMPLOYEES/PRODUCTS/SYSTEM_LOGS) when Oracle is unreachable. Never run it against data you want to keep.
- ⚠️ `oracle_sync.py`는 `Classes`/`ClassStudents`도 DROP한다. 실행 후 서버를 재시작하면 스키마는 다시 생성되지만 수업 데이터는 소실된다(수업 데이터는 로컬 전용).
- Dual-key matching: Oracle tables have an `Id` PK plus SQLite `rowid`. Queries frequently join/filter with `OR x = rowid OR x = Id` (e.g. StudyLogs→Books/Students). Keep both in sync or rows go unmatched.
- Passwords use SHA-256 (`database.hash_password`), NOT bcrypt/passlib despite those being pinned in `requirements.txt` (`bcrypt==4.0.1`).
- Table/column names are double-quoted and case-sensitive in SQL (e.g. `"Books"`, `"Id"`).
- CSV export prepends a UTF-8 BOM for Excel compatibility.
- Frontend loads FontAwesome/Chart.js/Google Fonts from CDNs — requires internet to render fully.
- Secrets live in `.env` (gitignored): Oracle creds + wallet password, JWT `SECRET_KEY`, admin 로그인 (fallback `admin`/`admin123` in `config.py`). 배포 시에는 admin 계정만 시드되며, manager/teacher는 admin이 계정 관리 UI에서 발급한다. `wallet/` holds the real Oracle wallet — never commit. Note: `google/bg2026-drive-a95ead8d7698.json` (GCP service account key for Drive search) is already committed; don't add further credentials.
- Commit messages follow conventional commits in Korean (e.g. `feat:`, `style & refactor:`).

## 도서 PDF 상태
- 실제 컬럼은 `Books.IsPdfExist`(INTEGER)이며 `0=미보유`, `1=PDF 보유(저작권 있음)`, `2=PDF 보유(저작권 없음)`이다. 기존 보유 값 1은 그대로 유지한다. 불리언 변환으로 상태 2를 잃지 않도록 주의한다.
- 도서 검색의 `pdf_status=0|1|2`는 정확한 상태를 조회하고, 기존 `has_pdf=1`은 상태 1과 2 모두를 조회한다.
- 자료 요청의 `PdfStatus=1|2`는 `BookData.IsPdfExist`에 보관하여 승인 시 반영한다. 과거 요청에 값이 없으면 1로 처리한다.

## 조회 목록의 전체 정렬
- 서버 페이지네이션을 쓰는 조회 화면은 머리글을 누르면 현재 페이지 행만 재배열하지 않고, 검색 조건에 맞는 전체 결과를 정렬해 1페이지부터 다시 조회한다. 첫 클릭은 오름차순, 같은 열을 다시 누르면 방향이 바뀐다.
- `static/js/app.js`의 `SERVER_SORT_COLUMNS`(tbody id → 열 인덱스 → API 정렬 키)와 `applyServerSort()`가 표를 서버 정렬로 연결한다. 새 조회 표를 추가할 때는 이 두 곳과 서버 화이트리스트를 함께 등록한다.
- 적용 대상: 도서 검색(모든 정보 열), 학습 기록 검색, 학생 검색, 수업 목록, 활동 이력, 변경 이력, 수업료 납입 관리, 데이터 그리드 Studio(스키마 열 이름을 그대로 전달하고 서버가 스키마로 재검증). 페이지네이션이 없는 표는 지금처럼 화면에서 전체 행을 정렬한다.
- 서버는 `sort_by`/`sort_direction`을 받고, 엔드포인트별 화이트리스트(dict 또는 정규식)로만 열 이름을 SQL 식으로 변환한다. `sort_by`가 없으면 기존 기본 순서를 유지하며, 알 수 없는 값은 422(정규식) 또는 400(납입 관리·Studio)으로 거부한다.
- 빠른 수정 배지·학생 상세 링크처럼 셀 값 자체를 보여 주는 버튼은 정렬 가능 열을 막지 않는다(`isSortableTableHeader`가 `.list-quick-choice`만 예외 처리). `관리`/`작업`/`처리` 열은 계속 정렬하지 않는다.
- 수업 요일은 월~일 순서로, 납입 관리의 진행 상태는 화면에 보이는 단계(안내 전 → 결제 대기 → 확인·등록 대기 → 완료) 순서로 정렬한다. 납입 관리에서 값이 없는 행은 방향과 관계없이 뒤로 보낸다. 텍스트 정렬은 SQLite 문자열 순서(빈 값·숫자·영문이 한글보다 앞)를 따른다.
- 검증: `tests/test_server_side_sort.py`, `tests/test_book_search_sort.py`, `tests/test_tuition_collection.py`, `node --test tests/test_server_sort_ui.js`.

## 일반 선생님 학습 기록 정정 권한
- `studylog_permissions.py`가 상세 조회와 수정·삭제 API의 공통 권한을 판별한다. 실제 진행 선생님(`ActualTeacherUsername`)을 우선하고, 비어 있으면 연결 수업의 `TeacherUsername`을 사용한다. 학생 소속이나 등록자만으로 변경 권한을 부여하지 않는다. 귀속 미확인 기록은 관리 선생님에게 요청한다.
- 일반 선생님도 본인 기록의 `BookId`, `StudiedDay`, `IsSpecial`, `LessonContent`, `Description`을 수정하고 개별 기록을 삭제할 수 있다. 학생·수업·진행 선생님·정산 필드 변경은 허용하지 않는다.
- 일반 선생님은 기존/변경 대상 월 정산이 마감되었거나 `TeacherPayrollLines`에 포함된 기록을 수정·삭제할 수 없다. 변경과 감사 로그는 하나의 트랜잭션으로 처리하며, 감사 실패 시 변경도 롤백한다. 관리자·부관리자·관리 선생님의 기존 권한은 유지한다.
- 상세 API의 `CanEdit`, `CanDelete`, `MutationBlockedReason`을 UI에서 사용하며 서버는 저장 시 권한을 다시 검증한다. 학생이 반을 옮겨도 본인이 진행한 기록은 검색할 수 있다.
- 프런트엔드 JS는 현재 `static/js/app.js`로 분리되어 있다. 회귀 검증: `.venv\Scripts\python.exe -m unittest discover -s tests -p test_*.py` (도구 환경의 `PYTHONHOME`이 충돌하면 해당 환경변수를 제거 후 실행).

## 학습 기록 선택 삭제
- 검색 응답에 행별 `CanDelete`/`MutationBlockedReason`을 포함한다. 현재 페이지의 삭제 가능한 기록만 선택할 수 있으며, 검색·정렬·페이지 이동·목록 재로딩 시 선택을 초기화한다.
- `POST /api/user/studylogs/bulk-delete`는 `{log_ids: [row_id, ...], confirmation: "선택한 기록 삭제"}`를 받는다. 원본 `Id`가 아닌 검색 결과 `row_id`를 사용한다. 1~50개의 서로 다른 양의 정수만 허용하며 서버도 확인 문자열을 정확히 검증한다.
- 삭제 확인 모달은 대상 학생·도서·날짜·ID와 개수를 표시한다. 확인 문자열을 직접 입력하기 전에는 최종 삭제 버튼을 활성화하지 않는다.
- 서버에서 모든 대상의 존재와 기존 변경 권한을 다시 검증한다. 하나라도 실패하면 전체 삭제를 취소한다. 모든 삭제 및 개별 감사 이력을 한 트랜잭션으로 처리하므로 부분 삭제가 발생하지 않는다. 일반 선생님의 본인 기록·정산 마감 제한과 staff의 기존 권한은 동일하게 유지한다.


## 학생 결석과 월말 보고
- 수업 일괄 등록에서 `include=false`인 학생은 `StudentAbsences`에 날짜·수업·학생·결석 사유(`AbsenceReason`)를 저장한다. 참석 학습 이력(`StudyLogs`)과 분리하여 수강 차시·급여 정산에 영향을 주지 않는다. 전원 결석이면 도서를 선택하지 않아도 된다.
- 같은 학생·수업·날짜의 결석은 재등록 시 사유를 갱신한다. 같은 수업의 참석 기록이 있으면 결석 등록을 거부하며, 결석 이후 참석 기록을 등록하면 해당 결석을 해제한다.
- 월말 보고 학습기록 API는 기존 `logs`와 별도로 `absences`를 반환한다. 프런트는 `IsAbsence=true`로 합쳐 선택·저장·불러오기를 지원한다. 문자는 날짜순으로 `9/18(금) 수업 전 사정으로 수업 불참`처럼 표시하며 강의 번호를 소진하지 않는다. 과거 결석은 저장된 데이터가 없으므로 자동 복원되지 않는다.


## CSV 가져온 기록 수업 연결
- 유틸리티의 `CSV 가져온 기록 수업 연결`에서 가져오기 실행 이력을 선택하고 행별 수업을 확인·선택한다. 기본 체크는 해제되어 있으며, 현재 학생 소속 중 일반·특강 여부와 기존 진행 선생님이 맞는 수업이 유일할 때만 추천한다. 현재 소속은 과거 수업을 보장하지 않으므로 다른 과거 수업을 명시적으로 선택할 수 있다.
- `csv_class_links.py`의 미리보기 `GET /api/user/utilities/studylog-csv/runs/{run_id}/class-links`와 적용 `POST /api/user/utilities/studylog-csv/class-links/apply`는 staff 전용이다. 가져오기 성공 기록만 대상으로 하며, 계정에 귀속된 30분 유효 서명 토큰으로 기록·수업 정보 변경 여부를 재검증한다.
- 기존 수업·정산 카테고리 연결, 정산 마감, 기존 진행 선생님 불일치, 대상 휴강·결석을 보호한다. 연결 시 날짜·도서·내용·특강 여부는 유지하고 수업 및 담당 진행 선생님을 지정한다. 기록 변경과 감사 로그는 하나의 트랜잭션으로 처리하며 하나라도 실패하면 전부 취소한다.
- 실행 이력의 `all_runs=true` 조회는 오래된 가져오기도 선택하도록 지원한다. 일반 조회는 최근 20건을 유지한다. 회귀 검증은 `tests/test_csv_class_links.py`, `tests/test_csv_class_links_ui.js`에 있다.


## 학습 기록 선택 학생 이동
- 학습 기록 검색의 현재 페이지 선택 후 `학생 이동`으로 받을 학생을 지정한다. 관리자·부관리자·관리 선생님만 가능하며 일반 선생님의 학생 변경 권한은 확대하지 않는다.
- `POST /api/user/studylogs/bulk-transfer`는 `{log_ids: [row_id, ...], target_student_id: 학생 식별자, confirmation: "선택한 기록 이동"}`를 받는다. 1~50개의 서로 다른 양의 정수 기록 row_id만 허용한다.
- 복제·삭제하지 않고 `StudentId`와 수정 감사 메타데이터만 변경한다. 원본 기록 번호·도서·날짜·내용·수업·진행 선생님·특강·당시 학년 스냅샷은 보존한다. 현재 반 소속을 제한하거나 자동 변경하지 않는다. 수업 종료 학생도 대상으로 검색할 수 있다.
- 학생·도서의 rowid/Id 식별자 충돌, 같은 학생으로 이동, 기존/선택 내부의 학생·도서·날짜 중복, 정산 행·월 마감, 대상 학생 결석·수업 휴강을 검사한다. 전체 검사·변경·UPDATE 감사 이력은 하나의 트랜잭션이며 한 건이라도 실패하면 모두 취소한다.
- 기존 저장 월말 보고 문구는 자동 변경하지 않는다. 화면에 재확인 안내를 표시한다. 회귀 테스트: `tests/test_studylog_bulk_transfer.py`, `tests/test_studylog_bulk_transfer_ui.js`.


## 수업 학생 배지의 학습 기록 입력 현황
- 수업 목록과 상세의 학생 배지는 하나의 원형 표시등을 좌우로 나눈다. 왼쪽은 `ActualTeacherUsername`, 오른쪽은 `LessonContent` 입력 비율이며, 해당 학생의 전체 기간·전체 수업 및 수업 미연결 `StudyLogs`가 분모다. 담당 선생님 추정값이나 `Description`은 포함하지 않고 공백만 있는 값도 제외한다.
- 표시등은 기록 없음=회색, 0%=빨강, 0% 초과~50% 미만=주황, 50% 이상~100% 미만=노랑, 100%=초록이다. 마우스 올림·키보드 초점으로 각 항목의 입력 건수/전체 건수·비율을 안내하며 기존 클릭 동작을 유지한다.
- `database._attach_student_record_coverage()`가 학생별 `RecordCoverage`(`total`, `teacher_filled`, `content_filled`)를 일괄 집계한다. 수업 목록과 `get_class_students(..., include_record_coverage=True)`를 사용하는 상세 API에서 제공하며, 나머지 학생 조회에는 기본적으로 추가하지 않는다.
- 학생 검색 & 상세 조회의 검색 목록에서도 `학생 이름` 바로 옆에 동일한 표시등을 제공한다. `/api/user/students/search`는 기존 필터·페이지·선생님 조회 범위를 유지한 채 현재 페이지 학생의 `RecordCoverage`를 추가한다. `studentRecordCoverageDisplay()`를 수업 화면과 공유하고 이름 클릭은 기존 학생 상세 열기를 유지한다. 다른 페이지의 학생 배지나 학생 상세 모달까지 확대하지 않는다.
- 학생 검색의 실제 진행 선생님/수업 내용 상태 필터는 각각 `teacher_record_state`/`content_record_state`(`empty`, `none`, `low`, `partial`, `complete`)를 전송하며, 두 조건은 AND로 결합한다. 필터는 전체 건수·페이지 계산 전에 적용한다. `student_record_coverage_filter()`와 표시등 집계는 동일한 입력 건수 SQL·공백 기준을 공유한다. 상태 변경 시 첫 페이지로 이동하고 초기화 시 두 상태를 함께 해제하며, 늦은 이전 검색 응답은 무시한다.
- 회귀 검증: `tests/test_student_record_coverage.py`, `tests/test_student_record_coverage_ui.js`, `tests/test_student_record_filters_ui.js`.


## 수업료 결제 이력 잔여 차시 경고
- 결제 이력 조회는 `GET /api/user/tuition-payments?include_progress=true`로 학생별 현재 결제의 `TuitionProgress`와 행별 `ProgressState`(`current`/`previous`/`upcoming`/`unknown`)를 받는다. 기본 조회는 집계를 생략한다.
- 현재 결제는 오늘 이하의 최신 시작일, 동일 시작일이면 최신 rowid 기준이다. 이름·반 필터로 현재 결제가 제외되어도 과거 건을 현재로 간주하지 않는다. 기존 `_get_tuition_progress()` 계산을 재사용하며 결제+서비스 합계에서 일반 수업을 차감한다. 특강·휴일·휴강 제외와 같은 날짜·내용의 복수 도서 중복 제거 기준은 유지한다.
- `결제/서비스` 셀에서 1~4회는 주황색 `결제 확인 필요`, 0회 이하는 빨간색 `차시 소진`과 초과 사용 횟수를 표시한다. 5회 이상은 일반 표시, 과거·미래 결제는 `이전 결제`·`시작 예정`으로 구분한다. 조회마다 학생별 한 번만 집계하며 늦은 이전 검색 응답은 무시한다.
- 결제 차시를 모두 쓴 뒤에 진행한 수업은 **새 주기**로 보고 1차시부터 다시 센다. `_get_tuition_progress()`가 `overage_lessons`(새 주기에서 이미 진행한 차시)와 `next_cycle_lesson`(다음 수업의 새 주기 번호)을 함께 반환하고, 결제 이력 조회·월말보고 결제 패널·학생 상세·수업 일괄 등록의 차시 표시가 이 값을 쓴다. 예) 2회 결제 후 3번째 수업 진행 → `차시 소진 · 새 주기 1차시`, 다음 수업은 `새 주기 2차시`. `remaining_lessons` 음수값과 `progress_state` 필터·정렬 기준은 기존과 같다.
- 회귀 검증: `tests/test_tuition_payment_progress.py`(`test_overage_lessons_restart_count_from_one`), `tests/test_tuition_payment_progress_ui.js`.
- 회귀 검증: `tests/test_tuition_payment_progress.py`, `tests/test_tuition_payment_progress_ui.js`.
- 차시 상태 필터는 `progress_state=normal|low|exhausted|previous|upcoming|unknown`을 전달한다. 각각 현재 결제 5회 이상·1~4회·0회 이하·이전 결제·시작 예정·확인 불가에 해당하며 빈 값은 전체다. 이름·반·학생 조건과 AND로 결합하고 현재 결제 판정 후 필터링한다. 상태를 지정하면 `include_progress=false`여도 집계하며 잘못된 상태는 400으로 거부한다. 화면에서는 선택 즉시 재조회하고 전체 상태 선택 시 이 필터만 해제한다.
- 결제 이력 조회의 `수업 종료 학생 포함` 체크박스는 기본 해제다. API `include_ended=false`(기본)는 `COALESCE(Students.IsClassEnded, 0)=0` 조건으로 종료 학생의 모든 결제를 차시 집계 전에 제외한다. `true`는 진행·종료 학생을 함께 조회한다. 이름·반·차시 상태와 AND로 적용하고 체크 변경 시 즉시 재조회한다. 별도 결제 관리 화면은 `include_ended=true`로 기존 전체 이력을 유지한다.
- 결제 조회 필터 UI는 `tuition-filter-fields`의 학생명·반·차시 상태·검색 버튼과 `tuition-filter-footer`의 종료 학생 포함·접이식 계산 안내로 구성한다. 넓은 화면에서는 4열, 1100px 이하에서는 2열, 600px 이하에서는 1열이며 스타일은 `#view-tuition-payment-search`로 제한한다. 공용 `filter-options-grid`의 상단 테두리·패딩을 이 화면에 재도입하지 않는다.


## 월급 정산 수업 구분
- 팀별 학생 표의 `수업 구분` 열은 정산 기록의 `IsSpecial`에 따라 `일반`·`특강`·`일반·특강` 배지를 표시한다. 혼합 학생도 한 행으로 유지하며 차시·금액 계산은 변경하지 않는다.
- 기록이 없는 소속 학생만 `team_students.IsSpecial`(현재 `ClassStudents` 설정)을 사용하며 `현재 반 기준`을 표시한다. 마감 조회의 `IsSpecial`은 확정된 `TeacherPayrollLines.Reason`에서 복원해 이후 기록 변경과 분리한다.
- 회귀 검증: `tests/test_payroll_lesson_type.py`, `tests/test_payroll_lesson_type_ui.js`.


## 학생 표시등에서 학습 기록 보완
- 수업 목록·상세와 학생 검색의 원형 표시등은 학생 이름과 독립된 버튼이다. 이름의 기존 상세 조회 동작은 유지하고, 표시등은 입력 건수와 항목별 `미입력 N건 보완하기` 대화상자를 연다. 수업 상세의 이름은 안내용 배지를 유지한다.
- `학습 기록 보완`은 독립 화면(`studylog-completion`)이며 유틸리티 탭에서도 진입한다. 일반 선생님에게 기존 staff 전용 유틸리티를 개방하지 않는다. 학생·항목·페이지는 URL에 유지하며 기본 범위는 표시등과 동일한 전체 기간·전체 수업이다.
- `studylog_completion.py`의 GET `/api/user/studylog-completion`은 정확한 학생 rowid와 `field=teacher|content`로 미입력 기록·전체 입력 현황·행별 수정 권한을 반환한다. POST `/api/user/studylog-completion/{row_id}`는 `{field, value, token}`만 수용한다. 30분 유효 사용자·기록·항목·수업 스냅샷 토큰으로 동시 변경을 차단한다.
- 빈 항목만 한 행씩 확인 후 보완하며 날짜·도서·수업·정산 연결은 변경하지 않는다. 일반 선생님은 기존 조회 범위에서 본인 기록의 수업 내용만 보완한다. 이 화면은 staff도 정산 행 및 기존/대상 선생님·수업 담당자의 월 마감을 보수적으로 보호한다. 변경과 감사 로그는 같은 트랜잭션이다.
- 미저장 입력의 화면·항목·페이지 이동/브라우저 종료를 보호하고, 행 저장 시 다른 행의 입력을 유지한다. 돌아가기 버튼은 원래 검색 조건·페이지·스크롤과 수업 상세를 복원하고 표시등을 재조회한다.
- 회귀 검증: `tests/test_studylog_completion.py`, `tests/test_studylog_completion_ui.js`, `tests/test_student_record_coverage_ui.js`.


## 미입력 진행 선생님 선택 일괄 지정
- 학습 기록 보완의 `실제 진행 선생님 미입력` 모드에서 staff는 현재 페이지의 보완 가능한 행을 체크하거나 전체 선택할 수 있다. 상단 선생님 선택 후 확인창에서 학생·대상 날짜·도서·기록 번호·개수를 확인하고 일괄 저장한다. 일반 선생님 및 수업 내용 모드에는 선택 도구를 표시하지 않는다.
- `POST /api/user/studylog-completion/bulk-teacher`는 `{teacher_username, records:[{row_id, token}]}`을 받는다. 1~50개의 서로 다른 양의 정수 rowid만 허용하며 기존 빈칸·토큰·권한·학생 식별·정산 제한을 재검증한다. 모든 변경과 개별 UPDATE 감사는 한 트랜잭션으로 처리한다.
- 학생·항목·페이지 변경 또는 재조회 시 선택을 해제한다. 저장 성공 시 선택한 행의 초안만 지우고 나머지 입력은 유지한다. 실패 시 선택을 해제하고 새로고침 전까지 일괄 재시도를 막는다. 개별 지정·저장 기능은 유지한다.


## 작은 화면의 검색 필터·목록 높이
- `compact-search-view`는 도서·학생·학습 기록·수업·활동 이력·변경 이력·결제 이력·월급 정산의 조회 화면에만 적용한다. 카드 패딩·필터 간격·제목 여백을 줄이되 등록 폼과 설정 화면의 공용 스타일은 유지한다.
- 조회 뷰는 바깥 세로 스크롤을 허용하고 결과 표에 최소 높이를 두어 낮은 모니터에서도 목록이 0 높이로 축소되지 않게 한다. 수업 검색 초기화는 검색창과 같은 행에 둔다.
- 학습 기록 보완은 학생이 선택되어 있으면 `학생 찾기·변경`을 접고, 미선택이면 펼친다. 설명은 `입력·일괄 지정 안내` 안에 기본 접힘으로 제공한다. 목록 최소 높이는 260px이며 필터·안내 확장 시에도 화면 스크롤로 접근한다.
- 회귀 검증: `tests/test_compact_search_layout_ui.js`, `tests/test_studylog_completion_ui.js`. 작은 PC 검증 기준은 1024×600 및 1280×600이다.
- 월급 정산의 표 카드(상담 정산·추가 청구·자료 제작비·정산 제외 내역·팀 카드)는 검색 화면 공용 최소 높이(230px)를 쓰지 않고 `#view-teacher-payroll`의 `--payroll-card-min-height`(기본 25rem=400px)를 쓴다. 머리말이 긴 상담 정산 카드도 표 본문이 4~5행 보이게 하기 위한 값이며, 카드별 높이를 조정할 때는 이 변수만 바꾼다.


## 선생님 선택 목록 숨김
- `선생님 계정 관리`에서 관리자·부관리자가 계정별 `선택 목록에서 숨김`을 설정·해제한다. `_app_users.hidden_from_teacher_options`는 기본 0이며 기존 계정에도 시작 시 추가한다. 계정 비활성화가 아니므로 로그인·역할·수업 및 학습 기록의 연결·이름 표시는 유지한다.
- `PUT /api/admin/users/{user_id}/teacher-visibility`는 `{hidden_from_teacher_options: boolean}`을 받고 변경과 비밀번호를 제외한 감사 이력을 한 트랜잭션에 저장한다. 원래 선택 대상이 아닌 사이트 관리자 계정은 변경하지 않는다.
- `/api/user/teachers-options` 및 학습 기록 보완 응답의 선생님 목록에서 숨김 계정을 제외한다. 수업·학습 기록의 기존 선택값과 수업 담당 자동 지정값은 수정 화면에서 보존해 의도치 않은 담당자 변경을 막는다. 활동·감사 조회의 계정 필터는 숨김 대상이 아니다.
- 회귀 검증: `tests/test_teacher_visibility.py`, `tests/test_teacher_visibility_ui.js`.

## 학생별 수업 정산 제외
- 정산 화면의 학생별 날짜 칸은 `정산 제외` 대신 `기록 삭제`를 제공한다. 잘못 기록한 차시를 화면에서 바로 삭제하기 위한 변경이며, 새 제외를 만드는 버튼은 두지 않는다.
- 기존 `TeacherPayrollExclusions` 이력은 `정산 제외 내역` 카드에 남아 한 건씩 다시 포함할 수 있다. 계정별 `모든 수업 정산 제외` 설정과 상담 정산 제외도 그대로 유지한다. 관리자·부관리자·관리 선생님만 제외 내역을 변경할 수 있고 일반 선생님은 본인 제외 내역을 조회한다.
- `TeacherPayrollExclusions`에 정산월·선생님·학습 기록 rowid와 당시 학생·도서·날짜를 저장한다. `StudyLogs`와 월말 보고·수강 차시는 변경하지 않는다. 기록의 학생·도서·날짜·진행 선생님이 바뀌면 이전 제외를 새 정산에 적용하지 않는다.
- `POST /api/user/payroll/exclusions`는 `PayrollMonth`, `TeacherUsername`, `StudentRowId`, `StudiedDay`, `LogIds`, `Excluded`, 선택적 `Reason`을 받는다. 같은 학생·날짜의 1~50건을 재검증하고 변경 및 감사 로그를 한 트랜잭션에 저장한다. 마감된 월 및 확정 정산 행은 제외·복원하지 않는다.
- 정산 조회는 `lines`와 `excluded_lines`를 분리하며 제외 내역은 정산 차시·합계·마감 행에서 빠진다. 마감과 제외 변경은 동일한 쓰기 잠금으로 직렬화한다. 제외한 단가 미설정 기록은 마감을 막지 않는다.
- 회귀 검증: `tests/test_payroll_exclusions.py`, `tests/test_payroll_lesson_type_ui.js`.

## 정산 화면 학습 기록 삭제
- 학생별 날짜 칸의 `기록 삭제`는 그 차시에 포함된 원본 `StudyLogs` 기록을 삭제한다. 확인 창에 학생·수업일·도서·기록 번호를 보여 주고, 삭제 후 정산·월말 보고·수강 차시에서도 빠지며 감사 이력은 보존된다고 안내한다.
- `GET /api/user/payroll`은 차시별 `CanDelete`, `DeleteBlockedReason`, `RecordBooks`(기록별 도서명)를 함께 반환한다. 화면은 이 값으로만 버튼을 표시하며 일반 선생님 화면도 같은 응답을 사용한다.
- `POST /api/user/payroll/records/delete`는 `{PayrollMonth, TeacherUsername, LogIds, Confirmation: "학습 기록 삭제"}`를 받는다. 1~50개의 서로 다른 양의 정수 rowid만 허용하고, 기록 존재·정산월 일치·진행 선생님 일치·삭제 권한을 전체 재검증한다.
- `studylog_permissions.payroll_record_delete_permission()`이 관리자·부관리자·관리 선생님에게는 모든 기록 삭제를, 일반 선생님에게는 기존 `mutation_permission()` 기준(본인 진행 기록, 정산 마감 전)을 적용한다. `TeacherPayrollLines`에 확정된 기록은 역할과 관계없이 삭제하지 않는다. 마감된 달의 제외 기록처럼 확정 정산에 포함되지 않은 기록은 삭제할 수 있다.
- 삭제·감사 기록·남은 `TeacherPayrollExclusions` 정리는 하나의 트랜잭션이다. 하나라도 실패하면 전체 삭제를 취소한다.
- 회귀 검증: `tests/test_payroll_record_delete.py`, `tests/test_payroll_record_delete_ui.js`, `tests/test_payroll_lesson_type_ui.js`.

## 복수 도서의 차시 계산
- 월급 정산과 월말 보고는 학생·날짜·실제 진행 선생님(빈 값이면 수업 담당자)·수업·일반/특강·수업 내용이 모두 같을 때 여러 도서를 1차시로 묶는다. 수업 미연결 기록은 정산 카테고리도 구분한다. 수업 내용의 앞뒤 공백은 제거하고 빈 내용끼리도 묶으며 도서와 메모는 차시 식별 기준에서 제외한다.
- `lesson_sessions.py`의 `lesson_session_key()`를 정산 및 월말 보고 시작 강의 계산에 사용한다. 문자 생성의 Python/JS도 같은 기준을 사용하고 도서명은 모두 표시한다. 수업료 잔여 차시 계산의 기존 기준은 유지한다.
- 정산 화면은 차시당 한 행 및 체크 한 개를 표시하고 `StudyLogIds`로 모든 도서 기록을 보관한다. 기록 삭제 버튼은 차시의 모든 원본 번호를 전달한다. 일부 도서만 제외되어도 포함된 도서가 남으면 해당 차시의 수당은 한 번 지급한다.
- 새 정산 마감은 모든 도서 기록을 `TeacherPayrollLines`에 저장하되 차시당 수당을 한 번만 저장하고 나머지는 0원으로 보관한다. `SessionKey`를 확정 저장하여 이후 기록 변경과 분리한다. 기존 마감의 빈 `SessionKey`는 원본 행 단위로 유지하며 기존 지급액을 소급 변경하지 않는다.
- 회귀 검증: `tests/test_lesson_sessions.py`, `tests/test_monthly_report_absences.js`, `tests/test_payroll_lesson_type_ui.js`.

## 선생님별 모든 수업 정산 제외
- 선생님 계정 관리의 `모든 수업 정산 제외`는 `_app_users.excluded_from_payroll`(기본 0)로 저장한다. 관리자·부관리자만 `PUT /api/admin/users/{user_id}/payroll-exclusion`의 `{excluded_from_payroll: boolean}`으로 변경하며 설정과 비밀번호를 제외한 감사 이력은 같은 쓰기 트랜잭션이다.
- 미마감된 모든 월의 수업에 적용한다. 실제 진행 선생님을 우선하며 빈 값은 수업 담당자를 사용한다. 학습 기록·월말 보고·수강 차시·추가 청구·자료 요청 금액 및 기존 마감 정산은 유지한다.
- 계정 제외 수업도 정산의 제외 목록에서 사유를 조회할 수 있고 개별 복원 대신 계정 관리에서 해제한다. 해제해도 기존 학생별 개별 제외는 유지한다. 제외 설정은 마감과 동일한 쓰기 잠금으로 직렬화하며 제외 수업의 단가 미설정은 마감을 막지 않는다.
- 회귀 검증: `tests/test_teacher_payroll_exclusion.py`, `tests/test_teacher_visibility_ui.js`.


## 수업 당시 종류·단가 보존
- `payroll_basis.py`는 시작 시 `StudyLogs`에 `PayCategoryId/PayCategoryName/PayGradeGroup/PayUnitAmount/PayEffectiveFrom/PayBasisSource/PayCapturedAt`을 보완한다. SQLite 트리거가 개별·일괄·CSV 등록 및 연결 등 모든 쓰기 경로와 동일 트랜잭션에서 기준을 저장한다.
- 신규 기록은 등록 시 수업일에 유효한 단가와 수업 종류를 보존한다. 이후 반 카테고리·이름·단가 설정을 변경해도 보존값은 변경하지 않는다. 단가 미설정은 NULL로 유지하며 해당 기준의 단가가 처음 설정될 때만 확정한다. 명시적인 0원 단가는 유효하다.
- 기존 기록은 도입 당시 현재 계산 기준을 `legacy`로 보존한다. 과거 기준을 복원한 것이 아니며 화면에 `도입 시점 기준 보존`을 표시한다. 이후 재시작은 보존값을 덮어쓰지 않는다. 마감 정산은 기존 `TeacherPayrollLines`의 금액을 계속 사용한다.
- 기록의 반·정산 카테고리를 명시적으로 정정하면 새 기준으로 재산정한다. 날짜·특강 여부·학년 스냅샷 정정은 보존한 수업 종류를 유지한 채 재산정한다. 교사만 바꾸는 경우 단가가 교사별 구조가 아니므로 보존값을 유지하며 학생 이동·도서·내용·메모 변경도 초기화하지 않는다. 기존 변경 권한·마감 보호는 그대로 유지한다.
- 같은 차시에 도서를 나중에 추가하면 기존 차시 기준을 이어받아 복수 도서의 금액 변경을 막는다. 기존 차시 중복 제거·정산 제외 처리는 유지한다. 정산 날짜 칸에는 체크만 표시하고 보존 수업 종류·단가·출처는 칸의 마우스오버 툴팁과 접근성 안내로만 제공한다. 툴팁에는 그 차시 학습 기록의 도서명(복수 도서는 모두)과 수업 내용도 함께 표시하고, 도서·수업 내용이 없으면 해당 줄만 생략한다. 별도 설명 문구를 표 안에 상시 표시하지 않는다.
- 수업 종류 자체가 미설정인 미마감 일반 기록은 반에 카테고리를 처음 지정할 때만 보완하며 `종류 보완 시점 기준 보존`으로 표시한다. 이미 종류가 보존된 단가 미설정 기록은 이후 반 종류 변경을 따라가지 않는다.
- 소속 기간 이력이나 과거 수업 종류의 자동 복원은 이 기능에 포함하지 않는다. 뒤늦게 등록하는 과거 기록은 등록 시 확인 가능한 기준을 저장하므로 과거값 확인이 별도로 필요하다.
- 검증: `tests/test_payroll_basis.py`, `tests/test_payroll_lesson_type_ui.js`.


## 과거 학습 기록의 수업 연결 정정
- 관리자·부관리자·관리 선생님은 학습 기록 상세 수정에서 학생의 현재 반 소속과 관계없이 이전 수업으로 연결을 정정할 수 있다. 학생의 현재 `ClassStudents` 배정은 변경하지 않는다. 일반 선생님의 수업 연결 변경 권한은 확대하지 않는다.
- `PUT /api/user/studylogs/{log_id}`는 연결 변경 시 수업 존재 여부, 확정 정산 행 포함 여부, 기존 진행 선생님의 기존 월 및 변경 대상 선생님의 대상 월 마감을 확인한다. 마감된 연결 변경은 거부한다.
- 수업 선택 목록은 100건 이후 페이지도 조회한다. 연결 변경은 해당 기록의 수업 종류·단가 보존값을 다시 산정하므로 화면 안내에 현재 소속 불변·정산 기준 변경·실제 진행 선생님 확인을 명시한다. 잘못 연결된 과거 기록은 자동 일괄 변경하지 않는다.
- 회귀 검증: `tests/test_studylog_class_correction.py`, `tests/test_class_options_ui.js`.


## 학생 특이사항 전용 수정
- 학생 상세의 `특이사항 수정`은 일반 선생님에게도 제공한다. 기존 전체 학생 수정·삭제는 staff 전용으로 유지한다.
- `PUT /api/user/students/{student_id}/description`은 상세 응답의 정확한 `row_id`와 `{Description, original_description}`만 받는다. 기존 학생 상세 조회와 동일하게 로그인 사용자가 접근하며 다른 필드는 거부한다.
- 원본 특이사항을 비교해 동시 수정은 409로 차단하며 변경 메타데이터와 UPDATE 감사 기록을 같은 트랜잭션에 저장한다. 실패 시 입력을 유지한다.
- 검증: `tests/test_student_description.py`, `tests/test_student_description_ui.js`.


## 상담 기록·상담 건당 월급 정산
- `consultation_payroll.py`의 라우터가 학생별 상담 조회·등록과 상담 수정·삭제를 담당한다. 등록·수정·삭제는 기존 staff 권한을 유지하며 상담일(`ConsultationDate`), 소요 분(`DurationMinutes`, 1~1440), 상담 선생님(`TeacherUsername`), 내용을 받는다. 기존 상담은 날짜·시간·담당자를 추정하지 않고 명시적으로 보완한 뒤 정산한다.
- `상담 단가 설정`은 staff 전용 화면이다. `/api/user/consultation-pay-rates`의 적용 시작일별 공통 건당 단가를 사용하며, 시간 비례 계산은 하지 않는다. 상담에 `PayUnitAmount`/`PayEffectiveFrom`을 보존하고 이미 정해진 단가는 설정 변경으로 소급하지 않는다. 단가 미설정은 NULL, 명시적 0원은 유효하다. 날짜 정정 시 단가를 재산정한다.
- 월급 정산 API는 `consultation_lines`/`excluded_consultations`를 반환하고 포함된 상담 금액을 기존 수업·자료·추가 청구와 합산한다. 상세 창에서 상담 내용을 읽고 staff가 건별 제외·복원한다. 제외해도 상담 원본 내용은 삭제하지 않는다. 제외는 상담 건 자체에 귀속되어 날짜·담당자 정정 후에도 유지하며, 화면에서 안내하고 명시적으로 복원한다. 계정의 `모든 수업 정산 제외`는 기존 수업 전용 의미를 유지해 상담에 자동 적용하지 않는다.
- `POST /api/user/payroll/consultations/{id}/exclusion`은 `{Excluded, Reason, PayrollMonth, TeacherUsername}`을 받고 기존 월·담당자를 재검증한다. 상담 변경·단가 설정·제외와 감사 로그는 각각 동일한 쓰기 트랜잭션으로 처리한다.
- 월급 마감 트랜잭션에서 `TeacherPayrollConsultationLines`에 포함·제외 상담의 내용·학생명·날짜·분·선생님·금액을 확정 보존한다. 포함된 단가 미설정 상담은 마감을 막는다. 마감된 상담의 수정·삭제·제외·복원과 마감 월로의 등록·이동은 차단하며 기존 마감 월에 상담 금액을 소급 추가하지 않는다.
- 검증: `tests/test_consultation_payroll.py`, `tests/test_consultation_ui.js`.


## 수업료 납입 관리
- staff 전용 `tuition-collection` 화면은 학생별 긴급도·이번 납입 건의 안내/독촉/결제창 발송/결제 확인 이력을 관리한다. 실제 메시지 발송·자동 입금 확인은 하지 않는다. 기존 결제 차시 계산은 재사용하며 결제 정보 없음은 미납으로 단정하지 않는다.
- `tuition_collection.py`의 `/api/user/tuition-collection` 라우터와 시작 함수 `init_tuition_collection_tables()`를 사용한다. `TuitionCollectionCases`는 학생별 활성 1건, `TuitionCollectionEvents`는 요청 번호별 유일한 이력을 보관한다. 취소 후 재등록으로 정정하고 취소 사유·처리자·감사를 남긴다.
- 기본 목록은 진행 학생의 관리 대상이며 종료 학생 미완료 건수를 별도 안내한다. 초과·소진·1~4회 순으로 정렬하고 확인 완료 건은 독촉에서 보호한다. 미래 결제 등록 여부를 표시한다. 완료 이력은 보존하되 다음 납입 주기의 독촉 횟수는 새 건에서 시작한다.
- `/students/{id}/cases`로 가짜 안내 없이 건을 시작한다. `/cases/{id}/complete`는 기존 결제 필드 또는 같은 학생의 기존 결제 번호와 version을 받아 결제 생성·완료·감사를 한 트랜잭션에 저장한다. 중복 결제·다른 학생 결제 연결·다른 관리 건에 이미 연결된 결제·동시 변경을 차단한다.
- 프런트는 `static/js/tuition_collection.js`에 분리되며 `app.js`에서 초기화한다. 저장 실패 시 입력을 유지하고 오래된 조회 응답과 중복 클릭을 방지한다. 일정은 현재값을 미리 채워 저장하며 지우면 해제된다.
- 검증: `tests/test_tuition_collection.py`, `tests/test_tuition_collection_routes.py`, `tests/test_tuition_collection_ui.js` 및 기존 `test_tuition_payment_progress` 회귀 테스트.


## 월말보고 선택 학생 결제 이력 요약
- 월말보고 화면에서 학생을 고르면 1번 학생 선택과 `2. 보고 설정` 사이에 `#monthly-report-tuition-summary` 패널이 나타난다. 결제 이력 조회와 같은 항목(`결제 시작일 · 결제일 · 반 · 결제/서비스 차시 + 잔여 배지 · 수업료`)을 최근 결제 순으로 최대 5건 보여 주고, 잔여 차시는 특강을 제외한 일반 수업 수강 기준임을 안내한다.
- 데이터는 `GET /api/user/tuition-payments?student_id=&include_progress=true&include_ended=true`를 재사용하므로 결제 이력 조회와 같은 staff 권한(admin/subadmin/manager)에서만 보이고, 일반 선생님 화면에는 패널이 표시되지 않는다.
- 학생 변경·화면 진입(상세에서 넘어온 학생 포함)마다 `loadMonthlyReportTuitionSummary()`가 다시 조회하며, `monthlyTuitionRequestSeq`로 늦게 도착한 이전 응답을 무시한다. 패널의 새로고침 버튼으로 결제 등록 후 다시 불러온다.
- 잔여 차시 배지 스타일은 `:is(#view-tuition-payment-search, #view-monthly-report)` 선택자로 두 화면이 공유한다.
- 검증: `node --test tests/test_monthly_report_tuition_summary_ui.js`.

## 월말보고 강의 번호의 새 주기 계산
- 결제 차시를 모두 쓴 뒤의 수업은 문자 양식의 강의 번호도 **새 주기 1강부터** 다시 센다. 예) 2회 결제 학생이 4번 수업하면 `<1강> <2강> <1강> <2강>`.
- `updateMonthlyStartLecture()`가 `/api/user/monthly-report/start-lecture`의 `total_lessons`를 `monthlyLectureCycleLength`에 보관하고 자동 계산값임을 `monthlyLectureStartIsAuto`로 표시한다. `generateMonthlyReportText()`는 자동 계산일 때만 시작 번호와 이후 번호를 결제 차시로 나머지 연산해 감싼다.
- 강의 번호를 직접 입력하거나 저장된 월말보고를 불러온 경우에는 자동 계산 상태를 해제해 기존 번호를 그대로 유지한다. 결제 정보가 없으면 기존처럼 이어진다. 특강·결석·휴강은 강의 번호를 소비하지 않는 규칙을 유지한다.
- 자동 계산 안내 문구는 `결제 N회 기준이라 N강 다음은 1강으로 다시 셈`을 추가로 보여 준다.
- 검증: `node --test tests/test_monthly_report_lecture_cycle_ui.js`.

- 보고 기간에 결제 주기가 둘 이상 걸치면 주기마다 번호를 따로 센다. `/api/user/monthly-report/start-lecture`가 `first_studied_day`·`last_studied_day` 기준으로 걸친 결제 목록(`cycles`)을 돌려주고, 각 주기는 이전 결제 마지막 주기의 번호를 이어 받은 뒤 새 결제 시작일부터 1강으로 다시 센다. 결제 차시를 이미 다 쓴 주기는 기존 규칙대로 1강으로 감싼다.
- 검증: `tests/test_monthly_report_lecture_start.py`, `node --test tests/test_monthly_report_lecture_cycle_ui.js`.

## 월말보고 완료 문서 잠금
- `POST /api/user/monthly-reports`는 기존 행이 `Status='completed'`이면 사이트 관리자(`MONTHLY_REPORT_LOCK_BYPASS_ROLES` = `admin`만)가 아닌 한 다시 저장할 수 없다. 부관리자(`subadmin`)도 포함해 그 밖의 역할은 403과 `MONTHLY_REPORT_LOCK_MESSAGE`를 받고, 감사 이력도 남기지 않는다.
- 임시 저장 문서는 지금처럼 누구나 계속 수정할 수 있고, 임시 → 완료 전환도 제한하지 않는다. 잠기는 것은 한 번 완료로 저장된 같은 학생·같은 보고 월 문서이며, 완료 문서를 임시로 되돌리는 저장도 막힌다.
- 화면은 완료 문서를 불러오거나 완료로 저장한 직후에 `applyMonthlyReportLock()`으로 설정·필터·기록 체크박스·수업 구분·저장 버튼을 잠그고(`isSiteAdmin()` 기준, `isAdmin()` 아님) `#monthly-report-lock-notice`로 사이트 관리자만 수정할 수 있음을 안내한다. 문자 내용은 읽기 전용이며 `클립보드에 복사`는 그대로 쓸 수 있다. 학생을 바꾸면 잠금이 풀린다.
- 잠금은 권한 때문에 원래 비활성이던 수업 구분 선택을 되살리지 않도록 `dataset.lockDisabled`로만 해제한다.
- 검증: `tests/test_monthly_report_lock.py`, `node --test tests/test_monthly_report_lock_ui.js`.

## 월말보고 학생 선택 정렬
- 월말보고 문자 양식 생성의 학생 드롭다운만 `/api/user/students-options?monthly_report_order=true`를 사용한다. 학생별 저장 보고의 마지막 `UpdatedAt`(빈 값은 `CreatedAt`)이 오래된 순서, 이름순, rowid순으로 정렬한다. 저장 기록 없는 학생은 맨 위이며 임시·완료 저장 모두 포함한다.
- 보고 월이나 학습 일자가 아닌 실제 저장 시각 기준이다. 저장 성공 후 선택 학생을 유지하며 목록 순서를 갱신한다. 다른 화면의 이름순·종료 학생 제외·일반 선생님 조회 범위는 유지한다.
- 검증: `tests/test_monthly_report_student_order.py`, `tests/test_monthly_report_student_order_ui.js`.

- 납입 관리의 납부 약속일은 사용하지 않는다. 입력·표시·API 응답 및 재확인 대상 판정에서 제외하고 다음 확인일만 유지한다. 기존 DB의 `promise_date` 컬럼과 과거 원본은 호환·감사 보존용으로만 남기며 신규 입력은 받지 않는다.

- 처리 이력의 `완전 삭제`는 staff가 학생·처리 종류·날짜·메모·기록 번호를 확인하고 `처리 이력 삭제`를 직접 입력한 뒤 실행한다. DELETE `/api/user/tuition-collection/events/{event_id}`는 확인 문구·학생 rowid·관리 건 version을 검증한다. 처리 행을 실제 삭제하고 독촉 횟수·미완료 진행 상태·다음 확인일을 재집계하며 DELETE/UPDATE 감사를 같은 트랜잭션에 남긴다. 취소 기록과 완료 건의 처리 기록도 삭제할 수 있으나 결제 원본·결제 연결·등록 완료 상태는 유지한다. 감사 원본은 삭제하지 않으며 화면 확인 단계에서도 이를 알린다.


## 일반 선생님 상담 추가
- 일반 선생님도 현재 본인 담당 수업에 배정된 학생에게 본인 명의로 상담을 추가할 수 있다. 상담 목록 API의 `CanCreate`로 입력 폼을 표시하고 상담 선생님은 본인으로 고정한다. 숨김 계정도 본인 등록은 허용한다.
- 등록 API는 같은 트랜잭션에서 현재 수업 배정·학생 식별자 충돌·본인 명의·정산 마감을 재검증한다. 관리 역할의 기존 등록 범위와 상담 수정·삭제·제외 권한은 유지한다.
- 검증: `tests/test_consultation_payroll.py`, `tests/test_consultation_ui.js`.


## 조회 목록 수정 후 순서 유지
- 공통 표 정렬은 현재 표시한 행의 안정적인 식별자 순서를 기억한다. 상세 수정 후 같은 목록을 다시 그려도 기존 행의 상대 순서를 유지하며, 삭제·필터 조건 이탈 행은 사라지고 새로 조회된 행은 뒤에 추가한다. 로딩·오류 안내 행으로 기존 순서를 덮어쓰지 않는다.
- 필터·검색·페이지·열 정렬을 직접 바꾸면 순서 기억을 해제한다. 화면 내 정렬은 기존 열·방향을 새 결과에 적용하고 서버 정렬은 서버의 새 결과 순서를 따른다. 서버 페이지에 포함되는 행 자체를 고정하는 기능은 아니다.
- `static/js/app.js`의 `listRowKey`, `preserveTableOrder`, `resetViewRowOrder`를 공유한다. 신규 조회 표에는 안정적인 `data-list-key`를 제공하며, 행 인덱스나 변경 가능한 이름은 식별자로 사용하지 않는다. 변경 없는 DOM 재배치는 생략해 관찰자 반복 호출을 막는다.
- 검증: `node --test tests/test_list_order_ui.js`.


## 대화상자 Esc 닫기
- `static/js/dialog_escape.js`가 사용자 정의 `.modal-backdrop`의 Esc를 공통 처리한다. 표시 중인 최상위 창의 기존 닫기 버튼을 실행하며, 비활성 버튼과 닫기 핸들러의 저장 중 보호를 우회하지 않는다. 닫기 버튼 없는 필수 로그인 창은 유지한다.
- 기본 `<dialog>`의 `showModal()`은 브라우저의 최상위 계층·`cancel` 처리를 그대로 사용하여 납입 관리 미저장 확인과 보완 저장 중 닫기 차단을 유지한다. 길게 누른 Esc로 뒤쪽 창까지 닫히지 않도록 반복 키를 차단하고 한글 조합 중 Esc는 무시한다.
- 검증: `node --test tests/test_dialog_escape_ui.js`.

- 수업료 결제 이력 조회의 `결제/서비스` 열은 현재 결제의 `TuitionProgress.remaining_lessons` 숫자로 정렬한다. 초과 사용은 음수로 비교하고 이전 결제·시작 예정·확인 불가는 양방향 모두 맨 뒤에 둔다. 공통 정렬은 명시적인 빈 `data-sort-value`를 빈 값으로 처리한다. 검증: `tests/test_tuition_payment_progress_ui.js`, `tests/test_list_order_ui.js`.

- 수업료 납입 관리의 `잔여 차시` 열도 숫자 정렬값을 사용한다. 초과 사용은 음수, 소진은 0이며 결제 정보 없음·학생 정보 확인 필요·유효한 잔여 숫자가 없는 항목은 양방향 모두 뒤에 둔다. 현재 페이지 내 정렬이며 기존 납입 관리 대상 선정·서버 기본 긴급도 정렬은 유지한다. 검증: `tests/test_tuition_collection_ui.js`.


## 학생·도서 목록 빠른 수정
- 학생·도서 검색 목록 상단의 `빠른 수정` 스위치는 기본 꺼짐이며 관리 역할만 사용한다. 다른 화면으로 이동하면 해제하고 브라우저에 상태를 저장하지 않는다.
- 학생은 성별·학년·수업 상태, 도서는 난이도·분량·독서 문제 보유 여부·PDF 상태만 선택 즉시 저장한다. 이름·도서명·자유 텍스트는 기존 상세 수정 기능을 사용한다. 목록 바로 수정 버튼은 제공하지 않는다.
- 학년 선택지는 초1~초6·중1~중3·고1~고3 및 미입력이다. 기존 자유 입력 값은 별도 현재 선택지로 보존한다. PDF 상태 2는 숫자로 유지하며 독서 문제는 HasReadingQuestion만 변경한다.
- `saveListQuickChoice`는 허용 필드·권한·모드·중복 저장을 확인하고 기존 PUT API를 사용한다. 저장 실패 시 이전 선택값으로 복원하며 성공 시 현재 조건으로 목록을 재조회한다.
- 검증: `tests/test_list_quick_edit_ui.js`, `tests/test_list_order_ui.js`.

- 빠른 수정 셀은 콤보박스 대신 현재 값 배지 버튼이다. 클릭은 다음 값, Shift+클릭은 이전 값으로 순환하며 마지막 값 다음은 처음 값이다. 기존 자유 입력 등 선택지 밖 값은 첫 클릭 때 버튼 선택 목록을 열고, 명시적으로 선택하기 전까지 변경하지 않는다.
- 저장 후 10초간 가장 최근 변경의 `되돌리기`를 제공한다. 되돌리기 직전에 상세를 다시 조회해 값이 달라졌으면 중단한다. 빠른 수정 해제·화면 이동 시 선택 목록과 되돌리기 버튼도 제거한다.


## 읽기 전용 MCP 서버
- `mcp_server.py`는 공식 SDK 2.3.0 기반 stdio 서버로 MCP 2026-07-28 및 이전 규격을 지원한다. Python 3.11+ `.venv-mcp`와 `requirements-mcp.txt`로 웹 환경과 분리한다. `mcp_http.py`를 통해 같은 웹 앱의 `/mcp` Streamable HTTP도 지원한다.
- `mcp_catalog.json`은 검토된 조회 도구 66개(사이트 API GET 61개 + 읽기 목적 POST 5개)와 입력 스키마를 고정한다. `generate_mcp_catalog.py`로 재생성 후 새 조회의 부작용을 검토한다. 실행 중 임의 URL이나 신규 엔드포인트를 자동 노출하지 않는다.
- 기존 사용자 토큰으로 사이트 API를 호출하여 권한·교사 범위를 유지하며 쓰기용 미리보기 토큰·비밀번호 키를 응답에서 제거한다. 토큰은 `BG_MCP_TOKEN` 또는 `BG_MCP_TOKEN_FILE`로 설정한다. `mcp_login.py`는 비밀번호 숨김 입력 후 기존 로그인 토큰만 저장한다. 토큰·암호를 출력하거나 커밋하지 않는다.
- `ReadOnlyContextMiddleware`는 `X-BG-Read-Only: 1` 요청에 ContextVar를 적용한다. 자동 진급을 생략하고 도서 학생 수를 연결별 TEMP 테이블로 집계하여 영구 캐시를 바꾸지 않는다. 기존 활동 로그는 유지한다. 이 헤더 자체는 인증이나 쓰기 API 차단 수단이 아니다.
- SQL은 기존 범용 실행 API를 사용하지 않고 `mcp_read_api.py`의 관리자 전용 `/api/admin/mcp/sql/query|export-csv`를 사용한다. 읽기 전용 연결·authorizer·함수 허용목록으로 쓰기와 내부 테이블 읽기를 차단하며 행수·시간·연산수·크기를 제한한다.
- 검증: `.venv\Scripts\python.exe -m unittest discover -s tests -p test_mcp_*.py`, `.venv-mcp\Scripts\python.exe -m unittest discover -s tests_mcp -p test_*.py`. 설치·연결 안내는 `docs/MCP_사용안내.md`.

- 사용자 운영 환경은 변경할 수 없는 Python 3.9.13이다. 웹 통합은 `requirements-web-mcp.txt`의 httpx 0.28.1/jsonschema 4.23.0만 추가하며 최신 SDK를 import하지 않는다. `mcp_gateway.py`는 조회 경계, `mcp_protocol.py`는 2026-07-28/2025-11-25 JSON-RPC, `mcp_http.py`는 HTTP·인증·헤더·크기 검증을 담당한다. 별도 전송 관리자 없이 기존 웹 lifespan을 그대로 유지하며 세션 비저장이라 Gunicorn 다중 워커에 독립적이다.
- `BG_MCP_HTTP=auto`(기본)는 httpx/jsonschema가 있으면 활성화, 없으면 `/mcp` 503으로 기존 웹을 유지한다. `1`은 필요한 패키지 누락 시 시작 실패, `0`은 경로 미등록이다. `BG_MCP_ALLOWED_HOSTS`·`BG_MCP_ALLOWED_ORIGINS`에 실제 배포 호스트·출처를 지정하며 외부 접속은 HTTPS를 사용한다.
- HTTP는 요청별 Bearer 토큰을 기존 인증으로 검증하고 요청 컨텍스트에서만 도구 호출에 전달한다. 고정 관리자 토큰이나 브라우저 쿠키를 사용하지 않는다. 내부 조회는 ASGITransport로 동일 앱의 기존 API를 호출하여 권한을 재확인한다. OAuth 자동 로그인 서버는 구현하지 않았다.
- Python 3.9의 SDK 없는 검증은 `tests/test_mcp_http_config.py`, `tests/test_mcp_protocol.py` 및 기존 MCP SQL·집계·목록 테스트를 사용한다. 공식 최신 클라이언트 상호운용 검증은 별도 3.11+의 `tests_mcp/test_mcp_http.py`, `tests_mcp/test_mcp_python39_process.py`(BG_MCP_TEST_PYTHON39로 3.9 실행 파일 지정)를 사용한다. 운영 안내는 `docs/MCP_웹서버통합.md`이며 Windows 테스트를 Linux Gunicorn 실제 구동 검증으로 표현하지 않는다.


## 검색 조회 통신 안정화
- `static/js/search_requests.js`의 `BgSearch`가 도서·학생·학습 기록·수업·결제 이력·납입 관리·변경 이력·활동 이력 조회를 300ms로 묶고 이전 조회를 취소한다. 최신 응답과 오류만 반영하며 취소는 무음이다. 화면 이동은 기존 미저장 확인을 통과한 뒤, 로그아웃은 즉시 조회를 취소한다.
- 조회 중 기존 결과를 유지하고 결과 영역을 일시 비활성화한다. 실패하면 필터·목록을 유지하며 이전 결과임을 안내하고 `다시 조회`를 제공한다. 저장·삭제에는 조회 취소나 자동 재시도를 적용하지 않는다.
- 공통 API의 비민감 진단은 브라우저 메모리 최근 100건이며 `BgSearch.diagnostics()`로 확인한다. 발생 시각·허용 목록의 요청 경로·응답 헤더까지의 소요 시간·HTTP 상태·형식 검증한 요청 번호만 보관하고 쿼리·토큰·본문·개인 식별 경로는 기록하지 않는다. 허용 목록 밖 경로는 `/api/기타`로 표시한다. 실패 및 3초 초과 응답은 콘솔에도 남기며 서버에 자동 전송하지 않는다.
- 취소는 브라우저의 이전 결과 수신을 중단할 뿐 서버에서 이미 시작한 SQL 실행 중단을 보장하지 않는다. 운영 쿼리 최적화는 실제 지연 진단 후 별도로 수행한다.
- 검증: `node --test tests/test_search_requests_ui.js tests/test_student_record_filters_ui.js tests/test_tuition_payment_progress_ui.js tests/test_tuition_collection_ui.js tests/test_list_order_ui.js`.


## 좌측 하단 MCP 연결 정보
- 로그인 검증 후 좌측 하단 `MCP 연결 정보`를 표시하며 기본 접힘이다. `static/js/mcp_connection.js`는 전용 토큰 발급·재발급·폐기·상태 조회와 주소·토큰·인증 헤더 값 복사를 담당한다. 웹 로그인 토큰은 이 화면에서 복사하지 않는다.
- `mcp_tokens.py`의 `/api/user/mcp-token`은 기존 웹 인증으로 본인 토큰만 관리한다. 전용 토큰은 30일 유효하며 계정당 하나만 유지한다. 재발급·폐기·비밀번호 변경·계정 삭제 후 기존 토큰은 사용할 수 없다. DB에는 해시만 저장하고 발급 원문은 한 번만 응답하며 감사에는 원문·해시를 넣지 않는다.
- 전용 토큰은 `/mcp`와 고정 조회 카탈로그에 대응하는 내부 ASGI 요청에서만 인증한다. 객체 식별자 기반 내부 표시를 사용하므로 HTTP 헤더로 위조할 수 없다. 외부 일반 API에서는 조회·수정·삭제 모두 인증을 거부한다. 현재 역할과 기존 학생·수업 조회 권한은 매번 재검증한다. `/mcp`의 기존 웹 JWT 호환과 선택적 stdio 방식은 유지한다.
- 원문은 발급한 화면의 메모리에만 보관하며 화면·DOM 속성·로그·오류·로컬 저장소에 넣지 않는다. 새로고침·로그아웃·다른 탭의 웹 토큰 변경 시 지운다. 기존 토큰은 다시 볼 수 없어 분실 시 재발급한다. 조회 가능한 개인정보는 읽을 수 있다는 경고와 만료 시각을 표시한다. 회귀 검증: `tests/test_mcp_tokens.py`, `node --test tests/test_mcp_connection_ui.js`.


## 수업 일괄 등록의 학생 직접 추가
- 수업 일괄 등록 화면 4번 영역의 `학생 직접 추가`(staff 전용)로 그 수업에 배정되지 않은 학생도 같은 수업 기록에 포함할 수 있다. 반 이동 뒤 생긴 누락 기록 보완이나 예외 등록에 사용하며, 검색어가 없으면 최근 기록 순으로 후보를 보여 주고 이름·학년으로 좁힐 수 있다.
- `GET /api/user/classes/{class_id}/student-candidates`는 현재 배정 학생을 제외한 후보와 그 수업의 기존 기록 건수·특강 추천값(`SuggestedIsSpecial`, 기록이 없으면 `null`)을 반환한다. staff 전용이며 일반 선생님은 403이다.
- 저장 시 직접 추가한 학생에만 `allow_not_assigned=true`를 보내고, `POST /api/user/classes/{id}/studylogs`는 staff 역할·플래그·학생 실재·참석 여부를 다시 검증한다. 학생의 `ClassStudents` 배정은 변경하지 않으며 기록의 수업·담당 선생님·정산 카테고리·단가는 선택한 수업 기준을 따른다.
- 수업에 배정되지 않은 학생은 결석으로 등록할 수 없고, 미래 날짜·휴강일·중복·정산 마감 보호는 기존과 같다. 이미 배정된 학생은 후보 목록에서 제외해 같은 학생이 중복 행으로 나타나지 않는다.
- 검증: `tests/test_class_extra_students.py`, `node --test tests/test_class_extra_students_ui.js`.

## 수업 목록의 반 카테고리 열
- 수업 목록 표는 `소속 학생 수`·`수업 종료 여부` 열 대신 `반 카테고리`를 표시한다. 값이 없으면 `미지정`으로 보이며, 다른 열과 같이 머리글을 누르면 검색 조건에 맞는 전체 수업을 서버에서 정렬한다(`/api/user/classes`의 `sort_by=CategoryName`).
- 수업 종료 여부는 목록 열이 아니라 수업 상세 모달에서 변경한다. staff는 상세 상단의 `종강 처리`/`수업 재개` 버튼과 요약의 `수업 상태`로 확인하며, `PUT /api/user/classes/{class_id}/ended`가 `{IsEnded: bool}`만 받아 변경과 감사 기록을 한 트랜잭션에 남긴다.
- 검증: `tests/test_class_ended.py`, `tests/test_server_side_sort.py`, `node --test tests/test_server_sort_ui.js`.

## 학생 휴강 상태와 수업 화면 토글
- `Students.IsPaused`(기본 0)는 휴강 중인 학생을 뜻하며 `IsClassEnded`와 별개다. 휴강 학생은 수업 학생 배지가 회색 점선(`.class-student-badge.is-paused`)으로 표시되고, 일괄 등록에서 자동으로 빠지며, 학생 검색의 수업 상태 필터가 이 값을 쓴다.
- `POST /api/user/students/{student_id}/pause`는 `{IsPaused: bool}`만 받고 값 갱신과 `Students` UPDATE 감사 로그를 함께 남긴다. 일반 선생님은 본인 수업(`Classes.TeacherUsername`)에 배정된 학생만 바꿀 수 있고 그 밖의 학생은 403, 관리 선생님 이상은 전체 학생을 바꿀 수 있다. 응답 메시지에 바뀐 학생 이름과 상태를 담는다.
- 수업 목록의 수정 모드에서만 `#class-pause-zone`(휴강 보관함)이 보인다. 학생 배지를 보관함에 끌어다 놓으면 휴강과 진행 중이 토글되고, 휴대폰에서는 배지를 눌러 선택한 뒤 보관함을 누르며, 키보드는 보관함에 초점을 두고 Enter·Space를 쓴다. 학생을 선택하지 않고 보관함만 누르면 안내만 표시한다.
- 토글 후 수업 목록을 다시 조회해 배지 상태와 토스트를 갱신한다. 화면은 편의만 제공하고 최종 권한은 서버가 다시 검증한다.
- 검증: `tests/test_student_pause.py`, `node --test tests/test_class_view_modes_ui.js`.

## 수업료 환불
- 환불은 결제 건에 붙는 별도 이력(`TuitionRefunds`: payment_id, refund_date, refund_lessons, refund_amount, reason, 등록자·시각)으로 쌓는다. 결제 행의 금액·차시를 고쳐 이력을 지우지 않는다.
- `GET /api/user/tuition-refunds?payment_id=`는 조회(로그인 사용자), `POST /api/user/tuition-refunds`와 `DELETE /api/user/tuition-refunds/{id}`는 staff 전용이며 변경과 감사 로그를 함께 남긴다. 한 결제에 부분 환불을 여러 번 등록할 수 있다.
- 검증: 환불 금액 합계는 결제 금액을, 환불 차시 합계는 결제+서비스 차시를 넘을 수 없고, 환불일은 납부일보다 이를 수 없다. 남은 차시보다 많은 차시 환불은 막지 않고 화면에서 확인을 한 번 받는다.
- 잔여 차시는 현재 결제의 `결제+서비스 − 환불 차시 − 사용 차시`로 계산하고, 환불로 제공 차시가 줄면 새 주기 계산도 그 기준을 따른다. 조회 응답의 결제 행에는 `RefundAmount`·`RefundLessons`·`RefundCount`가 함께 온다.
- 화면: 결제 이력 표(결제 관리·결제 이력 조회)의 수업료 칸에 `환불 금액 · 차시`를 덧붙이고, 상세 모달의 `환불 관리`에서 내역·등록·삭제를 처리한다. 월급 정산과 월말보고 문자는 수업 기준이라 환불의 영향을 받지 않는다.
- 조회 경로는 환불 테이블을 만들지 않는다(`_tuition_refund_columns()`가 테이블 존재 여부에 따라 집계 열을 고른다). 테이블 생성은 시작 시 `init_tuition_refund_tables()`와 등록·삭제 요청에서만 한다.
- 검증: `tests/test_tuition_refund.py`, `node --test tests/test_tuition_refund_ui.js`.

## 월말보고 참고 영역과 새 보고서 시작
- 학생을 선택하면 `/api/user/monthly-reports?student_id=`의 최신 저장 보고를 `지난 보고 참고` 영역에 읽기 전용으로 보여 준다. 참고 문서는 편집 대상이 아니며, `문구 복사`와 `지난 보고 수정`(임시 문서 또는 사이트 관리자만)으로만 이어진다.
- 보고 월 입력은 `#monthly-report-year-month` 하나만 둔다(`문자에 들어갈 월`·`학기/기간 문구`·`특강 담당 선생님` 칸은 삭제). 저장 키와 문자 본문의 `○○월 수업보고드립니다`가 같은 달을 쓰며, 월을 바꾸면 학습 시작일·종료일이 그 달 1일~말일로 자동 설정되고 기록을 다시 불러온다(문구를 직접 고친 상태면 자동 조회를 건너뛰고 `기간 적용`/`기록 불러오기`를 직접 누른다). 기간을 손으로 고친 뒤에는 `기간 적용`으로 재조회한다.
- 기존 저장 문서는 본문(`Content`)을 변형하지 않고 그대로 열며, `PeriodLabel`/`ReportMonthLabel`/`SpecialTeacherName` 열은 호환용으로만 남기고 새 저장에서는 비운다. 임시 이어쓰기와 `지난 보고 수정`은 그대로 유지한다.
- `이번 달 보고 작성`은 참고 문서와 관계없이 항상 오늘 기준 이번 달로 새 문서를 시작한다(비어 있는 달이 있어도 건너뛰지 않는다). 그 달 문서가 이미 있으면 덮어쓰지 않고 그 문서를 불러온다.
- `이번 달 보고 작성`과 참고 새로고침은 학생 선택과 작성 중인 문구를 건드리지 않는다.
- 검증: `node --test tests/test_monthly_report_reference_ui.js`.

## 정산 화면의 수업 구분 정정
- 월급 정산 팀 표의 학생별 날짜 칸에 그 차시의 수업 구분 배지 버튼(`특강`/`일반`)을 둔다. 누르면 확인 창에서 학생·날짜·수업·도서·기록 번호와 바뀔 구분을 보여 주고, 저장하면 정산을 다시 조회한다.
- 버튼은 서버가 내려준 `CanChangeLessonType`일 때만 표시하며, 한 차시에 일반·특강이 섞여 있으면 어느 쪽으로 바꿀지 정할 수 없으므로 표시하지 않는다. 마감·권한 사유는 `LessonTypeBlockedReason`에 담는다.
- `POST /api/user/payroll/lesson-type`은 `{PayrollMonth, TeacherUsername, LogIds, IsSpecial, Confirmation: "수업 구분 변경"}`을 받는다. 1~50개의 서로 다른 양의 정수 rowid만 허용하고 월·진행 선생님·기록 존재를 전체 재검증한다(하나라도 어긋나면 전부 취소).
- 변경은 `StudyLogs.IsSpecial`만 바꾼다. `payroll_basis` 트리거가 그 수업일 기준 단가를 다시 계산하므로 학습 내용·도서·날짜·수업 연결은 그대로다. 변경과 개별 UPDATE 감사 로그는 한 트랜잭션이다.
- `TeacherPayrollLines`에 확정된 기록과 마감된 달은 역할과 관계없이 거부한다. 일반 선생님은 기존 학습 기록 변경 권한(본인 진행·마감 전)만 가지며 다른 선생님 기록은 403이다.
- 이미 같은 구분이면 아무것도 쓰지 않고 `changed_rows=0`을 반환한다.
- 검증: `tests/test_payroll_lesson_type_change.py`, `node --test tests/test_payroll_lesson_type_change_ui.js`.


## 문제지 초안 가져오기(AI)
- AI가 문제지를 만들 때는 `quiz_draft.py`(줄글 초안 해석)와 `quiz_cli.py`(명령줄)를 쓴다. 초안 형식과 사용법은 `docs/문제지_운영안내.md`에 있다.
- `python quiz_cli.py --file 초안.txt --dry-run` 으로 먼저 해석을 확인하고, `--set N`으로 기존 문제지에 붙이고, `--publish CLASS_ID --base-url ...`로 바로 배포한다. `--delete N`은 배포·응답까지 함께 지운다.
- 문항 유형은 `choice`(객관식)·`match`(짝 연결)·`blank`(빈칸 채우기)·`order`(순서 배열) 네 가지뿐이다. 짧은 답·서술형은 없앴고(`RETIRED_TYPES`), 섹션 구분도 쓰지 않는다(모두 `SectionIndex=0`).
- 화면의 `문제 초안 넣기`는 같은 해석기를 쓴다. `POST /api/user/quizzes/import`에 `text`(줄글/JSON) 또는 `questions`(목록)를 보낸다.
- 검증: `tests/test_quiz_draft.py`, `tests/test_quiz_feedback.py`, `tests/test_quiz.py`.

## 문제지 결과의 배포 이력
- 목록의 `결과`는 가장 최근 배포 하나를 보여 주지 않는다. `GET /api/user/quizzes/{set_id}/deployments`가 배포 이력을 최근 순으로 응답 건수와 함께 주고, 결과 화면 위쪽 `배포 이력`에서 다른 때를 골라 제출·정답률을 다시 본다. 배포는 그때의 수업 명단·응답을 그대로 보여 주므로 지난 수업의 결과가 사라지지 않는다.
- 처음 열 때는 응답이 있는 가장 최근 배포 → 가장 최근 수업 배포 → 가장 최근 배포 순서로 고른다. 테스트 풀기(`ClassId=0`)는 배포만 만들고 응답을 기록하지 않으므로, 이것이 가장 최근이어도 결과 화면이 빈 채로 열리지 않는다. 응답이 없는 배포는 표에 안내 문구를 보여 준다.
- 일반 선생님에게는 본인 수업 배포와 본인이 시작한 테스트 풀기만 보인다. 관리 선생님 이상은(admin/subadmin/manager) 모든 선생님의 배포 결과를 본다. 배포 이력과 결과 머리말에는 담당 선생님 이름(`_app_users.name`, 없으면 아이디)이 함께 나온다. 결과 조회 API의 기존 권한 검사는 그대로다.
- 검증: `tests/test_quiz_results_history.py`, `node --test tests/test_quiz_results_history_ui.js`.

## 문제지 수정 권한
- 문제지 만들기·수정(이름·레벨·도서·문항)·복제·삭제·배포는 `get_current_staff`(사이트 관리자·부관리자·관리 선생님)가 할 수 있다. 일반 선생님은 조회와 본인 수업 배포·결과만 본다.
- 목록의 `새 문제지`·`AI에게 맡기기`와 행의 `편집` 버튼은 역할을 확인한 뒤 그린다(`loadRole()` → `drawView()`). 역할 응답이 늦게 오면 버튼 없이 목록이 그려지므로, 역할을 기다렸다가 그린다.
- 권한이 없을 때의 안내는 `이 작업은 사이트 관리자·부관리자·관리 선생님만 할 수 있습니다.`로 둔다.
- 검증: `tests/test_quiz.py`(`test_staff_guard_allows_subadmin`), `node --test tests/test_quiz_results_history_ui.js`.

## 정산 종합 조회의 표시 대상
- `/api/user/payroll/summary`는 선생님 행에서 선택 목록 숨김 계정(`hidden_from_teacher_options=1`)과 정산 제외 계정(`excluded_from_payroll=1`)을 빼고, 월 합계·연간 합계도 그 금액을 넣지 않는다. 화면은 `omitted_count`·`omitted_total`로 `숨김·정산 제외 선생님 N명은 표시하지 않습니다 (금액 합계 제외)`를 안내해 조용히 사라지지 않게 한다.
- 표 머리글의 월 이름 옆 복사 버튼은 그 달 금액만 `이름 금액` 형식으로 한 줄씩 복사한다(문자로 보내는 형식). 화면에 보이는 이름 순서를 그대로 쓰고, 그 달 기록이 없는 선생님은 빼며 머리말·합계 줄은 넣지 않는다.
- 복사문은 `payrollSummaryMonthText()`가 만들고 `navigator.clipboard`를 쓸 수 없으면 textarea 대체 경로를 쓴다. 결과는 화면 가운데 확인 창으로 알린다.
- 검증: `tests/test_payroll_summary.py`, `node --test tests/test_payroll_summary_ui.js`.

## 정산 마감 해제와 본인 추가 청구
- 일반 선생님은 월급 정산 화면에서 본인 명의 추가 청구를 직접 등록·수정·삭제한다. `POST/PUT/DELETE /api/user/payroll/claims`는 `get_current_user`이고, 교사가 다른 선생님 이름을 보내도 서버가 본인 명의로 바꾼다. 화면은 교사에게 `내 추가 청구 등록` 제목, 본인 이름 안내, 오늘 날짜 기본값, 빈 청구 목록 안내를 보여 준다.
- 추가 청구의 등록·수정·삭제는 `_app_audit_logs`(TeacherPayrollClaims)에 INSERT/UPDATE/DELETE로 남는다.
- 관리 선생님 이상은 `POST /api/user/payroll/{month}/reopen?teacher_username=`로 마감을 해제한다. 확정된 `TeacherPayrollLines`·`TeacherPayrollConsultationLines`를 삭제하고 `TeacherPayrollClosures` 행을 지운 뒤 현재 기준으로 다시 계산하며, 삭제한 금액·건수는 `TeacherPayrollClosures` DELETE 감사에 남긴다. 마감된 달의 청구·기록 변경 제한은 그대로다.
- 화면은 마감된 달에만 staff에게 `선택 선생님 마감 해제` 버튼을 보여 주고, 확인 창에 삭제될 확정 금액을 적는다. 청구 폼은 마감된 달에 잠기고 목록의 수정·삭제 버튼은 `마감됨`으로 바뀐다.
- 검증: `tests/test_payroll_reopen.py`.

## 문제지 익명 응시 등록과 학생 연결
- 익명의 사람은 **이름 한 칸**만 적고 들어온다. 시험 일자는 화면에서 묻지 않고 오늘(`date.today()`)로 남긴다(`_resolve_submitter`가 빈 값을 오늘로 채운다). 목록에 없는 사람은 `목록에 없어요 · 이름 적고 응시`에서 같은 칸을 쓴다.
- `QuizDeployments.Mode`는 `class`(수업)·`preview`(테스트 풀기)·`open`(익명 응시) 세 가지다. `open`은 `ClassId=0`을 쓰므로 `_deployment_mode()`로 구분하며, `open` 배포는 staff만 열람·종료한다(`_can_use_deployment`).
- 익명 제출은 이름만 있으면 된다. 같은 배포에서 같은 이름·같은 시험 일자의 중복 제출은 409로 막고, 오늘 이후 날짜를 보내면 400이다. 수업 명단 학생 제출의 시험 일자는 제출일이다.
- 익명 응시 결과는 기한 없이 `QuizAttempts`에 남는다. `GET /api/user/quiz-anonymous`(staff 전용)가 이름·기간·문제지·연결 상태로 조회하며, `student_row_id`로 학생별 연결 기록을 본다.
- `POST /api/user/quiz-anonymous/link`는 `{student_row_id, attempt_ids}`(1~50건, 중복 불가)로 익명 기록을 학생에 연결한다. 원본 `StudentRowId`·이름·응답은 바꾸지 않고 `LinkedStudentRowId`·`LinkedAt`·`LinkedBy`만 남긴다. 다른 학생에 이미 연결된 기록이 하나라도 있으면 전부 취소(409)하고, 변경과 감사 로그는 한 트랜잭션이다. `POST /api/user/quiz-anonymous/unlink`는 연결만 해제한다.
- 화면: 좌측 `익명 시험 기록`(staff, compact-search-view)에서 체크 후 `선택한 기록 연결`(학생 이름 검색 창)로 연결하고 행별로 `연결 해제`한다. `새 학생 등록`의 `익명 시험 기록 연결`에서 미리 골라 두면 등록 직후 자동으로 연결하며, 연결된 기록은 학생 상세의 `익명으로 본 문제지`에 나온다.
- 검증: `tests/test_quiz_anonymous.py`, `node --test tests/test_quiz_anonymous_ui.js`.

## 문제 버전 보관
- `QuizVersions`가 낼 때의 문항 스냅숏(`QuestionsJson`)을 버전 번호와 함께 보관한다. 배포·테스트·익명 응시를 만들 때 `ensure_quiz_version()`이 문항 지문(`ContentHash`)을 비교해, 같으면 최근 버전을 다시 쓰고 다르면 다음 번호를 만든다. 배포와 응답은 `VersionId`를 남긴다.
- 결과·문항별 정답률·응답 상세는 `_deployment_questions()`로 **낼 때의 버전**을 읽는다. 그래서 결과를 남긴 뒤 문항을 늘리거나 줄여도 지난 응답·정답률이 그대로 남고, 지운 문항은 응답 상세에서 `지금 문제지에 없음`으로 표시한다. 버전이 없는 옛 배포는 지금 문항으로 대체한다.
- `GET /api/user/quizzes/{set_id}/versions`가 버전 목록(문항 수·배포 횟수·최근 여부)과 `changed_since_latest`를 준다. 편집 헤더의 `버전 N` 버튼이 이 목록을 열고, 결과 화면은 `이 결과는 낼 때의 N차 버전(M문항) 기준입니다`와 지금 문항과의 차이를 안내한다.
- 문제지 삭제(`force`)는 남은 버전도 함께 지운다. `_set_row()`의 `deployment_count`는 익명 응시·테스트까지 합친 배포 수이며, 목록의 `결과` 버튼은 `use_count`가 0이어도 `deployment_count`가 있으면 보인다.
- 검증: `tests/test_quiz_versions.py`, `node --test tests/test_quiz_versions_ui.js`.

## 학생을 골라 배포
- 배포 대상은 반이 아니라 **학생**이다. 반은 학생을 고르는 한 가지 방법이며, 학생 선택 화면(`#view-quiz-deploy`)에서 반을 누르면 그 반 학생이 선택에 담긴다. 여러 반 학생을 섞어 한 링크로 낼 수 있다.
- `POST /api/user/quizzes/{set_id}/deploy`는 `{student_ids:[...], minutes}`를 받는다(1~`MAX_DEPLOY_STUDENTS`=200명, 중복 불가). 예전처럼 `class_id`만 보내면 그 수업 학생 전원에게 내는 옛 경로가 그대로 동작한다(이때 `Mode='class'`, 학생 선택은 `Mode='students'`).
- 고른 학생은 `QuizDeploymentStudents`(DeploymentId, StudentRowId, StudentName)에 그대로 남는다. `_deployment_students()`가 이 명단을 우선 쓰고, 명단이 없는 옛 배포는 수업 명단(`ClassStudents`)을 쓴다. 그래서 배포 뒤 반 배정이 바뀌어도 그 링크의 명단·결과는 그대로다.
- 열람·종료 권한(`_can_use_deployment`): staff는 전체, 일반 선생님은 본인이 만든 학생 선택 배포만. 학생 선택 배포에 담을 수 있는 학생도 `_can_use_students()`로 다시 검증해 본인 수업 학생만 허용한다.
- 학생 고르기 목록은 `GET /api/user/quizzes/{set_id}/students`(`q`, `class_id`, `include_ended`, 최대 300명)가 이름·학년·반 이름·수업 종료·휴강 여부와 함께 준다. 일반 선생님은 본인 수업 학생만 나온다.
- 배포 이름(`ClassName`)은 한 명이면 그 학생 이름, 여러 명이면 `학생 N명`이다. 결과 이력·교실 화면·결과 머리말이 이 이름을 쓴다. 목록의 `사용 N회`는 수업·학생 선택 배포 수를 세고, `deployment_count`는 익명 응시·테스트까지 합친 수다.
- 검증: `tests/test_quiz_deploy_students.py`, `node --test tests/test_quiz_deploy_students_ui.js`.

## 낸 링크의 문항 고정
- 학생 화면·채점은 `_deployment_question_data()`가 배포의 버전 문항을 쓴다(테스트 풀기는 지금 문항). 그래서 낸 뒤에 문제를 줄이거나 늘려도 **그 링크의 문항 수(=만점)는 낼 때 그대로**이고, `QuizAttempts.MaxScore`도 그 문항으로 채점한 값이 저장된다.
- 증상(고침): 15문항으로 낸 링크에서 문제를 12문항으로 줄인 뒤 같은 링크로 다시 풀면, 학생 화면은 12문항인데 결과는 1차 버전 15문항 기준이라 점수가 `1/15`로 어긋났다. 이제 같은 링크는 15문항으로 나가고 15점(문항 수) 만점으로 채점되며, 12문항으로 내려면 새로 배포해야 한다.
- 결과 화면은 `이 링크로 낸 응답은 낼 때의 N차 버전(M문항) 기준입니다`라는 안내와 함께, 지금 문제지와 다르면 `바뀐 문제로 내려면 사용하기로 새 링크를 만들어 주세요`를 보여 준다. 배포 이력 선택 상자에는 버전과 문항 수를 함께 표시해 15문항·12문항 배포를 구분한다.
- 검증: `tests/test_quiz_versions.py`의 `test_old_link_keeps_its_own_question_set`, `test_preview_follows_current_questions`.

## 문제지 결과 CSV(답안표)
- 결과 화면의 `CSV 저장`은 **행이 문항, 열이 학생**인 답안표다. 머리글은 `번호, 문제, 정답, <학생 이름…>, 정답률`이고, 문항 행마다 학생이 고른 답을 글자로 풀어 쓴다(객관식은 보기 문구, 배열·짝 연결은 ` · `로 이어 붙임). 맨 아래에 `점수`(학생별 `score / max_score`), `제출 시각`, `풀기 시간(초)` 행을 붙인다.
- `deployment_results`가 행마다 `answers`·`detail`(제출한 응답의 원본·채점 결과)을, `questions`마다 `options`·`answer`를 함께 준다. CSV는 이 값만으로 만들어 서버 왕복이 없다. 익명 응시는 이름 뒤에 `(익명)`을 붙인다.
- 파일 이름은 `(문제지 이름)_답안표.csv`이며 UTF-8 BOM을 붙여 엑셀에서 글자가 깨지지 않는다.
- 검증: `node --test tests/test_quiz_csv_ui.js`, `tests/test_quiz_versions.py`의 `test_results_include_each_students_answers`.

## 문항별 답안표(결과 화면)
- 결과 화면 위 `학생별 / 문항별 답안표` 전환(`#view-quiz-results .quiz-view-btn`, `state.resultsView`)으로 같은 결과를 두 방식으로 본다. 기본은 `학생별`(기존 표)이다.
- `renderResultsMatrix()`가 문항별 답안표를 그린다. 머리글은 `번호·문제·정답·<학생 이름…>·정답률`, 행은 문항이며 맨 아래에 `점수` 행이 붙는다. 답은 `answerText()`로 글자로 풀고, `student.detail`로 ○(정답)·×(오답)을 붙이며 미제출·미응답은 `응답 없음`/빈칸이다. 순서 문항의 정답은 `→`로 잇는다.
- `.quiz-matrix-scroll`이 세로 62vh까지 스크롤하며, 번호·문제 열과 머리글은 sticky로 고정한다. 학생이 많으면 가로로 넘긴다.
- 검증: `node --test tests/test_quiz_answer_matrix_ui.js`.

## 문제지 채점은 문항 수 기준
- 문항별 배점은 없앴다. `_validate_question()`이 `points` 를 받지 않고 항상 1로 저장하며, `max_score_of()`는 문항 수, `grade_answers()`는 맞힌 문항 수를 점수로 센다. `QuizQuestions.Points` 는 호환용으로만 남기고 시작 시 1로 맞춘다(과거 버전 스냅숏은 그대로 둔다).
- 편집기에서 배점 입력을 없앴고(`#quiz-field-points` 삭제), 나무 목록·배포 요약·결과 머리말·버전 목록에서 `만점` 표기를 걷어냈다. 점수는 `맞힌 문항 / 전체 문항`으로만 보인다.
- 초안(`quiz_draft.parse_*`)은 예전 `(2점)`·`배점: 2` 표기를 계속 읽어내지만 값은 버린다. 초안 요약(`format_summary`)과 CLI 출력도 문항 수만 보여 준다.
- 검증: `tests/test_quiz.py`(`test_points_are_ignored_and_score_counts_questions`), `tests/test_quiz_feedback.py`(`test_points_are_not_kept`, `test_startup_resets_leftover_points`).

## 문제지 풀이 제한 시간
- 문제지마다 모든 문항에 하나의 풀이 시간을 둔다(`QuizSets.TimeLimitMinutes`, 기본 5분, `0`=제한 없음, 1~120분). 편집기 헤더의 `풀이 N분` 선택(`#quiz-editor-time-limit`, 시간 제한 없음·1·2·3·5·10·15·20·30·40·45·60·90·120분)으로 정하고, 배포할 때 `QuizDeployments.TimeLimitMinutes`에 복사된다. 테스트 풀기(`preview`)는 제한하지 않는다(0).
- `_normalize_time_limit()`는 `0`을 제한 없음으로 보존하고, 음수·숫자가 아닌 값만 기본 5분으로 돌린다. 제한 없음 배포는 `time_limit_sec=0`이며, `public_start()`는 시작 시각만 남기고 `expired=false`를 준다. 제출도 시간을 자르지 않아 실제 풀기 시간이 `DurationSec`에 남는다.
- 학생이 `시작하기`를 누르면 `POST /api/quiz/{token}/start`가 `QuizAttemptStarts`(DeploymentId·IdentityKey·StartedAt)에 시작 시각을 남기고 `remaining_sec`을 준다. 새로고침·재시작해도 처음 시작 시각을 다시 쓰므로 시간이 늘지 않는다. 이미 낸 응답이면 409, 시간이 지났으면 `expired`로 시작을 막는다.
- 학생 화면은 상단바에 남은 시간(`#quiz-timer`, 1분 이하 `.low`)을 보여 주고 0이 되면 `timed_out`으로 자동 제출한다. 서버도 시작 시각을 기준으로 계산해, 제한을 넘겼으면 `timed_out`으로 보고 안 푼 문항이 있어도 저장하며 `DurationSec`은 제한 시간으로 자른다. 60분 이상은 `1:30:00`처럼 시간까지 보여 준다.
- 검증: `tests/test_quiz_time_limit.py`, `node --test tests/test_quiz_time_limit_ui.js`.

## 링크를 열어 두는 시간(닫는 때)
- `QuizDeployments.ClosesAt`까지 링크가 열려 있다. 배포 화면의 `#quiz-deploy-minutes`(10분·15분·20분·30분·1시간·1시간 30분·2시간·3시간·6시간·12시간·하루·3일·일주일, 기본 일주일)로 정하고, 학생 배포와 `명단 없이 익명으로 받기`가 같은 값을 쓴다.
- `quiz._normalize_open_minutes()`가 5분~`MAX_OPEN_MINUTES`(7일)로 다듬는다. 빈 값은 학생 배포·익명 링크 모두 일주일, 테스트 풀기 120분이다.
- `#quiz-deploy-close-hint`가 닫힐 시각을 알려 주고, 고른 시간이 문제지 풀이 시간보다 짧으면 빨간 글로 알린다. 교실 화면의 남은 시간은 60분 이상이면 `1시간 30분`, 하루 이상이면 `2일 3시간`으로 보여 준다.
- 검증: `tests/test_quiz_open_window.py`, `node --test tests/test_quiz_open_window_ui.js`.

## 배포 화면의 반 목록
- 반이 많아도 세로로 길어지지 않도록 `#quiz-deploy-classes`는 **한 줄 가로 스크롤**(`flex-wrap: nowrap; overflow-x: auto`)로 두고, 칩은 `flex: 0 0 auto`로 고정 폭을 쓴다.
- 머리줄(`.quiz-class-picker-head`)에 `반으로 담기 · N개 · 접기/펼치기`를 두고 `state.classesCollapsed`로 숨긴다(`.quiz-class-picker.is-collapsed .quiz-deploy-classes { display:none }`). 검색어는 학생 목록과 반 칩을 함께 거른다.
- 검증: `node --test tests/test_quiz_deploy_students_ui.js`(반이 많아도 한 줄·접기, 검색어로 반 좁히기).

## 문제지 풀기 전 설문
- 설문은 문제지와 따로 만드는 자산(`QuizSurveys`)이다. 응답은 설문 기준으로 모이고, 만들기·수정·삭제는 `get_current_staff`, 조회·결과는 로그인 사용자다.
- 설문은 **낼 때만 고른다**. 배포 화면의 `#quiz-deploy-survey`가 `설문 없음`/설문 목록을 고르고, `/deploy`·`/open`의 `survey_id`(0=없음)로 넘긴다. 고른 설문은 `QuizDeployments.SurveyVersionId`에 굳혀 그 링크에만 적용된다. 문제지에는 설문을 붙이지 않는다.
- 초안에 설문 절이 있으면 설문을 만들어 두기만 하고(가져오기 결과의 `draft_survey`), 어느 링크에 쓸지는 낼 때 고른다. `QuizSets.SurveyId`는 더 쓰지 않는다(시작 시 0으로 정리).
- 문항 유형은 `choice`(하나 고르기)·`multi`(여러 개 고르기)·`scale`(1~5 단계)·`text`(한 줄 쓰기) 네 가지이며 정답·점수·채점은 두지 않는다. 문항마다 필수 여부를 정한다.
- 학생 순서: 이름(익명이면 이름 한 칸) → `POST /api/quiz/{token}/enter`(응시자 확인) → 설문 → `POST /api/quiz/{token}/survey`(즉시 저장) → 준비 안내 화면 → `POST /api/quiz/{token}/start`(이때 풀이 제한 시간 시작) → 문항. 설문이 제한 시간을 먹지 않는다.
- 설문을 낸 뒤에는 `state.step = 'ready'`인 준비 안내 화면(`renderReady`)을 한 번 보여 준다. 문구는 `수업관련 설문조사가 끝났습니다.` / `이제 문해력 레벨테스트를 진행합니다.` / `꼭 수업에 참여하는 학생이 테스트를 직접 할 수 있도록 해주세요.` / `준비가 되면 시작하기 버튼을 눌러주세요`이고, 좌측 정렬에 구 단위로 끊어 한 줄씩 큰 글씨(27px·21px)로 쌓고 `word-break: keep-all`로 단어 중간에서 끊기지 않게 한다. 아래에 `시작하기` 버튼이며, 이 버튼을 눌러야 `/start`가 불려 풀이 시간이 걸린다. 설문을 이미 낸 사람이 다시 들어와도 이 화면을 거치고, 설문이 없는 링크는 이 화면 없이 바로 문제로 간다.
- 같은 배포·응시자가 설문을 두 번 내면 409이고, 이미 설문을 낸 사람이 다시 들어오면 설문을 건너뛰고 문제로 간다. 테스트 풀기(`preview`)는 설문을 보여 주되 저장하지 않는다.
- 설문이 있는 링크는 적어 둔 이름을 `sessionStorage`(`quiz-entry:{토큰}`)에 잠깐 남긴다. 새로고침·재입장하면 이름을 다시 묻지 않고 `/enter`부터 이어 간다. 문제를 내거나 나가면 지워서 다음 사람이 앞사람 이름을 물려받지 않는다.
- 결과는 `GET /api/user/quiz-deployments/{id}/results`의 `survey`(문항별 분포·응답자별 답)를 결과 화면 `설문` 탭에서 보고 `설문 CSV 저장`으로 내려받는다. `GET /api/user/surveys/{id}/results`는 문항이 바뀐 버전을 나눠 보여 주는 누적 결과다.
- 문제지 삭제(`force`)는 그 링크로 받은 설문 응답도 함께 지운다. 설문 삭제는 응답이나 붙은 문제지가 있으면 `force=true`가 필요하고, 지우면 문제지에서 설문이 떨어진다.
- 검증: `tests/test_quiz_survey.py`, `node --test tests/test_quiz_survey_ui.js`.

## 문제지 상단 배너
- 배너는 이미지 한 장으로 만들어 두고(`QuizBanners`, `POST /api/user/quiz-banners`로 업로드) **낼 때만 고른다**. 배포 화면의 `#quiz-deploy-banner`가 `배너 없음`/배너 목록을 고르고, `/deploy`·`/open`의 `banner_id`(0=없음)로 넘긴다. 고른 배너는 `QuizDeployments.BannerId`에 남아 그 링크에만 붙는다.
- 파일은 `static/banners/<uuid>.<ext>`에 두고 `/static/banners/...`로 내려 준다. jpg·png·webp·gif만 받고 3MB까지이며, 확장자가 아니라 파일 앞부분(매직 넘버)까지 확인한다. 올린 파일은 git에 넣지 않는다.
- 학생 첫 화면(익명)은 배너 → `이름을 적어 주세요` → 이름 칸(안에 `시작하기`)이고, 배너와 이름 칸을 한 덩어리로 화면 가운데에 놓는다(`.quiz-banner.piece`). 문제지 이름은 이 화면에 두지 않는다. 배너는 화면 폭 그대로, 높이는 그림 비율대로 두고 `40vh`까지만 제한하며 `object-fit: contain`으로 잘리지 않게 보여 준다. 배너를 고르지 않은 링크는 이름 칸만 가운데에 나가고, 명단 링크는 배너를 맨 위에 두고 명단을 보여 준다.
- 배너를 지워도 이미 낸 링크는 배너 없이 그대로 열린다(`public_banner`가 없는 것으로 본다).
- 검증: `tests/test_quiz_banner.py`, `node --test tests/test_quiz_banner_ui.js`.

## 문제지 초안의 설문 절
- 초안 맨 끝 `설문: 이름` 줄 뒤의 번호 문항은 설문으로 읽습니다. `설문 안내:` 는 학생 화면 안내, 유형은 `[하나 고르기]`·`[여러 개 고르기]`·`[1~5 단계]`·`[한 줄 쓰기]`, 1~5 단계의 두 끝은 `양끝: A / B`, 질문 끝 `(선택)`은 답하지 않아도 넘어갑니다.
- `quiz_draft.parse_draft/parse_json`이 `survey_title`·`survey_intro`·`survey_questions`를 함께 돌려주고, `format_summary`가 설문 줄을 덧붙입니다. JSON 초안은 `survey` 키를 씁니다.
- `quiz_save_import`는 초안에 설문이 있으면 `quiz_survey.save_draft_survey()`로 **새 설문을 만들어 두기만 합니다**. 문제지에는 붙이지 않고, 낼 때 배포 화면에서 고릅니다. 화면·CLI가 같은 길을 씁니다.
- 화면의 **AI에게 맡기기**는 `풀기 전 설문도 함께 만들기`를 체크했을 때만 요청 문구에 설문 형식을 넣습니다. 초안 가져오기 결과는 `서베이 N문항`을 함께 알립니다.
- 규칙 원본은 `docs/문제지_초안_규칙.md` 5장이며 `/quiz-guide`·`/quiz-guide.txt`가 그대로 내려 줍니다.
- 검증: `tests/test_quiz_draft.py`의 `DraftSurveyTests`, `tests/test_quiz_survey.py`의 `test_import_draft_creates_and_attaches_survey`.

## 학생 상세·월말보고의 설문 응답
- `GET /api/user/students/{student_id}/survey-responses?limit=`(로그인 사용자)가 최근 설문 응답과 문항별 답을 줍니다. 학생 번호는 rowid·Id 둘 다 받고 rowid를 먼저 봅니다.
- 익명으로 냈다가 학생으로 연결한 응답도 함께 나옵니다(`QuizAttempts.LinkedStudentRowId`와 배포·이름·시험 일자가 같은 응답).
- 학생 상세의 `#student-survey-records-section`, 월말보고의 `#monthly-report-survey-summary`가 이 API를 씁니다. 월말보고 패널은 참고용이며 문자 문구에 자동으로 들어가지 않습니다.
- 검증: `tests/test_quiz_survey.py`의 `test_student_survey_responses_are_listed`, `node --test tests/test_quiz_survey_ui.js`.

## 설문 읽기 전·후 비교
- `GET /api/user/surveys/{survey_id}/comparison?before_deployment_id=&after_deployment_id=`가 응답이 있는 배포 목록과 두 링크의 문항별 분포·학생별 답 변화를 줍니다. 두 번 이상 받은 설문에서만 비교가 됩니다.
- 같은 학생은 `StudentRowId`로, 익명 응답은 이름으로 맞춥니다. 두 링크가 같은 설문 버전일 때만 학생별 변화를 세고, 다르면 분포만 보여 줍니다.
- 화면은 설문 누적 결과의 `#quiz-survey-compare-card`이며 `읽기 전`·`읽기 후` 선택 후 `비교하기`로 다시 조회합니다.
- 검증: `tests/test_quiz_survey.py`의 `test_comparison_shows_what_changed`, `node --test tests/test_quiz_survey_ui.js`.

## 문제지·설문 선택지 칸
- 편집기에서 보기·항목·선택지는 한 칸에 하나씩 적습니다(`quiz_admin.js`의 `optionList()`). 칸은 여러 줄 입력(textarea)이라 Enter는 칸 안에서 줄바꿈이고, Alt+Enter나 ＋ 버튼이 다음 칸입니다. 마지막 칸에 글을 쓰면 다음 칸이 따라 생기고, 비어 있는 칸에서 Backspace는 그 칸을 지웁니다.
- 빈 칸에 여러 줄을 붙여넣으면 보기 목록으로 보고 줄마다 칸으로 나눕니다. 이미 적어 둔 칸에서는 줄바꿈을 그대로 넣습니다.
- 객관식 정답은 보기 칸 왼쪽 라디오로 고르고, 순서 배열 항목은 ↑↓로 자리를 옮깁니다. 짝 연결은 왼쪽·오른쪽 두 칸을 씁니다.
- 빈칸 채우기의 정답 칸은 문제의 `___` 수만큼 만들며, 문제를 고쳐 빈칸 수가 바뀌면 정답 칸을 다시 맞추고 적은 값은 유지합니다.
- 보기의 줄바꿈은 저장과 표시에서 그대로 살아 있습니다. 서버 `_clean_text`는 앞뒤 공백만 지우고, 학생 화면(`.q-option`·`.q-match-item`)과 편집기 미리보기(`.quiz-phone-option`)는 `white-space: pre-line`으로 보여 줍니다. CSV는 모든 칸을 따옴표로 감싸므로 줄바꿈이 그대로 남습니다.
- 저장은 기존 `options` 배열을 그대로 보내므로 초안 가져오기·채점·결과 화면은 바뀌지 않습니다.
- 검증: `node --test tests/test_quiz_option_fields_ui.js`, `tests/test_quiz.py`의 `QuizOptionTextTests`.
