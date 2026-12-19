document.addEventListener('DOMContentLoaded', () => {
    // 기존 보유 값 1은 저작권 있음으로 유지한다.
    const PDF_STATUS_LABELS = ['미보유', 'PDF 보유(저작권 있음)', 'PDF 보유(저작권 없음)'];
    function pdfStatusLabel(value) {
        return PDF_STATUS_LABELS[Number(value || 0)] || PDF_STATUS_LABELS[0];
    }
    function pdfStatusOptions(value) {
        return PDF_STATUS_LABELS.map((label, status) => `<option value="${status}" ${status === Number(value || 0) ? 'selected' : ''}>${label}</option>`).join('');
    }

    function pdfToggleButtons(value, disabled = false) {
        return ['미보유', '저작권 있음', '저작권 없음'].map((label, status) => `<button type="button" class="pdf-state-button" data-value="${status}" aria-label="${PDF_STATUS_LABELS[status]}" aria-pressed="${status === Number(value || 0)}" title="${PDF_STATUS_LABELS[status]}" ${disabled ? 'disabled' : ''}>${label}</button>`).join('');
    }
    function setPdfToggleValue(group, value) {
        group.dataset.value = String(value);
        group.querySelectorAll('button[data-value]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.value === String(value)));
        });
    }

    const tuitionCollection = initTuitionCollection({ apiFetch, escapeHtml });

    // App State
    let token = localStorage.getItem('token');
    let currentUser = null;
    const mcpConnection = initMcpConnection({ apiFetch });
    let currentTable = null;
    let tableSchema = [];
    let currentPage = 1;
    let limit = 30;
    let totalPages = 1;
    let searchQuery = '';
    let selectedPkValues = new Set();
    let currentEditRowData = null;

    // Book Search State
    let searchPage = 1;
    let bookSortBy = "row_id";
    let bookSortDirection = "desc";
    let searchLimit = 30;
    let searchTotalPages = 1;

    // Student Search State
    let studentSearchPage = 1;
    let studentSearchLimit = 30;
    let studentSearchTotalPages = 1;
    let studentSearchRequestVersion = 0;

    // 조회 목록 서버 정렬 상태 (빈 값이면 서버 기본 순서를 쓴다)
    let studentSortBy = '';
    let studentSortDirection = 'desc';
    let classSortBy = '';
    let classSortDirection = 'desc';
    let activitySortBy = '';
    let activitySortDirection = 'desc';
    let auditSortBy = '';
    let auditSortDirection = 'desc';
    let studioSortBy = '';
    let studioSortDirection = 'desc';

    // 도서 검색의 "미학습 학생" 필터: key는 Students.rowid
    const bookUnstudiedStudents = new Map();
    let bookStudentSearchTimer = null;

    // Class Search State
    let classSearchPage = 1;
    let classSearchLimit = 30;
    let classSearchTotalPages = 1;

    // Class State
    let currentDetailClass = null;
    // 수업 목록 보기 방식(리스트·카드·시간표)과 배지 드래그 수정 모드
    const CLASS_VIEW_MODES = ['list', 'timetable'];
    const CLASS_VIEW_STORAGE_KEY = 'bg2026.classViewMode';
    const CLASS_DAY_ORDER = ['월', '화', '수', '목', '금', '토', '일'];
    let classViewMode = readClassViewMode();
    let classEditMode = false;
    let currentClassResults = [];
    let classSelectedMoveStudent = null;
    let classDragPayload = null;
    let classPendingMove = null;
    let classMoveSaving = false;
    let classPauseSaving = false;
    let pendingClassDeleteId = null;
    let pendingClassDeleteName = '';
    let classAllStudentsCache = []; // 수업 등록/편집 폼의 전체 학생 목록 캐시
    let classRegSelectedStudentIds = new Set(); // 수업 등록 폼에서 선택된 학생 ID (필터 재렌더 시에도 유지)
    let classRegStudentSpecialIds = new Set(); // 수업 등록 폼에서 특강으로 지정된 학생 ID (배정된 학생만 유효)
    let classEditSelectedStudentIds = new Set(); // 수업 편집 폼에서 선택된 학생 ID (필터 재렌더 시에도 유지)
    let classEditStudentSpecialIds = new Set(); // 수업 편집 폼에서 특강으로 지정된 학생 ID (배정된 학생만 유효)
    let activeBatchClassId = null;  // 일괄 등록 중인 수업 Id
    let batchCalendarMonth = ''; // YYYY-MM
    let batchCalendarDays = {}; // 월(YYYY-MM)별 날짜 학습 이력
    let batchCalendarCancellations = {}; // 월(YYYY-MM)별 휴강 일정
    let activeBookPickerTarget = 'studylog'; // 도서 picker 대상 ('studylog' | 'batch')
    const selectedStudylogBooks = new Map();
    const selectedBatchBooks = new Map();
    let batchPlannedBooks = [];
    let batchFormRequestSeq = 0;
    let batchRecentLessonsRequestSeq = 0;
    let batchAssignedStudents = []; // 현재 이 수업에 배정된 학생
    let batchExtraStudents = []; // 검색으로 직접 추가한 학생(수업 배정 없음)
    let batchExtraStudentCandidates = [];
    let batchExtraStudentRequestSeq = 0;
    let activeStudentPickerTarget = 'studylog'; // 학생 picker 대상 ('studylog' | 'monthly')
    let selectedStudentsMap = new Map(); // 새 학습 기록 등록용 학생 다중 선택 Map (id -> studentObj)
    let currentMonthlyLogs = []; // 월말보고용 로드된 학습 기록 목록
    let monthlyLogTypeSavingCount = 0;
    let currentMonthlyReportId = null;
    let monthlyReportLocked = false; // 완료로 저장한 월말보고 잠금 상태(관리자는 잠그지 않는다)
    let monthlyReportManualEdit = false; // 사용자가 미리보기 문구를 직접 고친 상태
    let monthlyReportReference = null; // 학생의 최근 저장 보고(참고 전용, 편집 대상이 아니다)
    let monthlyReportReferenceList = [];
    let monthlyLectureRequestSeq = 0;
    let monthlyLectureCycleLength = 0; // 결제 총 차시·강의 번호를 새 주기로 되돌리는 기준
    let monthlyLectureCycles = null; // 보고 기간에 걸친 결제 주기 경계(2개 이상일 때만 사용)
    let monthlyLectureStartIsAuto = false; // 시작 강의 번호가 결제 이력 자동 계산값인지
    let payrollTeacherOptions = [];
    const payrollSelectedSessions = new Map();
    const payrollRecordRows = new Map();
    const payrollClaimsById = new Map();
    let payrollEditingClaimTeacher = '';
    let payrollClaimLocked = false;
    let duplicateBooksPreviewData = null;

    // DOM Elements
    const btnThemeToggle = document.getElementById('btn-theme-toggle');
    const themeToggleIcon = document.getElementById('theme-toggle-icon');
    const themeToggleText = document.getElementById('theme-toggle-text');

    function applyTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('bg2026_theme', theme);

        if (theme === 'light') {
            if (themeToggleIcon) themeToggleIcon.className = 'fa-solid fa-sun';
            if (themeToggleText) themeToggleText.textContent = '라이트 모드';
        } else {
            if (themeToggleIcon) themeToggleIcon.className = 'fa-solid fa-moon';
            if (themeToggleText) themeToggleText.textContent = '다크 모드';
        }
    }

    // Initialize Theme
    const savedTheme = localStorage.getItem('bg2026_theme') || 
        (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    applyTheme(savedTheme);

    if (btnThemeToggle) {
        btnThemeToggle.addEventListener('click', () => {
            const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
            const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
            applyTheme(nextTheme);
        });
    }

    const modalLogin = document.getElementById('modal-login');
    const formLogin = document.getElementById('form-login');
    const loginErrorMsg = document.getElementById('login-error-msg');

    const userProfileBadge = document.getElementById('user-profile-badge');
    const badgeUsername = document.getElementById('badge-username');
    const badgeRole = document.getElementById('badge-role');
    const btnLogout = document.getElementById('btn-logout');

    const sidebarMainMenu = document.getElementById('sidebar-main-menu');

    // Data Studio Header Controls
    const dataStudioHeaderBar = document.getElementById('data-studio-header-bar');
    const selectActiveTable = document.getElementById('select-active-table');
    const subTabBtnGrid = document.getElementById('sub-tab-btn-grid');
    const subTabBtnSchema = document.getElementById('sub-tab-btn-schema');
    const subviewDataGrid = document.getElementById('subview-data-grid');
    const subviewSchemaView = document.getElementById('subview-schema-view');

    const activeTableTitle = document.getElementById('active-table-title');
    const activeTableStats = document.getElementById('active-table-stats');
    const tableHeadTr = document.getElementById('table-head-tr');
    const tableBody = document.getElementById('table-body');
    const schemaDetails = document.getElementById('schema-details');

    const paginationInfo = document.getElementById('pagination-info');
    const btnPrevPage = document.getElementById('btn-prev-page');
    const btnNextPage = document.getElementById('btn-next-page');
    const currentPageNum = document.getElementById('current-page-num');

    const inputSearch = document.getElementById('input-search');
    const btnClearSearch = document.getElementById('btn-clear-search');
    const btnExportCsv = document.getElementById('btn-export-csv');
    const btnBatchDelete = document.getElementById('btn-batch-delete');
    const selectedCountSpan = document.getElementById('selected-count');
    const btnAddRow = document.getElementById('btn-add-row');

    // User Book Registration Form Elements
    const formUserBookReg = document.getElementById('form-user-book-reg');
    const userBookMsg = document.getElementById('user-book-msg');
    const btnResetBookForm = document.getElementById('btn-reset-book-form');
    const recentBooksList = document.getElementById('recent-books-list');
    const btnRefreshRecent = document.getElementById('btn-refresh-recent');

    // Book Search & Filter Elements
    const bookSearchQ = document.getElementById('book-search-q');
    const btnDoBookSearch = document.getElementById('btn-do-book-search');
    const filterTarget = document.getElementById('filter-target');
    const filterVocaMin = document.getElementById('filter-voca-min');
    const filterVocaMax = document.getElementById('filter-voca-max');
    const filterVocaVal = document.getElementById('filter-voca-val');
    const vocaRangeFill = document.getElementById('voca-range-fill');

    const filterLengthMin = document.getElementById('filter-length-min');
    const filterLengthMax = document.getElementById('filter-length-max');
    const filterLengthVal = document.getElementById('filter-length-val');
    const lengthRangeFill = document.getElementById('length-range-fill');
    const filterChkQuiz = document.getElementById('filter-chk-quiz');
    const filterChkReading = document.getElementById('filter-chk-reading');
    const filterChkWriting = document.getElementById('filter-chk-writing');
    const filterChkPdf = document.getElementById('filter-chk-pdf');
    const filterChkAdvanced = document.getElementById('filter-chk-advanced');
    const filterChkDebate = document.getElementById('filter-chk-debate');
    const filterChkPaperbook = document.getElementById('filter-chk-paperbook');
    const filterChkYes24 = document.getElementById('filter-chk-yes24');
    const filterChkMillie = document.getElementById('filter-chk-millie');
    const btnResetFilters = document.getElementById('btn-reset-filters');
    const btnToggleBookFilters = document.getElementById('btn-toggle-book-filters');
    const bookSearchView = document.getElementById('view-book-search');
    const materialSetState = document.getElementById('material-set-state');
    const materialHaveState = document.getElementById('material-have-state');
    const materialSetBlock = document.getElementById('material-set-block');
    const filterMaterialMode = document.getElementById('filter-material-mode');
    const bookStudyStudentQ = document.getElementById('book-study-student-q');
    const bookStudyClassSelect = document.getElementById('book-study-class-select');
    const bookStudyStudentResults = document.getElementById('book-study-student-results');
    const bookStudyStudentChips = document.getElementById('book-study-student-chips');

    const searchTotalCount = document.getElementById('search-total-count');
    const bookCardsGrid = document.getElementById('book-cards-grid');
    const bookSelectAll = document.getElementById('book-select-all');
    const bookCopyButton = document.getElementById('btn-copy-selected-books');
    const bookCopyStatus = document.getElementById('book-copy-status');
    let selectableBooks = [];
    const selectedBookIds = new Set();

    function updateBookSelection() {
        document.getElementById('book-selection-count').textContent = `${selectedBookIds.size}권 선택`;
        bookCopyButton.disabled = selectedBookIds.size === 0;
        document.getElementById("btn-plan-selected-books").disabled = selectedBookIds.size === 0;
        bookSelectAll.disabled = selectableBooks.length === 0;
        bookSelectAll.checked = selectableBooks.length > 0 && selectedBookIds.size === selectableBooks.length;
        bookSelectAll.indeterminate = selectedBookIds.size > 0 && !bookSelectAll.checked;
        bookCopyStatus.textContent = '';
        bookCardsGrid.querySelectorAll('.book-select-checkbox').forEach(checkbox => {
            checkbox.checked = selectedBookIds.has(checkbox.dataset.bookId);
            checkbox.closest('tr').classList.toggle('book-row-selected', checkbox.checked);
        });
    }

    bookCardsGrid.addEventListener('change', event => {
        const checkbox = event.target.closest('.book-select-checkbox');
        if (!checkbox) return;
        if (checkbox.checked) selectedBookIds.add(checkbox.dataset.bookId);
        else selectedBookIds.delete(checkbox.dataset.bookId);
        updateBookSelection();
    });
    bookSelectAll.addEventListener('change', () => {
        selectedBookIds.clear();
        if (bookSelectAll.checked) selectableBooks.forEach(book => selectedBookIds.add(String(book.row_id || book.Id)));
        updateBookSelection();
    });
    bookCopyButton.addEventListener('click', async () => {
        const books = selectableBooks.filter(book => selectedBookIds.has(String(book.row_id || book.Id)));
        if (!books.length) return;
        await copyBookList(books, bookCopyStatus, bookCopyButton);
    });

    async function copyBookList(books, statusElement, focusButton, planned = false) {
        const text = books.map(book => {
            const info = [book.Title || '제목 없음', book.Author || '저자 미상', book.Publisher || '출판사 미상']
                .map(value => String(value).replace(/[\r\n]+/g, ' ').trim()).join('/');
            let prefix = '';
            if (planned && book.PlannedDay) {
                const [year, month, day] = book.PlannedDay.split('-').map(Number);
                const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date(year, month - 1, day).getDay()];
                prefix = `${month}/${day}(${weekday}) `;
            }
            return prefix + (planned && book.IsBreak ? '휴강' : info);
        }).join('\n');
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const textarea = document.createElement('textarea');
                textarea.value = text;
                textarea.className = 'book-clipboard-buffer';
                document.body.appendChild(textarea);
                try {
                    textarea.select();
                    if (!document.execCommand('copy')) throw new Error('복사 실패');
                } finally {
                    textarea.remove();
                    focusButton.focus();
                }
            }
            statusElement.textContent = `${books.length}${planned ? '건' : '권'}을 복사했습니다.`;
        } catch (err) {
            statusElement.textContent = '복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.';
        }
    }

    const plannedDialog = document.getElementById('planned-books-dialog');
    const plannedClassSelect = document.getElementById('planned-class-select');
    const plannedStatus = document.getElementById('planned-books-status');
    const plannedSubmit = document.getElementById('btn-save-planned-books');
    let pendingPlannedBookIds = [];
    document.getElementById('btn-close-planned-books').addEventListener('click', () => plannedDialog.close());
    document.getElementById('btn-plan-selected-books').addEventListener('click', async () => {
        pendingPlannedBookIds = Array.from(selectedBookIds, Number);
        if (!pendingPlannedBookIds.length) return;
        plannedClassSelect.innerHTML = '<option value="">수업을 불러오는 중...</option>';
        plannedSubmit.disabled = true;
        plannedStatus.textContent = `${pendingPlannedBookIds.length}권을 추가할 수업을 선택해 주세요.`;
        plannedDialog.showModal();
        try {
            const classes = [];
            let page = 1;
            let data;
            do {
                data = await apiFetch(`/api/user/classes?page=${page++}&limit=100`);
                classes.push(...data.classes);
            } while (page <= data.total_pages);
            plannedClassSelect.innerHTML = '<option value="">수업 선택</option>' + groupedClassOptions(classes, cls =>
                `<option value="${Number(cls.Id)}">${escapeHtml(cls.ClassName)} · ${escapeHtml(userName(cls.TeacherUsername))} · ${escapeHtml(cls.DayOfWeek)} ${escapeHtml(cls.StartTime || '')}${cls.IsEnded ? ' (종료)' : ''}</option>`);
            plannedSubmit.disabled = !classes.length;
            if (!classes.length) plannedStatus.textContent = '등록 가능한 수업이 없습니다.';
        } catch (err) {
            plannedStatus.textContent = err.message;
        }
    });
    document.getElementById('planned-books-form').addEventListener('submit', async event => {
        event.preventDefault();
        if (!plannedClassSelect.value) return;
        plannedSubmit.disabled = true;
        try {
            const result = await apiFetch(`/api/user/classes/${plannedClassSelect.value}/planned-books`, {
                method: 'POST', body: JSON.stringify({ BookIds: pendingPlannedBookIds })
            });
            bookCopyStatus.textContent = `${result.added_count}권을 예정 수업 내역에 추가했습니다.${result.duplicate_count ? ` (기존 등록 ${result.duplicate_count}권 제외)` : ''}`;
            plannedDialog.close();
        } catch (err) {
            plannedStatus.textContent = err.message;
        } finally {
            plannedSubmit.disabled = false;
        }
    });

    const searchPaginationInfo = document.getElementById('search-pagination-info');
    const btnSearchPrev = document.getElementById('btn-search-prev');
    const btnSearchNext = document.getElementById('btn-search-next');
    const searchCurrentPageSpan = document.getElementById('search-current-page');

    // User Student Registration Form Elements
    const formUserStudentReg = document.getElementById('form-user-student-reg');
    const userStudentMsg = document.getElementById('user-student-msg');
    const btnResetStudentForm = document.getElementById('btn-reset-student-form');
    const recentStudentsList = document.getElementById('recent-students-list');
    const btnRefreshRecentStudents = document.getElementById('btn-refresh-recent-students');

    // Student Search & Filter Elements
    const studentSearchQ = document.getElementById('student-search-q');
    const btnDoStudentSearch = document.getElementById('btn-do-student-search');
    const studentFilterSex = document.getElementById('student-filter-sex');
    const studentFilterTeacherRecord = document.getElementById('student-filter-teacher-record');
    const studentFilterContentRecord = document.getElementById('student-filter-content-record');
    const studentFilterIncludeEnded = document.getElementById('student-filter-include-ended');
    const btnResetStudentFilters = document.getElementById('btn-reset-student-filters');

    const studentSearchTotalCount = document.getElementById('student-search-total-count');
    const studentCardsGrid = document.getElementById('student-cards-grid');
    const studentSearchPaginationInfo = document.getElementById('student-search-pagination-info');
    const btnStudentSearchPrev = document.getElementById('btn-student-search-prev');
    const btnStudentSearchNext = document.getElementById('btn-student-search-next');
    const studentSearchCurrentPageSpan = document.getElementById('student-search-current-page');

    // Book Detail Modal Elements
    const modalBookDetail = document.getElementById('modal-book-detail');
    const modalBookDetailTitle = document.getElementById('modal-book-detail-title');
    const modalBookDetailActions = document.getElementById('modal-book-detail-actions');
    const modalBookDetailBody = document.getElementById('modal-book-detail-body');
    const btnCloseDetailModal = document.getElementById('btn-close-detail-modal');

    // Student Detail Modal Elements
    const modalStudentDetail = document.getElementById('modal-student-detail');
    const modalStudentDetailTitle = document.getElementById('modal-student-detail-title');
    const modalStudentDetailActions = document.getElementById('modal-student-detail-actions');
    const modalStudentDetailBody = document.getElementById('modal-student-detail-body');
    const btnCloseStudentDetailModal = document.getElementById('btn-close-student-detail-modal');

    const modalStudentConsultations = document.getElementById('modal-student-consultations');
    const modalStudentConsultationsTitle = document.getElementById('modal-student-consultations-title');
    const modalStudentConsultationsBody = document.getElementById('modal-student-consultations-body');
    const btnCloseStudentConsultationsModal = document.getElementById('btn-close-student-consultations-modal');

    // Admin Book Delete Safety Modal Elements
    const modalDeleteConfirm = document.getElementById('modal-delete-confirm');
    const targetDeleteTitleDisplay = document.getElementById('target-delete-title-display');
    const inputConfirmDeleteTitle = document.getElementById('input-confirm-delete-title');
    const btnSubmitDeleteConfirm = document.getElementById('btn-submit-delete-confirm');
    const btnCloseDeleteConfirm = document.getElementById('btn-close-delete-confirm');
    const btnCancelDeleteConfirm = document.getElementById('btn-cancel-delete-confirm');

    // Admin Student Delete Safety Modal Elements
    const modalStudentDeleteConfirm = document.getElementById('modal-student-delete-confirm');
    const targetStudentDeleteNameDisplay = document.getElementById('target-student-delete-name-display');
    const inputConfirmDeleteStudentName = document.getElementById('input-confirm-delete-student-name');
    const btnSubmitStudentDeleteConfirm = document.getElementById('btn-submit-student-delete-confirm');
    const btnCloseStudentDeleteConfirm = document.getElementById('btn-close-student-delete-confirm');
    const btnCancelStudentDeleteConfirm = document.getElementById('btn-cancel-student-delete-confirm');

    // SQL Console Elements
    const sqlQueryInput = document.getElementById('sql-query-input');
    const btnRunSql = document.getElementById('btn-run-sql');
    const btnExportSqlCsv = document.getElementById('btn-export-sql-csv');
    const sqlResultAlert = document.getElementById('sql-result-alert');
    const sqlResultStats = document.getElementById('sql-result-stats');
    const sqlHeadTr = document.getElementById('sql-head-tr');
    const sqlBody = document.getElementById('sql-body');

    // CRUD Modals
    const modalCrud = document.getElementById('modal-crud');
    const modalCrudTitle = document.getElementById('modal-crud-title');
    const formCrud = document.getElementById('form-crud');
    const dynamicFormFields = document.getElementById('dynamic-form-fields');
    const crudErrorMsg = document.getElementById('crud-error-msg');
    const btnCloseCrudModal = document.getElementById('btn-close-crud-modal');
    const btnCancelCrud = document.getElementById('btn-cancel-crud');

    // User Account Management Elements
    const btnOpenUserCreate = document.getElementById('btn-open-user-create');
    const userManageStats = document.getElementById('user-manage-stats');
    const userManageHead = document.getElementById('user-manage-head');
    const userManageBody = document.getElementById('user-manage-body');

    const modalUserCreate = document.getElementById('modal-user-create');
    const formUserCreate = document.getElementById('form-user-create');
    const userCreateMsg = document.getElementById('user-create-msg');
    const inputUserCreateUsername = document.getElementById('input-user-create-username');
    const inputUserCreatePassword = document.getElementById('input-user-create-password');
    const selectUserCreateRole = document.getElementById('select-user-create-role');
    const btnCloseUserCreate = document.getElementById('btn-close-user-create');
    const btnCancelUserCreate = document.getElementById('btn-cancel-user-create');
    const btnSubmitUserCreate = document.getElementById('btn-submit-user-create');

    const modalUserPassword = document.getElementById('modal-user-password');
    const formUserPassword = document.getElementById('form-user-password');
    const userPwMsg = document.getElementById('user-pw-msg');
    const userPwTargetDisplay = document.getElementById('user-pw-target-display');
    const userPwInput = document.getElementById('user-pw-input');
    const btnCloseUserPw = document.getElementById('btn-close-user-pw');
    const btnCancelUserPw = document.getElementById('btn-cancel-user-pw');

    const modalUserDelete = document.getElementById('modal-user-delete');
    const userDeleteTargetDisplay = document.getElementById('user-delete-target-display');
    const inputConfirmUserDelete = document.getElementById('input-confirm-user-delete');
    const btnCloseUserDelete = document.getElementById('btn-close-user-delete');
    const btnCancelUserDelete = document.getElementById('btn-cancel-user-delete');
    const btnSubmitUserDelete = document.getElementById('btn-submit-user-delete');

    // Class List View Elements
    const classSearchQ = document.getElementById('class-search-q');
    const btnDoClassSearch = document.getElementById('btn-do-class-search');
    const btnResetClassFilter = document.getElementById('btn-reset-class-filter');
    const classSearchTotalCount = document.getElementById('class-search-total-count');
    const classCardsGrid = document.getElementById('class-cards-grid');
    const classSearchPaginationInfo = document.getElementById('class-search-pagination-info');
    const btnClassSearchPrev = document.getElementById('btn-class-search-prev');
    const btnClassSearchNext = document.getElementById('btn-class-search-next');
    const classSearchCurrentPageSpan = document.getElementById('class-search-current-page');
    const classListView = document.getElementById('class-list-view');
    const classTimetableView = document.getElementById('class-timetable-view');
    const classTimetableEl = document.getElementById('class-timetable');
    const classTimetableUnscheduled = document.getElementById('class-timetable-unscheduled');
    const classEditModeHint = document.getElementById('class-edit-mode-hint');
    const classPauseZone = document.getElementById('class-pause-zone');
    const chkClassEditMode = document.getElementById('chk-class-edit-mode');
    const classViewOptions = document.querySelectorAll('[data-class-view]');
    const modalClassStudentMove = document.getElementById('modal-class-student-move');
    const classStudentMoveSummary = document.getElementById('class-student-move-summary');
    const classStudentMoveError = document.getElementById('class-student-move-error');
    const btnConfirmClassStudentMove = document.getElementById('btn-confirm-class-student-move');
    const btnCancelClassStudentMove = document.getElementById('btn-cancel-class-student-move');
    const btnCloseClassStudentMove = document.getElementById('btn-close-class-student-move');

    // Class Registration View Elements
    const formUserClassReg = document.getElementById('form-user-class-reg');
    const classRegMsg = document.getElementById('class-reg-msg');
    const btnResetClassForm = document.getElementById('btn-reset-class-form');
    const classStudentFilter = document.getElementById('class-student-filter');
    const classStudentList = document.getElementById('class-student-list');
    const classSelectedCount = document.getElementById('class-selected-count');

    // Class Detail Modal Elements
    const modalClassDetail = document.getElementById('modal-class-detail');
    const modalClassDetailTitle = document.getElementById('modal-class-detail-title');
    const modalClassDetailActions = document.getElementById('modal-class-detail-actions');
    const modalClassDetailBody = document.getElementById('modal-class-detail-body');
    const btnCloseClassDetail = document.getElementById('btn-close-class-detail');

    // Tuition Payment Detail Modal Elements
    const modalTuitionDetail = document.getElementById('modal-tuition-detail');
    const modalTuitionDetailTitle = document.getElementById('modal-tuition-detail-title');
    const modalTuitionDetailActions = document.getElementById('modal-tuition-detail-actions');
    const modalTuitionDetailBody = document.getElementById('modal-tuition-detail-body');
    const btnCloseTuitionDetail = document.getElementById('btn-close-tuition-detail');

    // Class Delete Confirm Modal Elements
    const modalClassDeleteConfirm = document.getElementById('modal-class-delete-confirm');
    const targetClassDeleteNameDisplay = document.getElementById('target-class-delete-name-display');
    const inputConfirmDeleteClassName = document.getElementById('input-confirm-delete-class-name');
    const btnSubmitClassDeleteConfirm = document.getElementById('btn-submit-class-delete-confirm');
    const btnCloseClassDeleteConfirm = document.getElementById('btn-close-class-delete-confirm');
    const btnCancelClassDeleteConfirm = document.getElementById('btn-cancel-class-delete-confirm');

    // Class Batch StudyLog Registration Elements
    const classBatchSelect = document.getElementById('class-batch-select');
    const classBatchInfo = document.getElementById('class-batch-info');
    const batchClassName = document.getElementById('batch-class-name');
    const batchClassTeacher = document.getElementById('batch-class-teacher');
    const batchClassSchedule = document.getElementById('batch-class-schedule');
    const batchClassStudentCount = document.getElementById('batch-class-student-count');
    const classBatchRegCard = document.getElementById('class-batch-reg-card');
    const formClassBatchStudyLog = document.getElementById('form-class-batch-studylog');
    const batchStudiedDay = document.getElementById('batch-studied-day');
    const batchCalendarMonthLabel = document.getElementById('batch-calendar-month');
    const batchCalendarGrid = document.getElementById('batch-calendar-grid');
    const batchCalendarStatus = document.getElementById('batch-calendar-status');
    const batchExistingRecords = document.getElementById('batch-existing-records');
    const btnBatchCalendarPrev = document.getElementById('btn-batch-calendar-prev');
    const btnBatchCalendarNext = document.getElementById('btn-batch-calendar-next');
    const classBatchStudentsBody = document.getElementById('class-batch-students-body');
    const batchPausedSummary = document.getElementById('batch-paused-summary');
    const batchPausedCount = document.getElementById('batch-paused-count');
    const btnToggleBatchPaused = document.getElementById('btn-toggle-batch-paused');
    const classBatchResult = document.getElementById('class-batch-result');
    const batchIsCancelled = document.getElementById('batch-is-cancelled');
    const batchCancellationSection = document.getElementById('batch-cancellation-section');
    const btnSubmitClassBatch = document.getElementById('btn-submit-class-batch');
    const batchExtraStudentQ = document.getElementById('batch-extra-student-q');
    const batchExtraStudentResults = document.getElementById('batch-extra-student-results');

    let pendingUserPwId = null;
    let pendingUserDeleteId = null;

    // 상세 대화상자 조회 결과만 메모리에 보관하며 페이지별 요청도 구분한다.
    const detailCache = new Map();
    const DETAIL_CACHE_TTL = 60 * 1000;
    const DETAIL_CACHE_LIMIT = 100;

    async function fetchDetail(url) {
        const now = Date.now();
        let entry = detailCache.get(url);
        if (!entry || entry.expiresAt <= now) {
            detailCache.delete(url);
            entry = { expiresAt: Infinity, promise: null };
            entry.promise = apiFetch(url).then(data => {
                entry.expiresAt = Date.now() + DETAIL_CACHE_TTL;
                return data;
            }).catch(error => {
                // 무효화 후 새로 시작한 요청은 이전 요청 실패로 지우지 않는다.
                if (detailCache.get(url) === entry) detailCache.delete(url);
                throw error;
            });
            detailCache.set(url, entry);
            if (detailCache.size > DETAIL_CACHE_LIMIT) {
                detailCache.delete(detailCache.keys().next().value);
            }
        }
        // 편집 폼에서 응답 객체를 변경해도 캐시 원본은 유지한다.
        return JSON.parse(JSON.stringify(await entry.promise));
    }

    // API Helper
    async function apiFetch(url, options = {}) {
        options.headers = options.headers || {};
        if (token) {
            options.headers['Authorization'] = `Bearer ${token}`;
        }
        if (!(options.body instanceof FormData) && !options.headers['Content-Type']) {
            options.headers['Content-Type'] = 'application/json';
        }

        const res = await (globalThis.BgSearch ? BgSearch.fetch(url, options) : fetch(url, options));
        if (options.signal?.aborted) throw new DOMException('조회 취소', 'AbortError');
        if (res.status === 401) {
            handleLogout();
            throw new Error('인증이 필요합니다.');
        }
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || '요청 처리 중 오류가 발생했습니다.');
        }
        if (!['GET', 'HEAD'].includes((options.method || 'GET').toUpperCase())) {
            detailCache.clear();
        }
        return data;
    }

    // 입력 디바운스 헬퍼 (중복 경고 조회용)
    function debounce(fn, wait) {
        let timer = null;
        return function (...args) {
            clearTimeout(timer);
            timer = setTimeout(() => fn.apply(this, args), wait);
        };
    }

    // 등록과 요청 폼의 중복 도서 안내 상태를 각각 관리한다.
    const bookTitleInput = document.getElementById('book-title');
    function createBookSimilarity(prefix) {
        const bookTitleSimilarBox = document.getElementById(`${prefix}-title-similar-box`);
        let bookSimilarSeq = 0;

        function renderBookSimilar(data) {
            const { total, summary, matches } = data;
            if (!total) { bookTitleSimilarBox.classList.add('hidden'); return; }
            let html = '';
            if (summary.exact > 0) {
                html += `<span class="badge badge-danger"><i class="fa-solid fa-circle-exclamation"></i> 같은 제목의 도서 ${summary.exact}건이 이미 등록되어 있습니다.</span>`;
            } else {
                html += `<span class="badge badge-warning"><i class="fa-solid fa-triangle-exclamation"></i> 유사한 제목의 도서 ${summary.contains + summary.similar}건이 등록되어 있습니다.</span>`;
            }
            if (matches.length > 0) {
                html += `<div class="title-similar-list">`;
                matches.forEach(m => {
                    const title = escapeHtml(m.Title || '');
                    const meta = escapeHtml([m.Author, m.Publisher].filter(Boolean).join(' · '));
                    html += `<div class="title-similar-item"><span class="tsi-title">${title}</span>${meta ? `<span class="tsi-meta">${meta}</span>` : ''}</div>`;
                });
                html += `</div>`;
                if (total > matches.length) { html += `<div class="text-muted">... 외 ${total - matches.length}건</div>`; }
            }
            bookTitleSimilarBox.innerHTML = html;
            bookTitleSimilarBox.classList.remove('hidden');
        }

        async function fetchBookSimilar(title) {
            const seq = ++bookSimilarSeq;
            try {
                const data = await apiFetch(`/api/user/books/similar?q=${encodeURIComponent(title)}`);
                if (seq !== bookSimilarSeq) return;
                renderBookSimilar(data);
            } catch (err) {
                if (seq !== bookSimilarSeq) return;
                bookTitleSimilarBox.classList.add('hidden');
                console.warn('[도서 중복 경고] 조회 실패:', err.message);
            }
        }

        const debouncedBookSimilar = debounce((e) => {
            const title = (e.target.value || '').trim();
            if (!title) { bookSimilarSeq++; bookTitleSimilarBox.classList.add('hidden'); return; }
            fetchBookSimilar(title);
        }, 300);

        function clearBookSimilar() { bookSimilarSeq++; bookTitleSimilarBox.classList.add('hidden'); }
        return { onInput: debouncedBookSimilar, clear: clearBookSimilar };
    }
    const { onInput: debouncedBookSimilar, clear: clearBookSimilar } = createBookSimilarity('book');
    const { onInput: debouncedMaterialBookSimilar, clear: clearMaterialBookSimilar } = createBookSimilarity('material-new');

    // Student Name Similarity Warning (동명이인 경고)
    const studentNameInput = document.getElementById('student-name');
    const studentNameSimilarBox = document.getElementById('student-name-similar-box');
    let studentNameSeq = 0;

    function renderStudentSimilar(data) {
        const { total, summary, matches } = data;
        if (!total) { studentNameSimilarBox.classList.add('hidden'); return; }
        let html = `<span class="badge badge-danger"><i class="fa-solid fa-circle-exclamation"></i> 같은 이름의 학생 ${summary.exact}명이 이미 등록되어 있습니다.</span>`;
        if (matches.length > 0) {
            html += `<div class="title-similar-list">`;
            matches.forEach(m => {
                const name = escapeHtml(m.Name || '');
                const meta = [formatSex(m.Sex), formatGrade(m.Grade), m.Referrer ? '추천 ' + formatReferrer(m.Referrer) : ''].filter(Boolean).join(' · ');
                html += `<div class="title-similar-item"><span class="tsi-title">${name}</span>${meta ? `<span class="tsi-meta">${meta}</span>` : ''}</div>`;
            });
            html += `</div>`;
            if (total > matches.length) { html += `<div class="text-muted">... 외 ${total - matches.length}명</div>`; }
        }
        studentNameSimilarBox.innerHTML = html;
        studentNameSimilarBox.classList.remove('hidden');
    }

    async function fetchStudentSimilar(name) {
        const seq = ++studentNameSeq;
        try {
            const data = await apiFetch(`/api/user/students/similar?q=${encodeURIComponent(name)}`);
            if (seq !== studentNameSeq) return;
            renderStudentSimilar(data);
        } catch (err) {
            if (seq !== studentNameSeq) return;
            studentNameSimilarBox.classList.add('hidden');
            console.warn('[동명이인 경고] 조회 실패:', err.message);
        }
    }

    const debouncedStudentSimilar = debounce((e) => {
        const name = (e.target.value || '').trim();
        if (!name) { studentNameSeq++; studentNameSimilarBox.classList.add('hidden'); return; }
        fetchStudentSimilar(name);
    }, 300);

    function clearStudentSimilar() { studentNameSeq++; studentNameSimilarBox.classList.add('hidden'); }

    // Init App
    init();

    // Role Helpers
    const ROLE_LABELS = { admin: '사이트 관리자', subadmin: '부관리자', manager: '관리 선생님', teacher: '선생님' };
    const STAFF_ONLY_VIEWS = ['studylog-reg', 'student-reg', 'book-reg', 'class-rate-settings', 'tuition-collection', 'tuition-payment', 'tuition-payment-search', 'tuition-fee-settings', 'book-material-review', 'book-material-rates', 'consultation-rate-settings', 'utilities', 'audit-log', 'payroll-summary', 'quiz-anonymous'];
    const ADMIN_ONLY_VIEWS = ['data-view', 'sql-console', 'user-manage', 'activity-log'];

    function isAdmin() {
        return !!(currentUser && (currentUser.role === 'admin' || currentUser.role === 'subadmin'));
    }

    // 사이트 관리자(admin)만 해당하는 권한 (부관리자는 포함하지 않는다)
    function isSiteAdmin() {
        return !!(currentUser && currentUser.role === 'admin');
    }

    function isStaff() {
        return !!(currentUser && ['admin', 'subadmin', 'manager'].includes(currentUser.role));
    }

    let userDisplayNames = Object.create(null);
    function userName(username) {
        if (!username || ['-', '미지정', '정보 없음'].includes(username)) return username || '-';
        return userDisplayNames[username] || '이름 미등록';
    }
    // 수업 선택 메뉴는 계정별로 묶고 이름, 요일, 시간, 수업명 순으로 정렬한다.
    function groupedClassOptions(classes, renderOption) {
        const compare = (a, b) => String(a || '').localeCompare(String(b || ''), 'ko', { numeric: true });
        const dayOrder = day => {
            const value = String(day || '').trim().replace(/요일$/, '').toUpperCase();
            const index = ['월', '화', '수', '목', '금', '토', '일'].indexOf(value);
            const legacyIndex = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].indexOf(value);
            return index >= 0 ? index : legacyIndex >= 0 ? legacyIndex : 7;
        };
        const groups = new Map();
        classes.forEach(cls => {
            const username = cls.TeacherUsername || '';
            if (!groups.has(username)) groups.set(username, {
                username,
                name: username ? (cls.TeacherName || userName(username)) : '담당 선생님 미지정',
                classes: []
            });
            groups.get(username).classes.push(cls);
        });
        const nameCounts = new Map();
        groups.forEach(group => nameCounts.set(group.name, (nameCounts.get(group.name) || 0) + 1));
        return Array.from(groups.values()).sort((a, b) =>
            Number(!a.username) - Number(!b.username) || compare(a.name, b.name) || compare(a.username, b.username)
        ).map(group => {
            const label = group.name + (group.username && nameCounts.get(group.name) > 1 ? ` (${group.username})` : '');
            const options = group.classes.slice().sort((a, b) =>
                dayOrder(a.DayOfWeek) - dayOrder(b.DayOfWeek)
                || compare(a.StartTime || '99:99', b.StartTime || '99:99')
                || compare(a.ClassName, b.ClassName)
                || compare(a.Id ?? a.row_id, b.Id ?? b.row_id)
            ).map(renderOption).join('');
            return `<optgroup label="${escapeHtml(label)}">${options}</optgroup>`;
        }).join('');
    }

    async function loadUserDisplayNames() {
        const data = await apiFetch('/api/user/display-names');
        userDisplayNames = Object.assign(Object.create(null), data.names);
    }

    async function init() {
        setupEventListeners();
        if (token) {
            try {
                currentUser = await apiFetch('/api/auth/me');
                await loadUserDisplayNames();
                updateUserUI();
                await loadTables();
                await loadRecentBooks();
                await loadRecentStudents();
                await loadBookStudyClassOptions();
                await loadBookSearchResults();
                await loadStudentSearchResults();
            } catch (err) {
                showLoginModal();
            }
        } else {
            showLoginModal();
        }
    }

    function showLoginModal() {
        modalLogin.classList.remove('hidden');
    }

    function hideLoginModal() {
        modalLogin.classList.add('hidden');
    }

    function updateUserUI() {
        if (!currentUser) return;
        mcpConnection.refresh();
        hideLoginModal();

        userProfileBadge.classList.remove('hidden');
        btnLogout.classList.remove('hidden');
        badgeUsername.textContent = userName(currentUser.username);
        badgeRole.textContent = (ROLE_LABELS[currentUser.role] || currentUser.role).toUpperCase();
        badgeRole.className = `role-pill ${currentUser.role}`;

        const adminOnlyItems = document.querySelectorAll('.admin-only');
        const staffOnlyItems = document.querySelectorAll('.staff-only');
        adminOnlyItems.forEach(el => el.classList.toggle('hidden', !isAdmin()));
        staffOnlyItems.forEach(el => el.classList.toggle('hidden', !isStaff()));
        document.querySelectorAll('[data-view="book-material-request"]').forEach(el => el.classList.toggle('hidden', currentUser.role !== 'teacher'));

        restoreViewFromUrl();
    }

    function restoreViewFromUrl() {
        if (!currentUser) return;
        const params = new URLSearchParams(location.search);
        // 같은 보완 화면 안의 학생·항목 변경도 뒤로가기에서 미저장 입력을 보호한다.
        if (params.get('view') === 'studylog-completion' && document.getElementById('view-studylog-completion').classList.contains('active') && completionState.url && location.href !== completionState.url && !confirmCompletionLeave()) {
            history.pushState(null, '', completionState.url);
            return;
        }
        // 기존 변경 이력 공유 주소도 계속 지원한다.
        const legacyAudit = ['username', 'date_from', 'date_to', 'table_name', 'action', 'record_id'].some(key => params.has(key));
        switchView(params.get('view') || (legacyAudit ? 'audit-log' : 'studylog-search'), { replace: true });
    }

    window.addEventListener('popstate', restoreViewFromUrl);

    // 학습 이력은 한국 시간 기준 오늘까지만 등록할 수 있다. (서버에서도 같은 규칙을 검증한다)
    const STUDIED_DAY_INPUT_SELECTOR = '#studylog-date, #batch-studied-day, #edit-studylog-studied-day, #input-studylog-studied-day';

    function kstToday() {
        return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
    }

    function studiedDayFutureWarning(day) {
        const today = kstToday();
        const value = String(day || '').trim().slice(0, 10);
        if (value && value > today) {
            return `미래 날짜(${value})에는 학습 이력을 등록할 수 없습니다. 학습 일자는 오늘(${today}, 한국 시간)까지만 선택할 수 있습니다.`;
        }
        return '';
    }

    function applyStudiedDayLimits(root) {
        const today = kstToday();
        const scope = root && root.querySelectorAll ? root : document;
        const inputs = [];
        if (root && root.matches && root.matches(STUDIED_DAY_INPUT_SELECTOR)) inputs.push(root);
        scope.querySelectorAll(STUDIED_DAY_INPUT_SELECTOR).forEach(input => inputs.push(input));
        inputs.forEach(input => {
            input.max = today;
            input.title = `오늘(${today}, 한국 시간)까지 선택할 수 있습니다.`;
        });
    }

    // 동적으로 그리는 입력도 처음 열릴 때 제한일을 적용한다.
    document.addEventListener('focusin', event => {
        if (event.target && event.target.matches && event.target.matches(STUDIED_DAY_INPUT_SELECTOR)) {
            applyStudiedDayLimits(event.target);
        }
    });

    function switchView(targetView, { replace = false } = {}) {
        if (!currentUser) return;
        if (targetView !== 'tuition-collection' && document.getElementById('view-tuition-collection').classList.contains('active') && !tuitionCollection.canLeave()) return false;
        if (targetView !== 'studylog-completion' && document.getElementById('view-studylog-completion').classList.contains('active') && !confirmCompletionLeave()) {
            if (completionState.url && location.href !== completionState.url) history.pushState(null, '', completionState.url);
            return false;
        }
        if (![...document.querySelectorAll('.workspace-view')].some(view => view.id === `view-${targetView}`)) {
            targetView = 'studylog-search';
        }
        // 권한 가드: 선생님은 등록 뷰, 사이트 관리자 외에는 Studio 뷰 접근 불가
        if (STAFF_ONLY_VIEWS.includes(targetView) && !isStaff()) {
            targetView = 'studylog-search';
        } else if (ADMIN_ONLY_VIEWS.includes(targetView) && !isAdmin()) {
            targetView = 'studylog-search';
        }

        const url = new URL(location.href);
        const previousView = url.searchParams.get('view');
        globalThis.BgSearch?.cancelAll();
        ['book', 'student'].forEach(kind => {
            const toggle = document.getElementById(kind + '-quick-edit');
            if (toggle && targetView !== kind + '-search') { toggle.checked = false; syncListQuickEdit(kind); }
        });
        if (targetView === 'studylog-completion' && previousView !== targetView) completionState.origin = captureCompletionOrigin();
        if (previousView !== targetView) {
            if (previousView || targetView !== 'audit-log') url.search = '';
            url.searchParams.set('view', targetView);
        }
        if (replace) {
            history.replaceState(null, '', url);
        } else if (url.href !== location.href) {
            history.pushState(null, '', url);
        }

        // 이전 화면의 상세 창이 복원된 화면을 가리지 않도록 닫는다.
        document.querySelectorAll('.modal-backdrop').forEach(modal => modal.classList.add('hidden'));
        document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());

        document.querySelectorAll('.menu-nav-item').forEach(item => {
            item.classList.toggle('active', item.getAttribute('data-view') === targetView);
        });

        document.querySelectorAll('.workspace-view').forEach(view => {
            view.classList.toggle('active', view.id === `view-${targetView}`);
        });
        applyStudiedDayLimits();

        if (targetView === 'data-view' && isAdmin()) {
            dataStudioHeaderBar.classList.remove('hidden');
        } else {
            dataStudioHeaderBar.classList.add('hidden');
        }

        reportActivityView(targetView);
        if (targetView === 'activity-log') {
            initActivityView();
        } else if (targetView === 'book-search') {
            loadBookSearchResults();
        } else if (targetView === 'student-search') {
            return loadStudentSearchResults();
        } else if (targetView === 'studylog-reg') {
            loadRecentStudyLogs();
            loadStudyLogAssignmentOptions();
        } else if (targetView === 'studylog-search') {
            loadStudyLogSearchResults();
        } else if (targetView === 'user-manage') {
            loadUserAccounts();
        } else if (targetView === 'audit-log') {
            applyAuditFilterFromUrl();
            loadAuditLogs();
            loadAuditUserOptions();
        } else if (targetView === 'class-list') {
            return loadClassSearchResults();
        } else if (targetView === 'class-reg') {
            loadClassRegForm();
        } else if (targetView === 'class-rate-settings') {
            loadClassRateSettings();
        } else if (targetView === 'class-studylog-reg') {
            loadClassOptionsForBatch();
        } else if (targetView === 'monthly-report') {
            initMonthlyReportView();
        } else if (targetView === 'teacher-payroll') {
            initTeacherPayrollView();
        } else if (targetView === 'payroll-summary') {
            initPayrollSummaryView();
        } else if (targetView === 'tuition-collection') {
            tuitionCollection.load();
        } else if (targetView === 'tuition-payment') {
            loadTuitionPaymentView();
        } else if (targetView === 'tuition-payment-search') {
            loadTuitionPaymentSearch();
        } else if (targetView === 'tuition-fee-settings') {
            loadTuitionFeeSettings();
        } else if (targetView === 'book-material-request') {
            loadBookMaterialRequests();
        } else if (targetView === 'book-material-review') {
            loadBookMaterialRequests(true);
        } else if (targetView === 'consultation-rate-settings') {
            loadConsultationRates();
        } else if (targetView === 'book-material-rates') {
            loadBookMaterialRates();
        } else if (targetView === 'studylog-completion') {
            initCompletionView();
        } else if (targetView === 'utilities') {
            initUtilitiesView();
        } else if (targetView === 'quiz-list' || targetView === 'quiz-editor' || targetView === 'quiz-deploy'
            || targetView === 'quiz-live' || targetView === 'quiz-results'
            || targetView === 'quiz-survey' || targetView === 'quiz-survey-editor'
            || targetView === 'quiz-survey-results'
            || targetView === 'quiz-anonymous') {
            globalThis.QuizAdmin?.open(targetView);
        }
    }
    // 문제지 화면에서 목록·편집·배포로 이동할 때 사용한다.
    globalThis.switchView = switchView;

    function switchDataSubtab(subtab) {
        subTabBtnGrid.classList.toggle('active', subtab === 'grid');
        subTabBtnSchema.classList.toggle('active', subtab === 'schema');

        subviewDataGrid.classList.toggle('active', subtab === 'grid');
        subviewSchemaView.classList.toggle('active', subtab === 'schema');
    }

    function handleLogout() {
        mcpConnection.reset();
        // 배지 이동 수정 모드가 다음 로그인 계정으로 넘어가지 않게 정리한다.
        classEditMode = false;
        classSelectedMoveStudent = null;
        currentClassResults = [];
        if (chkClassEditMode) chkClassEditMode.checked = false;
        closeClassStudentMoveModal();
        updateClassEditHint();
        globalThis.BgSearch?.cancelAll();
        tuitionCollection.reset();
        completionState.version++;
        completionState.searchVersion++;
        completionState.drafts.clear();
        completionState.rows = [];
        resetCompletionSelection();
        completionState.teachers = [];
        completionState.pending = null;
        completionState.origin = null;
        completionState.url = '';
        completionState.studentId = null;
        completionEl('body').replaceChildren();
        completionEl('student-results').replaceChildren();
        completionEl('confirm-body').replaceChildren();
        completionEl('confirm-dialog').close();
        document.getElementById('record-coverage-body').replaceChildren();
        document.getElementById('record-coverage-dialog').close();
        coverageTrigger = null;
        detailCache.clear();
        lastActivityView = "";
        activityVersion++;
        activityItems = [];
        activityEl("body").replaceChildren();
        activityEl("summary").textContent = "";
        activityEl("detail-body").replaceChildren();
        activityEl("detail").close();
        activityEl("filter-form").reset();
        activityEl("username").options.length = 1;
        activityEl("page-info").textContent = "1 / 1 페이지";
        activityEl("prev").disabled = activityEl("next").disabled = true;
        token = null;
        currentUser = null;
        localStorage.removeItem('token');
        userProfileBadge.classList.add('hidden');
        btnLogout.classList.add('hidden');
        document.querySelectorAll('.admin-only').forEach(el => el.classList.add('hidden'));
        document.querySelectorAll('.staff-only').forEach(el => el.classList.add('hidden'));
        dataStudioHeaderBar.classList.add('hidden');
        showLoginModal();
    }

    // Event Listeners Setup
    function setupEventListeners() {
        // Login Form
        formLogin.addEventListener('submit', async (e) => {
            e.preventDefault();
            loginErrorMsg.classList.add('hidden');
            const username = document.getElementById('login-username').value;
            const password = document.getElementById('login-password').value;

            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.detail || '로그인 실패');

                token = data.access_token;
                localStorage.setItem('token', token);
                currentUser = { username: data.username, name: data.name, role: data.role };
                await loadUserDisplayNames();
                updateUserUI();
                await loadTables();
                await loadRecentBooks();
                await loadRecentStudents();
                await loadBookStudyClassOptions();
                await loadBookSearchResults();
                await loadStudentSearchResults();
            } catch (err) {
                loginErrorMsg.textContent = err.message;
                loginErrorMsg.classList.remove('hidden');
            }
        });

        btnLogout.addEventListener('click', () => {
            if (token) fetch('/api/auth/logout', {method: 'POST', headers: {Authorization: `Bearer ${token}`}, keepalive: true}).catch(() => {});
            handleLogout();
        });

        // Sidebar Navigation Clicks
        document.querySelectorAll('.menu-nav-item').forEach(item => {
            item.addEventListener('click', () => {
                const view = item.getAttribute('data-view');
                switchView(view);
            });
        });

        // Table Selector Change (Data Studio)
        selectActiveTable.addEventListener('change', (e) => {
            if (e.target.value) {
                selectTable(e.target.value);
            }
        });

        // Data Studio Sub-tab Toggles
        subTabBtnGrid.addEventListener('click', () => switchDataSubtab('grid'));
        subTabBtnSchema.addEventListener('click', () => switchDataSubtab('schema'));

        // User Book Registration Form Submit
        formUserBookReg.addEventListener('submit', handleUserBookSubmit);
        bookTitleInput.addEventListener('input', debouncedBookSimilar);
        btnResetBookForm.addEventListener('click', () => {
            formUserBookReg.reset();
            userBookMsg.classList.add('hidden');
            clearBookSimilar();
        });
        btnRefreshRecent.addEventListener('click', loadRecentBooks);

        const materialType = document.getElementById('material-request-type');
        const materialForm = document.getElementById('form-book-material-request');
        const materialRateForm = document.getElementById('form-book-material-rate');
        if (materialType) materialType.addEventListener('change', toggleMaterialRequestType);
        if (materialForm) {
            materialForm.addEventListener('submit', submitBookMaterialRequest);
            document.getElementById('material-new-title').addEventListener('input', debouncedMaterialBookSimilar);
            document.getElementById('btn-reset-material-request').addEventListener('click', resetMaterialRequestForm);
            toggleMaterialRequestType();
        }
        if (materialRateForm) materialRateForm.addEventListener('submit', submitBookMaterialRate);

        // User Student Registration Form Submit
        formUserStudentReg.addEventListener('submit', handleUserStudentSubmit);
        studentNameInput.addEventListener('input', debouncedStudentSimilar);
        btnResetStudentForm.addEventListener('click', () => {
            formUserStudentReg.reset();
            userStudentMsg.classList.add('hidden');
            clearStudentSimilar();
            resetStudentQuizLink();
        });
        const studentQuizLinkSearch = document.getElementById('btn-student-quiz-link-search');
        if (studentQuizLinkSearch) studentQuizLinkSearch.addEventListener('click', searchStudentQuizLinks);
        const studentQuizLinkQuery = document.getElementById('student-quiz-link-q');
        if (studentQuizLinkQuery) studentQuizLinkQuery.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); searchStudentQuizLinks(); }
        });
        btnRefreshRecentStudents.addEventListener('click', loadRecentStudents);

        // Book Search & Filter Events
        btnDoBookSearch.addEventListener('click', () => {
            searchPage = 1;
            loadBookSearchResults(true);
        });

        bookSearchQ.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                searchPage = 1;
                loadBookSearchResults(true);
            }
        });

        function updateDualSlider(minEl, maxEl, labelEl, fillEl, evt) {
            if (!minEl || !maxEl || !labelEl) return;
            let minVal = (minEl.value !== '' && !isNaN(minEl.value)) ? parseInt(minEl.value) : 0;
            let maxVal = (maxEl.value !== '' && !isNaN(maxEl.value)) ? parseInt(maxEl.value) : 10;

            if (minVal > maxVal) {
                if (evt && evt.target === minEl) {
                    minEl.value = maxVal;
                    minVal = maxVal;
                } else {
                    maxEl.value = minVal;
                    maxVal = minVal;
                }
            }

            if (minVal === 0 && maxVal === 10) {
                labelEl.textContent = '0 ~ 10단계 (전체)';
            } else {
                labelEl.textContent = `${minVal}단계 ~ ${maxVal}단계`;
            }

            if (fillEl) {
                const left = (minVal / 10) * 100;
                const right = 100 - (maxVal / 10) * 100;
                fillEl.style.left = left + '%';
                fillEl.style.right = right + '%';
            }
        }

        document.querySelectorAll('.filter-target-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                searchPage = 1;
                loadBookSearchResults();
            });
        });

        if (filterVocaMin && filterVocaMax) {
            const handleVocaChange = (e) => {
                updateDualSlider(filterVocaMin, filterVocaMax, filterVocaVal, vocaRangeFill, e);
                searchPage = 1;
                loadBookSearchResults();
            };
            filterVocaMin.addEventListener('input', handleVocaChange);
            filterVocaMax.addEventListener('input', handleVocaChange);
        }

        if (filterLengthMin && filterLengthMax) {
            const handleLengthChange = (e) => {
                updateDualSlider(filterLengthMin, filterLengthMax, filterLengthVal, lengthRangeFill, e);
                searchPage = 1;
                loadBookSearchResults();
            };
            filterLengthMin.addEventListener('input', handleLengthChange);
            filterLengthMax.addEventListener('input', handleLengthChange);
        }

        filterChkQuiz.addEventListener('change', () => { searchPage = 1; updateMaterialFilterSummary(); loadBookSearchResults(); });
        filterChkReading.addEventListener('change', () => { searchPage = 1; updateMaterialFilterSummary(); loadBookSearchResults(); });
        filterChkWriting.addEventListener('change', () => { searchPage = 1; updateMaterialFilterSummary(); loadBookSearchResults(); });
        // 조건을 끄면 선택값도 지워 '켜짐 = 적용 중'으로 상태를 분명히 한다.
        filterMaterialMode.addEventListener('change', () => {
            if (!filterMaterialMode.checked) {
                document.querySelectorAll('.material-set-chk').forEach(chk => { chk.checked = false; });
            }
            syncMaterialCompositionMode();
            searchPage = 1;
            loadBookSearchResults();
        });
        filterChkPdf.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-value]');
            if (!button || button.getAttribute('aria-pressed') === 'true') return;
            setPdfToggleValue(filterChkPdf, button.dataset.value);
            searchPage = 1;
            updateMaterialFilterSummary();
            loadBookSearchResults();
        });
        [filterChkAdvanced, filterChkDebate, filterChkPaperbook, filterChkYes24, filterChkMillie].forEach(chk => chk.addEventListener('change', () => { searchPage = 1; updateMaterialFilterSummary(); loadBookSearchResults(); }));
        syncMaterialCompositionMode();

        bookStudyStudentQ.addEventListener('input', () => {
            clearTimeout(bookStudentSearchTimer);
            bookStudentSearchTimer = setTimeout(loadBookStudyStudentCandidates, 200);
        });
        bookStudyClassSelect.addEventListener('change', async () => {
            const feedback = createActionFeedback();
            const classId = bookStudyClassSelect.value;
            if (!classId) return;
            try {
                const data = await apiFetch(`/api/user/classes/${classId}`);
                (data.students || []).forEach(student => {
                    const id = String(student.row_id);
                    bookUnstudiedStudents.set(id, { id, name: student.Name || '', grade: student.Grade || '' });
                });
                renderBookUnstudiedStudents();
                searchPage = 1;
                await loadBookSearchResults();
            } catch (err) {
                feedback.show(`수업 학생을 추가하지 못했습니다: ${err.message}`, 'error');
            } finally {
                bookStudyClassSelect.value = '';
            }
        });
        bookStudyStudentResults.addEventListener('click', (e) => {
            const button = e.target.closest('.book-study-student-result');
            if (!button) return;
            bookUnstudiedStudents.set(button.dataset.id, { id: button.dataset.id, name: button.dataset.name, grade: button.dataset.grade });
            bookStudyStudentQ.value = '';
            bookStudyStudentResults.innerHTML = '';
            bookStudyStudentResults.classList.add('hidden');
            renderBookUnstudiedStudents();
            searchPage = 1;
            loadBookSearchResults();
        });
        bookStudyStudentChips.addEventListener('click', (e) => {
            const button = e.target.closest('[data-remove-book-study-student]');
            if (!button) return;
            bookUnstudiedStudents.delete(button.dataset.removeBookStudyStudent);
            renderBookUnstudiedStudents();
            searchPage = 1;
            loadBookSearchResults();
        });

        // 필터 레일을 접으면 검색창만 남기고 목록에 전체 폭을 내준다.
        btnToggleBookFilters?.addEventListener('click', () => {
            const collapsed = bookSearchView.classList.toggle('filters-collapsed');
            btnToggleBookFilters.setAttribute('aria-expanded', String(!collapsed));
            const label = btnToggleBookFilters.querySelector('span');
            if (label) label.textContent = collapsed ? '필터 보기' : '필터 숨기기';
        });

        btnResetFilters.addEventListener('click', () => {
            bookSearchQ.value = '';
            document.querySelectorAll('.filter-target-chk').forEach(chk => { chk.checked = false; });
            if (filterVocaMin && filterVocaMax) {
                filterVocaMin.value = 0;
                filterVocaMax.value = 10;
                updateDualSlider(filterVocaMin, filterVocaMax, filterVocaVal, vocaRangeFill);
            }
            if (filterLengthMin && filterLengthMax) {
                filterLengthMin.value = 0;
                filterLengthMax.value = 10;
                updateDualSlider(filterLengthMin, filterLengthMax, filterLengthVal, lengthRangeFill);
            }
            filterChkQuiz.checked = false;
            filterChkReading.checked = false;
            filterChkWriting.checked = false;
            if (filterMaterialMode) filterMaterialMode.checked = false;
            setPdfToggleValue(filterChkPdf, '');
            [filterChkAdvanced, filterChkDebate, filterChkPaperbook, filterChkYes24, filterChkMillie].forEach(chk => { chk.checked = false; });
            syncMaterialCompositionMode();
            bookUnstudiedStudents.clear();
            bookStudyStudentQ.value = '';
            bookStudyStudentResults.innerHTML = '';
            bookStudyStudentResults.classList.add('hidden');
            renderBookUnstudiedStudents();
            searchPage = 1;
            loadBookSearchResults();
        });

        btnSearchPrev.addEventListener('click', () => {
            if (searchPage > 1) {
                searchPage--;
                loadBookSearchResults();
            }
        });

        btnSearchNext.addEventListener('click', () => {
            if (searchPage < searchTotalPages) {
                searchPage++;
                loadBookSearchResults();
            }
        });

        // Student Search & Filter Events
        btnDoStudentSearch.addEventListener('click', () => {
            studentSearchPage = 1;
            loadStudentSearchResults(true);
        });

        studentSearchQ.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                studentSearchPage = 1;
                loadStudentSearchResults(true);
            }
        });

        studentFilterSex.addEventListener('change', () => {
            studentSearchPage = 1;
            loadStudentSearchResults();
        });

        studentFilterIncludeEnded.addEventListener('change', () => {
            studentSearchPage = 1;
            loadStudentSearchResults();
        });

        [studentFilterTeacherRecord, studentFilterContentRecord].forEach(filter => {
            filter.addEventListener('change', () => {
                studentSearchPage = 1;
                loadStudentSearchResults(true);
            });
        });

        btnResetStudentFilters.addEventListener('click', () => {
            resetStudentSearchFilters();
            loadStudentSearchResults();
        });

        btnStudentSearchPrev.addEventListener('click', () => {
            if (studentSearchPage > 1) {
                studentSearchPage--;
                loadStudentSearchResults();
            }
        });

        btnStudentSearchNext.addEventListener('click', () => {
            if (studentSearchPage < studentSearchTotalPages) {
                studentSearchPage++;
                loadStudentSearchResults();
            }
        });

        btnCloseDetailModal.addEventListener('click', () => modalBookDetail.classList.add('hidden'));
        btnCloseStudentDetailModal.addEventListener('click', () => modalStudentDetail.classList.add('hidden'));
        btnCloseStudentConsultationsModal.addEventListener('click', () => modalStudentConsultations.classList.add('hidden'));

        // Admin Book Delete Safety Modal Events
        btnCloseDeleteConfirm.addEventListener('click', () => modalDeleteConfirm.classList.add('hidden'));
        btnCancelDeleteConfirm.addEventListener('click', () => modalDeleteConfirm.classList.add('hidden'));

        // Admin Student Delete Safety Modal Events
        btnCloseStudentDeleteConfirm.addEventListener('click', () => modalStudentDeleteConfirm.classList.add('hidden'));
        btnCancelStudentDeleteConfirm.addEventListener('click', () => modalStudentDeleteConfirm.classList.add('hidden'));

        // Search in Admin Data View
        inputSearch.addEventListener('input', (e) => {
            searchQuery = e.target.value;
            if (searchQuery) {
                btnClearSearch.classList.remove('hidden');
            } else {
                btnClearSearch.classList.add('hidden');
            }
            currentPage = 1;
            selectedPkValues.clear();
            updateBatchDeleteUI();
            if (currentTable) loadTableData();
        });

        btnClearSearch.addEventListener('click', () => {
            inputSearch.value = '';
            searchQuery = '';
            btnClearSearch.classList.add('hidden');
            currentPage = 1;
            selectedPkValues.clear();
            updateBatchDeleteUI();
            if (currentTable) loadTableData();
        });

        // CSV Export for current table
        btnExportCsv.addEventListener('click', handleExportTableCsv);

        // Batch Delete
        btnBatchDelete.addEventListener('click', handleBatchDelete);

        // Data View Pagination
        btnPrevPage.addEventListener('click', () => {
            if (currentPage > 1) {
                currentPage--;
                selectedPkValues.clear();
                updateBatchDeleteUI();
                loadTableData();
            }
        });

        btnNextPage.addEventListener('click', () => {
            if (currentPage < totalPages) {
                currentPage++;
                selectedPkValues.clear();
                updateBatchDeleteUI();
                loadTableData();
            }
        });

        // SQL Console Events
        btnRunSql.addEventListener('click', handleRunSql);
        btnExportSqlCsv.addEventListener('click', handleExportSqlCsv);

        // Admin CRUD Modals
        btnAddRow.addEventListener('click', openAddModal);
        btnCloseCrudModal.addEventListener('click', () => modalCrud.classList.add('hidden'));
        btnCancelCrud.addEventListener('click', () => modalCrud.classList.add('hidden'));
        formCrud.addEventListener('submit', handleSaveCrud);

        // User Account Management Events
        btnOpenUserCreate.addEventListener('click', openUserCreateModal);
        btnCloseUserCreate.addEventListener('click', () => modalUserCreate.classList.add('hidden'));
        btnCancelUserCreate.addEventListener('click', () => modalUserCreate.classList.add('hidden'));
        formUserCreate.addEventListener('submit', handleUserCreate);

        btnCloseUserPw.addEventListener('click', () => modalUserPassword.classList.add('hidden'));
        btnCancelUserPw.addEventListener('click', () => modalUserPassword.classList.add('hidden'));
        formUserPassword.addEventListener('submit', handleUserPasswordReset);

        btnCloseUserDelete.addEventListener('click', () => modalUserDelete.classList.add('hidden'));
        btnCancelUserDelete.addEventListener('click', () => modalUserDelete.classList.add('hidden'));
        btnSubmitUserDelete.addEventListener('click', handleUserDelete);

        // Class List Search & Pagination
        if (btnDoClassSearch) {
            btnDoClassSearch.addEventListener('click', () => {
                classSearchPage = 1;
                loadClassSearchResults(true);
            });
        }
        if (classSearchQ) {
            classSearchQ.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    classSearchPage = 1;
                    loadClassSearchResults(true);
                }
            });
        }
        if (btnResetClassFilter) {
            btnResetClassFilter.addEventListener('click', () => {
                classSearchQ.value = '';
                classSearchPage = 1;
                loadClassSearchResults();
            });
        }
        if (btnClassSearchPrev) {
            btnClassSearchPrev.addEventListener('click', () => {
                if (classSearchPage > 1) {
                    classSearchPage--;
                    loadClassSearchResults();
                }
            });
        }
        if (btnClassSearchNext) {
            btnClassSearchNext.addEventListener('click', () => {
                if (classSearchPage < classSearchTotalPages) {
                    classSearchPage++;
                    loadClassSearchResults();
                }
            });
        }

        // 수업 보기 방식과 배지 이동 수정 모드
        applyClassViewMode();
        classViewOptions.forEach(button => {
            button.addEventListener('click', () => {
                const mode = button.dataset.classView;
                if (!CLASS_VIEW_MODES.includes(mode) || mode === classViewMode) return;
                classViewMode = mode;
                saveClassViewMode(mode);
                classSelectedMoveStudent = null;
                renderClassCards(currentClassResults);
                updateClassEditHint();
            });
        });
        if (chkClassEditMode) {
            chkClassEditMode.addEventListener('change', () => {
                classEditMode = chkClassEditMode.checked;
                applyClassEditMode();
            });
        }
        if (classPauseZone) {
            classPauseZone.addEventListener('dragover', handlePauseZoneDragOver);
            classPauseZone.addEventListener('dragleave', handlePauseZoneDragLeave);
            classPauseZone.addEventListener('drop', handlePauseZoneDrop);
            classPauseZone.addEventListener('click', handlePauseZoneClick);
            classPauseZone.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                if (!classEditMode || !classSelectedMoveStudent) return;
                event.preventDefault();
                toggleClassStudentPause(classSelectedMoveStudent);
            });
        }
        if (btnCancelClassStudentMove) btnCancelClassStudentMove.addEventListener('click', closeClassStudentMoveModal);
        if (btnCloseClassStudentMove) btnCloseClassStudentMove.addEventListener('click', closeClassStudentMoveModal);
        if (btnConfirmClassStudentMove) btnConfirmClassStudentMove.addEventListener('click', submitClassStudentMove);

        // Class Registration Form
        if (formUserClassReg) {
            formUserClassReg.addEventListener('submit', handleUserClassSubmit);
        }
        if (btnResetClassForm) {
            btnResetClassForm.addEventListener('click', () => {
                formUserClassReg.reset();
                if (classRegMsg) classRegMsg.classList.add('hidden');
                loadClassRegForm();
            });
        }
        if (classStudentFilter) {
            classStudentFilter.addEventListener('input', () => renderStudentCheckboxList(classStudentList, classStudentFilter, classRegSelectedStudentIds, classRegStudentSpecialIds, classSelectedCount, document.getElementById('class-selected-names')));
        }

        // Class Detail Modal Close
        if (btnCloseClassDetail) {
            btnCloseClassDetail.addEventListener('click', () => modalClassDetail.classList.add('hidden'));
        }

        // Class Delete Confirm Modal Events
        if (btnCloseClassDeleteConfirm) {
            btnCloseClassDeleteConfirm.addEventListener('click', () => modalClassDeleteConfirm.classList.add('hidden'));
        }
        if (btnCancelClassDeleteConfirm) {
            btnCancelClassDeleteConfirm.addEventListener('click', () => modalClassDeleteConfirm.classList.add('hidden'));
        }
        if (btnSubmitClassDeleteConfirm) {
            btnSubmitClassDeleteConfirm.addEventListener('click', handleClassDeleteSubmit);
        }
        if (inputConfirmDeleteClassName) {
            inputConfirmDeleteClassName.addEventListener('input', () => {
                btnSubmitClassDeleteConfirm.disabled = (inputConfirmDeleteClassName.value.trim() !== pendingClassDeleteName);
            });
        }

        // Class Batch StudyLog Registration
        if (classBatchSelect) {
            classBatchSelect.addEventListener('change', (e) => {
                const classId = parseInt(e.target.value || '0');
                // 수업을 변경할 때 이전 수업의 입력값이 새 수업에 남지 않도록 초기화한다.
                resetBatchRegView();
                if (classId > 0) {
                    loadClassBatchForm(classId);
                }
            });
        }
        document.getElementById('form-class-category')?.addEventListener('submit', submitClassCategory);
        document.getElementById('form-class-pay-rate')?.addEventListener('submit', submitClassPayRate);
        document.getElementById('form-special-pay-rate')?.addEventListener('submit', submitSpecialPayRate);
        if (formClassBatchStudyLog) {
            formClassBatchStudyLog.addEventListener('submit', handleBatchStudyLogSubmit);
        }
        if (btnToggleBatchPaused) btnToggleBatchPaused.addEventListener('click', toggleBatchPausedRows);
        if (batchIsCancelled) batchIsCancelled.addEventListener('change', updateBatchRegistrationMode);
        if (batchStudiedDay) {
            batchStudiedDay.addEventListener('change', handleBatchDateChange);
        }
        if (batchExtraStudentQ) {
            let batchExtraStudentTimer = null;
            batchExtraStudentQ.addEventListener('input', () => {
                clearTimeout(batchExtraStudentTimer);
                batchExtraStudentTimer = setTimeout(searchBatchExtraStudents, 250);
            });
            batchExtraStudentQ.addEventListener('focus', () => {
                if (!batchExtraStudentResults || batchExtraStudentResults.classList.contains('hidden')) searchBatchExtraStudents();
            });
        }
        if (batchExtraStudentResults) {
            batchExtraStudentResults.addEventListener('click', event => {
                const button = event.target.closest('.batch-extra-result');
                if (!button) return;
                const student = batchExtraStudentCandidates.find(item => Number(item.row_id || item.Id) === Number(button.dataset.rowId));
                if (student) addBatchExtraStudent(student);
            });
        }
        if (btnBatchCalendarPrev) btnBatchCalendarPrev.addEventListener('click', () => changeBatchCalendarMonth(-1));
        if (btnBatchCalendarNext) btnBatchCalendarNext.addEventListener('click', () => changeBatchCalendarMonth(1));
    }

    // 도서 등록과 승인 요청에서 같은 입력 항목을 읽는다.
    function collectBookFormData(form) {
        const formData = new FormData(form);
        return {
            Title: (formData.get('Title') || '').trim(),
            Author: (formData.get('Author') || '').trim(),
            Publisher: (formData.get('Publisher') || '').trim(),
            Subject: (formData.get('Subject') || '').trim(),
            Target: (formData.get('Target') || '').trim(),
            BookLength: parseInt(formData.get('BookLength')) || 0,
            Voca: parseInt(formData.get('Voca')) || 0,
            Metaphor: parseInt(formData.get('Metaphor')) || 0,
            HasQuiz: formData.get('HasQuiz') ? 1 : 0,
            HasReadingQuestion: formData.get('HasReadingQuestion') ? 1 : 0,
            HasReadingAnswer: formData.get('HasReadingAnswer') ? 1 : 0,
            HasWritingQuestion: formData.get('HasWritingQuestion') ? 1 : 0,
            HasWritingAnswer: formData.get('HasWritingAnswer') ? 1 : 0,
            HasAdvancedMaterial: formData.get('HasAdvancedMaterial') ? 1 : 0,
            HasDebateMaterial: formData.get('HasDebateMaterial') ? 1 : 0,
            IsPaperbookExist: formData.get('IsPaperbookExist') ? 1 : 0,
            IsPdfExist: Number(formData.get('IsPdfExist') || 0),
            IsYes24Exist: formData.get('IsYes24Exist') ? 1 : 0,
            IsMillieExist: formData.get('IsMillieExist') ? 1 : 0,
            Desc: (formData.get('Desc') || '').trim()
        };

    }

    // 새 도서 등록 처리
    async function handleUserBookSubmit(e) {
        e.preventDefault();
        userBookMsg.classList.add('hidden');
        const payload = collectBookFormData(formUserBookReg);

        if (!payload.Title || !payload.Author || !payload.Publisher) {
            userBookMsg.className = 'alert alert-danger';
            userBookMsg.textContent = '도서명, 저자, 출판사는 필수 입력 항목입니다.';
            userBookMsg.classList.remove('hidden');
            return;
        }

        try {
            const result = await apiFetch('/api/user/books', {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            userBookMsg.className = 'alert alert-success';
            userBookMsg.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${result.message}`;
            userBookMsg.classList.remove('hidden');

            formUserBookReg.reset();
            clearBookSimilar();
            await loadRecentBooks();
            if (isAdmin() && currentTable === 'Books') {
                await loadTableData();
            }
        } catch (err) {
            userBookMsg.className = 'alert alert-danger';
            userBookMsg.textContent = err.message;
            userBookMsg.classList.remove('hidden');
        }
    }

    const MATERIAL_FIELD_LABELS = { HasQuiz: '퀴즈', HasReadingQuestion: '독서 문제', HasReadingAnswer: '독서 답안', HasWritingQuestion: '글쓰기 문제', HasWritingAnswer: '글쓰기 답안', HasAdvancedMaterial: '심화 자료', HasDebateMaterial: '토론 자료', IsPdfExist: 'PDF 파일' };

    function toggleMaterialRequestType() {
        const isNew = document.getElementById('material-request-type').value === 'new_book';
        for (const [id, visible] of [['material-new-book-fields', isNew], ['material-existing-book-fields', !isNew], ['material-add-fields', !isNew]]) {
            const section = document.getElementById(id);
            section.classList.toggle('hidden', !visible);
            section.querySelectorAll('input, select, textarea').forEach(field => { field.disabled = !visible; });
        }
        clearMaterialBookSimilar();
    }

    function resetMaterialRequestForm() {
        document.getElementById('form-book-material-request').reset();
        document.getElementById('book-material-request-msg').classList.add('hidden');
        toggleMaterialRequestType();
    }

    function requestBookTitle(item) {
        return item.BookTitle || (item.BookData && item.BookData.Title) || '-';
    }

    async function submitBookMaterialRequest(e) {
        e.preventDefault();
        const msg = document.getElementById('book-material-request-msg');
        const requestType = document.getElementById('material-request-type').value;
        msg.classList.add('hidden');
        const isNew = requestType === 'new_book';
        const bookData = isNew ? collectBookFormData(e.target) : null;
        if (isNew && (!bookData.Title || !bookData.Author || !bookData.Publisher)) {
            msg.className = 'alert alert-danger';
            msg.textContent = '도서명, 저자, 출판사는 필수 입력 항목입니다.';
            return;
        }
        const fields = isNew
            ? Object.keys(MATERIAL_FIELD_LABELS).filter(field => bookData[field] > 0)
            : [...e.target.querySelectorAll('#material-add-fields input[name="material-field"]:checked')].map(el => el.value);
        const pdfStatus = isNew ? bookData.IsPdfExist : Number(document.getElementById('material-pdf-status').value);
        if (pdfStatus > 0 && !fields.includes('IsPdfExist')) fields.push('IsPdfExist');
        if (!isNew && !fields.length) {
            msg.className = 'alert alert-danger';
            msg.textContent = '추가할 자료 종류를 한 개 이상 선택해 주세요.';
            return;
        }
        const payload = { RequestType: requestType, BookCategory: document.getElementById('material-book-category').value, MaterialFields: fields };
        if (pdfStatus > 0) payload.PdfStatus = pdfStatus;
        if (isNew) payload.BookData = bookData;
        else payload.BookId = Number(document.getElementById('material-book-id').value);
        try {
            const result = await apiFetch('/api/user/book-material-requests', { method: 'POST', body: JSON.stringify(payload) });
            msg.className = 'alert alert-success'; msg.textContent = result.message; msg.classList.remove('hidden');
            e.target.reset(); toggleMaterialRequestType(); await loadBookMaterialRequests();
        } catch (err) { msg.className = 'alert alert-danger'; msg.textContent = err.message; msg.classList.remove('hidden'); }
    }

    async function loadBookMaterialRequests(forReview = false) {
        const feedback = createActionFeedback();
        const body = document.getElementById(forReview ? 'book-material-review-body' : 'book-material-request-body');
        if (!body) return;
        try {
            const data = await apiFetch('/api/user/book-material-requests');
            if (!data.requests.length) { body.innerHTML = `<tr><td colspan="${forReview ? 7 : 6}" class="text-center p-4">등록된 요청이 없습니다.</td></tr>`; return; }
            body.innerHTML = data.requests.map(item => {
                const fields = (item.MaterialFields || []).map(field => field === 'IsPdfExist' ? pdfStatusLabel(item.BookData?.IsPdfExist || 1) : MATERIAL_FIELD_LABELS[field] || field).join(', ') || '도서만 등록';
                const status = item.Status === 'pending' ? '대기' : item.Status === 'approved' ? '승인' : '반려';
                const details = item.Status === 'approved' ? `${item.ReviewedAt} · ${Number(item.ApprovedAmount || 0).toLocaleString()}원` : item.Status === 'rejected' ? item.RejectReason : '-';
                const deleteButton = isStaff() || (item.RequestedBy === currentUser.username && item.Status !== 'approved') ? ` <button type="button" class="btn btn-xs btn-danger btn-material-delete" data-id="${Number(item.Id)}">삭제</button>` : '';
                const dateEditor = forReview && isStaff() && item.Status !== 'pending' ? `<div class="material-review-date-editor"><label for="material-review-date-${Number(item.Id)}">처리 날짜</label><input id="material-review-date-${Number(item.Id)}" class="form-control" type="date" value="${escapeHtml((item.ReviewedAt || '').slice(0, 10))}" required><button type="button" class="btn btn-xs btn-outline btn-material-date-save" data-id="${Number(item.Id)}">날짜 저장</button></div>` : '';
                const review = (item.Status === 'pending' ? `<button class="btn btn-xs btn-success btn-material-approve" data-id="${item.Id}">승인</button> <button class="btn btn-xs btn-danger btn-material-reject" data-id="${item.Id}">반려</button>` : escapeHtml(details)) + dateEditor + deleteButton;
                return forReview ? `<tr data-list-key="${item.Id}"><td>${escapeHtml(item.CreatedAt || '')}</td><td>${escapeHtml(userName(item.RequestedBy))}</td><td>${escapeHtml(requestBookTitle(item))}</td><td>${escapeHtml(item.BookCategoryLabel)}</td><td>${escapeHtml(fields)}</td><td>${status}</td><td>${review}</td></tr>` : `<tr data-list-key="${item.Id}"><td>${escapeHtml(item.CreatedAt || '')}</td><td>${escapeHtml(requestBookTitle(item))}</td><td>${escapeHtml(item.BookCategoryLabel)}</td><td>${escapeHtml(fields)}</td><td>${status}</td><td>${escapeHtml(details)}${deleteButton}</td></tr>`;
            }).join('');
            body.querySelectorAll('.btn-material-delete').forEach(btn => btn.addEventListener('click', () => deleteBookMaterialRequest(btn.dataset.id, () => loadBookMaterialRequests(forReview))));
            if (forReview) {
                body.querySelectorAll('.btn-material-date-save').forEach(btn => btn.addEventListener('click', () => updateBookMaterialReviewDate(data.requests.find(item => Number(item.Id) === Number(btn.dataset.id)), btn)));
                body.querySelectorAll('.btn-material-approve').forEach(btn => btn.addEventListener('click', () => reviewBookMaterialRequest(btn.dataset.id, 'approved')));
                body.querySelectorAll('.btn-material-reject').forEach(btn => btn.addEventListener('click', () => reviewBookMaterialRequest(btn.dataset.id, 'rejected')));
            }
        } catch (err) {
            feedback.show(err.message, 'error'); body.innerHTML = `<tr><td colspan="7" class="text-center">${escapeHtml(err.message)}</td></tr>`; }
    }

    async function updateBookMaterialReviewDate(item, button) {
        const feedback = createActionFeedback();
        const input = document.getElementById(`material-review-date-${Number(item.Id)}`);
        if (!input.reportValidity()) return;
        const date = input.value;
        if (date === (item.ReviewedAt || '').slice(0, 10)) return;
        if (!(await feedback.confirm(`처리 날짜를 ${date}(으)로 변경할까요?\n승인된 자료 제작비의 정산월과 단가도 변경한 날짜를 기준으로 반영됩니다.`))) return;
        button.disabled = true;
        try {
            const result = await apiFetch(`/api/user/book-material-requests/${item.Id}/review-date`, { method: 'PUT', body: JSON.stringify({ ReviewedDate: date, ExpectedReviewedAt: item.ReviewedAt }) });
            feedback.show(result.message, 'success');
            await loadBookMaterialRequests(true);
        } catch (err) { feedback.show(err.message, 'error'); }
        finally { button.disabled = false; }
    }

    async function deleteBookMaterialRequest(id, refresh) {
        const feedback = createActionFeedback();
        if (!(await feedback.confirm('이 요청 내역을 삭제할까요? 승인된 요청은 제작비가 정산 합계에서 제외됩니다.\n등록된 도서·자료는 유지되며, 삭제한 요청은 복구할 수 없습니다.'))) return;
        try {
            const result = await apiFetch(`/api/user/book-material-requests/${id}`, { method: 'DELETE' });
            feedback.show(result.message, 'success');
            await refresh();
        } catch (err) { feedback.show(err.message, 'error'); }
    }

    async function reviewBookMaterialRequest(id, status) {
        const feedback = createActionFeedback();
        const RejectReason = status === 'rejected' ? window.prompt('반려 사유를 입력해 주세요.') : '';
        if (status === 'rejected' && !RejectReason) return;
        try { const result = await apiFetch(`/api/user/book-material-requests/${id}/review`, { method: 'POST', body: JSON.stringify({ Status: status, RejectReason }) }); feedback.show(result.message, 'success'); await loadBookMaterialRequests(true); }
        catch (err) { feedback.show(err.message, 'error'); }
    }

    async function submitBookMaterialRate(e) {
        e.preventDefault(); const msg = document.getElementById('book-material-rate-msg');
        try { const result = await apiFetch('/api/user/book-material-rates', { method: 'POST', body: JSON.stringify({ BookCategory: document.getElementById('material-rate-category').value, UnitAmount: Number(document.getElementById('material-rate-amount').value), EffectiveFrom: document.getElementById('material-rate-date').value }) }); msg.className = 'alert alert-success'; msg.textContent = result.message; msg.classList.remove('hidden'); await loadBookMaterialRates(); }
        catch (err) { msg.className = 'alert alert-danger'; msg.textContent = err.message; msg.classList.remove('hidden'); }
    }

    async function loadBookMaterialRates() {
        const feedback = createActionFeedback();
        const body = document.getElementById('book-material-rate-body'); if (!body) return;
        try { const data = await apiFetch('/api/user/book-material-rates'); body.innerHTML = data.rates.length ? data.rates.map(rate => `<tr><td>${rate.BookCategory === 'picture' ? '그림책' : '일반 도서'}</td><td>${Number(rate.UnitAmount).toLocaleString()}원</td><td>${escapeHtml(rate.EffectiveFrom)}</td></tr>`).join('') : '<tr><td colspan="3" class="text-center p-4">설정된 단가가 없습니다.</td></tr>'; }
        catch (err) {
            feedback.show(err.message, 'error'); body.innerHTML = `<tr><td colspan="3">${escapeHtml(err.message)}</td></tr>`; }
    }

    // 익명 시험 기록 연결: 이름으로 익명 응시 기록을 찾아 골라 두고, 학생을 만든 뒤 연결한다.
    const studentQuizLinkSelection = new Map();

    function resetStudentQuizLink() {
        studentQuizLinkSelection.clear();
        const results = document.getElementById('student-quiz-link-results');
        if (results) { results.innerHTML = ''; results.classList.add('hidden'); }
        const query = document.getElementById('student-quiz-link-q');
        if (query) query.value = '';
        renderStudentQuizLinkSelected();
    }

    function renderStudentQuizLinkSelected() {
        const box = document.getElementById('student-quiz-link-selected');
        if (!box) return;
        if (!studentQuizLinkSelection.size) {
            box.textContent = '연결할 기록을 고르지 않았습니다. (선택사항)';
            return;
        }
        const names = [...studentQuizLinkSelection.values()].map(item => `${item.name} ${item.exam_date || ''}`.trim());
        box.textContent = `연결할 기록 ${studentQuizLinkSelection.size}건: ${names.join(', ')}`;
    }

    async function searchStudentQuizLinks() {
        const query = (document.getElementById('student-quiz-link-q') || {}).value || '';
        const results = document.getElementById('student-quiz-link-results');
        if (!results) return;
        results.classList.remove('hidden');
        results.innerHTML = '<div class="text-muted">찾는 중...</div>';
        try {
            const data = await apiFetch('/api/user/quiz-anonymous?linked=no&limit=20&q=' + encodeURIComponent(query.trim()));
            const items = data.items || [];
            results.innerHTML = '';
            if (!items.length) {
                results.innerHTML = '<div class="text-muted">연결할 수 있는 익명 시험 기록이 없습니다.</div>';
                return;
            }
            items.forEach(item => {
                const row = document.createElement('label');
                row.className = 'student-quiz-link-item';
                const check = document.createElement('input');
                check.type = 'checkbox';
                check.checked = studentQuizLinkSelection.has(item.attempt_id);
                check.addEventListener('change', () => {
                    if (check.checked) studentQuizLinkSelection.set(item.attempt_id, item);
                    else studentQuizLinkSelection.delete(item.attempt_id);
                    renderStudentQuizLinkSelected();
                });
                row.appendChild(check);
                const text = document.createElement('span');
                text.innerHTML = `<strong>${escapeHtml(item.name)}</strong> · ${escapeHtml(item.exam_date || '')}`
                    + ` · ${escapeHtml(item.set_title || '')} · ${item.score || 0}/${item.max_score || 0}점`;
                row.appendChild(text);
                results.appendChild(row);
            });
        } catch (err) {
            results.innerHTML = `<div class="text-muted">${escapeHtml(err.message)}</div>`;
        }
    }

    async function linkStudentQuizRecords(studentRowId) {
        const attemptIds = [...studentQuizLinkSelection.keys()];
        if (!attemptIds.length) return null;
        return apiFetch('/api/user/quiz-anonymous/link', {
            method: 'POST',
            body: JSON.stringify({ student_row_id: studentRowId, attempt_ids: attemptIds })
        });
    }

    // User Student Registration Handler
    async function handleUserStudentSubmit(e) {
        e.preventDefault();
        userStudentMsg.classList.add('hidden');

        const formData = new FormData(formUserStudentReg);
        const payload = {
            Name: (formData.get('Name') || '').trim(),
            Sex: (formData.get('Sex') || '').trim(),
            Grade: (formData.get('Grade') || '').trim(),
            School: (formData.get('School') || '').trim(),
            Referrer: (formData.get('Referrer') || '').trim(),
            Description: (formData.get('Description') || '').trim(),
            IsClassEnded: formData.get('IsClassEnded') ? 1 : 0
        };

        if (!payload.Name) {
            userStudentMsg.className = 'alert alert-danger';
            userStudentMsg.textContent = '학생 이름은 필수 입력 항목입니다.';
            userStudentMsg.classList.remove('hidden');
            return;
        }

        try {
            const result = await apiFetch('/api/user/students', {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            let linkedQuizCount = 0;
            if (studentQuizLinkSelection.size && result.student_id) {
                try {
                    const linked = await linkStudentQuizRecords(result.student_id);
                    linkedQuizCount = linked && linked.linked ? linked.linked : 0;
                } catch (linkError) {
                    linkedQuizCount = 0;
                }
            }

            userStudentMsg.className = 'alert alert-success';
            userStudentMsg.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${result.message}`
                + (linkedQuizCount ? ` 익명 시험 기록 ${linkedQuizCount}건도 함께 연결했습니다.` : '');
            userStudentMsg.classList.remove('hidden');

            formUserStudentReg.reset();
            resetStudentQuizLink();
            const referrerSearch = document.getElementById('student-referrer-search');
            const referrerResults = document.getElementById('student-referrer-results');
            const referrerSelected = document.getElementById('student-referrer-selected');
            if (referrerSearch) referrerSearch.value = '';
            if (referrerResults) { referrerResults.innerHTML = ''; referrerResults.classList.add('hidden'); }
            if (referrerSelected) referrerSelected.textContent = '추천 학생을 검색해 선택해 주세요. (선택사항)';
            clearStudentSimilar();
            await loadRecentStudents();
            if (isAdmin() && currentTable === 'Students') {
                await loadTableData();
            }
        } catch (err) {
            userStudentMsg.className = 'alert alert-danger';
            userStudentMsg.textContent = err.message;
            userStudentMsg.classList.remove('hidden');
        }
    }

    // Load Recent Books Summary Card
    async function loadRecentBooks() {
        if (!token) return;
        try {
            recentBooksList.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 최근 도서 조회 중...</div>';
            const data = await apiFetch('/api/user/recent-books');
            const books = data.books;

            bindListQuickEdit('book', bookCardsGrid);
        if (books.length === 0) {
                recentBooksList.innerHTML = '<div class="empty-state" style="padding: 1.5rem 0.5rem;"><p>등록된 도서가 없습니다.</p></div>';
                return;
            }

            let html = '';
            books.forEach(b => {
                const title = escapeHtml(b.Title || '제목 없음');
                const author = escapeHtml(b.Author || '저자 미상');
                const publisher = escapeHtml(b.Publisher || '출판사 미상');
                html += `
                    <div class="recent-book-item">
                        <div class="recent-book-title" title="${title}"><i class="fa-solid fa-book" style="color: var(--success); margin-right: 0.3rem;"></i> ${title}</div>
                        <div class="recent-book-meta">
                            <span><i class="fa-solid fa-user"></i> ${author}</span>
                            <span><i class="fa-solid fa-building"></i> ${publisher}</span>
                        </div>
                    </div>
                `;
            });
            recentBooksList.innerHTML = html;
        } catch (err) {
            recentBooksList.innerHTML = `<div class="alert alert-danger" style="font-size: 0.75rem;">${err.message}</div>`;
        }
    }

    // Load Recent Students Summary Card
    async function loadRecentStudents() {
        if (!token) return;
        try {
            recentStudentsList.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 최근 학생 조회 중...</div>';
            const data = await apiFetch('/api/user/recent-students');
            const students = data.students;

            if (students.length === 0) {
                recentStudentsList.innerHTML = '<div class="empty-state" style="padding: 1.5rem 0.5rem;"><p>등록된 학생이 없습니다.</p></div>';
                return;
            }

            let html = '';
            students.forEach(s => {
                const name = escapeHtml(s.Name || '이름 없음');
                const sex = formatSex(s.Sex);
                const grade = formatGrade(s.Grade);
                html += `
                    <div class="recent-book-item">
                        <div class="recent-book-title" title="${name}"><i class="fa-solid fa-user-graduate" style="color: var(--primary); margin-right: 0.3rem;"></i> ${name} (${sex})</div>
                        <div class="recent-book-meta">
                            <span><i class="fa-solid fa-graduation-cap"></i> ${grade}</span>
                            ${s.Referrer ? `<span><i class="fa-solid fa-user-plus"></i> 추천: ${formatReferrer(s.Referrer)}</span>` : ''}
                        </div>
                    </div>
                `;
            });
            recentStudentsList.innerHTML = html;
        } catch (err) {
            recentStudentsList.innerHTML = `<div class="alert alert-danger" style="font-size: 0.75rem;">${err.message}</div>`;
        }
    }

    // StudyLog State & Elements
    let studylogSearchPage = 1;
    let studylogSearchLimit = 30;
    let studylogSearchTotalPages = 1;

    // StudyLog Registration Elements
    const formUserStudyLogReg = document.getElementById('form-user-studylog-reg');
    const userStudyLogMsg = document.getElementById('user-studylog-msg');
    const selectedStudentId = document.getElementById('selected-student-id');
    const selectedStudentDisplay = document.getElementById('selected-student-display');
    const btnOpenStudentPicker = document.getElementById('btn-open-student-picker');
    const previewSelectedStudent = document.getElementById('preview-selected-student');

    const selectedBookId = document.getElementById('selected-book-id');
    const selectedBookDisplay = document.getElementById('selected-book-display');
    const btnOpenBookPicker = document.getElementById('btn-open-book-picker');
    const previewSelectedBook = document.getElementById('preview-selected-book');

    const studylogDate = document.getElementById('studylog-date');
    const btnClearStudyLogCache = document.getElementById('btn-clear-studylog-cache');
    const recentStudyLogsList = document.getElementById('recent-studylogs-list');

    // Default Date to Today (한국 시간 기준)
    if (studylogDate && !studylogDate.value) {
        studylogDate.value = kstToday();
    }
    applyStudiedDayLimits();

    // Picker Modals Elements
    const modalStudentPicker = document.getElementById('modal-student-picker');
    const btnCloseStudentPicker = document.getElementById('btn-close-student-picker');
    const inputPickerStudentQ = document.getElementById('input-picker-student-q');
    const pickerStudentResults = document.getElementById('picker-student-results');

    const modalBookPicker = document.getElementById('modal-book-picker');
    const btnCloseBookPicker = document.getElementById('btn-close-book-picker');
    const inputPickerBookQ = document.getElementById('input-picker-book-q');
    const pickerBookResults = document.getElementById('picker-book-results');

    // StudyLog Search View Elements
    const studylogSearchQ = document.getElementById('studylog-search-q');
    const studylogFilterDate = document.getElementById('studylog-filter-date');
    const btnDoStudyLogSearch = document.getElementById('btn-do-studylog-search');
    const btnResetStudyLogFilter = document.getElementById('btn-reset-studylog-filter');
    const studylogSearchTotalCount = document.getElementById('studylog-search-total-count');
    const studylogSearchPaginationInfo = document.getElementById('studylog-search-pagination-info');
    const studylogCardsGrid = document.getElementById('studylog-cards-grid');
    const btnStudyLogSearchPrev = document.getElementById('btn-studylog-search-prev');
    const btnStudyLogSearchNext = document.getElementById('btn-studylog-search-next');
    const studylogSearchCurrentPageSpan = document.getElementById('studylog-search-current-page');
    const studylogSelectAll = document.getElementById('studylog-select-all');
    const studylogBulkSelectedCount = document.getElementById('studylog-bulk-selected-count');
    const btnOpenStudylogBulkDelete = document.getElementById('btn-open-studylog-bulk-delete');
    const modalStudylogBulkDelete = document.getElementById('modal-studylog-bulk-delete');
    const inputStudylogBulkDeleteConfirm = document.getElementById('input-studylog-bulk-delete-confirm');
    const btnSubmitStudylogBulkDelete = document.getElementById('btn-submit-studylog-bulk-delete');
    const studylogBulkDeleteError = document.getElementById('studylog-bulk-delete-error');
    const studylogBulkDeleteCount = document.getElementById('studylog-bulk-delete-count');
    const studylogBulkDeleteList = document.getElementById('studylog-bulk-delete-list');

    // StudyLog Detail Modal Elements
    const modalStudyLogDetail = document.getElementById('modal-studylog-detail');
    const btnCloseStudyLogDetail = document.getElementById('btn-close-studylog-detail');
    const modalStudyLogDetailTitle = document.getElementById('modal-studylog-detail-title');
    const modalStudyLogDetailActions = document.getElementById('modal-studylog-detail-actions');
    const modalStudyLogDetailBody = document.getElementById('modal-studylog-detail-body');

    // StudyLog Admin Safety Delete Modal Elements
    const modalStudyLogDeleteConfirm = document.getElementById('modal-studylog-delete-confirm');
    const btnCloseStudyLogDeleteConfirm = document.getElementById('btn-close-studylog-delete-confirm');
    const btnCancelStudyLogDeleteConfirm = document.getElementById('btn-cancel-studylog-delete-confirm');
    const btnSubmitStudyLogDeleteConfirm = document.getElementById('btn-submit-studylog-delete-confirm');

    // Global Event Delegation for Pickers & StudyLog Modals
    document.addEventListener('click', (e) => {
        const feedback = createActionFeedback(e);
        // Open Student Picker Modal
        const studentPickerOpener = e.target.closest('#btn-open-student-picker, #selected-student-display, #btn-open-picker-monthly-student');
        if (studentPickerOpener) {
            activeStudentPickerTarget = studentPickerOpener.id === 'btn-open-picker-monthly-student' ? 'monthly' : 'studylog';
            if (activeStudentPickerTarget === 'studylog' && currentUser?.role === 'teacher' && !document.getElementById('studylog-class')?.value) {
                feedback.show('담당 수업을 먼저 선택해 주세요.', 'warning');
                return;
            }
            const modal = document.getElementById('modal-student-picker');
            const inputQ = document.getElementById('input-picker-student-q');
            const footer = document.getElementById('picker-student-footer');
            if (inputQ) inputQ.value = '';
            if (footer) {
                if (activeStudentPickerTarget === 'monthly') {
                    footer.classList.add('hidden');
                } else {
                    footer.classList.remove('hidden');
                    updatePickerSelectCountBadge();
                }
            }
            if (modal) modal.classList.remove('hidden');
            loadPickerStudents();
            return;
        }

        // Close Student Picker Modal
        if (e.target.closest('#btn-close-student-picker')) {
            const modal = document.getElementById('modal-student-picker');
            if (modal) modal.classList.add('hidden');
            return;
        }

        // Student Picker Footer Buttons (Select All / Deselect All / Confirm)
        if (e.target.closest('#btn-picker-student-select-all')) {
            const container = document.getElementById('picker-student-results');
            if (container) {
                container.querySelectorAll('.btn-select-student-picker').forEach(btn => {
                    const idVal = btn.getAttribute('data-id');
                    const id = parseInt(idVal);
                    const name = btn.getAttribute('data-name');
                    const sex = btn.getAttribute('data-sex');
                    const grade = btn.getAttribute('data-grade');
                    const referrer = btn.getAttribute('data-referrer');
                    selectedStudentsMap.set(id, { id, name, sex, grade, referrer });
                });
                loadPickerStudents();
                updatePickerSelectCountBadge();
            }
            return;
        }

        if (e.target.closest('#btn-picker-student-deselect-all')) {
            selectedStudentsMap.clear();
            loadPickerStudents();
            updatePickerSelectCountBadge();
            return;
        }

        if (e.target.closest('#btn-picker-student-confirm')) {
            const modal = document.getElementById('modal-student-picker');
            if (modal) modal.classList.add('hidden');
            updateSelectedStudentsUI();
            return;
        }

        // Open Book Picker Modal (studylog-reg 기본 대상 + data-picker-target 지원)
        const bookPickerOpener = e.target.closest('#btn-open-book-picker, #selected-book-display, [data-picker-target="batch"]');
        if (bookPickerOpener) {
            activeBookPickerTarget = bookPickerOpener.getAttribute('data-picker-target') || 'studylog';
            const modal = document.getElementById('modal-book-picker');
            const inputQ = document.getElementById('input-picker-book-q');
            if (inputQ) inputQ.value = '';
            if (modal) modal.classList.remove('hidden');
            document.getElementById('batch-book-picker-footer')?.classList.remove('hidden');
            updateBookPickerCount();
            loadPickerBooks();
            return;
        }

        // Close Book Picker Modal
        if (e.target.closest('#btn-close-book-picker')) {
            const modal = document.getElementById('modal-book-picker');
            if (modal) modal.classList.add('hidden');
            return;
        }

        if (e.target.closest('#btn-confirm-batch-books')) {
            if (activeBookPickerTarget === 'batch') updateSelectedBatchBooksUI();
            else updateSelectedStudylogBooksUI();
            const modal = document.getElementById('modal-book-picker');
            if (modal) modal.classList.add('hidden');
            return;
        }

        // Clear StudyLog Form Cache
        if (e.target.closest('#btn-clear-studylog-cache')) {
            selectedStudentsMap.clear();
            updateSelectedStudentsUI();
            updatePickerSelectCountBadge();

            const bId = document.getElementById('selected-book-id');
            const bDisp = document.getElementById('selected-book-display');
            const bPrev = document.getElementById('preview-selected-book');
            const msg = document.getElementById('user-studylog-msg');

            selectedStudylogBooks.clear();
            if (bId) bId.value = '';
            if (bDisp) bDisp.value = '';
            if (bPrev) { bPrev.innerHTML = ''; bPrev.classList.add('hidden'); }
            if (msg) msg.classList.add('hidden');
            return;
        }

        // StudyLog Search Button
        if (e.target.closest('#btn-do-studylog-search')) {
            studylogSearchPage = 1;
            loadStudyLogSearchResults(true);
            return;
        }

        // Reset StudyLog Search Filter
        if (e.target.closest('#btn-reset-studylog-filter')) {
            const qInput = document.getElementById('studylog-search-q');
            const dateInput = document.getElementById('studylog-filter-date');
            if (qInput) qInput.value = '';
            if (dateInput) dateInput.value = '';
            studylogSearchPage = 1;
            loadStudyLogSearchResults();
            return;
        }

        // StudyLog Search Pagination
        if (e.target.closest('#btn-studylog-search-prev')) {
            if (studylogSearchPage > 1) {
                studylogSearchPage--;
                loadStudyLogSearchResults();
            }
            return;
        }

        if (e.target.closest('#btn-studylog-search-next')) {
            if (studylogSearchPage < studylogSearchTotalPages) {
                studylogSearchPage++;
                loadStudyLogSearchResults();
            }
            return;
        }

        // StudyLog bulk selection and delete modal
        if (e.target.closest('#btn-open-studylog-bulk-delete')) {
            openStudylogBulkDeleteModal();
            return;
        }
        if (e.target.closest('#btn-close-studylog-bulk-delete, #btn-cancel-studylog-bulk-delete')) {
            closeStudylogBulkDeleteModal();
            return;
        }

        // Close StudyLog Detail Modal
        if (e.target.closest('#btn-close-studylog-detail')) {
            const modal = document.getElementById('modal-studylog-detail');
            if (modal) modal.classList.add('hidden');
            return;
        }

        // Close StudyLog Delete Confirm Modal
        if (e.target.closest('#btn-close-studylog-delete-confirm, #btn-cancel-studylog-delete-confirm')) {
            const modal = document.getElementById('modal-studylog-delete-confirm');
            if (modal) modal.classList.add('hidden');
            return;
        }

        // Click on StudyLog Item Card
        const studylogCard = e.target.closest('.studylog-item-card');
        if (studylogCard) {
            const logId = studylogCard.getAttribute('data-log-id');
            if (logId) openStudyLogDetailModal(logId);
            return;
        }
    });

    // Realtime Search Input Events
    document.addEventListener('input', (e) => {
        if (e.target.id === 'input-studylog-bulk-delete-confirm') {
            updateStudylogBulkDeleteSubmitState();
        } else if (e.target.id === 'input-picker-student-q') {
            loadPickerStudents();
        } else if (e.target.id === 'input-picker-book-q') {
            loadPickerBooks();
        }
    });

    // Keydown Enter Event Delegation for Search Inputs
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            if (e.target.id === 'studylog-search-q' || e.target.id === 'studylog-filter-date') {
                e.preventDefault();
                studylogSearchPage = 1;
                loadStudyLogSearchResults();
            } else if (e.target.id === 'book-search-q') {
                e.preventDefault();
                searchPage = 1;
                loadBookSearchResults();
            } else if (e.target.id === 'student-search-q') {
                e.preventDefault();
                studentSearchPage = 1;
                loadStudentSearchResults();
            }
        }
    });

    // Form Submit Event Handler
    document.addEventListener('submit', (e) => {
        if (e.target.id === 'form-user-studylog-reg') {
            handleUserStudyLogSubmit(e);
        }
    });

    // Selected Students UI & Count Update Helpers
    function updateSelectedStudentsUI() {
        const elId = document.getElementById('selected-student-id');
        const elDisp = document.getElementById('selected-student-display');
        const elPrev = document.getElementById('preview-selected-student');

        const students = Array.from(selectedStudentsMap.values());
        if (students.length === 0) {
            if (elId) elId.value = '';
            if (elDisp) elDisp.value = '';
            if (elPrev) {
                elPrev.innerHTML = '';
                elPrev.classList.add('hidden');
            }
            document.getElementById('studylog-tuition-progress')?.classList.add('hidden');
            return;
        }

        const firstStudent = students[0];
        if (elId) elId.value = firstStudent.id;

        if (students.length === 1) {
            if (elDisp) elDisp.value = `${firstStudent.name} (${firstStudent.sex}) - 학년 ${firstStudent.grade}`;
        } else {
            if (elDisp) elDisp.value = `${firstStudent.name} 외 ${students.length - 1}명 (총 ${students.length}명 선택됨)`;
        }

        if (elPrev) {
            let chipsHtml = `
                <div class="preview-info" style="margin-bottom: 0.5rem;">
                    <div class="preview-title"><i class="fa-solid fa-circle-check"></i> 선택된 학생: 총 ${students.length}명</div>
                </div>
                <div class="selected-students-chips">
            `;
            students.forEach(s => {
                chipsHtml += `
                    <span class="student-chip">
                        <i class="fa-solid fa-user-graduate"></i> ${escapeHtml(s.name)} (${s.sex}, ${s.grade})
                        <span class="btn-remove-chip" data-id="${s.id}" title="선택 삭제">&times;</span>
                    </span>
                `;
            });
            chipsHtml += `</div>`;
            elPrev.innerHTML = chipsHtml;
            elPrev.classList.remove('hidden');

            elPrev.querySelectorAll('.btn-remove-chip').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const sIdStr = btn.getAttribute('data-id');
                    const sIdNum = parseInt(sIdStr);
                    selectedStudentsMap.delete(sIdNum);
                    selectedStudentsMap.delete(sIdStr);
                    updateSelectedStudentsUI();
                    updatePickerSelectCountBadge();
                    loadPickerStudents();
                });
            });
        }

        renderStudylogTuitionProgress(students);
    }

    async function renderStudylogTuitionProgress(students) {
        const box = document.getElementById('studylog-tuition-progress');
        if (!box) return;
        if (!students.length) { box.classList.add('hidden'); return; }
        try {
            const progresses = await Promise.all(students.map(s => apiFetch(`/api/user/students/${s.id}/tuition-progress`)));
            box.className = 'alert alert-info';
            box.innerHTML = progresses.map((p, i) => p.has_payment
                ? (p.next_lesson > p.total_lessons
                    ? `<div><strong>${escapeHtml(students[i].name)}</strong>: 결제 ${p.total_lessons}회를 모두 사용해 <strong>새 주기 ${p.next_lesson - p.total_lessons}차시</strong> 수업을 등록합니다.</div>`
                    : `<div><strong>${escapeHtml(students[i].name)}</strong>: 총 ${p.total_lessons}회 중 <strong>${p.next_lesson}번째 수업</strong> 등록 · 등록 후 잔여 ${p.remaining_lessons - 1}회</div>`)
                : `<div><strong>${escapeHtml(students[i].name)}</strong>: 유효한 결제 정보가 없습니다.</div>`).join('');
            box.classList.remove('hidden');
        } catch (_) { box.classList.add('hidden'); }
    }

    function updatePickerSelectCountBadge() {
        const badge = document.getElementById('picker-student-select-count');
        if (badge) {
            badge.textContent = `${selectedStudentsMap.size}명`;
        }
    }

    function recentPickerBadge(item, query, label = '학생') {
        return !query && item.RecentStudyLogId != null
            ? `<span class="tag-badge primary" title="최근 등록한 학습 기록 기준">최근 선택한 ${label}</span>` : '';
    }

    let studentPickerRequestId = 0;
    let monthlyStudentSelectionSave = Promise.resolve();

    // 학생 검색과 월말보고의 최근 선택을 표시한다.
    async function loadPickerStudents() {
        const feedback = createActionFeedback();
        const container = document.getElementById('picker-student-results');
        const inputQ = document.getElementById('input-picker-student-q');
        if (!container) return;
        const requestId = ++studentPickerRequestId;
        const pickerTarget = activeStudentPickerTarget;
        const isMonthly = pickerTarget === 'monthly';
        document.querySelector('#modal-student-picker .modal-header h3').textContent = isMonthly ? '월말보고 학생 선택' : '학습할 학생 선택';
        const recentContainer = document.getElementById('picker-monthly-recent-students');
        document.getElementById('modal-student-picker').classList.toggle('monthly-picker', isMonthly);
        document.getElementById('monthly-recent-students-column').classList.toggle('hidden', !isMonthly);

        try {
            container.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 검색 중...</div>';
            const q = inputQ ? inputQ.value.trim() : '';
            const queryParams = new URLSearchParams();
            if (q) queryParams.set('q', q);
            if (activeStudentPickerTarget === 'studylog' && currentUser?.role === 'teacher') {
                const classId = document.getElementById('studylog-class')?.value;
                if (classId) queryParams.set('class_id', classId);
            }
            if (isMonthly) {
                recentContainer.innerHTML = '<div class="loading-spinner">최근 선택한 학생 조회 중...</div>';
                await monthlyStudentSelectionSave;
            }
            const data = await apiFetch(`/api/user/picker/students${queryParams.toString() ? '?' + queryParams.toString() : ''}`);
            const recent = isMonthly ? await apiFetch('/api/user/monthly-report/recent-students') : { students: [] };
            if (requestId !== studentPickerRequestId || activeStudentPickerTarget !== pickerTarget || inputQ.value.trim() !== q) return;
            function renderStudents(target, students, emptyMessage) {

                if (students.length === 0) {
                    target.innerHTML = `<div class="empty-state"><p>${emptyMessage}</p></div>`;
                    return;
                }

                let html = '';
                students.forEach(s => {
                    const sId = parseInt(s.row_id || s.Id);
                    const name = escapeHtml(s.Name || '이름 없음');
                    const sex = formatSex(s.Sex);
                    const grade = formatGrade(s.Grade);
                    const referrer = formatReferrer(s.Referrer);
                    const isSelected = activeStudentPickerTarget === 'studylog' && selectedStudentsMap.has(sId);


                    html += `
                        <div class="picker-item-row ${isSelected ? 'selected' : ''}" data-row-id="${sId}">
                            <div class="item-main">
                                <div class="item-title"><i class="fa-solid fa-user-graduate" style="color: var(--primary);"></i> ${name} (${sex}) ${isMonthly ? '' : recentPickerBadge(s, q, '학생')}</div>
                                <div class="item-sub">학년: ${grade}${s.Referrer ? ' · 추천: ' + referrer : ''} | ID: #${sId}</div>
                            </div>
                            <button type="button" class="btn btn-sm ${isSelected ? 'btn-success' : 'btn-outline-primary'} btn-select-student-picker"
                                    data-id="${sId}" data-name="${name}" data-sex="${sex}" data-grade="${grade}" data-referrer="${referrer}">
                                <i class="fa-solid fa-${isSelected ? 'check' : 'plus'}"></i> ${isSelected ? '선택됨' : '선택'}
                            </button>
                        </div>
                    `;
                });
                target.innerHTML = html;

                target.querySelectorAll('.btn-select-student-picker').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const id = parseInt(btn.getAttribute('data-id'));
                        const name = btn.getAttribute('data-name');
                        const sex = btn.getAttribute('data-sex');
                        const grade = btn.getAttribute('data-grade');
                        const referrer = btn.getAttribute('data-referrer');

                        if (activeStudentPickerTarget === 'monthly') {
                            const monthlySelect = document.getElementById('monthly-report-student-select');
                            const elModal = document.getElementById('modal-student-picker');
                            if (monthlySelect) {
                                monthlySelect.value = String(id);
                                monthlySelect.dispatchEvent(new Event('change'));
                            }
                            if (elModal) elModal.classList.add('hidden');
                            activeStudentPickerTarget = 'studylog';
                            return;
                        }

                        // Studylog multi selection toggle
                        if (selectedStudentsMap.has(id)) {
                            selectedStudentsMap.delete(id);
                        } else {
                            selectedStudentsMap.set(id, { id, name, sex, grade, referrer });
                        }

                        loadPickerStudents();
                        updatePickerSelectCountBadge();
                    });
                });
            }
            renderStudents(container, data.students || [], '검색 조건에 맞는 학생이 없습니다.');
            if (isMonthly) renderStudents(recentContainer, recent.students || [], '월말보고에서 선택한 본인 수업 학생이 아직 없습니다.');
        } catch (err) {
            if (requestId !== studentPickerRequestId) return;
            if (isMonthly) recentContainer.innerHTML = '<div class="empty-state">최근 학생 목록을 불러오지 못했습니다. 다시 열어 주세요.</div>';
            feedback.show(err.message, 'error');
            container.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    let bookPickerRequestId = 0;

    // 도서 검색과 본인의 최근 수업 도서를 독립된 컬럼에 표시한다.
    async function loadPickerBooks() {
        const feedback = createActionFeedback();
        const container = document.getElementById('picker-book-results');
        const inputQ = document.getElementById('input-picker-book-q');
        if (!container) return;
        const requestId = ++bookPickerRequestId;
        const recentContainer = document.getElementById('picker-book-recent');
        const containers = [container, recentContainer];

        try {
            containers.forEach(el => { el.innerHTML = '<div class="loading-spinner">도서 목록 조회 중...</div>'; });
            const q = inputQ ? inputQ.value.trim() : '';
            const pickerTarget = activeBookPickerTarget;
            const pickerClassId = pickerTarget === 'batch' ? classBatchSelect.value : '';
            const params = new URLSearchParams();
            if (q) params.set('q', q);
            if (pickerClassId) params.set('class_id', pickerClassId);
            const data = await apiFetch(`/api/user/picker/books?${params}`);
            if (requestId !== bookPickerRequestId || inputQ.value.trim() !== q || activeBookPickerTarget !== pickerTarget || (pickerTarget === 'batch' && classBatchSelect.value !== pickerClassId)) return;
            function renderBooks(target, books, emptyMessage) {
                if (!books.length) {
                    target.innerHTML = `<div class="empty-state"><p>${emptyMessage}</p></div>`;
                    return;
                }

                let html = '';
                books.forEach(b => {
                    const bId = b.row_id || b.Id;
                    const title = escapeHtml(b.Title || '제목 없음');
                    const author = escapeHtml(b.Author || '저자 미상');
                    const publisher = escapeHtml(b.Publisher || '출판사 미상');
                    const subject = escapeHtml(b.Subject || '분야 미상');
                    const activeBooks = activeBookPickerTarget === 'batch' ? selectedBatchBooks : selectedStudylogBooks;
                    const isBatchSelected = activeBooks.has(String(bId));
                    html += `
                        <div class="picker-item-row ${isBatchSelected ? 'selected' : ''}">
                            <div class="item-main">
                                <div class="item-title"><i class="fa-solid fa-book" style="color: var(--success);"></i> ${title} </div>
                                <div class="item-sub">저자: ${author} | 출판사: ${publisher} | 분야: ${subject} | ID: #${bId}</div>
                            </div>
                            <button type="button" class="btn btn-sm btn-success btn-select-book-picker"
                                    data-id="${bId}" data-title="${title}" data-author="${author}" data-publisher="${publisher}">
                                <i class="fa-solid ${isBatchSelected ? 'fa-minus' : 'fa-check'}"></i> ${isBatchSelected ? '해제' : '선택'}
                            </button>
                        </div>
                    `;
                });
                target.innerHTML = html;

                target.querySelectorAll('.btn-select-book-picker').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const id = btn.getAttribute('data-id');
                        const title = btn.getAttribute('data-title');
                        const author = btn.getAttribute('data-author');
                        const publisher = btn.getAttribute('data-publisher');

                        const selectedBooks = activeBookPickerTarget === 'batch' ? selectedBatchBooks : selectedStudylogBooks;
                        if (selectedBooks.has(String(id))) selectedBooks.delete(String(id));
                        else selectedBooks.set(String(id), { id: Number(id), title, author, publisher });
                        updateBookPickerCount();
                        renderColumns();
                    });
                });
            }
            function renderColumns() {
                renderBooks(container, data.books || [], '검색 조건에 맞는 도서가 없습니다.');
                renderBooks(recentContainer, data.recent_books || [], '내가 진행한 수업의 도서가 아직 없습니다.');
            }
            renderColumns();
        } catch (err) {
            if (requestId !== bookPickerRequestId) return;
            feedback.show(err.message, 'error');
            containers.forEach(el => { el.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`; });
        }
    }

    // Load Student Options for Registration Dropdown
    async function loadStudentOptions() {
        const select = document.getElementById('studylog-student-id');
        if (!select) return;
        try {
            const data = await apiFetch('/api/user/students-options');
            const students = data.students || [];
            if (students.length === 0) {
                select.innerHTML = '<option value="">등록된 학생이 없습니다</option>';
                return;
            }
            let html = '<option value="">-- 학습할 학생을 선택해 주세요 --</option>';
            students.forEach(s => {
                const sId = s.row_id || s.Id;
                const name = escapeHtml(s.Name || '이름 없음');
                const sex = formatSex(s.Sex);
                const birthday = formatBirthday(s.Birthday);
                html += `<option value="${sId}">${name} (${sex}) - 生 ${birthday} [#${sId}]</option>`;
            });
            const curVal = select.value;
            select.innerHTML = html;
            if (curVal) select.value = curVal;
        } catch (err) {
            select.innerHTML = `<option value="">학생 로딩 실패: ${err.message}</option>`;
        }
    }

    // Load Book Options for Registration Dropdown
    async function loadBookOptions() {
        const select = document.getElementById('studylog-book-id');
        if (!select) return;
        try {
            const data = await apiFetch('/api/user/books-options');
            const books = data.books || [];
            if (books.length === 0) {
                select.innerHTML = '<option value="">등록된 도서가 없습니다</option>';
                return;
            }
            let html = '<option value="">-- 학습할 도서를 선택해 주세요 --</option>';
            books.forEach(b => {
                const bId = b.row_id || b.Id;
                const title = escapeHtml(b.Title || '제목 없음');
                const author = escapeHtml(b.Author || '저자 미상');
                const publisher = escapeHtml(b.Publisher || '출판사 미상');
                html += `<option value="${bId}">${title} (저자: ${author} / 출판사: ${publisher}) [#${bId}]</option>`;
            });
            const curVal = select.value;
            select.innerHTML = html;
            if (curVal) select.value = curVal;
        } catch (err) {
            select.innerHTML = `<option value="">도서 로딩 실패: ${err.message}</option>`;
        }
    }

    // Handle StudyLog Form Submit (With Multiple Students Selection Caching!)
    async function handleUserStudyLogSubmit(e) {
        e.preventDefault();
        const userStudyLogMsg = document.getElementById('user-studylog-msg');
        const studylogDate = document.getElementById('studylog-date');

        if (userStudyLogMsg) userStudyLogMsg.classList.add('hidden');

        const studentIds = Array.from(selectedStudentsMap.keys()).map(id => parseInt(id)).filter(id => id > 0);
        const bookIds = Array.from(selectedStudylogBooks.values()).map(book => book.id);
        const dateVal = studylogDate ? studylogDate.value : '';

        if (studentIds.length === 0) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = '학습할 학생을 1명 이상 선택해 주세요.';
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }

        if (bookIds.length === 0) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = '학습할 도서를 선택해 주세요.';
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }

        if (!dateVal) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = '학습 수행 일자를 입력해 주세요.';
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }

        const futureDayWarning = studiedDayFutureWarning(dateVal);
        if (futureDayWarning) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = futureDayWarning;
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }

        const descEl = document.getElementById('studylog-desc');
        const desc = descEl ? descEl.value.trim() : '';
        const contentEl = document.getElementById('studylog-content');
        const content = contentEl ? contentEl.value.trim() : '';
        const specialEl = document.getElementById('studylog-special');
        const isSpecial = specialEl ? specialEl.checked : false;
        const classId = parseInt(document.getElementById('studylog-class')?.value || '0') || null;
        const actualTeacherUsername = document.getElementById('studylog-actual-teacher')?.value || '';
        const payrollCategoryId = parseInt(document.getElementById('studylog-payroll-category')?.value || '0') || null;
        if (currentUser?.role === 'teacher' && !classId) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = '담당 수업을 선택해 주세요.';
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }
        if (!classId && payrollCategoryId && !actualTeacherUsername) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = '정산 카테고리를 지정하려면 실제 진행 선생님을 선택해 주세요.';
                userStudyLogMsg.classList.remove('hidden');
            }
            return;
        }

        const payload = {
            StudentIds: studentIds,
            StudentId: studentIds[0], // 하위 호환용
            BookIds: bookIds,
            BookId: bookIds[0], // 하위 호환용
            StudiedDay: dateVal,
            IsSpecial: isSpecial,
            LessonContent: content,
            Description: desc,
            ClassId: classId,
            PayrollCategoryId: classId ? null : payrollCategoryId,
            ActualTeacherUsername: actualTeacherUsername
        };

        try {
            const result = await apiFetch('/api/user/studylogs', {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-success';
                userStudyLogMsg.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${result.message} (선택된 학생·도서·날짜가 그대로 유지되어 연속 등록이 가능합니다)`;
                userStudyLogMsg.classList.remove('hidden');
            }

            // NOTE: Do NOT reset the form! Selected student, book, and date remain intact!
            await loadRecentStudyLogs();
            if (isAdmin() && currentTable === 'StudyLogs') {
                await loadTableData();
            }
        } catch (err) {
            if (userStudyLogMsg) {
                userStudyLogMsg.className = 'alert alert-danger';
                userStudyLogMsg.textContent = err.message;
                userStudyLogMsg.classList.remove('hidden');
            }
        }
    }

    // Load Recent StudyLogs Summary Card
    async function loadRecentStudyLogs() {
        if (!token) return;
        try {
            recentStudyLogsList.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 최근 학습 기록 조회 중...</div>';
            const data = await apiFetch('/api/user/recent-studylogs');
            const logs = data.studylogs;

            if (logs.length === 0) {
                recentStudyLogsList.innerHTML = '<div class="empty-state" style="padding: 1.5rem 0.5rem;"><p>등록된 학습 기록이 없습니다.</p></div>';
                return;
            }

            let html = '';
            logs.forEach(l => {
                const sName = escapeHtml(l.StudentName || '학생 미상');
                const bTitle = escapeHtml(l.BookTitle || '도서 미상');
                const day = escapeHtml(l.StudiedDay || '일자 미상');
                const sRef = l.StudentReferrer ? ' · 추천: ' + formatReferrer(l.StudentReferrer) : '';
                html += `
                    <div class="recent-book-item">
                        <div class="recent-book-title" title="${sName} - ${bTitle}">
                            <i class="fa-solid fa-book-bookmark" style="color: var(--warning); margin-right: 0.3rem;"></i> <strong>${sName}</strong>${sRef}: ${bTitle}
                        </div>
                        <div class="recent-book-meta">
                            <span><i class="fa-solid fa-calendar-check"></i> ${day}</span>
                            ${l.IsSpecial ? '<span class="badge" style="background: rgba(245, 158, 11, 0.2); color: var(--warning); border: 1px solid rgba(245, 158, 11, 0.35);"><i class="fa-solid fa-star"></i> 특강</span>' : ''}
                        </div>
                    </div>
                `;
            });
            recentStudyLogsList.innerHTML = html;
        } catch (err) {
            recentStudyLogsList.innerHTML = `<div class="alert alert-danger" style="font-size: 0.75rem;">${err.message}</div>`;
        }
    }

    let studylogSortBy = 'row_id';
    let studylogSortDirection = 'desc';
    let studylogBulkSelected = new Map();
    let studylogBulkDeleteSnapshot = [];
    let isStudylogBulkDeleting = false;
    let studylogSearchTotalCountValue = 0;
    let studylogSearchRequestId = 0;

    function clearStudylogBulkSelection() {
        studylogBulkSelected.clear();
        document.querySelectorAll('.studylog-row-select').forEach(input => { input.checked = false; });
        updateStudylogBulkSelectionUI();
    }

    function updateStudylogBulkSelectionUI() {
        const selectedCount = studylogBulkSelected.size;
        if (studylogBulkSelectedCount) studylogBulkSelectedCount.textContent = `현재 페이지에서 ${selectedCount}건 선택됨`;
        if (btnOpenStudylogBulkDelete) btnOpenStudylogBulkDelete.disabled = selectedCount < 1 || selectedCount > 50;
        const transferButton = document.getElementById('btn-open-studylog-bulk-transfer');
        if (transferButton) transferButton.disabled = !isStaff() || selectedCount < 1 || selectedCount > 50;
        const selectable = Array.from(document.querySelectorAll('.studylog-row-select:not(:disabled)'));
        const selectedOnPage = selectable.filter(input => input.checked).length;
        if (studylogSelectAll) {
            studylogSelectAll.disabled = selectable.length === 0;
            studylogSelectAll.checked = selectable.length > 0 && selectedOnPage === selectable.length;
            studylogSelectAll.indeterminate = selectedOnPage > 0 && selectedOnPage < selectable.length;
        }
    }

    function syncStudylogRowSelection(input) {
        const logId = Number(input.value);
        if (!Number.isInteger(logId) || logId <= 0) return;
        if (input.checked) {
            studylogBulkSelected.set(logId, { id: logId, studentName: input.dataset.studentName || '학생 미상', bookTitle: input.dataset.bookTitle || '도서 미상', studiedDay: input.dataset.studiedDay || '일자 미상' });
        } else {
            studylogBulkSelected.delete(logId);
        }
        updateStudylogBulkSelectionUI();
    }

    function resetStudylogBulkDeleteModal() {
        studylogBulkDeleteSnapshot = [];
        inputStudylogBulkDeleteConfirm.value = '';
        inputStudylogBulkDeleteConfirm.disabled = false;
        studylogBulkDeleteError.textContent = '';
        studylogBulkDeleteError.classList.add('hidden');
        btnSubmitStudylogBulkDelete.disabled = true;
    }

    function openStudylogBulkDeleteModal() {
        if (isStudylogBulkDeleting || studylogBulkSelected.size < 1 || studylogBulkSelected.size > 50) return;
        resetStudylogBulkDeleteModal();
        studylogBulkDeleteSnapshot = Array.from(studylogBulkSelected.values());
        studylogBulkDeleteCount.textContent = `${studylogBulkDeleteSnapshot.length}건을 삭제합니다.`;
        studylogBulkDeleteList.innerHTML = studylogBulkDeleteSnapshot.map(item => `<div class="studylog-bulk-delete-item"><strong>#${item.id}</strong><span>${escapeHtml(item.studentName)}</span><span>${escapeHtml(item.bookTitle)}</span><time>${escapeHtml(item.studiedDay)}</time></div>`).join('');
        modalStudylogBulkDelete.classList.remove('hidden');
        inputStudylogBulkDeleteConfirm.focus();
    }

    function closeStudylogBulkDeleteModal() {
        if (isStudylogBulkDeleting) return;
        modalStudylogBulkDelete.classList.add('hidden');
        resetStudylogBulkDeleteModal();
    }

    function updateStudylogBulkDeleteSubmitState() {
        btnSubmitStudylogBulkDelete.disabled = isStudylogBulkDeleting || studylogBulkDeleteSnapshot.length < 1 || inputStudylogBulkDeleteConfirm.value !== '선택한 기록 삭제';
    }

    btnSubmitStudylogBulkDelete?.addEventListener('click', async () => {
        if (isStudylogBulkDeleting || inputStudylogBulkDeleteConfirm.value !== '선택한 기록 삭제') return;
        const logIds = studylogBulkDeleteSnapshot.map(item => item.id).filter(id => Number.isInteger(id) && id > 0);
        if (logIds.length < 1 || logIds.length > 50 || logIds.length !== studylogBulkDeleteSnapshot.length) return;
        isStudylogBulkDeleting = true;
        inputStudylogBulkDeleteConfirm.disabled = true;
        btnSubmitStudylogBulkDelete.disabled = true;
        try {
            await apiFetch('/api/user/studylogs/bulk-delete', { method: 'POST', body: JSON.stringify({ log_ids: logIds, confirmation: '선택한 기록 삭제' }) });
            modalStudylogBulkDelete.classList.add('hidden');
            resetStudylogBulkDeleteModal();
            const remainingCount = Math.max(0, studylogSearchTotalCountValue - logIds.length);
            const lastValidPage = Math.max(1, Math.ceil(remainingCount / studylogSearchLimit));
            if (studylogSearchPage > lastValidPage) studylogSearchPage = lastValidPage;
            clearStudylogBulkSelection();
            createActionFeedback().show(`${logIds.length}건의 학습 기록을 삭제했습니다.`, 'success');
            await Promise.all([loadStudyLogSearchResults(), loadRecentStudyLogs()]);
        } catch (err) {
            studylogBulkDeleteError.textContent = `삭제 요청을 완료하지 못했습니다. ${err.message} 통신 오류인 경우 이미 처리되었을 수 있으므로, 취소 후 목록을 새로고침하여 확인하고 다시 선택해 주세요.`;
            studylogBulkDeleteSnapshot = [];
            clearStudylogBulkSelection();
            studylogBulkDeleteError.classList.remove('hidden');
            inputStudylogBulkDeleteConfirm.value = '';
            inputStudylogBulkDeleteConfirm.disabled = false;
            updateStudylogBulkDeleteSubmitState();
        } finally {
            isStudylogBulkDeleting = false;
            if (!modalStudylogBulkDelete.classList.contains('hidden')) {
                inputStudylogBulkDeleteConfirm.disabled = false;
                updateStudylogBulkDeleteSubmitState();
            }
        }
    });

    // 선택 기록 학생 이동: 삭제 선택 상태를 공유하되 이동 대상은 열 때 고정한다.
    const transferModal = document.getElementById('modal-studylog-bulk-transfer');
    const transferConfirm = document.getElementById('studylog-transfer-confirm');
    const transferSubmit = document.getElementById('btn-submit-studylog-bulk-transfer');
    const transferQuery = document.getElementById('studylog-transfer-student-q');
    const transferResults = document.getElementById('studylog-transfer-student-results');
    const transferTargetLabel = document.getElementById('studylog-transfer-target');
    const transferError = document.getElementById('studylog-transfer-error');
    let studylogTransferSnapshot = [];
    let studylogTransferTarget = null;
    let studylogTransferBusy = false;
    let studylogTransferSearchId = 0;

    function updateStudylogTransferSubmit() {
        if (transferSubmit) transferSubmit.disabled = studylogTransferBusy || !isStaff() || !studylogTransferTarget || !studylogTransferSnapshot.length || transferConfirm.value !== '선택한 기록 이동';
    }

    function closeStudylogBulkTransferModal() {
        if (!transferModal || studylogTransferBusy) return;
        transferModal.classList.add('hidden');
        studylogTransferSearchId++;
        studylogTransferSnapshot = [];
        studylogTransferTarget = null;
        transferConfirm.value = '';
        updateStudylogTransferSubmit();
    }

    function openStudylogBulkTransferModal() {
        if (!isStaff() || studylogTransferBusy || isStudylogBulkDeleting || studylogBulkSelected.size < 1 || studylogBulkSelected.size > 50) return;
        closeStudylogBulkTransferModal();
        studylogTransferSnapshot = Array.from(studylogBulkSelected.values(), item => ({ ...item }));
        document.getElementById('studylog-bulk-transfer-count').textContent = '학습 기록 ' + studylogTransferSnapshot.length + '건의 학생을 변경합니다.';
        document.getElementById('studylog-bulk-transfer-list').innerHTML = studylogTransferSnapshot.map(item => '<div class="studylog-bulk-delete-item"><strong>#' + item.id + '</strong><span>' + escapeHtml(item.studentName) + '</span><span>' + escapeHtml(item.bookTitle) + '</span><time>' + escapeHtml(item.studiedDay) + '</time></div>').join('');
        transferQuery.value = '';
        transferResults.innerHTML = '';
        transferTargetLabel.textContent = '이동 받을 학생을 선택해 주세요.';
        transferError.classList.add('hidden');
        transferConfirm.disabled = false;
        transferQuery.disabled = false;
        transferModal.classList.remove('hidden');
        transferQuery.focus();
        searchStudylogTransferStudents();
    }

    async function searchStudylogTransferStudents() {
        if (studylogTransferBusy || !isStaff() || transferModal.classList.contains('hidden')) return;
        const requestId = ++studylogTransferSearchId;
        const query = transferQuery.value.trim();
        transferResults.textContent = '학생 검색 중...';
        try {
            const data = await apiFetch('/api/user/picker/students?' + new URLSearchParams({ q: query, include_ended: 'true', limit: '100' }));
            if (requestId !== studylogTransferSearchId || studylogTransferBusy || transferModal.classList.contains('hidden')) return;
            transferResults.innerHTML = data.students.length ? data.students.map(student => '<button type="button" class="btn btn-outline" data-transfer-student="' + Number(student.row_id || student.Id) + '">' + escapeHtml(student.Name || '이름 없음') + ' · ' + escapeHtml(formatGrade(student.Grade)) + ' · 학생 #' + Number(student.row_id || student.Id) + '</button>').join('') : '<p class="text-muted">검색 결과가 없습니다.</p>';
            transferResults.querySelectorAll('[data-transfer-student]').forEach(button => button.addEventListener('click', () => {
                if (studylogTransferBusy) return;
                const id = Number(button.dataset.transferStudent);
                const student = data.students.find(item => Number(item.row_id || item.Id) === id);
                studylogTransferTarget = { id, name: student.Name || '이름 없음' };
                transferTargetLabel.textContent = '받을 학생: ' + studylogTransferTarget.name + ' · ' + formatGrade(student.Grade) + ' · 학생 #' + id;
                transferConfirm.value = '';
                updateStudylogTransferSubmit();
                transferConfirm.focus();
            }));
        } catch (err) {
            if (requestId === studylogTransferSearchId) transferResults.textContent = '학생 검색 실패: ' + err.message;
        }
    }

    async function submitStudylogBulkTransfer() {
        if (studylogTransferBusy || !isStaff() || !studylogTransferTarget || transferConfirm.value !== '선택한 기록 이동') return;
        const logIds = studylogTransferSnapshot.map(item => item.id);
        if (!logIds.length || logIds.length > 50) return;
        const target = { ...studylogTransferTarget };
        studylogTransferBusy = true;
        studylogTransferSearchId++;
        transferConfirm.disabled = true;
        transferQuery.disabled = true;
        updateStudylogTransferSubmit();
        transferError.classList.add('hidden');
        try {
            await apiFetch('/api/user/studylogs/bulk-transfer', { method: 'POST', body: JSON.stringify({ log_ids: logIds, target_student_id: target.id, confirmation: '선택한 기록 이동' }) });
        } catch (err) {
            studylogTransferSnapshot = [];
            clearStudylogBulkSelection();
            transferError.textContent = '이동 요청을 완료하지 못했습니다. ' + err.message + ' 통신 오류인 경우 이미 처리되었을 수 있으므로, 취소 후 목록을 새로고침하여 확인하고 다시 선택해 주세요.';
            transferError.classList.remove('hidden');
            return;
        } finally {
            studylogTransferBusy = false;
            transferConfirm.disabled = false;
            transferQuery.disabled = false;
            transferConfirm.value = '';
            updateStudylogTransferSubmit();
        }
        closeStudylogBulkTransferModal();
        clearStudylogBulkSelection();
        createActionFeedback().show(logIds.length + '건의 학습 기록을 ' + target.name + ' 학생에게 이동했습니다.', 'success');
        await Promise.all([loadStudyLogSearchResults(), loadRecentStudyLogs()]);
    }

    document.getElementById('btn-open-studylog-bulk-transfer')?.addEventListener('click', openStudylogBulkTransferModal);
    document.getElementById('btn-close-studylog-bulk-transfer')?.addEventListener('click', closeStudylogBulkTransferModal);
    document.getElementById('btn-cancel-studylog-bulk-transfer')?.addEventListener('click', closeStudylogBulkTransferModal);
    document.getElementById('btn-search-studylog-transfer-student')?.addEventListener('click', searchStudylogTransferStudents);
    transferQuery?.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); searchStudylogTransferStudents(); } });
    transferQuery?.addEventListener('input', () => { studylogTransferSearchId++; });
    transferConfirm?.addEventListener('input', updateStudylogTransferSubmit);
    transferSubmit?.addEventListener('click', submitStudylogBulkTransfer);

    // Load StudyLog Search Results Grid
    async function loadStudyLogSearchResults(directSearch = false) {
        if (!token) return;
        const lookup = globalThis.BgSearch?.begin('studylog-search', () => loadStudyLogSearchResults(directSearch));
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        if (!token) return;
        const requestId = ++studylogSearchRequestId;
        clearStudylogBulkSelection();
        if (!isStudylogBulkDeleting) closeStudylogBulkDeleteModal();
        closeStudylogBulkTransferModal();
        try {
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.
            updateStudylogBulkSelectionUI();

            const q = studylogSearchQ.value.trim();
            const date = studylogFilterDate.value.trim();

            const queryParams = new URLSearchParams({
                page: studylogSearchPage,
                limit: studylogSearchLimit,
                sort_by: studylogSortBy,
                sort_direction: studylogSortDirection
            });
            if (q) queryParams.append('q', q);
            if (date) queryParams.append('studied_day', date);

            const data = await apiFetch(`/api/user/studylogs/search?${queryParams.toString()}`, {signal: lookup?.signal, headers: {'X-Activity-Intent': directSearch ? 'search' : 'load'}});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            if (requestId !== studylogSearchRequestId) return;
            studylogSearchTotalPages = data.total_pages;
            studylogSearchTotalCountValue = data.total_count;
            if (studylogSearchPage > studylogSearchTotalPages) {
                studylogSearchPage = Math.max(1, studylogSearchTotalPages);
                return loadStudyLogSearchResults(directSearch);
            }

            studylogSearchTotalCount.textContent = `총 ${data.total_count} 건의 학습 기록`;
            studylogSearchPaginationInfo.textContent = `${studylogSearchPage} / ${studylogSearchTotalPages} 페이지 (총 ${data.total_count}건)`;
            studylogSearchCurrentPageSpan.textContent = studylogSearchPage;
            btnStudyLogSearchPrev.disabled = (studylogSearchPage <= 1);
            btnStudyLogSearchNext.disabled = (studylogSearchPage >= studylogSearchTotalPages);

            renderStudyLogCards(data.studylogs);
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            if (requestId !== studylogSearchRequestId) return;
            feedback.show(err.message, 'error');
            studylogCardsGrid.innerHTML = `<tr><td colspan="10"><div class="empty-state"><p class="alert alert-danger">${escapeHtml(err.message)}</p></div></td></tr>`;
            updateStudylogBulkSelectionUI();
        }
    }



    async function toggleBookField(bookId, field, newVal, chkEl) {
        if (!isStaff()) return;
        const feedback = createActionFeedback(chkEl);
        try {
            const payload = { data: {} };
            payload.data[field] = newVal;
            await apiFetch(`/api/user/books/${bookId}`, {
                method: 'PUT',
                body: JSON.stringify(payload)
            });
            feedback.show('도서 보유 자료 정보가 업데이트되었습니다.', 'success');
        } catch (err) {
            chkEl.checked = !chkEl.checked;
            feedback.show('도서 정보 수정 실패: ' + err.message, 'error');
        }
    }

    async function toggleStudentEnded(studentId, newVal, btnEl) {
        if (!isStaff()) return;
        const feedback = createActionFeedback(btnEl);
        try {
            await apiFetch(`/api/user/students/${studentId}`, {
                method: 'PUT',
                body: JSON.stringify({ data: { IsClassEnded: newVal } })
            });
            btnEl.setAttribute('data-current', newVal);
            if (newVal === 1) {
                btnEl.className = 'btn-toggle-status is-ended btn-toggle-student-ended';
                btnEl.innerHTML = '<i class="fa-solid fa-graduation-cap"></i> 수업 종료';
            } else {
                btnEl.className = 'btn-toggle-status is-active btn-toggle-student-ended';
                btnEl.innerHTML = '<i class="fa-solid fa-circle-play"></i> 진행 중';
            }
            feedback.show('학생 수업 종료 상태가 변경되었습니다.', 'success');
        } catch (err) {
            feedback.show('수업 종료 상태 변경 실패: ' + err.message, 'error');
        }
    }

    async function toggleStudentSex(studentId, newSex, btnEl) {
        if (!isStaff()) return;
        const feedback = createActionFeedback(btnEl);
        try {
            await apiFetch(`/api/user/students/${studentId}`, {
                method: 'PUT',
                body: JSON.stringify({ data: { Sex: newSex } })
            });
            btnEl.setAttribute('data-current-sex', newSex);
            btnEl.textContent = newSex;
            btnEl.className = `badge btn-toggle-student-sex ${newSex === '남' ? 'badge-info' : 'badge-danger'}`;
            feedback.show(`학생 성별이 ${newSex}(으)로 변경되었습니다.`, 'success');
        } catch (err) {
            feedback.show('학생 성별 변경 실패: ' + err.message, 'error');
        }
    }

    async function toggleClassEnded(classId, newVal, btnEl) {
        const feedback = createActionFeedback(btnEl);
        try {
            await apiFetch(`/api/user/classes/${classId}/ended`, {
                method: 'PUT',
                body: JSON.stringify({ IsEnded: newVal === 1 })
            });
            feedback.show(newVal === 1 ? '수업을 종강 처리했습니다.' : '수업을 다시 진행 중으로 변경했습니다.', 'success');
            return true;
        } catch (err) {
            feedback.show('수업 상태 변경 실패: ' + err.message, 'error');
            return false;
        }
    }

    async function loadStudentClassAssignment(studentId) {
        const container = document.getElementById('student-class-assignment');
        if (!container) return;
        try {
            const data = await apiFetch(`/api/user/students/${studentId}/classes`);
            const classLabel = c => `${c.ClassName} · ${userName(c.TeacherUsername)} · ${c.StartTime || ''}`;
            const picker = (kind, label) => `<div class="student-class-picker">
                <label for="student-${kind}-class-search">${label} 검색</label>
                <div class="student-class-search-field"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" id="student-${kind}-class-search" class="form-control" aria-label="${label} 수업 검색" placeholder="수업명 / 담당 선생님 입력" autocomplete="off"></div>
                <select id="student-${kind}-class" class="form-control" aria-label="${label}" aria-describedby="student-${kind}-class-status"></select>
                <small id="student-${kind}-class-status" class="text-muted" role="status"></small>
            </div>`;
            container.innerHTML = `<form class="student-class-assignment-form">
                <div class="detail-section-title">정규반·특강 배정</div>
                <div class="student-class-picker-grid">${picker('regular', '정규반')}${picker('special', '특강')}</div>
                <div class="student-class-assignment-footer"><small class="text-muted">각각 1개 배정 · 기존 학습 이력 유지</small><button type="submit" class="btn btn-sm btn-primary">배정 저장</button></div>
            </form>`;
            ['regular', 'special'].forEach(kind => {
                const select = container.querySelector(`#student-${kind}-class`);
                const search = container.querySelector(`#student-${kind}-class-search`);
                const status = container.querySelector(`#student-${kind}-class-status`);
                let selected = String(data.assignments.find(a => Boolean(a.IsSpecial) === (kind === 'special'))?.ClassId ?? '');
                const renderOptions = () => {
                    const query = search.value.trim().toLocaleLowerCase();
                    const matches = data.classes.filter(c => `${c.ClassName} ${userName(c.TeacherUsername)}`.toLocaleLowerCase().includes(query));
                    const current = data.classes.find(c => String(c.Id) === selected);
                    const keepCurrent = current && !matches.includes(current);
                    const visible = keepCurrent ? [current, ...matches] : matches;
                    select.innerHTML = '<option value="">배정 없음</option>' + groupedClassOptions(visible, c =>
                        `<option value="${c.Id}">${keepCurrent && c === current ? '[현재 선택] ' : ''}${escapeHtml(classLabel(c))}</option>`
                    );
                    select.value = selected;
                    status.textContent = `${matches.length ? `수업 ${matches.length}개` : '검색 결과가 없습니다.'}${keepCurrent ? ' · 현재 선택한 수업은 유지됩니다.' : ''}`;
                };
                search.addEventListener('input', renderOptions);
                search.addEventListener('keydown', event => {
                    if (event.key === 'Enter') { event.preventDefault(); select.focus(); }
                });
                select.addEventListener('change', () => { selected = select.value; renderOptions(); });
                renderOptions();
            });
            container.querySelector('form').addEventListener('submit', async (event) => {
                const feedback = createActionFeedback(event);
                event.preventDefault();
                const regular = container.querySelector('#student-regular-class').value;
                const special = container.querySelector('#student-special-class').value;
                if (regular && regular === special) return feedback.show('같은 수업을 정규반과 특강에 동시에 배정할 수 없습니다.', 'warning');
                const button = container.querySelector('button');
                button.disabled = true;
                try {
                    const result = await apiFetch(`/api/user/students/${studentId}/classes`, {
                        method: 'PUT', body: JSON.stringify({ regular_class_id: regular ? Number(regular) : null, special_class_id: special ? Number(special) : null })
                    });
                    feedback.show(result.message, 'success');
                } catch (err) { feedback.show(err.message, 'error'); }
                finally { button.disabled = false; }
            });
        } catch (err) {
            container.innerHTML = `<p class="text-danger">수업 배정을 불러오지 못했습니다: ${escapeHtml(err.message)}</p>`;
        }
    }

    async function toggleStudyLogSpecial(logId, newVal, btnEl) {
        const feedback = createActionFeedback(btnEl);
        try {
            await apiFetch(`/api/user/studylogs/${logId}`, {
                method: 'PUT',
                body: JSON.stringify({ data: { IsSpecial: newVal } })
            });
            btnEl.setAttribute('data-current', newVal);
            if (newVal === 1) {
                btnEl.className = 'btn-toggle-status is-special btn-toggle-studylog-special';
                btnEl.innerHTML = '<i class="fa-solid fa-star"></i> 특강';
            } else {
                btnEl.className = 'btn-toggle-status is-normal btn-toggle-studylog-special';
                btnEl.innerHTML = '<i class="fa-regular fa-star"></i> 일반';
            }
            feedback.show('학습 기록 특강 여부가 변경되었습니다.', 'success');
        } catch (err) {
            feedback.show('특강 여부 변경 실패: ' + err.message, 'error');
        }
    }

    function renderStudyLogCards(studylogs) {
        if (studylogs.length === 0) {
            studylogCardsGrid.innerHTML = '<tr><td colspan="10" class="text-center p-4"><div class="empty-state"><i class="fa-solid fa-book-bookmark fa-2x"></i><p>검색 조건에 일치하는 학습 기록이 없습니다.</p></div></td></tr>';
            updateStudylogBulkSelectionUI();
            return;
        }

        let html = '';
        studylogs.forEach(l => {
            const sName = escapeHtml(l.StudentName || '학생 미상');
            const bTitle = escapeHtml(l.BookTitle || '도서 미상');
            const day = escapeHtml(l.StudiedDay || '일자 미상');
            const lc = escapeHtml((l.LessonContent || '').trim() || '-');
            const dc = escapeHtml((l.Description || '').trim() || '-');
            const logId = l.row_id || l.Id;
            const isSpecial = !!(l.IsSpecial == 1);
            const canDelete = Boolean(l.CanDelete);
            const blockedReason = escapeHtml(l.MutationBlockedReason || '이 학습 기록은 삭제할 수 없습니다.');

            html += `
                <tr data-log-id="${logId}">
                    <td class="studylog-select-column">${canDelete
                        ? `<input type="checkbox" class="studylog-row-select" value="${logId}" data-student-name="${sName}" data-book-title="${bTitle}" data-studied-day="${day}" aria-label="#${logId} 학습 기록 선택">`
                        : `<input type="checkbox" disabled aria-label="#${logId} 학습 기록 선택 불가: ${blockedReason}" title="${blockedReason}">`}</td>
                    <td><strong>#${logId}</strong></td>
                    <td><span class="badge badge-warning"><i class="fa-solid fa-calendar-check"></i> ${day}</span></td>
                    <td class="fw-semibold">${sName}</td>
                    <td>${escapeHtml(l.TeacherName || '미지정')}</td>
                    <td class="text-primary text-truncate-cell" title="${bTitle}">${bTitle}</td>
                    <td class="text-center">
                        ${isStaff()
                            ? `<button type="button" class="btn-toggle-status ${isSpecial ? 'is-special' : 'is-normal'} btn-toggle-studylog-special" data-log-id="${logId}" data-current="${isSpecial ? 1 : 0}">
                                ${isSpecial ? '<i class="fa-solid fa-star"></i> 특강' : '<i class="fa-regular fa-star"></i> 일반'}
                            </button>`
                            : `<span class="btn-toggle-status ${isSpecial ? 'is-special' : 'is-normal'}" aria-label="특강 여부 표시">
                                ${isSpecial ? '<i class="fa-solid fa-star"></i> 특강' : '<i class="fa-regular fa-star"></i> 일반'}
                            </span>`}

                    </td>
                    <td class="text-truncate-cell" title="${lc}">${lc}</td>
                    <td class="text-muted text-truncate-cell" title="${dc}">${dc}</td>
                    <td>
                        <button type="button" class="btn btn-xs btn-outline btn-open-studylog-detail" data-log-id="${logId}">
                            <i class="fa-solid fa-eye"></i> 상세
                        </button>
                    </td>
                </tr>
            `;
        });

        studylogCardsGrid.innerHTML = html;

        document.querySelectorAll('.studylog-row-select').forEach(input => {
            input.addEventListener('change', () => syncStudylogRowSelection(input));
        });
        studylogSelectAll.onchange = () => {
            const checked = studylogSelectAll.checked;
            document.querySelectorAll('.studylog-row-select:not(:disabled)').forEach(input => {
                input.checked = checked;
                syncStudylogRowSelection(input);
            });
        };
        updateStudylogBulkSelectionUI();

        document.querySelectorAll('.btn-open-studylog-detail').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const logId = btn.getAttribute('data-log-id');
                openStudyLogDetailModal(logId);
            });
        });

        if (isStaff()) {
            document.querySelectorAll('.btn-toggle-studylog-special').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const logId = btn.getAttribute('data-log-id');
                    const currentVal = parseInt(btn.getAttribute('data-current')) || 0;
                    await toggleStudyLogSpecial(logId, currentVal === 1 ? 0 : 1, btn);
                });
            });
        }
    }

    // Open StudyLog Detail Modal
    async function openStudyLogDetailModal(logId) {
        modalStudyLogDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>학습 기록 상세 정보 조회 중...</p></div>';
        modalStudyLogDetailTitle.innerHTML = `<i class="fa-solid fa-book-bookmark"></i> 학습 기록 상세 정보`;
        modalStudyLogDetailActions.innerHTML = '';
        modalStudyLogDetail.classList.remove('hidden');

        try {
            const data = await fetchDetail(`/api/user/studylogs/${logId}`);
            const l = data.studylog;

            const canEdit = Boolean(l.CanEdit);
            const canDelete = Boolean(l.CanDelete);
            const mutationBlockedReason = escapeHtml(l.MutationBlockedReason || '이 학습 기록은 현재 수정하거나 삭제할 수 없습니다.');
            if (canEdit || canDelete) {
                modalStudyLogDetailActions.innerHTML = `
                    ${canEdit ? '<button id="btn-modal-edit-studylog" class="btn btn-sm btn-primary"><i class="fa-solid fa-pen-to-square"></i> 수정</button>' : ''}
                    ${canDelete ? '<button id="btn-modal-delete-studylog" class="btn btn-sm btn-danger"><i class="fa-solid fa-trash-can"></i> 학습 기록 삭제</button>' : ''}
                `;
                document.getElementById('btn-modal-edit-studylog')?.addEventListener('click', () => renderStudyLogDetailEditForm(l, logId));
                document.getElementById('btn-modal-delete-studylog')?.addEventListener('click', () => openAdminStudyLogDeleteSafetyModal(l, logId));
            }

            const sName = escapeHtml(l.StudentName || '학생 미상');
            const sSex = formatSex(l.StudentSex);
            const sRef = l.StudentReferrer ? ' · 추천: ' + formatReferrer(l.StudentReferrer) : '';
            const bTitle = escapeHtml(l.BookTitle || '도서 미상');
            const bAuthor = escapeHtml(l.BookAuthor || '저자 미상');
            const bPublisher = escapeHtml(l.BookPublisher || '출판사 미상');
            const bSubject = escapeHtml(l.BookSubject || '분야 미상');
            const studiedDay = String(l.StudiedDay || '').trim().split('T')[0].split(' ')[0];
            const studiedDayHtml = canEdit
                ? `<div class="studylog-date-editor">
                    <label for="input-studylog-studied-day"><i class="fa-solid fa-calendar-check"></i> 학습 수행 일자</label>
                    <div class="studylog-date-editor-controls">
                        <input type="date" id="input-studylog-studied-day" class="form-control" value="${escapeHtml(studiedDay)}" required>
                        <button type="button" id="btn-save-studylog-studied-day" class="btn btn-sm btn-primary"><i class="fa-solid fa-floppy-disk"></i> 일자 저장</button>
                    </div>
                </div>`
                : `<span><i class="fa-solid fa-calendar-check"></i> 학습 수행 일자: <strong>${escapeHtml(l.StudiedDay || '미상')}</strong></span>`;

            // 수업 내용 + 수업 내용 메모 (항상 표시, 수업 내용이 앞. 값이 없으면 안내 문구)
            const lc = (l.LessonContent || '').trim();
            const dc = (l.Description || '').trim();
            const contentHtml = `
                <div style="margin-top: 1rem;">
                    <div class="detail-section-title"><i class="fa-solid fa-book-open"></i> 수업 내용</div>
                    <div class="detail-desc-box" style="white-space: pre-wrap; background: var(--bg-surface); padding: 0.9rem 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-color);">
                        ${lc ? escapeHtml(lc) : '<span class="text-muted" style="font-size: 0.8rem;">작성된 수업 내용이 없습니다.</span>'}
                    </div>
                </div>
            `;
            const descHtml = `
                <div style="margin-top: 1rem;">
                    <div class="detail-section-title"><i class="fa-solid fa-note-sticky"></i> 수업 내용 메모</div>
                    <div class="detail-desc-box" style="white-space: pre-wrap; background: var(--bg-surface); padding: 0.9rem 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-color);">
                        ${dc ? escapeHtml(dc) : '<span class="text-muted" style="font-size: 0.8rem;">작성된 메모가 없습니다.</span>'}
                    </div>
                </div>
            `;

            const mutationBlockedHtml = !canEdit || !canDelete
                ? `<div class="alert alert-warning"><i class="fa-solid fa-circle-info"></i> ${mutationBlockedReason}</div>`
                : '';

            let html = `
                ${mutationBlockedHtml}
                <div class="detail-header-block">
                    <div class="detail-title"><i class="fa-solid fa-user-graduate" style="color: var(--primary);"></i> ${sName} (${sSex})${sRef} 학생의 학습 기록 ${l.IsSpecial ? '<span class="badge" style="margin-left: 0.5rem; background: rgba(245, 158, 11, 0.2); color: var(--warning); border: 1px solid rgba(245, 158, 11, 0.35);"><i class="fa-solid fa-star"></i> 특강</span>' : ''}</div>
                    <div class="detail-meta-row">
                        ${studiedDayHtml}
                        <span><i class="fa-solid fa-hashtag"></i> Log ID: <strong>#${l.row_id || l.Id}</strong></span>
                        <span><i class="fa-solid fa-chalkboard-user"></i> 실제 진행: <strong>${escapeHtml(userName(l.ActualTeacherUsername || '미지정'))}</strong></span>
                        <span><i class="fa-solid fa-users-rectangle"></i> 연결 수업: <strong>${escapeHtml(l.ClassName || '수업 없음')}</strong></span>
                        <span><i class="fa-solid fa-tag"></i> 정산 카테고리: <strong>${escapeHtml(l.PayrollCategoryName || '미지정')}</strong></span>
                    </div>
                </div>

                <div style="margin-top: 1rem;">
                    <div class="detail-section-title"><i class="fa-solid fa-book"></i> 학습 도서 정보</div>
                    <div style="background: var(--bg-surface); padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-color);">
                        <h4 style="font-size: 1.1rem; color: var(--success); margin-bottom: 0.4rem;">${bTitle}</h4>
                        <p style="font-size: 0.85rem; color: var(--text-dim); margin-bottom: 0.6rem;">저자: ${bAuthor} | 출판사: ${bPublisher} | 주제/분야: ${bSubject}</p>

                        <div class="book-spec-grid" style="margin-top: 0.75rem;">
                            <div class="spec-box"><span class="spec-label">분량</span><span class="spec-value">${l.BookLength || 0} 단계</span></div>
                            <div class="spec-box"><span class="spec-label">어휘</span><span class="spec-value">${l.Voca || 0} 단계</span></div>
                            <div class="spec-box"><span class="spec-label">비유</span><span class="spec-value">${l.Metaphor || 0} 단계</span></div>
                        </div>

                        <div class="badge-feature-row" style="margin-top: 0.75rem;">
                            ${l.HasQuiz ? '<span class="badge badge-feature"><i class="fa-solid fa-check"></i> 퀴즈</span>' : ''}
                            ${l.HasReadingQuestion ? '<span class="badge badge-feature"><i class="fa-solid fa-check"></i> 독서 이해 문제</span>' : ''}
                            ${l.HasWritingQuestion ? '<span class="badge badge-feature"><i class="fa-solid fa-check"></i> 독서 논술 문제</span>' : ''}
                            ${l.HasDebateMaterial ? '<span class="badge badge-feature"><i class="fa-solid fa-check"></i> 토론 자료</span>' : ''}
                            ${l.IsPaperbookExist ? '<span class="badge badge-feature"><i class="fa-solid fa-book"></i> 종이책 보유</span>' : ''}
                            <span class="badge badge-feature"><i class="fa-solid fa-file-pdf"></i> ${pdfStatusLabel(l.IsPdfExist)}</span>
                        </div>
                    </div>
                </div>

                ${contentHtml}

                ${descHtml}
            `;

            modalStudyLogDetailBody.innerHTML = html;

            const saveStudiedDayButton = document.getElementById('btn-save-studylog-studied-day');
            if (saveStudiedDayButton) {
                saveStudiedDayButton.addEventListener('click', async () => {
                    const feedback = createActionFeedback();
                    const input = document.getElementById('input-studylog-studied-day');
                    const newStudiedDay = input.value;
                    if (!newStudiedDay) {
                        feedback.show('학습 수행 일자를 선택해 주세요.', 'warning');
                        return;
                    }
                    const futureDayWarning = studiedDayFutureWarning(newStudiedDay);
                    if (futureDayWarning) {
                        feedback.show(futureDayWarning, 'warning');
                        return;
                    }
                    try {
                        saveStudiedDayButton.disabled = true;
                        await apiFetch(`/api/user/studylogs/${l.row_id || l.Id}`, {
                            method: 'PUT',
                            body: JSON.stringify({ data: { StudiedDay: newStudiedDay } })
                        });
                        feedback.show('학습 수행 일자를 수정했습니다.', 'success');
                        await openStudyLogDetailModal(l.row_id || l.Id);
                        await loadStudyLogSearchResults();
                        await loadRecentStudyLogs();
                    } catch (err) {
                        feedback.show(err.message, 'danger');
                        saveStudiedDayButton.disabled = false;
                    }
                });
            }
        } catch (err) {
            modalStudyLogDetailBody.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    function updateBatchBookPickerCount() {
        updateBookPickerCount();
    }

    function updateBookPickerCount() {
        const count = document.getElementById('batch-book-picker-count');
        const books = activeBookPickerTarget === 'batch' ? selectedBatchBooks : selectedStudylogBooks;
        if (count) count.textContent = `${books.size}권 선택됨`;
    }

    function updateSelectedStudylogBooksUI() {
        updateSelectedBooksUI(selectedStudylogBooks, 'selected-book-id', 'selected-book-display', 'preview-selected-book', 'btn-remove-studylog-book');
    }

    function renderBatchPlannedBooks() {
        const container = document.getElementById('batch-planned-book-options');
        if (!container) return;
        const books = batchPlannedBooks.filter(book => !book.IsBreak && book.BookId != null);
        container.innerHTML = books.length ? books.map(book => {
            const selected = selectedBatchBooks.has(String(book.BookId));
            return `<button type="button" class="batch-planned-book-option ${selected ? 'selected' : ''}" data-book-id="${Number(book.BookId)}" aria-pressed="${selected}">
                <span class="batch-planned-book-title">${escapeHtml(book.Title || '제목 없음')}</span>
                <span class="text-muted">${escapeHtml(book.Author || '저자 미상')} / ${escapeHtml(book.Publisher || '출판사 미상')}</span>
                <span>${escapeHtml(book.PlannedDay || '예정일 미지정')} · ${selected ? '선택됨 · 해제' : '선택'}</span>
            </button>`;
        }).join('') : '<p class="text-muted">예정 수업 내역에 도서가 없습니다. 도서 검색으로 선택해 주세요.</p>';
        container.querySelectorAll('[data-book-id]').forEach(button => {
            button.addEventListener('click', () => {
                const id = button.dataset.bookId;
                const book = books.find(item => String(item.BookId) === id);
                if (selectedBatchBooks.has(id)) selectedBatchBooks.delete(id);
                else selectedBatchBooks.set(id, { id: Number(id), title: book.Title || '제목 없음', author: book.Author || '', publisher: book.Publisher || '' });
                updateSelectedBatchBooksUI();
                updateBatchBookPickerCount();
                container.querySelector(`[data-book-id="${Number(id)}"]`)?.focus();
            });
        });
    }

    function updateSelectedBatchBooksUI() {
        updateSelectedBooksUI(selectedBatchBooks, 'batch-book-id', 'batch-book-display', 'preview-batch-book', 'btn-remove-batch-book');
        renderBatchPlannedBooks();
        loadBatchRecentLessonContents();
    }

    async function loadBatchRecentLessonContents() {
        const container = document.getElementById('batch-recent-lesson-contents');
        if (!container) return;
        const books = Array.from(selectedBatchBooks.values());
        const requestSeq = ++batchRecentLessonsRequestSeq;
        if (!books.length) {
            container.innerHTML = '';
            container.classList.add('hidden');
            return;
        }
        container.classList.remove('hidden');
        container.innerHTML = '<div class="batch-recent-lessons-status"><i class="fa-solid fa-circle-notch fa-spin"></i> 도서별 최근 수업 내용을 불러오는 중입니다.</div>';
        const params = books.map(book => `book_ids=${encodeURIComponent(book.id)}`).join('&');
        try {
            const data = await apiFetch(`/api/user/recent-lesson-contents?${params}`);
            if (requestSeq !== batchRecentLessonsRequestSeq) return;
            container.innerHTML = (data.books || []).map(book => `
                <section class="batch-recent-lesson-set">
                    <h5><i class="fa-solid fa-book"></i> ${escapeHtml(book.title)} <span>최근 수업 내용</span></h5>
                    ${(book.contents || []).length ? `<div class="batch-recent-lesson-list">${book.contents.map(item => `
                        <button type="button" class="batch-recent-lesson-item" data-content="${escapeHtml(item.lesson_content)}">
                            <time>${escapeHtml(item.studied_day || '날짜 없음')}</time>
                            <span>${escapeHtml(item.lesson_content)}</span>
                        </button>`).join('')}</div>` : '<p class="batch-recent-lessons-empty">이 도서에 저장된 이전 수업 내용이 없습니다.</p>'}
                </section>`).join('');
            container.querySelectorAll('.batch-recent-lesson-item').forEach(button => {
                button.addEventListener('click', () => {
                    const textarea = document.getElementById('batch-lesson-content');
                    if (!textarea) return;
                    textarea.value = button.getAttribute('data-content') || '';
                    textarea.focus();
                });
            });
        } catch (err) {
            if (requestSeq !== batchRecentLessonsRequestSeq) return;
            container.innerHTML = `<div class="batch-recent-lessons-status error">최근 수업 내용을 불러오지 못했습니다: ${escapeHtml(err.message)}</div>`;
        }
    }

    function updateSelectedBooksUI(selectedBooks, idElementId, displayElementId, previewElementId, removeClass) {
        const books = Array.from(selectedBooks.values());
        const idEl = document.getElementById(idElementId);
        const displayEl = document.getElementById(displayElementId);
        const previewEl = document.getElementById(previewElementId);
        if (idEl) idEl.value = books.map(book => book.id).join(',');
        if (displayEl) displayEl.value = books.length ? `${books.length}권 선택됨` : '';
        if (!previewEl) return;
        if (!books.length) {
            previewEl.innerHTML = '';
            previewEl.classList.add('hidden');
            return;
        }
        previewEl.innerHTML = `<div class="selected-students-chips">${books.map(book => `
            <span class="student-chip"><i class="fa-solid fa-book"></i> ${escapeHtml(book.title)}
                <span class="${removeClass} btn-remove-chip" data-id="${book.id}" title="선택 삭제">&times;</span>
            </span>`).join('')}</div>`;
        previewEl.classList.remove('hidden');
        previewEl.querySelectorAll(`.${removeClass}`).forEach(btn => btn.addEventListener('click', () => {
            selectedBooks.delete(btn.getAttribute('data-id'));
            if (selectedBooks === selectedBatchBooks) updateSelectedBatchBooksUI();
            else updateSelectedStudylogBooksUI();
            updateBookPickerCount();
        }));
    }

    async function renderStudyLogDetailEditForm(log, logId) {
        const isTeacher = currentUser?.role === 'teacher';
        const studiedDay = String(log.StudiedDay || '').trim().split('T')[0].split(' ')[0];
        const currentBookId = String(log.BookId || log.book_id || '');
        let selectedBookId = currentBookId;
        let bookSearchTimer = null;
        modalStudyLogDetailTitle.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> 학습 기록 수정';
        modalStudyLogDetailActions.innerHTML = '';
        modalStudyLogDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 수정 항목을 불러오는 중...</div>';

        let classes = [];
        let teachers = [];
        let categories = [];
        if (!isTeacher) {
            try {
                const [classData, teacherData, categoryData] = await Promise.all([
                    apiFetch('/api/user/classes?limit=100'),
                    apiFetch('/api/user/teachers-options'),
                    apiFetch('/api/user/payroll/categories')
                ]);
                classes = classData.classes || [];
                // 등록된 수업이 많아도 모두 선택할 수 있도록 첫 100개 이후의 수업까지 조회한다.
                for (let classPage = 2; classPage <= (classData.total_pages || 1); classPage++) {
                    const moreClasses = await apiFetch(`/api/user/classes?limit=100&page=${classPage}`);
                    classes.push(...(moreClasses.classes || []));
                }
                teachers = teacherData.teachers || [];
                categories = categoryData.categories || [];
            } catch (err) {
                modalStudyLogDetailBody.innerHTML = `<div class="alert alert-danger">수정 항목 로딩 실패: ${escapeHtml(err.message)}</div>`;
                return;
            }
        }

        const classOptions = '<option value="">수업 없음</option>' + groupedClassOptions(classes, cls =>
            `<option value="${cls.Id}" data-teacher="${escapeHtml(cls.TeacherUsername || '')}" ${Number(log.ClassId) === Number(cls.Id) ? 'selected' : ''}>${escapeHtml(cls.ClassName || '수업명 없음')} · ${escapeHtml(userName(cls.TeacherUsername || '-'))}</option>`
        );
        const teacherOptions = '<option value="">선택하지 않음</option>' + teacherOptionsHtml(teachers, { currentUsername: log.ActualTeacherUsername || '' });
        const categoryOptions = '<option value="">정산에 포함하지 않음</option>' + categories.map(category =>
            `<option value="${category.Id}" ${Number(log.PayrollCategoryId) === Number(category.Id) ? 'selected' : ''}>${escapeHtml(category.Name)}</option>`
        ).join('');
        const assignmentFields = isTeacher ? '' : `
            <div class="form-group"><label for="edit-studylog-class">연결 수업</label><select id="edit-studylog-class" class="form-control" aria-describedby="edit-studylog-class-help">${classOptions}</select><div id="edit-studylog-class-help" class="text-muted">현재 소속과 관계없이 과거에 진행한 수업으로 정정할 수 있습니다. 학생의 현재 반 배정은 바뀌지 않으며, 이 기록의 정산 종류·단가는 변경한 수업 기준으로 다시 저장됩니다. 실제 진행 선생님도 확인해 주세요.</div></div>
            <div class="form-group"><label for="edit-studylog-actual-teacher">실제 진행 선생님</label><select id="edit-studylog-actual-teacher" class="form-control">${teacherOptions}</select></div>
            <div class="form-group"><label for="edit-studylog-payroll-category">정산 카테고리</label><select id="edit-studylog-payroll-category" class="form-control">${categoryOptions}</select><div class="text-muted">수업이 없을 때 실제 진행 선생님과 함께 지정하면 정산에 포함됩니다.</div></div>
        `;
        const teacherNotice = isTeacher ? '<div class="alert alert-info"><i class="fa-solid fa-circle-info"></i> 학생, 수업, 실제 진행 선생님 변경은 관리자에게 문의해 주세요.</div>' : '';

        modalStudyLogDetailBody.innerHTML = `
            <form id="form-edit-studylog-detail" class="modal-edit-form">
                <div class="detail-header-block">
                    <div class="detail-title">${escapeHtml(log.StudentName || '학생 미상')} · ${escapeHtml(log.BookTitle || '도서 미상')}</div>
                    <div class="detail-meta-row"><span><i class="fa-solid fa-hashtag"></i> Log ID: <strong>#${log.row_id || log.Id}</strong></span></div>
                </div>
                ${teacherNotice}
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-calendar-check"></i> 수업 기본 정보</h4>
                    <div class="form-grid">
                        <div class="form-group"><label for="edit-studylog-studied-day">학습 수행 일자 <span class="required">*</span></label><input id="edit-studylog-studied-day" class="form-control" type="date" value="${escapeHtml(studiedDay)}" required></div>
                        <div class="form-group"><label>수업 구분</label><label class="checkbox-pill"><input id="edit-studylog-is-special" type="checkbox" ${log.IsSpecial ? 'checked' : ''}><span><i class="fa-solid fa-star"></i> 특강 수업</span></label></div>
                        ${assignmentFields}
                    </div>
                </div>
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-book"></i> 학습 도서</h4>
                    <div class="form-group"><label for="edit-studylog-book-search">도서 검색</label><input id="edit-studylog-book-search" class="form-control" type="search" placeholder="제목, 저자, 출판사로 검색"></div>
                    <div id="edit-studylog-selected-book" class="picker-item-row selected"><div class="item-main"><div class="item-title"><i class="fa-solid fa-book"></i> ${escapeHtml(log.BookTitle || '도서 미상')}</div><div class="item-sub">현재 선택 도서 ID: #${escapeHtml(currentBookId || '-')}</div></div></div>
                    <div id="edit-studylog-book-results"></div>
                </div>
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-book-open"></i> 수업 내용</h4>
                    <div class="form-group"><textarea id="edit-studylog-lesson-content" class="form-control" rows="5" placeholder="수업에서 진행한 내용을 입력하세요.">${escapeHtml(log.LessonContent || '')}</textarea></div>
                </div>
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-note-sticky"></i> 수업 내용 메모</h4>
                    <div class="form-group"><textarea id="edit-studylog-description" class="form-control" rows="5" placeholder="학생별 메모나 전달 사항을 입력하세요.">${escapeHtml(log.Description || '')}</textarea></div>
                </div>
                <div class="modal-actions"><button type="button" id="btn-cancel-edit-studylog" class="btn btn-outline">취소</button><button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 변경사항 저장</button></div>
            </form>
        `;

        const selectedBookEl = document.getElementById('edit-studylog-selected-book');
        const bookResultsEl = document.getElementById('edit-studylog-book-results');
        const renderSelectedBook = (book) => {
            selectedBookEl.innerHTML = `<div class="item-main"><div class="item-title"><i class="fa-solid fa-book"></i> ${escapeHtml(book.Title || book.title || '제목 없음')}</div><div class="item-sub">선택 도서 ID: #${escapeHtml(String(book.row_id || book.Id || book.id || ''))}</div></div>`;
        };
        const searchBooks = async () => {
            const query = document.getElementById('edit-studylog-book-search')?.value.trim() || '';
            bookResultsEl.innerHTML = '<div class="loading-spinner">도서 검색 중...</div>';
            try {
                const data = await apiFetch(`/api/user/picker/books?q=${encodeURIComponent(query)}`);
                if ((document.getElementById('edit-studylog-book-search')?.value.trim() || '') !== query) return;
                const books = data.books || [];
                bookResultsEl.innerHTML = books.length ? books.map(book => {
                    const bookId = book.row_id || book.Id;
                    return `<div class="picker-item-row"><div class="item-main"><div class="item-title">${escapeHtml(book.Title || '제목 없음')}</div><div class="item-sub">${escapeHtml(book.Author || '저자 미상')} · ${escapeHtml(book.Publisher || '출판사 미상')} · ID: #${bookId}</div></div><button type="button" class="btn btn-sm btn-success btn-select-edit-studylog-book" data-book-id="${bookId}">선택</button></div>`;
                }).join('') : '<div class="empty-state-sm">검색 조건에 맞는 도서가 없습니다.</div>';
                bookResultsEl.querySelectorAll('.btn-select-edit-studylog-book').forEach(button => button.addEventListener('click', () => {
                    const book = books.find(item => String(item.row_id || item.Id) === button.dataset.bookId);
                    if (!book) return;
                    selectedBookId = String(book.row_id || book.Id);
                    renderSelectedBook(book);
                    bookResultsEl.innerHTML = '';
                }));
            } catch (err) {
                bookResultsEl.innerHTML = `<div class="alert alert-danger">도서 검색 실패: ${escapeHtml(err.message)}</div>`;
            }
        };
        document.getElementById('edit-studylog-book-search').addEventListener('input', () => {
            clearTimeout(bookSearchTimer);
            bookSearchTimer = setTimeout(searchBooks, 250);
        });

        const editClassSelect = document.getElementById('edit-studylog-class');
        const editTeacherSelect = document.getElementById('edit-studylog-actual-teacher');
        const editCategorySelect = document.getElementById('edit-studylog-payroll-category');
        if (!isTeacher) {
            const updateEditAssignmentOptions = (applyAssignedTeacher = true) => {
                const hasClass = Boolean(editClassSelect.value);
                editCategorySelect.disabled = hasClass;
                const assignedTeacher = hasClass ? editClassSelect.selectedOptions[0]?.dataset.teacher || '' : '';
                const selectedUsername = applyAssignedTeacher && assignedTeacher ? assignedTeacher : editTeacherSelect.value;
                editTeacherSelect.innerHTML = '<option value="">선택하지 않음</option>' + teacherOptionsHtml(teachers, {
                    currentUsername: log.ActualTeacherUsername || '', assignedUsername: assignedTeacher, selectedUsername
                });
                if (hasClass) editCategorySelect.value = '';
            };
            editClassSelect.addEventListener('change', () => updateEditAssignmentOptions(true));
            updateEditAssignmentOptions(false);
        }
        document.getElementById('btn-cancel-edit-studylog').addEventListener('click', () => openStudyLogDetailModal(logId));
        document.getElementById('form-edit-studylog-detail').addEventListener('submit', async event => {
            const feedback = createActionFeedback(event);
            event.preventDefault();
            const editFutureDayWarning = studiedDayFutureWarning(document.getElementById('edit-studylog-studied-day').value);
            if (editFutureDayWarning) {
                feedback.show(editFutureDayWarning, 'warning');
                return;
            }
            if (!selectedBookId) {
                feedback.show('학습 도서를 선택해 주세요.', 'warning');
                return;
            }
            const data = {
                BookId: Number(selectedBookId),
                StudiedDay: document.getElementById('edit-studylog-studied-day').value,
                LessonContent: document.getElementById('edit-studylog-lesson-content').value.trim(),
                Description: document.getElementById('edit-studylog-description').value.trim(),
                IsSpecial: document.getElementById('edit-studylog-is-special').checked ? 1 : 0
            };
            if (!isTeacher) {
                const classId = parseInt(editClassSelect.value || '0') || null;
                const actualTeacherUsername = editTeacherSelect.value || '';
                const payrollCategoryId = parseInt(editCategorySelect.value || '0') || null;
                if (!classId && payrollCategoryId && !actualTeacherUsername) {
                    feedback.show('정산 카테고리를 지정하려면 실제 진행 선생님을 선택해 주세요.', 'warning');
                    return;
                }
                data.ClassId = classId;
                data.ActualTeacherUsername = actualTeacherUsername;
                data.PayrollCategoryId = classId ? null : payrollCategoryId;
            }
            try {
                await apiFetch(`/api/user/studylogs/${log.row_id || log.Id}`, { method: 'PUT', body: JSON.stringify({ data }) });
                feedback.show('학습 기록을 수정했습니다.', 'success');
                await Promise.all([openStudyLogDetailModal(logId), loadStudyLogSearchResults(), loadRecentStudyLogs()]);
            } catch (err) {
                feedback.show(err.message, 'danger');
            }
        });
    }

    // Admin StudyLog Delete Safety Confirmation Handler
    function openAdminStudyLogDeleteSafetyModal(l, logId) {
        modalStudyLogDeleteConfirm.classList.remove('hidden');
        let isDeleting = false;
        btnSubmitStudyLogDeleteConfirm.disabled = false;
        btnSubmitStudyLogDeleteConfirm.onclick = async () => {
            if (isDeleting) return;
            isDeleting = true;
            btnSubmitStudyLogDeleteConfirm.disabled = true;
            const feedback = createActionFeedback();
            const pkVal = l.row_id || l.Id;
            try {
                await apiFetch(`/api/user/studylogs/${pkVal}`, { method: 'DELETE' });
                modalStudyLogDeleteConfirm.classList.add('hidden');
                modalStudyLogDetail.classList.add('hidden');
                feedback.show(`학습 기록 (ID: #${pkVal})을 삭제했습니다.`, 'success');
                await loadStudyLogSearchResults();
                await loadRecentStudyLogs();
                if (currentTable === 'StudyLogs') await loadTableData();
            } catch (err) {
                feedback.show(`삭제 실패: ${err.message}`, 'error');
                isDeleting = false;
                btnSubmitStudyLogDeleteConfirm.disabled = false;
            }
        };
    }

    function getSelectedTargetCheckboxes() {
        const chks = document.querySelectorAll('.filter-target-chk:checked');
        return Array.from(chks).map(c => c.value.trim()).filter(Boolean).join(',');
    }

    async function loadStudyLogAssignmentOptions() {
        const classSelect = document.getElementById('studylog-class');
        if (!classSelect) return;
        const selectedClass = classSelect.value;
        try {
            const classData = await apiFetch('/api/user/classes?limit=100');
            const teacherData = isStaff() ? await apiFetch('/api/user/teachers-options') : { teachers: [currentUser] };
            const categoryData = isStaff() ? await apiFetch('/api/user/payroll/categories') : { categories: [] };
            const emptyLabel = currentUser?.role === 'teacher' ? '담당 수업을 선택해 주세요' : '정산에 연결하지 않음';
            classSelect.innerHTML = `<option value="">${emptyLabel}</option>` + groupedClassOptions(classData.classes || [], cls =>
                `<option value="${cls.Id}" data-teacher="${escapeHtml(cls.TeacherUsername || '')}">${escapeHtml(cls.ClassName || '수업명 없음')} · ${escapeHtml(userName(cls.TeacherUsername || '-'))}</option>`
            );
            classSelect.value = selectedClass;
            document.getElementById('studylog-class-required')?.classList.toggle('hidden', currentUser?.role !== 'teacher');
            const actualTeacherSelect = document.getElementById('studylog-actual-teacher');
            actualTeacherSelect.dataset.options = JSON.stringify(teacherData.teachers || []);
            const payrollCategorySelect = document.getElementById('studylog-payroll-category');
            payrollCategorySelect.dataset.options = JSON.stringify(categoryData.categories || []);
            updateStudyLogActualTeacherOptions();
        } catch (err) {
            classSelect.innerHTML = `<option value="">수업 목록 로딩 실패: ${escapeHtml(err.message)}</option>`;
        }
    }

    // 서버 선택 목록에 없는 계정은 저장된 현재값 또는 연결 수업 담당일 때만 보존한다.
    function teacherOptionsHtml(teachers, { currentUsername = '', assignedUsername = '', selectedUsername = currentUsername, includeRoles = false } = {}) {
        const options = [...teachers];
        for (const username of [currentUsername, assignedUsername]) {
            if (username && !options.some(t => t.username === username)) options.push({ username, preserved: true });
        }
        return options.map(teacher => {
            const labels = [];
            if (includeRoles && teacher.role) labels.push(ROLE_LABELS[teacher.role] || '선생님');
            if (teacher.username === assignedUsername) labels.push('수업 담당');
            if (teacher.preserved) labels.push(teacher.username === currentUsername ? '기존 값 보존' : '선택 목록 제외');
            return `<option value="${escapeHtml(teacher.username)}" ${teacher.username === selectedUsername ? 'selected' : ''}>${escapeHtml(userName(teacher.username))}${labels.length ? ' (' + labels.join(' · ') + ')' : ''}</option>`;
        }).join('');
    }

    function updateStudyLogActualTeacherOptions() {
        const classSelect = document.getElementById('studylog-class');
        const teacherSelect = document.getElementById('studylog-actual-teacher');
        const categorySelect = document.getElementById('studylog-payroll-category');
        if (!classSelect || !teacherSelect || !categorySelect) return;
        const classId = classSelect.value;
        const assignedTeacher = classSelect.selectedOptions[0]?.dataset.teacher || '';
        const selectedTeacher = teacherSelect.value;
        let teachers = [];
        try { teachers = JSON.parse(teacherSelect.dataset.options || '[]'); } catch (_) { teachers = []; }
        const targetTeacher = classId ? assignedTeacher : selectedTeacher;
        teacherSelect.disabled = currentUser?.role === 'teacher';
        teacherSelect.innerHTML = '<option value="">선택하지 않음</option>' + teacherOptionsHtml(teachers, {
            assignedUsername: classId ? assignedTeacher : '', selectedUsername: targetTeacher
        });
        const selectedCategory = categorySelect.value;
        let categories = [];
        try { categories = JSON.parse(categorySelect.dataset.options || '[]'); } catch (_) { categories = []; }
        categorySelect.disabled = Boolean(classId) || currentUser?.role === 'teacher';
        categorySelect.innerHTML = classId
            ? '<option value="">연결된 수업 카테고리 사용</option>'
            : '<option value="">정산에 포함하지 않음</option>' + categories.map(category =>
                `<option value="${category.Id}" ${String(category.Id) === selectedCategory ? 'selected' : ''}>${escapeHtml(category.Name)}</option>`
            ).join('');
    }

    document.getElementById('studylog-class')?.addEventListener('change', () => {
        selectedStudentsMap.clear();
        updateSelectedStudentsUI();
        updateStudyLogActualTeacherOptions();
    });

    async function loadBookStudyStudentCandidates() {
        const query = bookStudyStudentQ.value.trim();
        try {
            const data = await apiFetch(`/api/user/picker/students?include_ended=true&q=${encodeURIComponent(query)}`);
            if (bookStudyStudentQ.value.trim() !== query) return;
            const candidates = data.students.filter(student => !bookUnstudiedStudents.has(String(student.row_id)));
            bookStudyStudentResults.innerHTML = candidates.length
                ? candidates.map(student => `<button type="button" class="book-study-student-result" data-id="${student.row_id}" data-name="${escapeHtml(student.Name || '')}" data-grade="${escapeHtml(student.Grade || '')}"><strong>${escapeHtml(student.Name || '이름 없음')} ${recentPickerBadge(student, query)}</strong>${student.Grade ? ` <span>(${escapeHtml(student.Grade)})</span>` : ''}</button>`).join('')
                : '<div class="empty-state-sm">추가할 학생이 없습니다.</div>';
            bookStudyStudentResults.classList.remove('hidden');
        } catch (err) {
            bookStudyStudentResults.innerHTML = `<div class="empty-state-sm">${escapeHtml(err.message)}</div>`;
            bookStudyStudentResults.classList.remove('hidden');
        }
    }

    async function loadBookStudyClassOptions() {
        if (!token) return;
        try {
            const data = await apiFetch('/api/user/classes?limit=100');
            const classes = data.classes || [];
            bookStudyClassSelect.innerHTML = '<option value="">수업을 선택해 수강생 전체 추가</option>' + groupedClassOptions(classes, cls =>
                `<option value="${cls.Id || cls.row_id}">${escapeHtml(cls.ClassName || '이름 없는 수업')} · ${escapeHtml(userName(cls.TeacherUsername))}${cls.DayOfWeek ? ` (${escapeHtml(cls.DayOfWeek)}${cls.StartTime ? ' ' + escapeHtml(cls.StartTime) : ''})` : ''}</option>`
            );
        } catch (err) {
            // 수업 목록을 사용할 수 없더라도 개별 학생 필터는 정상적으로 제공한다.
            bookStudyClassSelect.innerHTML = '<option value="">수업 목록을 불러오지 못했습니다</option>';
        }
    }

    function renderBookUnstudiedStudents() {
        const students = Array.from(bookUnstudiedStudents.values());
        bookStudyStudentChips.innerHTML = students.map(student => `
            <span class="student-chip"><i class="fa-solid fa-user"></i> ${escapeHtml(student.name)}${student.grade ? ` (${escapeHtml(student.grade)})` : ''}
                <button type="button" class="btn-remove-chip" data-remove-book-study-student="${student.id}" aria-label="${escapeHtml(student.name)} 학생 제거"><i class="fa-solid fa-xmark"></i></button>
            </span>`).join('');
        bookStudyStudentChips.classList.toggle('hidden', students.length === 0);
    }

    // 자료 구성은 사용자가 켰을 때만 적용한다. 끄면 전체 도서를 그대로 검색한다.
    function syncMaterialCompositionMode() {
        const active = Boolean(filterMaterialMode && filterMaterialMode.checked);
        document.querySelectorAll('.material-set-chk').forEach(chk => { chk.disabled = !active; });
        if (materialSetBlock) materialSetBlock.classList.toggle('is-off', !active);
        updateMaterialFilterSummary();
    }

    // 자료 구성은 선택한 조합과 정확히 일치하고, 자료 보유는 선택한 자료를 반드시 포함한다.
    function updateMaterialFilterSummary() {
        const active = Boolean(filterMaterialMode && filterMaterialMode.checked);
        const selectedSet = Array.from(document.querySelectorAll('.material-set-chk'))
            .filter(chk => chk.checked).map(chk => chk.dataset.materialLabel);
        const selectedHave = Array.from(document.querySelectorAll('.material-have-chk'))
            .filter(chk => chk.checked).map(chk => chk.dataset.materialLabel);
        const pdfButton = filterChkPdf ? filterChkPdf.querySelector('button[aria-pressed="true"]') : null;
        if (pdfButton && pdfButton.dataset.value !== '') selectedHave.unshift(`PDF ${pdfButton.textContent.trim()}`);
        if (materialSetState) {
            if (!active) {
                materialSetState.textContent = '사용 안 함 · 자료 유무와 관계없이 전체 도서를 검색합니다';
            } else {
                materialSetState.textContent = selectedSet.length
                    ? `선택: ${selectedSet.join(', ')} · 선택하지 않은 자료가 없는 도서`
                    : '선택 없음 · 위 다섯 자료가 하나도 없는 도서만 표시';
            }
        }
        if (materialHaveState) {
            materialHaveState.textContent = selectedHave.length
                ? `선택: ${selectedHave.join(', ')} · 반드시 보유한 도서`
                : '선택 없음 · 자료 보유 조건 없음';
        }
    }

    // Book Search Handler
    async function loadBookSearchResults(directSearch = false) {
        if (!token) return;
        const lookup = globalThis.BgSearch?.begin('book-search', () => loadBookSearchResults(directSearch));
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        if (!token) return;
        try {
            selectedBookIds.clear();
            updateBookSelection();
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.

            const q = bookSearchQ.value.trim();
            const target = getSelectedTargetCheckboxes();
            const vocaMin = (filterVocaMin && filterVocaMin.value !== '' && !isNaN(filterVocaMin.value)) ? parseInt(filterVocaMin.value) : 0;
            const vocaMax = (filterVocaMax && filterVocaMax.value !== '' && !isNaN(filterVocaMax.value)) ? parseInt(filterVocaMax.value) : 10;
            const lengthMin = (filterLengthMin && filterLengthMin.value !== '' && !isNaN(filterLengthMin.value)) ? parseInt(filterLengthMin.value) : 0;
            const lengthMax = (filterLengthMax && filterLengthMax.value !== '' && !isNaN(filterLengthMax.value)) ? parseInt(filterLengthMax.value) : 10;
            const hasQuiz = filterChkQuiz.checked ? 1 : 0;
            const hasReading = filterChkReading.checked ? 1 : 0;
            const hasWriting = filterChkWriting.checked ? 1 : 0;
            const pdfStatus = filterChkPdf.dataset.value;
            const hasAdvanced = filterChkAdvanced.checked ? 1 : 0;
            const hasDebate = filterChkDebate.checked ? 1 : 0;
            const hasPaperbook = filterChkPaperbook.checked ? 1 : 0;
            const hasYes24 = filterChkYes24.checked ? 1 : 0;
            const hasMillie = filterChkMillie.checked ? 1 : 0;

            const queryParams = new URLSearchParams({
                page: searchPage,
                limit: searchLimit
            });
            queryParams.set('sort_by', bookSortBy);
            queryParams.set('sort_direction', bookSortDirection);
            if (q) queryParams.append('q', q);
            if (target) queryParams.append('target', target);
            if (vocaMin > 0 || vocaMax < 10) {
                queryParams.append('voca_min', vocaMin);
                queryParams.append('voca_max', vocaMax);
            }
            if (lengthMin > 0 || lengthMax < 10) {
                queryParams.append('length_min', lengthMin);
                queryParams.append('length_max', lengthMax);
            }
            if (hasQuiz) queryParams.append('has_quiz', 1);
            if (hasReading) queryParams.append('has_reading', 1);
            if (hasWriting) queryParams.append('has_writing', 1);
            if (pdfStatus === 'owned') queryParams.append('has_pdf', 1);
            else if (pdfStatus !== '') queryParams.append('pdf_status', pdfStatus);
            if (filterMaterialMode && filterMaterialMode.checked) queryParams.append('material_mode', 'exact');
            if (hasAdvanced) queryParams.append('has_advanced', 1);
            if (hasDebate) queryParams.append('has_debate', 1);
            if (hasPaperbook) queryParams.append('has_paperbook', 1);
            if (hasYes24) queryParams.append('has_yes24', 1);
            if (hasMillie) queryParams.append('has_millie', 1);
            if (bookUnstudiedStudents.size) queryParams.append('unstudied_student_ids', Array.from(bookUnstudiedStudents.keys()).join(','));

            const data = await apiFetch(`/api/user/books/search?${queryParams.toString()}`, {signal: lookup?.signal, headers: {'X-Activity-Intent': directSearch ? 'search' : 'load'}});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            searchTotalPages = data.total_pages;

            searchTotalCount.textContent = `총 ${data.total_count} 건의 도서`;
            searchPaginationInfo.textContent = `${searchPage} / ${searchTotalPages} 페이지 (총 ${data.total_count}건)`;
            searchCurrentPageSpan.textContent = searchPage;
            btnSearchPrev.disabled = (searchPage <= 1);
            btnSearchNext.disabled = (searchPage >= searchTotalPages);

            renderBookCards(data.books);
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            feedback.show(err.message, 'error');
            bookCardsGrid.innerHTML = `<tr><td colspan="11" class="text-center p-4 alert alert-danger">${escapeHtml(err.message)}</td></tr>`;
        }
    }

    // 목록의 빠른 수정은 화면을 벗어나면 해제하며 선택형 필드만 저장한다.
    function listQuickEditEnabled(kind) {
        return isStaff() && Boolean(document.getElementById(kind + '-quick-edit')?.checked);
    }

    function quickChoice(kind, id, field, value, choices, label, extraClass = '') {
        const current = String(value ?? '');
        const options = choices.map(([value, text]) => [String(value), text]);
        const text = options.find(([value]) => value === current)?.[1] || current || '미입력';
        return `<button type="button" class="list-quick-choice${extraClass ? ' ' + extraClass : ''}" data-kind="${kind}" data-id="${id}" data-field="${field}" data-saved="${escapeHtml(current)}" data-options="${escapeHtml(JSON.stringify(options))}" aria-label="${escapeHtml(label + ': ' + text + '. 클릭하면 다음 값, Shift와 함께 클릭하면 이전 값')}" title="클릭: 다음 값 · Shift+클릭: 이전 값" ${listQuickEditEnabled(kind) ? '' : 'disabled'}>${escapeHtml(text)}</button>`;
    }

    // 학생 상태는 재원·휴강·수업 종료 중 하나다. 휴강과 수업 종료는 동시에 두지 않는다.
    function studentStatusValue(student) {
        if (Number(student.IsClassEnded)) return 'ended';
        if (Number(student.IsPaused)) return 'paused';
        return 'active';
    }

    const STUDENT_STATUS_LABELS = [['active', '진행 중'], ['paused', '휴강'], ['ended', '수업 종료']];
    const STUDENT_STATUS_PAYLOADS = {
        active: { IsClassEnded: 0, IsPaused: 0 },
        paused: { IsClassEnded: 0, IsPaused: 1 },
        ended: { IsClassEnded: 1, IsPaused: 0 }
    };

    function syncListQuickEdit(kind) {
        const view = document.getElementById('view-' + kind + '-search');
        const enabled = listQuickEditEnabled(kind);
        view.classList.toggle('quick-edit-active', enabled);
        view.querySelectorAll('.list-quick-choice').forEach(input => { input.disabled = !enabled || input.dataset.saving === 'true'; });
        if (!enabled) view.querySelectorAll('.quick-choice-picker, .quick-edit-undo').forEach(item => item.remove());
    }

    function bindListQuickEdit(kind, grid) {
        const view = document.getElementById('view-' + kind + '-search');
        let toggle = document.getElementById(kind + '-quick-edit');
        if (!toggle && isStaff()) {
            const label = document.createElement('label');
            label.className = 'checkbox-pill list-quick-edit-switch';
            label.innerHTML = `<input type="checkbox" role="switch" id="${kind}-quick-edit"><span>빠른 수정</span><small>클릭: 다음 · Shift+클릭: 이전</small>`;
            view.querySelector('.results-bar').appendChild(label);
            toggle = label.querySelector('input');
            toggle.addEventListener('change', () => syncListQuickEdit(kind));
        }
        grid.querySelectorAll('.list-quick-choice').forEach(input => {
            const cell = input.closest('td');
            if (cell) cell.dataset.sortValue = input.textContent;
            input.addEventListener('click', event => cycleListQuickChoice(input, event.shiftKey));
        });
        syncListQuickEdit(kind);
    }

    function cycleListQuickChoice(input, reverse = false) {
        if (!listQuickEditEnabled(input.dataset.kind) || input.dataset.saving === 'true') return;
        const options = JSON.parse(input.dataset.options);
        const index = options.findIndex(([value]) => value === input.dataset.saved);
        if (index < 0) {
            const cell = input.closest('td');
            if (cell.querySelector('.quick-choice-picker')) return;
            const picker = document.createElement('div');
            picker.className = 'quick-choice-picker';
            picker.setAttribute('role', 'group');
            picker.setAttribute('aria-label', '현재 값은 유지됩니다. 변경할 값을 선택하세요');
            options.forEach(([value, text]) => {
                const button = document.createElement('button');
                button.type = 'button'; button.className = 'btn btn-xs btn-outline'; button.textContent = text;
                button.addEventListener('click', () => { picker.remove(); saveListQuickChoice(input, value); });
                picker.appendChild(button);
            });
            const cancel = document.createElement('button');
            cancel.type = 'button'; cancel.className = 'btn btn-xs btn-outline'; cancel.textContent = '취소';
            cancel.addEventListener('click', () => { picker.remove(); input.focus(); });
            picker.appendChild(cancel);
            picker.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); picker.remove(); input.focus(); } });
            cell.appendChild(picker);
            picker.querySelector('button').focus();
            return;
        }
        const next = options[(index + (reverse ? -1 : 1) + options.length) % options.length][0];
        return saveListQuickChoice(input, next);
    }

    function showListQuickUndo(input, previous, next) {
        const view = document.getElementById('view-' + input.dataset.kind + '-search');
        view.querySelectorAll('.quick-edit-undo').forEach(item => item.remove());
        if (!listQuickEditEnabled(input.dataset.kind)) return;
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'btn btn-sm btn-outline quick-edit-undo';
        button.textContent = '방금 변경 되돌리기 (10초)';
        const timer = setTimeout(() => button.remove(), 10000);
        button.addEventListener('click', async () => {
            if (!listQuickEditEnabled(input.dataset.kind)) return;
            button.disabled = true;
            clearTimeout(timer);
            try {
                const data = await apiFetch(`/api/user/${input.dataset.kind}s/${input.dataset.id}`);
                const record = data[input.dataset.kind];
                const recordValue = input.dataset.kind === 'student' && input.dataset.field === 'StudentStatus'
                    ? studentStatusValue(record)
                    : String(record[input.dataset.field] ?? '');
                if (recordValue !== next) throw new Error('값이 다시 변경되어 되돌릴 수 없습니다. 목록을 새로 조회해 주세요.');
                const current = Array.from(view.querySelectorAll('.list-quick-choice')).find(item => item.dataset.id === input.dataset.id && item.dataset.field === input.dataset.field) || input;
                current.dataset.saved = next;
                await saveListQuickChoice(current, previous, false);
            } catch (err) { createActionFeedback().show(err.message, 'error'); }
            finally { button.remove(); }
        });
        view.querySelector('.results-bar').appendChild(button);
    }

    async function saveListQuickChoice(input, next, offerUndo = true) {
        const kind = input.dataset.kind;
        const allowed = kind === 'student' ? ['Sex', 'Grade', 'IsClassEnded', 'StudentStatus'] : ['Target', 'BookLength', 'HasReadingQuestion', 'IsPdfExist'];
        if (!listQuickEditEnabled(kind) || input.dataset.saving === 'true' || !allowed.includes(input.dataset.field)) return;
        const previous = input.dataset.saved;
        next = String(next);
        if (next === previous) return;
        const numeric = ['IsClassEnded', 'BookLength', 'HasReadingQuestion', 'IsPdfExist'].includes(input.dataset.field);
        // 수업 상태는 재원·휴강·수업 종료를 한 배지로 관리한다.
        const isStatus = kind === 'student' && input.dataset.field === 'StudentStatus';
        const payloadData = isStatus ? STUDENT_STATUS_PAYLOADS[next] : { [input.dataset.field]: numeric ? Number(next) : next };
        if (!payloadData) return;
        const feedback = createActionFeedback();
        input.dataset.saving = 'true'; input.disabled = true;
        input.setAttribute('aria-busy', 'true');
        try {
            await apiFetch(`/api/user/${kind}s/${input.dataset.id}`, { method: 'PUT', body: JSON.stringify({ data: payloadData }) });
            input.dataset.saved = next;
            input.textContent = JSON.parse(input.dataset.options).find(([value]) => value === next)?.[1] || next || '미입력';
            feedback.show(offerUndo ? '변경 내용을 저장했습니다.' : '이전 값으로 되돌렸습니다.', 'success');
            if (kind === 'student') await loadStudentSearchResults();
            else await loadBookSearchResults();
            if (offerUndo) showListQuickUndo(input, previous, next);
        } catch (err) {
            feedback.show('저장하지 못했습니다. 기존 값을 유지합니다: ' + err.message, 'error');
        } finally {
            delete input.dataset.saving;
            input.removeAttribute('aria-busy');
            input.disabled = !listQuickEditEnabled(kind);
        }
    }

    function renderBookCards(books) {
        selectableBooks = books;
        selectedBookIds.clear();
        updateBookSelection();
        if (books.length === 0) {
            bookCardsGrid.innerHTML = '<tr><td colspan="11" class="text-center p-4"><div class="empty-state"><i class="fa-solid fa-folder-open fa-2x"></i><p>검색 조건에 일치하는 도서가 없습니다.</p></div></td></tr>';
            return;
        }

        let html = '';
        books.forEach(b => {
            const title = escapeHtml(b.Title || '제목 없음');
            const author = escapeHtml(b.Author || '저자 미상');
            const publisher = escapeHtml(b.Publisher || '출판사 미상');
            const target = escapeHtml(b.Target || '선택안함');
            const length = (b.BookLength !== null && b.BookLength !== undefined && b.BookLength !== '') ? `${b.BookLength}단계` : '-';
            const bookId = b.row_id || b.Id;

            const hasReading = !!(b.HasReadingQuestion == 1 || b.HasReadingAnswer == 1 || b.HasReadingQuiz == 1);

            html += `
                <tr data-book-id="${bookId}">
                    <td class="book-selection-cell"><input type="checkbox" class="book-select-checkbox" data-book-id="${bookId}" aria-label="${title} 선택"></td>
                    <td><strong>#${bookId}</strong></td>
                    <td class="fw-semibold text-primary cell-clickable btn-open-book-detail" data-book-id="${bookId}">${title}</td>
                    <td>${author}</td>
                    <td>${publisher}</td>
                    <td>${quickChoice('book', bookId, 'Target', b.Target, [['', '선택안함'], ['초등부', '초등부'], ['중등부', '중등부'], ['심화반', '심화반'], ['독서모임', '독서모임']], '난이도')}</td>
                    <td>${quickChoice('book', bookId, 'BookLength', b.BookLength ?? 0, Array.from({length: 11}, (_, i) => [i, i ? i + '단계' : '미입력']), '분량')}</td>
                    <td class="text-center">${Number(b.StudyStudentCount) || 0}명</td>
                    <td class="text-center">
                        ${quickChoice('book', bookId, 'HasReadingQuestion', b.HasReadingQuestion || 0, [[0, '미보유'], [1, '보유']], '독서 문제 보유 여부')}
                    </td>
                    <td class="text-center">
                        ${quickChoice('book', bookId, 'IsPdfExist', b.IsPdfExist || 0, [[0, '미보유'], [1, '보유(저작권 있음)'], [2, '보유(저작권 없음)']], 'PDF 상태')}
                    </td>
                    <td>
                        <button type="button" class="btn btn-xs btn-outline btn-open-book-detail" data-book-id="${bookId}">
                            <i class="fa-solid fa-eye"></i> 상세
                        </button>
                    </td>
                </tr>
            `;
        });

        bookCardsGrid.innerHTML = html;
        bindListQuickEdit('book', bookCardsGrid);


        document.querySelectorAll('.btn-open-book-detail').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const bookId = btn.getAttribute('data-book-id');
                openBookDetailModal(bookId);
            });
        });

    }

    function buildStudentSearchParams() {
        const params = new URLSearchParams({ page: studentSearchPage, limit: studentSearchLimit });
        if (studentSearchQ.value.trim()) params.set('q', studentSearchQ.value.trim());
        if (studentFilterSex.value) params.set('sex', studentFilterSex.value);
        if (studentFilterIncludeEnded.checked) params.set('include_ended', 'true');
        if (studentFilterTeacherRecord.value) params.set('teacher_record_state', studentFilterTeacherRecord.value);
        if (studentFilterContentRecord.value) params.set('content_record_state', studentFilterContentRecord.value);
        if (studentSortBy) {
            params.set('sort_by', studentSortBy);
            params.set('sort_direction', studentSortDirection);
        }
        return params;
    }

    function resetStudentSearchFilters() {
        studentSearchQ.value = '';
        studentFilterSex.value = '';
        studentFilterIncludeEnded.checked = false;
        studentFilterTeacherRecord.value = '';
        studentFilterContentRecord.value = '';
        studentSearchPage = 1;
    }

    // 학생 검색 조건을 바꾸면 늦게 도착한 이전 결과는 무시한다.
    async function loadStudentSearchResults(directSearch = false) {
        if (!token) return;
        const lookup = globalThis.BgSearch?.begin('student-search', () => loadStudentSearchResults(directSearch));
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        if (!token) return;
        const requestVersion = ++studentSearchRequestVersion;
        hideRecordCoverageTooltip();
        try {
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.

            const queryParams = buildStudentSearchParams();
            const data = await apiFetch(`/api/user/students/search?${queryParams.toString()}`, {signal: lookup?.signal, headers: {'X-Activity-Intent': directSearch ? 'search' : 'load'}});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            if (requestVersion !== studentSearchRequestVersion) return;
            studentSearchTotalPages = data.total_pages;

            studentSearchTotalCount.textContent = `총 ${data.total_count} 명의 학생`;
            studentSearchPaginationInfo.textContent = `${studentSearchPage} / ${studentSearchTotalPages} 페이지 (총 ${data.total_count}명)`;
            studentSearchCurrentPageSpan.textContent = studentSearchPage;
            btnStudentSearchPrev.disabled = (studentSearchPage <= 1);
            btnStudentSearchNext.disabled = (studentSearchPage >= studentSearchTotalPages);

            renderStudentCards(data.students);
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            if (requestVersion !== studentSearchRequestVersion) return;
            feedback.show(err.message, 'error');
            studentCardsGrid.innerHTML = `<tr><td colspan="8" class="text-center p-4"><div class="empty-state"><p class="alert alert-danger">${err.message}</p></div></td></tr>`;
        }
    }

    function renderStudentCards(students) {
        bindListQuickEdit('student', studentCardsGrid);
        if (students.length === 0) {
            studentCardsGrid.innerHTML = '<tr><td colspan="8" class="text-center p-4"><div class="empty-state"><i class="fa-solid fa-users-slash fa-2x"></i><p>검색 조건에 일치하는 학생이 없습니다.</p></div></td></tr>';
            return;
        }

        let html = '';
        students.forEach(s => {
            const name = escapeHtml(s.Name || '이름 없음');
            const sex = formatSex(s.Sex);
            const rawSex = escapeHtml(s.Sex || '');
            const desc = escapeHtml(s.Description || '-');
            const grade = formatGrade(s.Grade);
            const referrer = s.Referrer ? formatReferrer(s.Referrer) : '-';
            const studentId = s.row_id || s.Id;
            const isEnded = !!s.IsClassEnded;

            html += `
                <tr data-student-id="${studentId}">
                    <td><strong>#${studentId}</strong></td>
                    <td>${renderStudentSearchName(s)}</td>
                    <td>
                        ${quickChoice('student', studentId, 'Sex', s.Sex, [['', '미지정'], ['여', '여'], ['남', '남']], '성별')}
                    </td>
                    <td>${quickChoice('student', studentId, 'Grade', s.Grade, [['', '미입력'], ...['초1','초2','초3','초4','초5','초6','중1','중2','중3','고1','고2','고3'].map(value => [value, value])], '학년')}</td>
                    <td>${referrer}</td>
                    <td class="text-muted text-truncate-cell" title="${desc}">${desc}</td>
                    <td class="text-center">
                        ${quickChoice('student', studentId, 'StudentStatus', studentStatusValue(s), STUDENT_STATUS_LABELS, '수업 상태', studentStatusValue(s) === 'paused' ? 'is-paused' : '')}
                    </td>
                    <td>
                        <button type="button" class="btn btn-xs btn-outline btn-open-student-detail" data-student-id="${studentId}">
                            <i class="fa-solid fa-eye"></i> 상세
                        </button>
                    </td>
                </tr>
            `;
        });

        studentCardsGrid.innerHTML = html;
        bindListQuickEdit('student', studentCardsGrid);

        bindRecordCoverageTooltips(studentCardsGrid);

        document.querySelectorAll('.btn-open-student-detail').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const studentId = btn.getAttribute('data-student-id');
                openStudentDetailModal(studentId);
            });
        });

    }

    // Open Book Detail Modal (View Mode)
    async function loadBookStudents(bookId, section, page = 1) {
        const results = section.querySelector('.book-students-results');
        const pagination = section.querySelector('.book-students-pagination');
        const heading = section.querySelector('.book-students-heading');
        const requestId = Symbol();
        section.studentRequestId = requestId;
        results.innerHTML = '<p class="text-muted">학생 목록을 불러오는 중...</p>';
        pagination.replaceChildren();
        try {
            const data = await fetchDetail(`/api/user/books/${bookId}/students?page=${page}&limit=10`);
            if (!section.isConnected || section.studentRequestId !== requestId) return;
            heading.textContent = `이 도서를 학습한 학생 · ${data.total}명`;
            if (!data.total) {
                results.innerHTML = '<p class="text-muted">아직 이 도서를 학습한 학생이 없습니다.</p>';
                return;
            }
            results.innerHTML = `<table class="book-students-table">
                <thead><tr><th>학생명 / 학교</th><th>현재 학년</th><th>최근 학습일</th><th>횟수</th></tr></thead>
                <tbody>${data.students.map(s => `<tr>
                    <td><button type="button" class="book-student-link" data-student-id="${s.row_id}">${escapeHtml(s.Name || '이름 없음')}</button>
                        ${Number(s.IsClassEnded) ? '<span class="tag-badge">수업 종료</span>' : ''}
                        <small class="book-student-school">${escapeHtml(s.School || '-')}</small></td>
                    <td data-label="현재 학년">${escapeHtml(s.Grade || '-')}</td>
                    <td data-label="최근 학습일">${escapeHtml(s.latest_studied_day || '-')}</td>
                    <td data-label="횟수">${s.study_count}회</td>
                </tr>`).join('')}</tbody></table>`;
            results.scrollTop = 0;
            results.querySelectorAll('.book-student-link').forEach(button => {
                button.addEventListener('click', () => openStudentDetailModal(button.dataset.studentId));
            });
            const pages = Math.ceil(data.total / data.limit);
            pagination.innerHTML = `<button type="button" class="btn btn-sm btn-outline" ${page <= 1 ? 'disabled' : ''}>이전</button>
                <span>${page} / ${pages} 페이지</span>
                <button type="button" class="btn btn-sm btn-outline" ${page >= pages ? 'disabled' : ''}>다음</button>`;
            const buttons = pagination.querySelectorAll('button');
            buttons[0].addEventListener('click', () => loadBookStudents(bookId, section, page - 1));
            buttons[1].addEventListener('click', () => loadBookStudents(bookId, section, page + 1));
        } catch (err) {
            if (!section.isConnected || section.studentRequestId !== requestId) return;
            results.innerHTML = '<p class="text-muted">학생 목록을 불러오지 못했습니다.</p><button type="button" class="btn btn-sm btn-outline">다시 시도</button>';
            results.querySelector('button').addEventListener('click', () => loadBookStudents(bookId, section, page));
        }
    }

    async function openBookDetailModal(bookId) {
        modalBookDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>도서 상세 정보 조회 중...</p></div>';
        modalBookDetailTitle.innerHTML = `<i class="fa-solid fa-book-open"></i> 도서 상세 정보`;
        modalBookDetailActions.innerHTML = '';
        modalBookDetail.classList.remove('hidden');

        try {
            const data = await fetchDetail(`/api/user/books/${bookId}`);
            const b = data.book;
            currentDetailBook = b;


            if (isStaff()) {
                modalBookDetailActions.innerHTML = `
                    <button id="btn-modal-edit-book" class="btn btn-sm btn-primary">
                        <i class="fa-solid fa-pen-to-square"></i> 수정
                    </button>
                    <button id="btn-modal-delete-book" class="btn btn-sm btn-danger">
                        <i class="fa-solid fa-trash-can"></i> 도서 삭제
                    </button>
                `;
                document.getElementById('btn-modal-edit-book').addEventListener('click', () => {
                    renderBookDetailEditForm(b, bookId);
                });
                document.getElementById('btn-modal-delete-book').addEventListener('click', () => {
                    openAdminBookDeleteSafetyModal(b, bookId);
                });
            }

            const gdriveFiles = data.gdrive_files || [];
            let gdriveSectionHtml = '';
            if (gdriveFiles.length > 0) {
                let fileItemsHtml = '';
                gdriveFiles.forEach(f => {
                    const fName = escapeHtml(f.name || '구글 드라이브 자료');
                    const fLink = f.webViewLink || '#';
                    let iconClass = 'fa-file-lines';
                    if (f.mimeType && f.mimeType.includes('folder')) {
                        iconClass = 'fa-folder';
                    } else if (f.mimeType && f.mimeType.includes('document')) {
                        iconClass = 'fa-file-word';
                    } else if (f.mimeType && f.mimeType.includes('pdf')) {
                        iconClass = 'fa-file-pdf';
                    } else if (f.mimeType && f.mimeType.includes('spreadsheet')) {
                        iconClass = 'fa-file-excel';
                    }

                    fileItemsHtml += `
                        <a href="${fLink}" target="_blank" rel="noopener noreferrer" class="gdrive-file-link-card">
                            <div class="gdrive-file-info">
                                <i class="fa-solid ${iconClass} gdrive-icon"></i>
                                <span class="gdrive-filename">${fName}</span>
                            </div>
                            <span class="gdrive-action"><i class="fa-solid fa-arrow-up-right-from-square"></i> 열기</span>
                        </a>
                    `;
                });

                gdriveSectionHtml = `
                    <div style="margin-top: 1rem;">
                        <div class="detail-section-title"><i class="fa-brands fa-google-drive" style="color: #4285F4;"></i> 관련 Google Drive 자료 (${gdriveFiles.length}건)</div>
                        <div class="gdrive-files-grid">
                            ${fileItemsHtml}
                        </div>
                    </div>
                `;
            } else {
                gdriveSectionHtml = `
                    <div style="margin-top: 1rem;">
                        <div class="detail-section-title"><i class="fa-brands fa-google-drive" style="color: #4285F4;"></i> 관련 Google Drive 자료</div>
                        <div class="detail-desc-box" style="color: var(--text-dim); font-size: 0.82rem;">
                            <i class="fa-solid fa-info-circle"></i> 구글 드라이브에 이 도서 이름과 일치하는 관련 자료 파일이 없습니다.
                        </div>
                    </div>
                `;
            }

            let html = `
                <div class="detail-header-block">
                    <div class="detail-title">${escapeHtml(b.Title || '제목 없음')}</div>
                    <div class="detail-meta-row">
                        <span><i class="fa-solid fa-user"></i> 저자: <strong>${escapeHtml(b.Author || '-')}</strong></span>
                        <span><i class="fa-solid fa-building"></i> 출판사: <strong>${escapeHtml(b.Publisher || '-')}</strong></span>
                        <span><i class="fa-solid fa-layer-group"></i> 분야: <strong>${escapeHtml(b.Subject || '-')}</strong></span>
                        <span><i class="fa-solid fa-layer-group"></i> 난이도: <strong>${escapeHtml(b.Target || '선택안함')}</strong></span>
                    </div>
                </div>

                <div class="book-detail-layout">
                <div class="book-detail-information">
                <div class="detail-grid">
                    <div class="detail-metric-card">
                        <div class="label">분량</div>
                        <div class="val">${b.BookLength ? b.BookLength + '단계' : '0 (미입력)'}</div>
                    </div>
                    <div class="detail-metric-card">
                        <div class="label">어휘 수준</div>
                        <div class="val">${b.Voca ? b.Voca + '단계' : '0 (미입력)'}</div>
                    </div>
                    <div class="detail-metric-card">
                        <div class="label">비유/상징</div>
                        <div class="val">${b.Metaphor ? b.Metaphor + '단계' : '0 (미입력)'}</div>
                    </div>
                </div>

                <div>
                    <div class="detail-section-title"><i class="fa-solid fa-award"></i> 교재 / 학습 자료 보유 현황</div>
                    <div class="detail-badges-list">
                        ${b.HasQuiz ? '<span class="tag-badge success"><i class="fa-solid fa-check"></i> 퀴즈</span>' : '<span class="tag-badge"><i class="fa-solid fa-xmark"></i> 퀴즈 없음</span>'}
                        ${b.HasReadingQuestion ? '<span class="tag-badge success"><i class="fa-solid fa-check"></i> 독서 문제</span>' : ''}
                        ${b.HasReadingAnswer ? '<span class="tag-badge success"><i class="fa-solid fa-check"></i> 독서 답안</span>' : ''}
                        ${b.HasWritingQuestion ? '<span class="tag-badge success"><i class="fa-solid fa-check"></i> 글쓰기 문제</span>' : ''}
                        ${b.HasWritingAnswer ? '<span class="tag-badge success"><i class="fa-solid fa-check"></i> 글쓰기 답안</span>' : ''}
                        ${b.HasAdvancedMaterial ? '<span class="tag-badge primary"><i class="fa-solid fa-check"></i> 심화 자료</span>' : ''}
                        ${b.HasDebateMaterial ? '<span class="tag-badge primary"><i class="fa-solid fa-check"></i> 토론 자료</span>' : ''}
                    </div>
                </div>

                <div>
                    <div class="detail-section-title"><i class="fa-solid fa-store"></i> 도서 포맷 & 유통 채널</div>
                    <div class="detail-badges-list">
                        ${b.IsPaperbookExist ? '<span class="tag-badge success"><i class="fa-solid fa-book"></i> 종이책</span>' : ''}
                        <span class="tag-badge primary"><i class="fa-solid fa-file-pdf"></i> ${pdfStatusLabel(b.IsPdfExist)}</span>
                        ${b.IsYes24Exist ? '<span class="tag-badge"><i class="fa-solid fa-shopping-cart"></i> YES24</span>' : ''}
                        ${b.IsMillieExist ? '<span class="tag-badge"><i class="fa-solid fa-tablet-screen-button"></i> 밀리의 서재</span>' : ''}
                    </div>
                </div>

                ${gdriveSectionHtml}

                <div>
                    <div class="detail-section-title"><i class="fa-solid fa-note-sticky"></i> 상세 설명 및 메모</div>
                    <div class="detail-desc-box">${escapeHtml(b.Desc || '등록된 상세 설명이 없습니다.')}</div>
                </div>
                </div>
                <section class="book-detail-students" aria-label="이 도서를 학습한 학생">
                    <h4 class="detail-section-title book-students-heading">이 도서를 학습한 학생</h4>
                    <div class="book-students-results" aria-live="polite"></div>
                    <div class="book-students-pagination"></div>
                </section>
                </div>
            `;

            modalBookDetailBody.innerHTML = html;
            loadBookStudents(bookId, modalBookDetailBody.querySelector('.book-detail-students'));
        } catch (err) {
            modalBookDetailBody.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    // Open Student Detail Modal (View Mode)
    async function openStudentDetailModal(studentId) {
        modalStudentDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>학생 상세 정보 조회 중...</p></div>';
        modalStudentDetailTitle.innerHTML = `<i class="fa-solid fa-user-graduate"></i> 학생 상세 정보`;
        modalStudentDetailActions.innerHTML = '';
        modalStudentDetail.classList.remove('hidden');

        try {
            const data = await fetchDetail(`/api/user/students/${studentId}`);
            const s = data.student;


            let actionsHtml = `
                <button id="btn-modal-student-consultations" class="btn btn-sm btn-outline">
                    <i class="fa-solid fa-comments"></i> 상담 기록
                </button>
                <button id="btn-modal-monthly-report-student" class="btn btn-sm btn-success">
                    <i class="fa-solid fa-comment-sms"></i> 월말보고 문자 생성
                </button>
            `;
            if (isStaff()) {
                actionsHtml += `
                    <button id="btn-modal-edit-student" class="btn btn-sm btn-primary">
                        <i class="fa-solid fa-pen-to-square"></i> 수정
                    </button>
                    <button id="btn-modal-delete-student" class="btn btn-sm btn-danger">
                        <i class="fa-solid fa-trash-can"></i> 학생 삭제
                    </button>
                `;
            }
            modalStudentDetailActions.innerHTML = actionsHtml;

            document.getElementById('btn-modal-student-consultations').addEventListener('click', () => {
                openStudentConsultationsModal(studentId, s.Name || '학생');
            });

            document.getElementById('btn-modal-monthly-report-student').addEventListener('click', () => {
                modalStudentDetail.classList.add('hidden');
                switchView('monthly-report');
                initMonthlyReportView(studentId);
            });

            if (isStaff()) {
                document.getElementById('btn-modal-edit-student').addEventListener('click', () => {
                    renderStudentDetailEditForm(s, studentId);
                });
                document.getElementById('btn-modal-delete-student').addEventListener('click', () => {
                    openAdminStudentDeleteSafetyModal(s, studentId);
                });
            }

            const studylogs = [...(data.studylogs || [])].sort((left, right) => {
                const leftDate = String(left.StudiedDay || left.CreatedDay || '');
                const rightDate = String(right.StudiedDay || right.CreatedDay || '');
                return rightDate.localeCompare(leftDate, 'ko');
            });
            const totalLogs = data.total_studylogs || 0;
            const referredStudents = data.referred_students || [];
            const tuitionProgress = data.tuition_progress;
            const tuitionCycle = tuitionCycleStatus(tuitionProgress);
            const tuitionHtml = isStaff() ? (tuitionProgress?.has_payment
                ? `<div class="detail-desc-box student-tuition-summary"><div class="detail-section-title"><i class="fa-solid fa-won-sign"></i> 현재 결제 수강 현황</div><div class="detail-meta-row"><span>현재 결제 차시: <strong>${tuitionProgress.total_lessons}회</strong></span><span>일반 수업 수강: <strong>${tuitionProgress.used_lessons}회</strong></span><span>잔여 차시: <strong>${tuitionProgress.remaining_lessons}회</strong></span>${tuitionProgress.is_exhausted ? `<span class="badge badge-warning">차시 소진</span><span>다음 수업: <strong>새 주기 ${tuitionCycle.nextCycleLesson}차시</strong></span>` : `<span>다음 수업: <strong>${tuitionProgress.next_lesson}번째</strong></span>`}</div><p class="text-muted">${escapeHtml(tuitionProgress.payment_start || '')} 시작 결제 기준이며, 특강은 수강 차시에서 차감하지 않습니다.${tuitionCycle.overage ? ` 결제 차시를 넘긴 수업은 새 주기로 1차시부터 셉니다(현재 새 주기 ${tuitionCycle.overage}차시 진행).` : ''}</p></div>`
                : `<div class="detail-desc-box student-tuition-summary"><div class="detail-section-title"><i class="fa-solid fa-won-sign"></i> 결제 및 누적 수강 현황</div><p class="text-muted">등록된 결제 정보가 없습니다.</p></div>`) : '';

            const referredStudentsHtml = referredStudents.length
                ? `<div class="student-referrals-list">${referredStudents.map(referred => {
                    const referredId = referred.row_id || referred.Id;
                    return `<button type="button" class="student-referral-item" data-student-id="${referredId}">
                        <strong>${escapeHtml(referred.Name || '이름 없음')}</strong>
                        <span>${formatGrade(referred.Grade)} · ${formatSex(referred.Sex)}${referred.School ? ` · ${escapeHtml(referred.School)}` : ''}${referred.IsClassEnded ? ' · 수업 종료' : ''}</span>
                    </button>`;
                }).join('')}</div>`
                : '<div class="detail-desc-box student-referrals-empty">추천한 학생이 없습니다.</div>';

            let studylogsHtml = '';
            if (studylogs.length === 0) {
                studylogsHtml = `
                    <div class="empty-state" style="padding: 1.5rem !important;">
                        <i class="fa-solid fa-folder-open fa-2x"></i>
                        <p style="font-size: 0.85rem; margin-top: 0.5rem;">등록된 수업 진행 내역(학습 기록)이 없습니다.</p>
                    </div>
                `;
            } else {
                studylogsHtml = `
                    <div class="student-studylog-list">
                        ${studylogs.map(log => `
                            <div class="student-studylog-item" data-log-id="${log.row_id}">
                                <div class="log-item-header">
                                    <span class="log-date"><i class="fa-regular fa-calendar-check"></i> ${escapeHtml(log.StudiedDay || log.CreatedDay || '날짜 미상')}</span>
                                    <span class="log-book-title"><i class="fa-solid fa-book"></i> <strong>${escapeHtml(log.BookTitle || '도서 정보 없음')}</strong></span>
                                </div>
                                <div class="log-item-metrics">
                                    <span class="metric-tag">어휘 <strong>${log.Voca || 0}단계</strong></span>
                                    <span class="metric-tag">분량 <strong>${log.BookLength || 0}단계</strong></span>
                                    ${log.Metaphor ? `<span class="metric-tag">비유 <strong>${log.Metaphor}단계</strong></span>` : ''}
                                    ${log.Logic ? `<span class="metric-tag">논리 <strong>${log.Logic}단계</strong></span>` : ''}
                                    ${log.Structure ? `<span class="metric-tag">구조 <strong>${log.Structure}단계</strong></span>` : ''}
                                    ${log.Summary ? `<span class="metric-tag">요약 <strong>${log.Summary}단계</strong></span>` : ''}
                                </div>
                                ${log.TeacherMemo || log.Description ? `
                                    <div class="log-item-memo"><i class="fa-solid fa-comment-dots"></i> ${escapeHtml(log.TeacherMemo || log.Description)}</div>
                                ` : ''}
                            </div>
                        `).join('')}
                    </div>
                `;
            }

            let html = `
                <div class="student-detail-layout">
                        <div class="detail-header-block student-detail-header">
                            <div class="detail-title">${escapeHtml(s.Name || '이름 없음')}</div>
                            <div class="detail-meta-row">
                                <span><i class="fa-solid fa-venus-mars"></i> 성별: <strong>${formatSex(s.Sex)}</strong></span>
                                <span><i class="fa-solid fa-graduation-cap"></i> 학년: <strong>${formatGrade(s.Grade)}</strong></span>
                                <span><i class="fa-solid fa-school"></i> 학교: <strong>${escapeHtml(s.School || '미입력')}</strong></span>
                                <span><i class="fa-solid fa-user-plus"></i> 추천인: <strong>${formatReferrer(s.Referrer) || '미입력'}</strong></span>
                                ${s.IsClassEnded ? '<span class="badge badge-warning"><i class="fa-solid fa-graduation-cap"></i> 수업 종료</span>' : ''}
                                ${!s.IsClassEnded && Number(s.IsPaused) ? '<span class="badge student-paused-badge"><i class="fa-solid fa-circle-pause"></i> 휴강</span>' : ''}
                                <span><i class="fa-solid fa-id-card"></i> ID: <strong>#${s.row_id || s.Id}</strong></span>
                                <span><i class="fa-solid fa-award"></i> 총 수업: <strong>${totalLogs}회</strong></span>
                            </div>
                        </div>

                    <div class="student-detail-left-col">
                        ${tuitionHtml}
                        ${isStaff() ? '<div id="student-class-assignment" class="detail-desc-box">수업 배정을 불러오는 중입니다.</div>' : ''}

                        <div class="student-referrals-section">
                            <div class="detail-section-title"><i class="fa-solid fa-user-group"></i> 피추천인 (${referredStudents.length}명)</div>
                            ${referredStudentsHtml}
                        </div>

                        <div class="student-detail-section">
                            <div class="detail-section-title"><i class="fa-solid fa-note-sticky"></i> 학습 특성 및 특이사항</div>
                            <div id="student-description-display" class="detail-desc-box">${escapeHtml(s.Description || '등록된 메모나 특이사항이 없습니다.')}</div>
                            <button type="button" id="btn-edit-student-description" class="btn btn-sm btn-outline">특이사항 수정</button>
                            <form id="student-description-form" class="hidden">
                                <label for="student-description-input">학습 특성 및 특이사항</label>
                                <textarea id="student-description-input" class="form-control" rows="5">${escapeHtml(s.Description || '')}</textarea>
                                <button type="submit" class="btn btn-sm btn-primary">특이사항 저장</button>
                                <button type="button" id="btn-cancel-student-description" class="btn btn-sm btn-outline">취소</button>
                            </form>
                            <div id="student-description-message" role="status" class="hidden"></div>
                        </div>

                        <div class="student-detail-section hidden" id="student-quiz-records-section">
                            <div class="detail-section-title"><i class="fa-solid fa-list-check"></i> 익명으로 본 문제지</div>
                            <div id="student-quiz-records-list" class="student-quiz-records"></div>
                        </div>

                        <div class="student-detail-section hidden" id="student-survey-records-section">
                            <div class="detail-section-title"><i class="fa-solid fa-clipboard-question"></i> 풀기 전 설문 응답</div>
                            <div id="student-survey-records-list" class="student-quiz-records"></div>
                        </div>

                        <div class="student-detail-section student-studylogs-section">
                            <div class="detail-section-title">
                                <span><i class="fa-solid fa-book-open-reader"></i> 최근 수업 진행 내역 (StudyLogs: 총 ${totalLogs}건)</span>
                            </div>
                            ${studylogsHtml}
                        </div>
                    </div>

                    <!-- Right Column: Yearly Combined Analytics Chart & Summary Table -->
                    <div class="student-detail-right-col">
                        <div class="chart-card-box">
                            <div class="chart-card-header">
                                <i class="fa-solid fa-chart-area" style="color: var(--primary);"></i>
                                <span>연도별 학습 수량(막대) & 가중 분량 평균(꺾은선) 통합 분석</span>
                            </div>
                            <div class="chart-weight-info-box" style="margin: 0.5rem 0.75rem 0 0.75rem; padding: 0.45rem 0.75rem; background: var(--bg-surface-hover); border-radius: var(--radius-sm); border: 1px solid var(--border-color); font-size: 0.76rem; color: var(--text-muted); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.4rem;">
                                <span><i class="fa-solid fa-scale-balanced" style="color: var(--primary);"></i> <strong>난이도 가중치 기준:</strong></span>
                                <span>선택안함·초등부 <strong>1.0x</strong> | 중등부 <strong>2.0x</strong> | 심화반·독서모임 <strong>3.0x</strong></span>
                            </div>
                            <div class="chart-canvas-container" style="position: relative; height: 280px;">
                                <canvas id="chart-student-yearly-combined"></canvas>
                            </div>
                        </div>

                        <div class="chart-card-box" style="margin-top: 1rem;">
                            <div class="chart-card-header">
                                <i class="fa-solid fa-table-list" style="color: var(--success);"></i>
                                <span>연도별 학습 성과 요약 (난이도 가중치 반영)</span>
                            </div>
                            <div class="table-responsive" style="max-height: 150px; overflow-y: auto;">
                                <table class="modern-table" style="font-size: 0.82rem;">
                                    <thead>
                                        <tr>
                                            <th>연도</th>
                                            <th>수업 도서 수량</th>
                                            <th>순수 분량 평균</th>
                                            <th>가중 분량 평균</th>
                                        </tr>
                                    </thead>
                                    <tbody id="student-summary-table-body">
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            modalStudentDetailBody.innerHTML = html;
            bindStudentDescriptionEditor(s);
            if (isStaff()) loadStudentClassAssignment(studentId);
            if (isStaff()) loadStudentQuizRecords(studentId);
            loadStudentSurveyRecords(studentId);

            modalStudentDetailBody.querySelectorAll('.student-studylog-item').forEach(item => {
                item.addEventListener('click', () => {
                    const logId = item.getAttribute('data-log-id');
                    if (logId) {
                        openStudyLogDetailModal(logId);
                    }
                });
            });

            modalStudentDetailBody.querySelectorAll('.student-referral-item').forEach(item => {
                item.addEventListener('click', () => {
                    const referredStudentId = item.getAttribute('data-student-id');
                    if (referredStudentId) openStudentDetailModal(referredStudentId);
                });
            });

            // Render Combined Chart & Summary Table
            renderStudentCharts(studylogs);
        } catch (err) {
            modalStudentDetailBody.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    // 학생에게 연결해 둔 익명 시험 기록을 보여 준다. 없으면 영역을 숨긴다.
    async function loadStudentQuizRecords(studentRowId) {
        const section = document.getElementById('student-quiz-records-section');
        const list = document.getElementById('student-quiz-records-list');
        if (!section || !list) return;
        try {
            const data = await apiFetch('/api/user/quiz-anonymous?limit=20&student_row_id='
                + encodeURIComponent(studentRowId));
            const items = data.items || [];
            if (!items.length) return;
            list.innerHTML = items.map(item => `
                <div class="student-quiz-record">
                    <div class="student-quiz-record-head">
                        <strong>${escapeHtml(item.set_title || '문제지')}</strong>
                        <span>${item.score || 0} / ${item.max_score || 0}점</span>
                    </div>
                    <div class="student-quiz-record-meta">시험 일자 ${escapeHtml(item.exam_date || '-')}
                        · 제출 ${escapeHtml(String(item.submitted_at || '').slice(0, 16).replace('T', ' '))}
                        ${item.version_no ? ` · ${item.version_no}차 버전` : ''}</div>
                </div>
            `).join('');
            section.classList.remove('hidden');
        } catch (err) {
            // 연결된 기록이 없거나 조회할 수 없으면 영역을 그리지 않는다.
        }
    }

    // 학생이 낸 풀기 전 설문 응답. 없으면 영역을 숨긴다.
    async function loadStudentSurveyRecords(studentRowId) {
        const section = document.getElementById('student-survey-records-section');
        const list = document.getElementById('student-survey-records-list');
        if (!section || !list) return;
        try {
            const data = await apiFetch('/api/user/students/' + encodeURIComponent(studentRowId)
                + '/survey-responses?limit=5');
            const items = data.items || [];
            if (!items.length) return;
            list.innerHTML = items.map(item => `
                <div class="student-quiz-record">
                    <div class="student-quiz-record-head">
                        <strong>${escapeHtml(item.survey_title || '설문')}</strong>
                        <span>${escapeHtml(String(item.submitted_at || '').slice(0, 10))}</span>
                    </div>
                    ${(item.answers || []).map(answer => `
                        <div class="student-survey-answer">
                            <span>${escapeHtml(answer.prompt)}</span>
                            <b>${escapeHtml(answer.text || '응답 없음')}</b>
                        </div>`).join('')}
                </div>
            `).join('');
            section.classList.remove('hidden');
        } catch (err) {
            // 응답이 없거나 볼 수 없으면 영역을 그리지 않는다.
        }
    }

    // Difficulty Weight Helper (선택안함/초등부: 1.0, 중등부: 2.0, 심화반/독서모임: 3.0)
    // 특이사항 전용 편집은 일반 선생님에게도 제공한다.
    function bindStudentDescriptionEditor(student) {
        const form = document.getElementById('student-description-form');
        const input = document.getElementById('student-description-input');
        const display = document.getElementById('student-description-display');
        const edit = document.getElementById('btn-edit-student-description');
        const cancel = document.getElementById('btn-cancel-student-description');
        const message = document.getElementById('student-description-message');
        const save = form.querySelector('[type="submit"]');
        const toggle = editing => {
            form.classList.toggle('hidden', !editing);
            display.classList.toggle('hidden', editing);
            edit.classList.toggle('hidden', editing);
        };
        edit.addEventListener('click', () => {
            input.value = student.Description || '';
            message.classList.add('hidden');
            toggle(true);
            input.focus();
        });
        cancel.addEventListener('click', () => {
            input.value = student.Description || '';
            message.classList.add('hidden');
            toggle(false);
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (save.disabled) return;
            const value = input.value;
            save.disabled = cancel.disabled = input.disabled = true;
            message.classList.add('hidden');
            try {
                await apiFetch(`/api/user/students/${student.row_id}/description`, {
                    method: 'PUT',
                    body: JSON.stringify({ Description: value, original_description: student.Description || '' })
                });
                student.Description = value;
                display.textContent = value || '등록된 메모나 특이사항이 없습니다.';
                toggle(false);
                message.className = 'alert alert-success';
                message.textContent = '학습 특성 및 특이사항을 저장했습니다.';
                createActionFeedback().show('학습 특성 및 특이사항을 저장했습니다.', 'success');
            } catch (err) {
                message.className = 'alert alert-danger';
                message.textContent = err.message;
            } finally {
                save.disabled = cancel.disabled = input.disabled = false;
            }
        });
    }

    async function openStudentConsultationsModal(studentId, studentName) {
        modalStudentConsultationsTitle.innerHTML = `<i class="fa-solid fa-comments"></i> ${escapeHtml(studentName)} 상담 기록`;
        modalStudentConsultationsBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>상담 기록 조회 중...</p></div>';
        modalStudentConsultations.classList.remove('hidden');
        try {
            const data = await fetchDetail(`/api/user/students/${studentId}/consultations`);
            await renderStudentConsultations(studentId, studentName, data.consultations || [], data.CanCreate === true);
        } catch (err) {
            modalStudentConsultationsBody.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    }

    async function renderStudentConsultations(studentId, studentName, consultations, canCreate = isStaff()) {
        let teachers = [];
        if (isStaff()) {
            try { teachers = (await apiFetch('/api/user/teachers-options')).teachers || []; }
            catch (err) { modalStudentConsultationsBody.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`; return; }
        }
        const minutes = consultations.reduce((sum, item) => sum + Number(item.DurationMinutes || 0), 0);
        const incomplete = consultations.filter(item => !item.ConsultationDate || !item.DurationMinutes || !item.TeacherUsername).length;
        if (!isStaff() && canCreate) teachers = [{username: currentUser.username}];
        const formHtml = canCreate ? `<form id="student-consultation-form" class="consultation-form">
            <h4 id="consultation-form-heading">새 상담 기록</h4>
            <div class="consultation-fields">
                <div class="form-group"><label for="student-consultation-date">상담 날짜</label><input id="student-consultation-date" type="date" class="form-control" required></div>
                <div class="form-group"><label for="student-consultation-duration">소요 시간 (분)</label><input id="student-consultation-duration" type="number" min="1" max="1440" step="1" class="form-control" placeholder="예: 30" required></div>
                <div class="form-group"><label for="student-consultation-teacher">상담 선생님</label><select id="student-consultation-teacher" class="form-control" required></select></div>
            </div>
            <div class="form-group"><label for="student-consultation-content">상담 내용</label><textarea id="student-consultation-content" class="form-control" rows="5" placeholder="상담 주제, 논의한 내용과 후속 조치를 기록하세요." required></textarea></div>
            <p class="text-muted">상담일이 속한 달의 월급에 건당 단가로 반영됩니다. 소요 시간은 기록용이며 지급액을 배수로 계산하지 않습니다. 상담일을 정정하면 해당 날짜의 단가로 다시 산정합니다. 정산 제외된 상담은 날짜·담당자를 바꿔도 제외 상태를 유지하며, 월급 정산 상세에서 다시 포함할 수 있습니다.</p>
            <div class="consultation-form-actions"><button type="submit" id="save-student-consultation" class="btn btn-primary">상담 기록 추가</button><button type="button" id="cancel-student-consultation" class="btn btn-outline hidden">수정 취소</button></div>
            <div id="student-consultation-message" class="hidden" role="status"></div>
        </form>` : '';
        const listHtml = consultations.length ? consultations.map(item => {
            const complete = item.ConsultationDate && item.DurationMinutes && item.TeacherUsername;
            const state = item.IsPayrollClosed ? '정산 마감' : !complete ? '정산 정보 보완 필요' : item.ExcludedFromPayroll ? '정산 제외' : item.PayUnitAmount == null ? '단가 미설정' : `건당 ${Number(item.PayUnitAmount).toLocaleString()}원`;
            return `<article class="consultation-item" data-consultation-id="${Number(item.row_id || item.Id)}">
                <div class="consultation-item-header"><div><strong>${escapeHtml(item.ConsultationDate || '상담일 미입력')}</strong><span class="badge badge-info">${item.DurationMinutes ? `${Number(item.DurationMinutes)}분` : '소요 시간 미입력'}</span><span>${escapeHtml(item.TeacherUsername ? userName(item.TeacherUsername) : '상담 선생님 미지정')}</span></div><span class="badge ${!complete || item.PayUnitAmount == null ? 'badge-warning' : 'badge-info'}">${escapeHtml(state)}</span></div>
                <div class="consultation-content">${escapeHtml(item.Content || '')}</div>
                <div class="consultation-item-footer"><small class="text-muted">등록 ${escapeHtml(item.CreatedAt || '')} · ${escapeHtml(userName(item.CreatedBy || ''))}</small>${isStaff() && !item.IsPayrollClosed ? '<div><button type="button" class="btn btn-xs btn-outline btn-edit-consultation">수정</button> <button type="button" class="btn btn-xs btn-danger btn-delete-consultation">삭제</button></div>' : ''}</div>
            </article>`;
        }).join('') : '<div class="empty-state"><i class="fa-solid fa-comments fa-2x"></i><p>등록된 상담 기록이 없습니다.</p></div>';
        modalStudentConsultationsBody.innerHTML = `<div class="consultation-summary"><strong>상담 ${consultations.length}건</strong><span>총 ${minutes.toLocaleString()}분</span>${incomplete ? `<span class="badge badge-warning">정산 정보 보완 ${incomplete}건</span>` : ''}</div>${incomplete ? '<p class="text-muted">기존 상담의 날짜·시간·담당자는 자동 추정하지 않습니다. 정보를 보완한 상담부터 정산에 반영합니다.</p>' : ''}${formHtml}<div class="consultation-list">${listHtml}</div>`;
        const reload = () => openStudentConsultationsModal(studentId, studentName);
        const form = document.getElementById('student-consultation-form');
        if (!form) return;
        const date = document.getElementById('student-consultation-date');
        const duration = document.getElementById('student-consultation-duration');
        const teacher = document.getElementById('student-consultation-teacher');
        const content = document.getElementById('student-consultation-content');
        const save = document.getElementById('save-student-consultation');
        const cancel = document.getElementById('cancel-student-consultation');
        const message = document.getElementById('student-consultation-message');
        let editingId = null;
        const teacherOptions = selected => {
            const options = [...teachers];
            if (selected && !options.some(t => t.username === selected)) options.push({username: selected});
            teacher.innerHTML = '<option value="">상담 선생님 선택</option>' + options.map(t => `<option value="${escapeHtml(t.username)}">${escapeHtml(userName(t.username))} (${escapeHtml(t.username)})</option>`).join('');
            teacher.value = selected || '';
            teacher.disabled = !isStaff();
        };
        const reset = () => {
            editingId = null;
            form.reset();
            const today = new Date();
            date.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
            teacherOptions(teachers.some(t => t.username === currentUser.username) ? currentUser.username : '');
            document.getElementById('consultation-form-heading').textContent = '새 상담 기록';
            save.textContent = '상담 기록 추가';
            cancel.classList.add('hidden');
            message.classList.add('hidden');
        };
        reset();
        cancel.addEventListener('click', reset);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (save.disabled || !content.value.trim()) return;
            save.disabled = cancel.disabled = true;
            const payload = { Content: content.value.trim(), ConsultationDate: date.value, DurationMinutes: Number(duration.value), TeacherUsername: teacher.value };
            try {
                await apiFetch(editingId ? `/api/user/consultations/${editingId}` : `/api/user/students/${studentId}/consultations`, {method: editingId ? 'PUT' : 'POST', body: JSON.stringify(payload)});
                await reload();
                if (document.getElementById('view-teacher-payroll').classList.contains('active')) await loadTeacherPayroll();
            } catch (err) { message.className = 'alert alert-danger'; message.textContent = err.message; }
            finally { save.disabled = cancel.disabled = false; }
        });
        modalStudentConsultationsBody.querySelectorAll('.btn-edit-consultation').forEach(button => button.addEventListener('click', () => {
            const id = Number(button.closest('.consultation-item').dataset.consultationId);
            const item = consultations.find(item => Number(item.row_id || item.Id) === id);
            if (!item || item.IsPayrollClosed) return;
            editingId = id;
            date.value = item.ConsultationDate || '';
            duration.value = item.DurationMinutes || '';
            teacherOptions(item.TeacherUsername);
            content.value = item.Content || '';
            document.getElementById('consultation-form-heading').textContent = `상담 기록 #${id} 수정`;
            save.textContent = '상담 수정 저장';
            cancel.classList.remove('hidden');
            message.classList.add('hidden');
            date.focus();
        }));
        modalStudentConsultationsBody.querySelectorAll('.btn-delete-consultation').forEach(button => button.addEventListener('click', async () => {
            const feedback = createActionFeedback(button);
            if (!(await feedback.confirm('상담 기록을 삭제하면 미마감 정산에서도 빠집니다. 삭제하시겠습니까?'))) return;
            button.disabled = true;
            try { await apiFetch(`/api/user/consultations/${button.closest('.consultation-item').dataset.consultationId}`, {method: 'DELETE'}); await reload(); }
            catch (err) { feedback.show(err.message, 'danger'); button.disabled = false; }
        }));
    }

    async function loadConsultationRates() {
        const body = document.getElementById('consultation-rates-body');
        body.innerHTML = '<tr><td colspan="2">상담 단가를 불러오는 중입니다.</td></tr>';
        try {
            const data = await apiFetch('/api/user/consultation-pay-rates');
            body.innerHTML = data.rates.length ? data.rates.map(rate => `<tr><td>${escapeHtml(rate.EffectiveFrom)}</td><td>${Number(rate.UnitAmount).toLocaleString()}원 / 건</td></tr>`).join('') : '<tr><td colspan="2">설정된 상담 단가가 없습니다.</td></tr>';
        } catch (err) { body.innerHTML = `<tr><td colspan="2">${escapeHtml(err.message)}</td></tr>`; }
    }
    document.getElementById('consultation-rate-form')?.addEventListener('submit', async event => {
        event.preventDefault();
        const button = event.target.querySelector('[type="submit"]');
        if (button.disabled) return;
        const message = document.getElementById('consultation-rate-message');
        button.disabled = true;
        try {
            const data = await apiFetch('/api/user/consultation-pay-rates', {method: 'POST', body: JSON.stringify({ EffectiveFrom: document.getElementById('consultation-rate-date').value, UnitAmount: Number(document.getElementById('consultation-rate-amount').value) })});
            message.className = 'alert alert-success'; message.textContent = data.message || '상담 단가를 저장했습니다.';
            await loadConsultationRates();
        } catch (err) { message.className = 'alert alert-danger'; message.textContent = err.message; }
        finally { button.disabled = false; }
    });

    const payrollConsultationRows = new Map();
    function renderPayrollConsultations(included, excluded) {
        payrollConsultationRows.clear();
        const rows = [...included, ...excluded];
        rows.forEach(row => payrollConsultationRows.set(Number(row.ConsultationId), row));
        document.getElementById('payroll-consultation-count').textContent = `포함 ${included.length}건 · 제외 ${excluded.length}건`;
        document.getElementById('payroll-consultation-total').textContent = `${included.reduce((sum, row) => sum + Number(row.Amount || 0), 0).toLocaleString()}원`;
        document.getElementById('payroll-consultation-body').innerHTML = rows.length ? rows.map(row => `<tr><td>${escapeHtml(userName(row.TeacherUsername))}</td><td>${escapeHtml(row.ConsultationDate)}</td><td>${escapeHtml(row.StudentName || '학생 정보 없음')}</td><td>${Number(row.DurationMinutes)}분</td><td>${row.IsRateConfigured ? `${Number(row.UnitAmount).toLocaleString()}원` : '<span class="badge badge-warning">단가 미설정</span>'}</td><td>${row.IsExcluded ? '<span class="badge badge-warning">정산 제외</span>' : '정산 포함'}${row.IsPayrollClosed ? ' · 마감' : ''}</td><td><button type="button" class="btn btn-xs btn-outline payroll-consultation-open" data-id="${Number(row.ConsultationId)}">상담 상세</button></td></tr>`).join('') : '<tr><td colspan="7" class="text-center">해당 월의 정산 가능한 상담 기록이 없습니다.</td></tr>';
    }
    function openPayrollConsultationDetail(row) {
        const dialog = document.getElementById('payroll-consultation-dialog');
        const content = document.getElementById('payroll-consultation-detail');
        content.innerHTML = `<div class="consultation-detail-meta"><strong>${escapeHtml(row.StudentName || '학생 정보 없음')}</strong><span>${escapeHtml(row.ConsultationDate)} · ${Number(row.DurationMinutes)}분</span><span>상담 선생님: ${escapeHtml(userName(row.TeacherUsername))}</span><span>건당 단가: ${row.IsRateConfigured ? `${Number(row.UnitAmount).toLocaleString()}원` : '미설정'}</span><span>정산 상태: ${row.IsExcluded ? '제외' : '포함'}${row.IsPayrollClosed ? ' · 마감 완료' : ''}</span></div><h4>상담 내용</h4><div class="consultation-content">${escapeHtml(row.Content || '')}</div>${row.IsExcluded ? `<p>제외 사유: ${escapeHtml(row.ExclusionReason || '정산에서만 제외')}</p>` : ''}${row.IsPayrollClosed ? '<p class="text-muted">마감 당시 상담 내역과 금액입니다. 마감된 정산은 변경할 수 없습니다.</p>' : isStaff() ? `<form id="payroll-consultation-exclusion-form"><div class="form-group">${row.IsExcluded ? '<input id="consultation-exclusion-reason" type="hidden" value="">' : '<label for="consultation-exclusion-reason">제외 사유 (선택)</label><input id="consultation-exclusion-reason" class="form-control" maxlength="1000">'}</div><p class="text-muted">상담 기록은 삭제하지 않고 이번 상담의 정산 포함 여부만 변경합니다.</p><button type="submit" class="btn ${row.IsExcluded ? 'btn-primary' : 'btn-danger'}">${row.IsExcluded ? '정산에 다시 포함' : '정산에서 제외'}</button><div id="consultation-exclusion-message" class="hidden" role="status"></div></form>` : ''}`;
        if (!dialog.open) dialog.showModal();
        document.getElementById('payroll-consultation-exclusion-form')?.addEventListener('submit', async event => {
            event.preventDefault();
            const button = event.target.querySelector('[type="submit"]');
            if (button.disabled) return;
            button.disabled = true;
            try {
                await apiFetch(`/api/user/payroll/consultations/${row.ConsultationId}/exclusion`, {method: 'POST', body: JSON.stringify({ Excluded: !row.IsExcluded, Reason: document.getElementById('consultation-exclusion-reason').value.trim(), PayrollMonth: row.ConsultationDate.slice(0, 7), TeacherUsername: row.TeacherUsername })});
                await loadTeacherPayroll();
                const updated = payrollConsultationRows.get(Number(row.ConsultationId));
                if (updated) openPayrollConsultationDetail(updated); else dialog.close();
            } catch (err) {
                const message = document.getElementById('consultation-exclusion-message');
                message.className = 'alert alert-danger'; message.textContent = err.message;
            } finally { button.disabled = false; }
        });
    }
    document.getElementById('payroll-consultation-body')?.addEventListener('click', event => {
        const button = event.target.closest('.payroll-consultation-open');
        if (!button) return;
        const row = payrollConsultationRows.get(Number(button.dataset.id));
        if (row) openPayrollConsultationDetail(row);
    });
    document.getElementById('close-payroll-consultation-dialog')?.addEventListener('click', () => document.getElementById('payroll-consultation-dialog').close());

    function getDifficultyWeight(targetStr) {
        const t = String(targetStr || '').trim();
        if (t === '중등부') return 2.0;
        if (t === '심화반' || t === '독서모임') return 3.0;
        return 1.0;
    }

    // Render Student Yearly Combined Dual-Y Chart (Book Count & Weighted Average Length)
    let chartYearlyCombined = null;

    function renderStudentCharts(studylogs) {
        if (chartYearlyCombined) { chartYearlyCombined.destroy(); chartYearlyCombined = null; }

        const yearlyDataMap = {};

        studylogs.forEach(log => {
            const rawDate = String(log.StudiedDay || log.CreatedDay || '').trim();
            const match = rawDate.match(/\b(20\d\d)\b/);
            if (match) {
                const year = match[1];
                const rawLength = parseFloat(log.BookLength || log.b_BookLength || 0) || 0;
                const target = log.BookTarget || log.b_Target || log.Target || '';
                const weight = getDifficultyWeight(target);
                const weightedLength = rawLength * weight;

                if (!yearlyDataMap[year]) {
                    yearlyDataMap[year] = { rawSum: 0, weightedSum: 0, count: 0 };
                }
                yearlyDataMap[year].rawSum += rawLength;
                yearlyDataMap[year].weightedSum += weightedLength;
                yearlyDataMap[year].count += 1;
            }
        });

        const sortedYears = Object.keys(yearlyDataMap).sort();
        let labels = [];
        let countValues = [];
        let weightedAvgValues = [];
        let rawAvgValues = [];

        const summaryTableBody = document.getElementById('student-summary-table-body');

        if (sortedYears.length === 0) {
            labels = ['기록 없음'];
            countValues = [0];
            weightedAvgValues = [0];
            rawAvgValues = [0];
            if (summaryTableBody) {
                summaryTableBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-dim);">수업 내역이 없습니다.</td></tr>`;
            }
        } else {
            labels = sortedYears.map(y => `${y}년`);
            countValues = sortedYears.map(y => yearlyDataMap[y].count);
            weightedAvgValues = sortedYears.map(y => {
                const d = yearlyDataMap[y];
                return d.count > 0 ? parseFloat((d.weightedSum / d.count).toFixed(1)) : 0;
            });
            rawAvgValues = sortedYears.map(y => {
                const d = yearlyDataMap[y];
                return d.count > 0 ? parseFloat((d.rawSum / d.count).toFixed(1)) : 0;
            });

            if (summaryTableBody) {
                summaryTableBody.innerHTML = sortedYears.map(y => {
                    const cnt = yearlyDataMap[y].count;
                    const rawAvg = cnt > 0 ? (yearlyDataMap[y].rawSum / cnt).toFixed(1) : 0;
                    const weightedAvg = cnt > 0 ? (yearlyDataMap[y].weightedSum / cnt).toFixed(1) : 0;
                    return `
                        <tr>
                            <td><strong>${y}년</strong></td>
                            <td><span class="metric-tag" style="background: rgba(139, 92, 246, 0.12); color: #8b5cf6; border-color: rgba(139, 92, 246, 0.3);">${cnt}권</span></td>
                            <td><span class="metric-tag" style="background: rgba(148, 163, 184, 0.12); color: var(--text-main); border-color: rgba(148, 163, 184, 0.3);">${rawAvg}단계</span></td>
                            <td><span class="metric-tag" style="background: rgba(59, 130, 246, 0.12); color: #3b82f6; border-color: rgba(59, 130, 246, 0.3); font-weight: 600;">${weightedAvg}단계</span></td>
                        </tr>
                    `;
                }).join('');
            }
        }

        const isLight = document.documentElement.getAttribute('data-theme') === 'light';
        const textColor = isLight ? '#334155' : '#94a3b8';
        const gridColor = isLight ? 'rgba(203, 213, 225, 0.5)' : 'rgba(255, 255, 255, 0.08)';

        // Custom inline Data Labels plugin for Dual-Y Chart
        const datalabelsPlugin = {
            id: 'customDataLabels',
            afterDatasetsDraw(chart) {
                const { ctx } = chart;
                chart.data.datasets.forEach((dataset, datasetIndex) => {
                    const meta = chart.getDatasetMeta(datasetIndex);
                    meta.data.forEach((element, index) => {
                        const val = dataset.data[index];
                        if (val !== null && val !== undefined) {
                            const unit = dataset.unit || '';
                            const text = `${val}${unit}`;
                            ctx.save();
                            ctx.font = '600 11px Inter, sans-serif';
                            ctx.fillStyle = isLight ? (dataset.colorLight || '#0f172a') : (dataset.colorDark || '#f8fafc');
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'bottom';
                            const yOffset = dataset.type === 'line' ? 8 : 6;
                            ctx.fillText(text, element.x, element.y - yOffset);
                            ctx.restore();
                        }
                    });
                });
            }
        };

        // Combined Dual-Y Axis Chart (Bar = Count, Line = Average)
        const ctxCombined = document.getElementById('chart-student-yearly-combined');
        if (ctxCombined && typeof Chart !== 'undefined') {
            chartYearlyCombined = new Chart(ctxCombined, {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [
                        {
                            type: 'bar',
                            label: '수업 수량 (좌측 Y축)',
                            data: countValues,
                            yAxisID: 'y',
                            backgroundColor: 'rgba(139, 92, 246, 0.75)',
                            borderColor: '#8b5cf6',
                            borderWidth: 1.5,
                            borderRadius: 6,
                            hoverBackgroundColor: '#8b5cf6',
                            order: 2,
                            unit: '권',
                            colorLight: '#7c3aed',
                            colorDark: '#c084fc'
                        },
                        {
                            type: 'line',
                            label: '가중 분량 평균 (우측 Y축)',
                            data: weightedAvgValues,
                            yAxisID: 'y1',
                            borderColor: '#3b82f6',
                            backgroundColor: 'rgba(59, 130, 246, 0.15)',
                            borderWidth: 3,
                            tension: 0.35,
                            fill: false,
                            pointBackgroundColor: '#3b82f6',
                            pointBorderColor: '#ffffff',
                            pointRadius: 6,
                            pointHoverRadius: 8,
                            order: 1,
                            unit: '단계',
                            colorLight: '#2563eb',
                            colorDark: '#60a5fa'
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    layout: { padding: { top: 28, left: 10, right: 10 } },
                    plugins: {
                        legend: {
                            display: true,
                            position: 'top',
                            labels: {
                                color: textColor,
                                font: { family: 'Inter', size: 11, weight: '500' },
                                usePointStyle: true,
                                padding: 15
                            }
                        },
                        tooltip: {
                            callbacks: {
                                label: (ctx) => {
                                    const unit = ctx.dataset.unit || '';
                                    return `  ${ctx.dataset.label}: ${ctx.parsed.y}${unit}`;
                                }
                            }
                        }
                    },
                    scales: {
                        x: {
                            grid: { color: gridColor },
                            ticks: { color: textColor, font: { family: 'Inter', size: 11, weight: '500' } }
                        },
                        y: {
                            type: 'linear',
                            display: true,
                            position: 'left',
                            title: {
                                display: true,
                                text: '수량 (권)',
                                color: isLight ? '#7c3aed' : '#c084fc',
                                font: { family: 'Inter', size: 11, weight: '600' }
                            },
                            beginAtZero: true,
                            grid: { color: gridColor },
                            ticks: { color: textColor, font: { family: 'Inter', size: 11 } }
                        },
                        y1: {
                            type: 'linear',
                            display: true,
                            position: 'right',
                            title: {
                                display: true,
                                text: '가중 분량 평균 (단계)',
                                color: isLight ? '#2563eb' : '#60a5fa',
                                font: { family: 'Inter', size: 11, weight: '600' }
                            },
                            beginAtZero: true,
                            suggestedMax: 10,
                            grid: { drawOnChartArea: false },
                            ticks: { color: textColor, font: { family: 'Inter', size: 11 } }
                        }
                    }
                },
                plugins: [datalabelsPlugin]
            });
        }
    }

    // Admin Student Delete Safety Confirmation Modal Handler
    function openAdminStudentDeleteSafetyModal(s, studentId) {
        const expectedName = (s.Name || '').trim();
        targetStudentDeleteNameDisplay.textContent = `'${expectedName}'`;
        inputConfirmDeleteStudentName.value = '';
        btnSubmitStudentDeleteConfirm.disabled = true;
        modalStudentDeleteConfirm.classList.remove('hidden');

        const checkMatch = () => {
            const val = inputConfirmDeleteStudentName.value.trim();
            if (val === expectedName) {
                btnSubmitStudentDeleteConfirm.disabled = false;
                btnSubmitStudentDeleteConfirm.style.boxShadow = '0 0 15px rgba(239, 68, 68, 0.5)';
            } else {
                btnSubmitStudentDeleteConfirm.disabled = true;
                btnSubmitStudentDeleteConfirm.style.boxShadow = 'none';
            }
        };

        inputConfirmDeleteStudentName.oninput = checkMatch;

        btnSubmitStudentDeleteConfirm.onclick = async () => {
            const feedback = createActionFeedback();
            if (inputConfirmDeleteStudentName.value.trim() !== expectedName) return;

            const pkVal = s.row_id || s.Id;

            try {
                await apiFetch(`/api/user/students/${pkVal}`, {
                    method: 'DELETE'
                });

                modalStudentDeleteConfirm.classList.add('hidden');
                modalStudentDetail.classList.add('hidden');

                feedback.show(`'${expectedName}' 학생이 성공적으로 삭제되었습니다.`, 'success');

                await loadStudentSearchResults();
                await loadRecentStudents();
                if (currentTable === 'Students') await loadTableData();
            } catch (err) {
                feedback.show(`삭제 실패: ${err.message}`, 'error');
            }
        };
    }

    // Render Admin Student Detail Edit Form Mode
    function renderStudentDetailEditForm(s, studentId) {
        modalStudentDetailTitle.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> 학생 정보 수정`;
        modalStudentDetailActions.innerHTML = '';

        let html = `
            <form id="form-modal-edit-student" class="modal-edit-form">


                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-user"></i> 기본 인적사항 수정</h4>
                    <div class="form-grid">
                        <div class="form-group span-2">
                            <label>학생 이름 <span class="required">*</span></label>
                            <input type="text" name="Name" class="form-control" value="${escapeHtml(s.Name || '')}" required>
                        </div>
                        <div class="form-group">
                            <label>성별</label>
                            <select name="Sex" class="form-control">
                                <option value="" ${!s.Sex ? 'selected' : ''}>성별 선택 (미선택)</option>
                                <option value="남" ${formatSex(s.Sex) === '남' ? 'selected' : ''}>남</option>
                                <option value="여" ${formatSex(s.Sex) === '여' ? 'selected' : ''}>여</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label>학년</label>
                            <input type="text" name="Grade" class="form-control" value="${escapeHtml(s.Grade || '')}">
                        </div>
                        <div class="form-group">
                            <label>학교</label>
                            <input type="text" name="School" class="form-control" value="${escapeHtml(s.School || '')}">
                        </div>
                        <div class="form-group">
                            <label>추천인</label>
                            <input type="text" name="Referrer" class="form-control" value="${escapeHtml(s.Referrer || '')}">
                        </div>
                    </div>
                </div>

                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-note-sticky"></i> 학습 특성 및 메모</h4>
                    <div class="form-group">
                        <textarea name="Description" class="form-control" rows="4">${escapeHtml(s.Description || '')}</textarea>
                    </div>
                </div>

                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-graduation-cap"></i> 수업 상태</h4>
                    <label class="checkbox-pill">
                        <input type="checkbox" name="IsClassEnded" value="1" ${s.IsClassEnded ? 'checked' : ''}>
                        <span>수업 종료</span>
                    </label>
                    <label class="checkbox-pill">
                        <input type="checkbox" name="IsPaused" value="1" ${s.IsPaused ? 'checked' : ''}>
                        <span>휴강</span>
                    </label>
                    <p class="text-muted" style="font-size: 0.8rem; margin-top: 0.5rem;">
                        휴강 중인 학생은 학습 이력 일괄 등록에서 기본으로 빠지고, 학생 목록·시간표에서 회색 배지로 표시됩니다.
                    </p>
                </div>

                <div class="modal-actions">
                    <button type="button" id="btn-cancel-modal-edit-student" class="btn btn-outline">취소</button>
                    <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 수정 내용 저장</button>
                </div>
                <div id="modal-edit-student-alert" data-action-message role="status" aria-live="polite" aria-atomic="true" class="alert hidden"></div>
            </form>
        `;

        modalStudentDetailBody.innerHTML = html;

        // 휴강과 수업 종료는 동시에 선택하지 않는다.
        const endedCheckbox = modalStudentDetailBody.querySelector('input[name="IsClassEnded"]');
        const pausedCheckbox = modalStudentDetailBody.querySelector('input[name="IsPaused"]');
        endedCheckbox?.addEventListener('change', () => {
            if (endedCheckbox.checked && pausedCheckbox) pausedCheckbox.checked = false;
        });
        pausedCheckbox?.addEventListener('change', () => {
            if (pausedCheckbox.checked && endedCheckbox) endedCheckbox.checked = false;
        });

        document.getElementById('btn-cancel-modal-edit-student').addEventListener('click', () => {
            openStudentDetailModal(studentId);
        });

        document.getElementById('form-modal-edit-student').addEventListener('submit', (e) => {
            handleAdminSaveDetailStudent(e, s, studentId);
        });
    }

    // Handle Admin Save Student from Detail Edit Mode
    async function handleAdminSaveDetailStudent(e, origStudent, studentId) {
        e.preventDefault();
        const modalEditAlert = document.getElementById('modal-edit-student-alert');
        modalEditAlert.classList.add('hidden');

        const form = e.target;
        const formData = new FormData(form);

        const data = {
            Name: (formData.get('Name') || '').trim(),
            Sex: (formData.get('Sex') || '').trim(),
            Grade: (formData.get('Grade') || '').trim(),
            School: (formData.get('School') || '').trim(),
            Referrer: (formData.get('Referrer') || '').trim(),
            Description: (formData.get('Description') || '').trim(),
            IsClassEnded: formData.get('IsClassEnded') ? 1 : 0,
            IsPaused: formData.get('IsPaused') ? 1 : 0
        };

        if (!data.Name) {
            modalEditAlert.className = 'alert alert-danger';
            modalEditAlert.textContent = '학생 이름은 필수 입력 항목입니다.';
            modalEditAlert.classList.remove('hidden');
            return;
        }

        try {
            await apiFetch(`/api/user/students/${studentId}`, {
                method: 'PUT',
                body: JSON.stringify({ data: data })
            });

            await openStudentDetailModal(studentId);
            await loadStudentSearchResults();
            await loadRecentStudents();
            if (currentTable === 'Students') await loadTableData();
            createActionFeedback().show('학생 정보를 저장했습니다.', 'success');
        } catch (err) {
            modalEditAlert.className = 'alert alert-danger';
            modalEditAlert.textContent = err.message;
            modalEditAlert.classList.remove('hidden');
        }
    }

    // Admin Book Delete Safety Confirmation Modal Handler
    function openAdminBookDeleteSafetyModal(b, bookId) {
        const expectedTitle = (b.Title || '').trim();
        targetDeleteTitleDisplay.textContent = `'${expectedTitle}'`;
        inputConfirmDeleteTitle.value = '';
        btnSubmitDeleteConfirm.disabled = true;
        modalDeleteConfirm.classList.remove('hidden');

        const checkMatch = () => {
            const val = inputConfirmDeleteTitle.value.trim();
            if (val === expectedTitle) {
                btnSubmitDeleteConfirm.disabled = false;
                btnSubmitDeleteConfirm.style.boxShadow = '0 0 15px rgba(239, 68, 68, 0.5)';
            } else {
                btnSubmitDeleteConfirm.disabled = true;
                btnSubmitDeleteConfirm.style.boxShadow = 'none';
            }
        };

        inputConfirmDeleteTitle.oninput = checkMatch;

        btnSubmitDeleteConfirm.onclick = async () => {
            const feedback = createActionFeedback();
            if (inputConfirmDeleteTitle.value.trim() !== expectedTitle) return;

            const pkVal = b.row_id || b.Id;

            try {
                await apiFetch(`/api/user/books/${pkVal}`, {
                    method: 'DELETE'
                });

                modalDeleteConfirm.classList.add('hidden');
                modalBookDetail.classList.add('hidden');

                feedback.show(`'${expectedTitle}' 도서가 성공적으로 삭제되었습니다.`, 'success');

                await loadBookSearchResults();
                await loadRecentBooks();
                if (currentTable === 'Books') await loadTableData();
            } catch (err) {
                feedback.show(`삭제 실패: ${err.message}`, 'error');
            }
        };
    }

    // Render Admin Book Detail Edit Form Mode
    function renderBookDetailEditForm(b, bookId) {
        modalBookDetailTitle.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> 도서 정보 수정`;
        modalBookDetailActions.innerHTML = '';

        function renderSelectOptions(currentVal) {
            let opts = '<option value="0">0 (미입력)</option>';
            for (let i = 1; i <= 10; i++) {
                const selected = parseInt(currentVal) === i ? 'selected' : '';
                opts += `<option value="${i}" ${selected}>${i} 단계</option>`;
            }
            return opts;
        }

        let html = `
            <form id="form-modal-edit-book" class="modal-edit-form">


                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-circle-info"></i> 기본 정보 수정</h4>
                    <div class="form-grid">
                        <div class="form-group span-2">
                            <label>도서명 <span class="required">*</span></label>
                            <input type="text" name="Title" class="form-control" value="${escapeHtml(b.Title || '')}" required>
                        </div>
                        <div class="form-group">
                            <label>저자</label>
                            <input type="text" name="Author" class="form-control" value="${escapeHtml(b.Author || '')}">
                        </div>
                        <div class="form-group">
                            <label>출판사</label>
                            <input type="text" name="Publisher" class="form-control" value="${escapeHtml(b.Publisher || '')}">
                        </div>
                        <div class="form-group">
                            <label>주제 / 분야</label>
                            <input type="text" name="Subject" class="form-control" value="${escapeHtml(b.Subject || '')}">
                        </div>
                        <div class="form-group span-2">
                            <label>난이도</label>
                            <div class="radio-group-inline">
                                <label class="radio-item"><input type="radio" name="Target" value="" ${(!b.Target || !b.Target.trim()) ? 'checked' : ''}> 선택안함</label>
                                <label class="radio-item"><input type="radio" name="Target" value="초등부" ${b.Target === '초등부' ? 'checked' : ''}> 초등부</label>
                                <label class="radio-item"><input type="radio" name="Target" value="중등부" ${b.Target === '중등부' ? 'checked' : ''}> 중등부</label>
                                <label class="radio-item"><input type="radio" name="Target" value="심화반" ${b.Target === '심화반' ? 'checked' : ''}> 심화반</label>
                                <label class="radio-item"><input type="radio" name="Target" value="독서모임" ${b.Target === '독서모임' ? 'checked' : ''}> 독서모임</label>
                            </div>
                        </div>
                        <div class="form-group">
                            <label>분량 / 페이지 수</label>
                            <select name="BookLength" class="form-control">
                                ${renderSelectOptions(b.BookLength)}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>어휘 수준 / 개수</label>
                            <select name="Voca" class="form-control">
                                ${renderSelectOptions(b.Voca)}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>비유 / 상징 수준</label>
                            <select name="Metaphor" class="form-control">
                                ${renderSelectOptions(b.Metaphor)}
                            </select>
                        </div>
                    </div>
                </div>

                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-file-pen"></i> 학습자료 보유 여부</h4>
                    <div class="checkbox-grid">
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasQuiz" value="1" ${b.HasQuiz ? 'checked' : ''}>
                            <span>퀴즈</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasReadingQuestion" value="1" ${b.HasReadingQuestion ? 'checked' : ''}>
                            <span>독서 문제</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasReadingAnswer" value="1" ${b.HasReadingAnswer ? 'checked' : ''}>
                            <span>독서 답안</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasWritingQuestion" value="1" ${b.HasWritingQuestion ? 'checked' : ''}>
                            <span>글쓰기 문제</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasWritingAnswer" value="1" ${b.HasWritingAnswer ? 'checked' : ''}>
                            <span>글쓰기 답안</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasAdvancedMaterial" value="1" ${b.HasAdvancedMaterial ? 'checked' : ''}>
                            <span>심화 자료</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="HasDebateMaterial" value="1" ${b.HasDebateMaterial ? 'checked' : ''}>
                            <span>토론 자료</span>
                        </label>
                    </div>
                </div>

                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-store"></i> 도서 포맷 및 유통 채널</h4>
                    <div class="checkbox-grid">
                        <label class="checkbox-pill">
                            <input type="checkbox" name="IsPaperbookExist" value="1" ${b.IsPaperbookExist ? 'checked' : ''}>
                            <span>종이책</span>
                        </label>
                        <label class="form-group"><span>PDF</span><select name="IsPdfExist" class="form-control">${pdfStatusOptions(b.IsPdfExist)}</select></label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="IsYes24Exist" value="1" ${b.IsYes24Exist ? 'checked' : ''}>
                            <span>YES24</span>
                        </label>
                        <label class="checkbox-pill">
                            <input type="checkbox" name="IsMillieExist" value="1" ${b.IsMillieExist ? 'checked' : ''}>
                            <span>밀리의 서재</span>
                        </label>
                    </div>
                </div>

                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-note-sticky"></i> 상세 설명 및 메모</h4>
                    <div class="form-group">
                        <textarea name="Desc" class="form-control" rows="3">${escapeHtml(b.Desc || '')}</textarea>
                    </div>
                </div>

                <div class="modal-actions">
                    <button type="button" id="btn-cancel-modal-edit" class="btn btn-outline">취소</button>
                    <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 수정 내용 저장</button>
                </div>
                <div id="modal-edit-alert" data-action-message role="status" aria-live="polite" aria-atomic="true" class="alert hidden"></div>
            </form>
        `;

        modalBookDetailBody.innerHTML = html;

        document.getElementById('btn-cancel-modal-edit').addEventListener('click', () => {
            openBookDetailModal(bookId);
        });

        document.getElementById('form-modal-edit-book').addEventListener('submit', (e) => {
            handleAdminSaveDetailBook(e, b, bookId);
        });
    }

    // Handle Admin Save Book from Detail Edit Mode
    async function handleAdminSaveDetailBook(e, origBook, bookId) {
        e.preventDefault();
        const modalEditAlert = document.getElementById('modal-edit-alert');
        modalEditAlert.classList.add('hidden');

        const form = e.target;
        const formData = new FormData(form);

        const data = {
            Title: (formData.get('Title') || '').trim(),
            Author: (formData.get('Author') || '').trim(),
            Publisher: (formData.get('Publisher') || '').trim(),
            Subject: (formData.get('Subject') || '').trim(),
            Target: (formData.get('Target') || '').trim(),
            BookLength: parseInt(formData.get('BookLength')) || 0,
            Voca: parseInt(formData.get('Voca')) || 0,
            Metaphor: parseInt(formData.get('Metaphor')) || 0,
            HasQuiz: formData.get('HasQuiz') ? 1 : 0,
            HasReadingQuestion: formData.get('HasReadingQuestion') ? 1 : 0,
            HasReadingAnswer: formData.get('HasReadingAnswer') ? 1 : 0,
            HasWritingQuestion: formData.get('HasWritingQuestion') ? 1 : 0,
            HasWritingAnswer: formData.get('HasWritingAnswer') ? 1 : 0,
            HasAdvancedMaterial: formData.get('HasAdvancedMaterial') ? 1 : 0,
            HasDebateMaterial: formData.get('HasDebateMaterial') ? 1 : 0,
            IsPaperbookExist: formData.get('IsPaperbookExist') ? 1 : 0,
            IsPdfExist: Number(formData.get('IsPdfExist') || 0),
            IsYes24Exist: formData.get('IsYes24Exist') ? 1 : 0,
            IsMillieExist: formData.get('IsMillieExist') ? 1 : 0,
            Desc: (formData.get('Desc') || '').trim()
        };

        if (!data.Title) {
            modalEditAlert.className = 'alert alert-danger';
            modalEditAlert.textContent = '도서명은 필수 입력 항목입니다.';
            modalEditAlert.classList.remove('hidden');
            return;
        }

        try {
            await apiFetch(`/api/user/books/${bookId}`, {
                method: 'PUT',
                body: JSON.stringify({ data: data })
            });

            await openBookDetailModal(bookId);
            await loadBookSearchResults();
            await loadRecentBooks();
            if (currentTable === 'Books') await loadTableData();
            createActionFeedback().show('도서 정보를 저장했습니다.', 'success');
        } catch (err) {
            modalEditAlert.className = 'alert alert-danger';
            modalEditAlert.textContent = err.message;
            modalEditAlert.classList.remove('hidden');
        }
    }

    // Load Tables List (Admin Only) - Populates Table Selector Dropdown
    async function loadTables() {
        if (!isAdmin()) {
            selectActiveTable.innerHTML = '<option value="">권한 없음</option>';
            return;
        }

        try {
            selectActiveTable.innerHTML = '<option value="">테이블 로딩 중...</option>';
            const data = await apiFetch('/api/tables');
            const tables = data.tables;

            if (tables.length === 0) {
                selectActiveTable.innerHTML = '<option value="">테이블 없음</option>';
                return;
            }

            let optsHtml = '';
            tables.forEach(t => {
                optsHtml += `<option value="${t.name}" ${currentTable === t.name ? 'selected' : ''}>${t.name} (${t.row_count}건)</option>`;
            });
            selectActiveTable.innerHTML = optsHtml;

            if (!currentTable && tables.length > 0) {
                selectTable(tables[0].name);
            }
        } catch (err) {
            selectActiveTable.innerHTML = `<option value="">오류 발생</option>`;
        }
    }

    // Select Table
    async function selectTable(tableName) {
        currentTable = tableName;
        currentPage = 1;
        searchQuery = '';
        inputSearch.value = '';
        btnClearSearch.classList.add('hidden');
        selectedPkValues.clear();
        updateBatchDeleteUI();

        selectActiveTable.value = tableName;
        activeTableTitle.innerHTML = `<i class="fa-solid fa-table"></i> ${tableName}`;

        if (isAdmin()) {
            await loadTableSchema();
            await loadTableData();
        }
    }

    // Load Table Schema
    async function loadTableSchema() {
        try {
            const data = await apiFetch(`/api/tables/${currentTable}/schema`);
            tableSchema = data.columns;
            renderSchemaInspector();
        } catch (err) {
            console.error(err);
        }
    }

    // Render Schema Inspector Tab
    function renderSchemaInspector() {
        if (!tableSchema || tableSchema.length === 0) {
            schemaDetails.innerHTML = '<p class="text-muted">스키마 정보가 없습니다.</p>';
            return;
        }

        let html = `
            <table class="schema-table">
                <thead>
                    <tr>
                        <th>CID</th>
                        <th>컬럼명</th>
                        <th>SQLite 데이터 타입</th>
                        <th>Null 허용</th>
                        <th>기본값</th>
                        <th>Primary Key</th>
                    </tr>
                </thead>
                <tbody>
        `;

        tableSchema.forEach(c => {
            html += `
                <tr>
                    <td>${c.cid}</td>
                    <td><strong>${c.name}</strong></td>
                    <td><span class="type-pill">${c.type}</span></td>
                    <td>${c.notnull ? '<span class="badge badge-danger">NOT NULL</span>' : 'NULL'}</td>
                    <td>${c.dflt_value || '-'}</td>
                    <td>${c.pk ? '<i class="fa-solid fa-key" style="color: var(--warning);"></i> PK' : '-'}</td>
                </tr>
            `;
        });

        html += '</tbody></table>';
        schemaDetails.innerHTML = html;
    }

    // Load Table Data
    async function loadTableData() {
        const feedback = createActionFeedback();
        try {
            tableBody.innerHTML = '<tr><td colspan="100" class="empty-state"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>데이터 로딩 중...</p></td></tr>';

            let url = `/api/tables/${currentTable}/data?page=${currentPage}&limit=${limit}&q=${encodeURIComponent(searchQuery)}`;
            if (studioSortBy) url += `&sort_by=${encodeURIComponent(studioSortBy)}&sort_direction=${studioSortDirection}`;
            const data = await apiFetch(url);

            totalPages = data.total_pages;
            activeTableStats.textContent = `총 ${data.total_count} 건`;

            renderTableData(data.rows);
            updatePaginationUI(data.total_count);
        } catch (err) {
            feedback.show(err.message, 'error');
            tableBody.innerHTML = `<tr><td colspan="100" class="empty-state"><p class="alert alert-danger">${err.message}</p></div></td></tr>`;
        }
    }

    // Render Table Headers and Body Rows
    function renderTableData(rows) {
        if (!tableSchema || tableSchema.length === 0) return;

        const pkColObj = tableSchema.find(c => c.pk === 1) || tableSchema[0];
        const pkCol = pkColObj.name;

        // Render Headers
        let headHtml = '';
        if (isAdmin()) {
            headHtml += `<th style="width: 40px; text-align: center;"><input type="checkbox" id="chk-select-all"></th>`;
        }

        tableSchema.forEach(col => {
            headHtml += `<th>${col.name} ${col.pk ? '<i class="fa-solid fa-key" style="color: var(--warning); font-size: 0.7rem;"></i>' : ''}</th>`;
        });
        if (isAdmin()) {
            headHtml += '<th style="text-align: right;">작업</th>';
        }
        tableHeadTr.innerHTML = headHtml;

        // Header select-all event
        const chkSelectAll = document.getElementById('chk-select-all');
        if (chkSelectAll) {
            chkSelectAll.addEventListener('change', (e) => {
                const isChecked = e.target.checked;
                rows.forEach(r => {
                    const val = r[pkCol];
                    if (isChecked) selectedPkValues.add(val);
                    else selectedPkValues.delete(val);
                });
                document.querySelectorAll('.chk-row').forEach(c => c.checked = isChecked);
                document.querySelectorAll('#table-body tr').forEach(tr => tr.classList.toggle('row-selected', isChecked));
                updateBatchDeleteUI();
            });
        }

        // Render Body
        if (rows.length === 0) {
            tableBody.innerHTML = '<tr><td colspan="100" class="empty-state"><i class="fa-solid fa-folder-open fa-2x"></i><p>표시할 레코드가 없습니다.</p></td></tr>';
            return;
        }

        let bodyHtml = '';
        rows.forEach((row, idx) => {
            const pkVal = row[pkCol];
            const isRowSelected = selectedPkValues.has(pkVal);

            bodyHtml += `<tr data-list-key="${escapeHtml(String(currentTable))}:${escapeHtml(String(pkVal))}" class="${isRowSelected ? 'row-selected' : ''}">`;

            if (isAdmin()) {
                bodyHtml += `<td style="text-align: center;"><input type="checkbox" class="chk-row" data-pk="${escapeHtml(String(pkVal))}" ${isRowSelected ? 'checked' : ''}></td>`;
            }

            tableSchema.forEach(col => {
                const val = row[col.name];
                const displayVal = (val === null || val === undefined) ? '<span style="color: var(--text-dim);">NULL</span>' : escapeHtml(String(val));
                bodyHtml += `<td>${displayVal}</td>`;
            });

            if (isAdmin()) {
                bodyHtml += `
                    <td style="text-align: right;" class="table-actions">
                        <button class="btn btn-sm btn-outline btn-edit-row" data-idx="${idx}"><i class="fa-solid fa-pen"></i> 수정</button>
                        <button class="btn btn-sm btn-danger btn-delete-row" data-idx="${idx}"><i class="fa-solid fa-trash"></i> 삭제</button>
                    </td>
                `;
            }
            bodyHtml += '</tr>';
        });

        tableBody.innerHTML = bodyHtml;

        if (isAdmin()) {
            document.querySelectorAll('.chk-row').forEach(chk => {
                chk.addEventListener('change', (e) => {
                    const pkVal = e.target.getAttribute('data-pk');
                    const tr = e.target.closest('tr');
                    if (e.target.checked) {
                        selectedPkValues.add(pkVal);
                        tr.classList.add('row-selected');
                    } else {
                        selectedPkValues.delete(pkVal);
                        tr.classList.remove('row-selected');
                    }
                    updateBatchDeleteUI();
                });
            });

            document.querySelectorAll('.btn-edit-row').forEach(btn => {
                btn.addEventListener('click', () => {
                    const idx = btn.getAttribute('data-idx');
                    openEditModal(rows[idx]);
                });
            });

            document.querySelectorAll('.btn-delete-row').forEach(btn => {
                btn.addEventListener('click', () => {
                    const idx = btn.getAttribute('data-idx');
                    handleDeleteRow(rows[idx]);
                });
            });
        }
    }

    function updateBatchDeleteUI() {
        const count = selectedPkValues.size;
        selectedCountSpan.textContent = count;
        if (count > 0 && isAdmin()) {
            btnBatchDelete.classList.remove('hidden');
        } else {
            btnBatchDelete.classList.add('hidden');
        }
    }

    function updatePaginationUI(totalCount) {
        paginationInfo.textContent = `${currentPage} / ${totalPages} 페이지 (총 ${totalCount}건)`;
        currentPageNum.textContent = currentPage;
        btnPrevPage.disabled = (currentPage <= 1);
        btnNextPage.disabled = (currentPage >= totalPages);
    }

    // CSV Export for Table
    function handleExportTableCsv() {
        if (!currentTable) return;
        const url = `/api/tables/${currentTable}/export-csv?q=${encodeURIComponent(searchQuery)}`;

        const a = document.createElement('a');
        a.href = url;
        a.download = `${currentTable}_export.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    // Batch Delete Selected Rows
    async function handleBatchDelete() {
        const feedback = createActionFeedback();
        if (selectedPkValues.size === 0) return;

        const count = selectedPkValues.size;
        if (!(await feedback.confirm(`선택한 ${count}개의 레코드를 삭제하시겠습니까?`))) return;

        const pkColObj = tableSchema.find(c => c.pk === 1) || tableSchema[0];
        const pkCol = pkColObj.name;
        const pkVals = Array.from(selectedPkValues);

        try {
            await apiFetch(`/api/tables/${currentTable}/rows/batch-delete`, {
                method: 'POST',
                body: JSON.stringify({ pk_col: pkCol, pk_vals: pkVals })
            });

            selectedPkValues.clear();
            updateBatchDeleteUI();
            await loadTables();
            await loadTableData();
        } catch (err) {
            feedback.show(`다중 삭제 실패: ${err.message}`, 'error');
        }
    }

    // SQL Console Handlers
    async function handleRunSql() {
        const feedback = createActionFeedback();
        const query = sqlQueryInput.value.trim();
        if (!query) {
            feedback.show('실행할 SQL 쿼리를 입력해 주세요.', 'warning');
            return;
        }

        sqlResultAlert.classList.add('hidden');
        sqlBody.innerHTML = '<tr><td colspan="100" class="empty-state"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>쿼리 실행 중...</p></td></tr>';

        try {
            const data = await apiFetch('/api/admin/sql/execute', {
                method: 'POST',
                body: JSON.stringify({ query })
            });

            if (data.is_select) {
                sqlResultStats.textContent = `${data.total_count} 건`;
                renderSqlResultGrid(data.columns, data.rows);
                sqlResultAlert.className = 'alert alert-info';
                sqlResultAlert.textContent = `SELECT 쿼리가 실행되었습니다. (총 ${data.total_count}개 행)`;
            } else {
                sqlResultStats.textContent = `${data.affected_rows} 건`;
                sqlHeadTr.innerHTML = '<th>실행 결과</th>';
                sqlBody.innerHTML = `<tr><td>${data.message}</td></tr>`;
                sqlResultAlert.className = 'alert alert-info';
                sqlResultAlert.textContent = data.message;
                await loadTables();
            }
            sqlResultAlert.classList.remove('hidden');
        } catch (err) {
            sqlResultAlert.className = 'alert alert-danger';
            sqlResultAlert.textContent = err.message;
            sqlResultAlert.classList.remove('hidden');
            sqlHeadTr.innerHTML = '<th>오류</th>';
            sqlBody.innerHTML = `<tr><td class="empty-state alert-danger">${err.message}</td></tr>`;
        }
    }

    function renderSqlResultGrid(columns, rows) {
        let headHtml = '';
        columns.forEach(col => {
            headHtml += `<th>${escapeHtml(col)}</th>`;
        });
        sqlHeadTr.innerHTML = headHtml;

        if (rows.length === 0) {
            sqlBody.innerHTML = '<tr><td colspan="100" class="empty-state"><p>조회 결과가 없습니다.</p></td></tr>';
            return;
        }

        let bodyHtml = '';
        rows.forEach(r => {
            bodyHtml += '<tr>';
            columns.forEach(col => {
                const val = r[col];
                const displayVal = (val === null || val === undefined) ? '<span style="color: var(--text-dim);">NULL</span>' : escapeHtml(String(val));
                bodyHtml += `<td>${displayVal}</td>`;
            });
            bodyHtml += '</tr>';
        });
        sqlBody.innerHTML = bodyHtml;
    }

    async function handleExportSqlCsv() {
        const feedback = createActionFeedback();
        const query = sqlQueryInput.value.trim();
        if (!query) {
            feedback.show('내보낼 SQL 쿼리를 입력해 주세요.', 'warning');
            return;
        }

        try {
            const response = await fetch('/api/admin/sql/export-csv', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ query })
            });

            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.detail || 'CSV 내보내기 실패');
            }

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'sql_query_result.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
        } catch (err) {
            feedback.show(`SQL CSV 다운로드 오류: ${err.message}`, 'error');
        }
    }

    // Modal Dynamic Inputs Generation (Admin)
    function openAddModal() {
        currentEditRowData = null;
        modalCrudTitle.innerHTML = `<i class="fa-solid fa-plus-circle"></i> ${currentTable} 레코드 추가`;
        crudErrorMsg.classList.add('hidden');
        renderFormInputs({});
        modalCrud.classList.remove('hidden');
    }

    function openEditModal(rowData) {
        currentEditRowData = rowData;
        modalCrudTitle.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> ${currentTable} 레코드 수정`;
        crudErrorMsg.classList.add('hidden');
        renderFormInputs(rowData);
        modalCrud.classList.remove('hidden');
    }

    function renderFormInputs(rowData) {
        dynamicFormFields.innerHTML = '';
        tableSchema.forEach(col => {
            const fieldGroup = document.createElement('div');
            fieldGroup.className = 'form-group';

            const isPk = col.pk === 1;
            const value = rowData[col.name] !== undefined && rowData[col.name] !== null ? rowData[col.name] : '';

            fieldGroup.innerHTML = `
                <label for="input-col-${col.name}">
                    ${col.name} ${col.notnull ? '<span style="color: var(--danger);">*</span>' : ''} 
                    <small style="color: var(--text-dim);">(${col.type})</small>
                </label>
                <input type="text" id="input-col-${col.name}" class="form-control" name="${col.name}" value="${escapeHtml(String(value))}" ${isPk && currentEditRowData ? 'readonly style="opacity: 0.6;"' : ''}>
            `;
            dynamicFormFields.appendChild(fieldGroup);
        });
    }

    async function handleSaveCrud(e) {
        e.preventDefault();
        crudErrorMsg.classList.add('hidden');

        const formData = new FormData(formCrud);
        const data = {};
        for (let [key, val] of formData.entries()) {
            data[key] = val.trim() === '' ? null : val.trim();
        }

        const pkColObj = tableSchema.find(c => c.pk === 1) || tableSchema[0];
        const pkCol = pkColObj.name;
        const pkVal = currentEditRowData ? currentEditRowData[pkCol] : null;

        try {
            if (currentEditRowData) {
                await apiFetch(`/api/tables/${currentTable}/row`, {
                    method: 'PUT',
                    body: JSON.stringify({ pk_col: pkCol, pk_val: pkVal, data })
                });
            } else {
                await apiFetch(`/api/tables/${currentTable}/row`, {
                    method: 'POST',
                    body: JSON.stringify({ data })
                });
            }

            modalCrud.classList.add('hidden');
            await loadTables();
            await loadTableData();
            createActionFeedback().show('변경 내용을 저장했습니다.', 'success');
        } catch (err) {
            crudErrorMsg.textContent = err.message;
            crudErrorMsg.classList.remove('hidden');
        }
    }

    async function handleDeleteRow(rowData) {
        const feedback = createActionFeedback();
        const pkColObj = tableSchema.find(c => c.pk === 1) || tableSchema[0];
        const pkCol = pkColObj.name;
        const pkVal = rowData[pkCol];

        if (!(await feedback.confirm(`정말로 레코드 (${pkCol} = ${pkVal})를 삭제하시겠습니까?`))) return;

        try {
            await apiFetch(`/api/tables/${currentTable}/row`, {
                method: 'DELETE',
                body: JSON.stringify({ pk_col: pkCol, pk_val: pkVal })
            });

            await loadTables();
            await loadTableData();
        } catch (err) {
            feedback.show(`삭제 실패: ${err.message}`, 'error');
        }
    }

    function formatBirthday(b) {
        if (!b || b.trim() === '' || b.trim() === '1970-01-01' || b.trim() === '1970.01.01') {
            return '미입력';
        }
        return escapeHtml(b.trim());
    }

    function formatReferrer(r) {
        if (!r || r.trim() === '') return '';
        return escapeHtml(r.trim());
    }

    function formatGrade(g) {
        if (!g || g.trim() === '') return '미입력';
        return escapeHtml(g.trim());
    }

    function formatSex(s) {
        if (!s || s.trim() === '') return '미지정';
        const val = s.trim().toUpperCase();
        if (val === 'M' || val === 'MALE' || val === '남' || val === '남성') return '남';
        if (val === 'F' || val === 'FEMALE' || val === '여' || val === '여성') return '여';
        return escapeHtml(s.trim());
    }

    // --- User Account Management (Admin Only) ---

    async function saveTeacherVisibility(input, user) {
        if (input.disabled || user.role === 'admin') return;
        const previous = Boolean(user.hidden_from_teacher_options);
        const hidden = input.checked;
        const status = input.closest('td').querySelector('.user-teacher-visibility-status');
        input.disabled = true;
        status.textContent = '저장 중…';
        try {
            const result = await apiFetch(`/api/admin/users/${user.id}/teacher-visibility`, {
                method: 'PUT', body: JSON.stringify({ hidden_from_teacher_options: hidden })
            });
            user.hidden_from_teacher_options = hidden ? 1 : 0;
            status.textContent = hidden ? '선택 목록에서 숨김' : '선택 목록에 표시';
            createActionFeedback(input).show(result.message || '선생님 선택 목록 설정을 저장했습니다.', 'success');
        } catch (err) {
            input.checked = previous;
            status.textContent = `저장 실패 · ${previous ? '숨김 유지' : '표시 유지'}`;
            createActionFeedback(input).show(err.message, 'error');
        } finally {
            input.disabled = false;
        }
    }

    async function saveTeacherPayrollExclusion(input, user) {
        if (input.disabled || user.role === 'admin') return;
        const previous = Boolean(user.excluded_from_payroll);
        const excluded = input.checked;
        const status = input.closest('td').querySelector('.user-payroll-exclusion-status');
        input.disabled = true;
        status.textContent = '저장 중…';
        try {
            const result = await apiFetch(`/api/admin/users/${user.id}/payroll-exclusion`, {
                method: 'PUT', body: JSON.stringify({ excluded_from_payroll: excluded })
            });
            user.excluded_from_payroll = excluded ? 1 : 0;
            status.textContent = excluded ? '모든 수업 정산 제외' : '수업 정산 포함';
            createActionFeedback(input).show(result.message, 'success');
        } catch (err) {
            input.checked = previous;
            status.textContent = `저장 실패 · ${previous ? '정산 제외 유지' : '정산 포함 유지'}`;
            createActionFeedback(input).show(err.message, 'error');
        } finally {
            input.disabled = false;
        }
    }

    async function loadUserAccounts() {
        const feedback = createActionFeedback();
        try {
            userManageBody.innerHTML = '<tr><td colspan="7" class="empty-state"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>계정 목록 로딩 중...</p></td></tr>';
            const data = await apiFetch('/api/admin/users');
            await loadUserDisplayNames();
            renderUserAccounts(data.users);
        } catch (err) {
            feedback.show(err.message, 'error');
            userManageBody.innerHTML = `<tr><td colspan="7" class="empty-state"><p class="alert alert-danger">${err.message}</p></td></tr>`;
        }
    }

    function renderUserAccounts(users) {
        userManageStats.textContent = `총 ${users.length} 명의 계정`;

        if (users.length === 0) {
            userManageBody.innerHTML = '<tr><td colspan="7" class="empty-state"><i class="fa-solid fa-user-slash fa-2x"></i><p>등록된 계정이 없습니다.</p></td></tr>';
            return;
        }

        let headHtml = '<th>아이디</th><th>이름</th><th>역할</th><th>선택 목록</th><th>수업 정산</th><th>가입일</th><th style="text-align: right;">작업</th>';
        userManageHead.innerHTML = headHtml;

        let bodyHtml = '';
        users.forEach(u => {
            const username = escapeHtml(userName(u.username));
            const roleLabel = ROLE_LABELS[u.role] || u.role;
            const createdAt = escapeHtml(u.created_at || '-');

            let actionsHtml = '';
            if (u.role === 'admin') {
                actionsHtml = '<span style="color: var(--text-dim); font-size: 0.8rem;">관리자</span>';
            } else {
                actionsHtml = `
                    <button class="btn btn-sm btn-outline btn-user-reset-pw" data-user-id="${u.id}" data-username="${username}">
                        <i class="fa-solid fa-lock"></i> 비밀번호 초기화
                    </button>
                    <select class="select-user-role" data-user-id="${u.id}" data-username="${username}">
                        <option value="subadmin" ${u.role === 'subadmin' ? 'selected' : ''}>부관리자</option>
                        <option value="manager" ${u.role === 'manager' ? 'selected' : ''}>관리 선생님</option>
                        <option value="teacher" ${u.role === 'teacher' ? 'selected' : ''}>선생님</option>
                    </select>
                    <button class="btn btn-sm btn-danger btn-user-delete" data-user-id="${u.id}" data-username="${username}" style="margin-left: 0.3rem;">
                        <i class="fa-solid fa-trash-can"></i> 삭제
                    </button>
                `;
            }

            bodyHtml += `
                <tr>
                    <td><strong>${escapeHtml(u.username)}</strong></td>
                    <td><input class="form-control input-user-name" aria-label="선생님 이름" maxlength="100" value="${escapeHtml(u.name || '')}" placeholder="이름 미등록"></td>
                    <td><span class="role-pill ${u.role}">${roleLabel}</span></td>
                    <td>${u.role === 'admin' ? '<span class="text-muted">선택 대상 아님</span>' : `<label class="user-teacher-visibility"><input type="checkbox" class="input-teacher-visibility" data-user-id="${u.id}" aria-label="${escapeHtml(u.username)} 선생님 선택 목록에서 숨김" ${u.hidden_from_teacher_options ? 'checked' : ''}> 숨김</label><small class="user-teacher-visibility-status" role="status" aria-live="polite">${u.hidden_from_teacher_options ? '선택 목록에서 숨김' : '선택 목록에 표시'}</small>`}</td>
                    <td>${u.role === 'admin' ? '<span class="text-muted">설정 대상 아님</span>' : `<label class="user-teacher-visibility"><input type="checkbox" class="input-payroll-exclusion" data-user-id="${u.id}" aria-label="${escapeHtml(u.username)} 모든 수업 정산 제외" ${u.excluded_from_payroll ? 'checked' : ''}> 모든 수업 정산 제외</label><small class="user-payroll-exclusion-status" role="status" aria-live="polite">${u.excluded_from_payroll ? '모든 수업 정산 제외' : '수업 정산 포함'}</small>`}</td>
                    <td>${createdAt}</td>
                    <td style="text-align: right;"><button type="button" class="btn btn-sm btn-outline btn-user-name" data-user-id="${u.id}">이름 변경</button> ${actionsHtml}</td>
                </tr>
            `;
        });

        userManageBody.innerHTML = bodyHtml;
        userManageBody.querySelectorAll('.input-payroll-exclusion').forEach(input => {
            const user = users.find(u => String(u.id) === input.dataset.userId);
            input.addEventListener('change', () => saveTeacherPayrollExclusion(input, user));
        });
        userManageBody.querySelectorAll('.input-teacher-visibility').forEach(input => {
            const user = users.find(u => String(u.id) === input.dataset.userId);
            input.addEventListener('change', () => saveTeacherVisibility(input, user));
        });
        userManageBody.querySelectorAll('.btn-user-name').forEach(btn => {
            btn.addEventListener('click', async () => {
                const user = users.find(u => String(u.id) === btn.dataset.userId);
                const name = btn.closest('tr').querySelector('.input-user-name').value.trim();
                const feedback = createActionFeedback();
                try {
                    await apiFetch(`/api/admin/users/${user.id}/name`, {method: 'PUT', body: JSON.stringify({name})});
                    await loadUserDisplayNames();
                    badgeUsername.textContent = userName(currentUser.username);
                    await loadUserAccounts();
                    feedback.show('이름이 변경되었습니다.', 'success');
                } catch (err) { feedback.show(err.message, 'error'); }
            });
        });

        userManageBody.querySelectorAll('.btn-user-reset-pw').forEach(btn => {
            btn.addEventListener('click', () => {
                const userId = parseInt(btn.getAttribute('data-user-id'));
                const username = btn.getAttribute('data-username');
                openUserPasswordResetModal(userId, username);
            });
        });

        userManageBody.querySelectorAll('.select-user-role').forEach(sel => {
            sel.addEventListener('change', () => {
                const userId = parseInt(sel.getAttribute('data-user-id'));
                const username = sel.getAttribute('data-username');
                handleUserRoleChange(userId, username, sel.value);
            });
        });

        userManageBody.querySelectorAll('.btn-user-delete').forEach(btn => {
            btn.addEventListener('click', () => {
                const userId = parseInt(btn.getAttribute('data-user-id'));
                const username = btn.getAttribute('data-username');
                openUserDeleteConfirmModal(userId, username);
            });
        });
    }

    function openUserCreateModal() {
        formUserCreate.reset();
        selectUserCreateRole.value = 'teacher';
        userCreateMsg.classList.add('hidden');
        modalUserCreate.classList.remove('hidden');
        inputUserCreateUsername.focus();
    }

    async function handleUserCreate(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        userCreateMsg.classList.add('hidden');

        const username = inputUserCreateUsername.value.trim();
        const name = document.getElementById('input-user-create-name').value.trim();
        const password = inputUserCreatePassword.value;
        const role = selectUserCreateRole.value;

        if (!username) {
            userCreateMsg.className = 'alert alert-danger';
            userCreateMsg.textContent = '아이디는 필수 입력 항목입니다.';
            userCreateMsg.classList.remove('hidden');
            return;
        }

        if (password.length < 4) {
            userCreateMsg.className = 'alert alert-danger';
            userCreateMsg.textContent = '비밀번호는 4자 이상 입력해 주세요.';
            userCreateMsg.classList.remove('hidden');
            return;
        }

        try {
            const result = await apiFetch('/api/admin/users', {
                method: 'POST',
                body: JSON.stringify({ username, name, password, role })
            });

            feedback.show(result.message, 'success');
            modalUserCreate.classList.add('hidden');
            await loadUserAccounts();
        } catch (err) {
            userCreateMsg.className = 'alert alert-danger';
            userCreateMsg.textContent = err.message;
            userCreateMsg.classList.remove('hidden');
        }
    }

    function openUserPasswordResetModal(userId, username) {
        pendingUserPwId = userId;
        userPwTargetDisplay.textContent = username;
        userPwInput.value = '';
        userPwMsg.classList.add('hidden');
        modalUserPassword.classList.remove('hidden');
        userPwInput.focus();
    }

    async function handleUserPasswordReset(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        userPwMsg.classList.add('hidden');

        const password = userPwInput.value;
        if (password.length < 4) {
            userPwMsg.className = 'alert alert-danger';
            userPwMsg.textContent = '비밀번호는 4자 이상 입력해 주세요.';
            userPwMsg.classList.remove('hidden');
            return;
        }

        try {
            const result = await apiFetch(`/api/admin/users/${pendingUserPwId}/password`, {
                method: 'PUT',
                body: JSON.stringify({ password })
            });

            feedback.show(result.message, 'success');
            modalUserPassword.classList.add('hidden');
            await loadUserAccounts();
        } catch (err) {
            userPwMsg.className = 'alert alert-danger';
            userPwMsg.textContent = err.message;
            userPwMsg.classList.remove('hidden');
        }
    }

    async function handleUserRoleChange(userId, username, newRole) {
        const feedback = createActionFeedback();
        const roleLabel = ROLE_LABELS[newRole] || newRole;
        if (!(await feedback.confirm(`'${username}' 계정의 역할을 ${roleLabel}(으)로 변경하시겠습니까?`))) {
            await loadUserAccounts();
            return;
        }

        try {
            const result = await apiFetch(`/api/admin/users/${userId}/role`, {
                method: 'PUT',
                body: JSON.stringify({ role: newRole })
            });

            feedback.show(result.message, 'success');
            await loadUserAccounts();
        } catch (err) {
            feedback.show(err.message, 'error');
            await loadUserAccounts();
        }
    }

    function openUserDeleteConfirmModal(userId, username) {
        pendingUserDeleteId = userId;
        userDeleteTargetDisplay.textContent = username;
        inputConfirmUserDelete.value = '';
        btnSubmitUserDelete.disabled = true;
        modalUserDelete.classList.remove('hidden');
        inputConfirmUserDelete.focus();

        inputConfirmUserDelete.oninput = () => {
            if (inputConfirmUserDelete.value.trim() === username) {
                btnSubmitUserDelete.disabled = false;
            } else {
                btnSubmitUserDelete.disabled = true;
            }
        };
    }

    async function handleUserDelete(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        if (btnSubmitUserDelete.disabled) return;

        try {
            const result = await apiFetch(`/api/admin/users/${pendingUserDeleteId}`, {
                method: 'DELETE'
            });

            feedback.show(result.message, 'success');
            modalUserDelete.classList.add('hidden');
            await loadUserAccounts();
            await loadTables();
        } catch (err) {
            feedback.show(err.message, 'error');
        }
    }

    // ==================== 수업(Class) 관리 ====================
    const DAY_LABELS = { '월': '월요일', '화': '화요일', '수': '수요일', '목': '목요일', '금': '금요일', '토': '토요일', '일': '일요일' };
    const BATCH_STATUS_CLASS = { created: 'res-status-created', absent: 'res-status-created', paused: 'res-status-skipped', skipped: 'res-status-skipped', duplicate: 'res-status-skipped', error: 'res-status-error' };
    const BATCH_STATUS_ICON = { created: 'fa-circle-check', absent: 'fa-circle-check', paused: 'fa-circle-pause', skipped: 'fa-forward', duplicate: 'fa-circle-exclamation', error: 'fa-circle-xmark' };

    function formatDayOfWeek(d) {
        const key = normalizeClassDay(d);
        return DAY_LABELS[key] || d || '-';
    }

    // 전체 학생 체크박스 목록 HTML 생성 (등록/편집 폼 공용)
    // checkedIds: 수강 배정된 학생 ID Set, specialIds: 특강으로 지정된 학생 ID Set
    function buildStudentCheckboxListHtml(filterText, checkedIds, specialIds) {
        filterText = (filterText || '').trim().toLowerCase();
        specialIds = specialIds || new Set();
        let html = '';
        const candidates = filterText ? [...classAllStudentsCache].sort((a, b) => Number(b.row_id) - Number(a.row_id)) : classAllStudentsCache;
        candidates.forEach(s => {
            const sId = s.row_id || s.Id;
            const name = escapeHtml(s.Name || '이름 없음');
            const sex = formatSex(s.Sex);
            const endedTag = s.IsClassEnded ? ' <span class="badge badge-warning" style="font-size:0.65rem;">수업 종료</span>' : '';
            if (filterText && !name.toLowerCase().includes(filterText)) return;
            const checked = checkedIds.has(sId) ? 'checked' : '';
            const specialChecked = specialIds.has(sId) ? 'checked' : '';
            const specialDisabled = checked ? '' : 'disabled';
            html += `
                <div class="class-student-checkbox-item">
                    <label class="cs-select" style="display: flex; align-items: center; gap: 0.45rem; cursor: pointer; flex: 1; min-width: 0;">
                        <input type="checkbox" class="cs-chk" value="${sId}" ${checked}>
                        <span style="white-space: nowrap;"><i class="fa-solid fa-user-graduate" style="color: var(--primary);"></i> ${name}${endedTag} ${recentPickerBadge(s, filterText)}</span>
                    </label>
                    <label class="cs-special" title="이 학생의 이 수업을 특강으로 지정 (배정된 학생만 설정 가능)" style="display: flex; align-items: center; gap: 0.3rem; cursor: pointer; flex-shrink: 0; opacity: ${checked ? 1 : 0.45};">
                        <input type="checkbox" class="cs-special-chk" value="${sId}" ${specialChecked} ${specialDisabled} style="accent-color: var(--warning);">
                        <span style="font-size: 0.8rem; color: var(--warning); white-space: nowrap;"><i class="fa-solid fa-star"></i> 특강</span>
                    </label>
                    <span class="stu-meta">${sex} | ${s.Referrer ? '추천: ' + formatReferrer(s.Referrer) + ' | ' : ''}#${sId}</span>
                </div>
            `;
        });
        return html || '<div class="empty-state" style="padding: 1rem;"><p>검색 조건에 맞는 학생이 없습니다.</p></div>';
    }

    // 선택된 학생 카운트/이름 태그 렌더 (등록/편집 폼 공용, classAllStudentsCache는 전역 참조)
    function updateSelectedCount(selectedSet, specialSet, countEl, namesEl) {
        if (countEl) {
            countEl.textContent = selectedSet.size;
        }
        // 선택된 학생 이름 태그 렌더링 (선택 개수와 함께 이름을 보여준다)
        if (!namesEl) return;
        if (selectedSet.size === 0) {
            namesEl.innerHTML = '';
            return;
        }
        const names = [];
        classAllStudentsCache.forEach(s => {
            const sId = s.row_id || s.Id;
            if (selectedSet.has(sId)) {
                names.push({
                    name: escapeHtml(s.Name || `학생 #${sId}`),
                    referrer: s.Referrer || '',
                    special: specialSet.has(sId)
                });
            }
        });
        // 특강 지정 학생의 배지는 다른 색상(주황) + 별 아이콘으로 표시
        namesEl.innerHTML = names.map(n =>
            `<span class="selected-student-tag${n.special ? ' special' : ''}"><i class="fa-solid ${n.special ? 'fa-star' : 'fa-user'}"></i> ${n.name}${n.referrer ? `<span class="chip-referrer" style="opacity:.75;font-size:.68rem;"> · 추천:${escapeHtml(n.referrer)}</span>` : ''}</span>`
        ).join('');
    }

    // 수업 등록/편집 폼의 학생 체크박스 목록 렌더 (검색 필터 반영)
    // 선택 상태는 DOM이 아닌 Set(selectedSet/specialSet)에 보관하므로,
    // 필터로 학생을 검색해도 기존에 선택한 학생의 선택이 유지된다.
    function renderStudentCheckboxList(listEl, filterEl, selectedSet, specialSet, countEl, namesEl) {
        if (!listEl) return;
        const filterText = filterEl ? filterEl.value : '';
        listEl.innerHTML = buildStudentCheckboxListHtml(filterText, selectedSet, specialSet);
        updateSelectedCount(selectedSet, specialSet, countEl, namesEl);
        listEl.querySelectorAll('input.cs-chk').forEach(cb => {
            cb.addEventListener('change', () => {
                const sid = parseInt(cb.value);
                if (cb.checked) {
                    selectedSet.add(sid);
                } else {
                    selectedSet.delete(sid);
                    specialSet.delete(sid); // 배정 해제 시 특강 지정도 해제
                }
                updateSelectedCount(selectedSet, specialSet, countEl, namesEl);
                // 동일 행의 특강 체크박스 활성/비활성 동기화
                const row = cb.closest('.class-student-checkbox-item');
                const sp = row ? row.querySelector('input.cs-special-chk') : null;
                if (sp) {
                    sp.disabled = !cb.checked;
                    if (!cb.checked) sp.checked = false;
                    const lbl = row.querySelector('.cs-special');
                    if (lbl) lbl.style.opacity = cb.checked ? '1' : '0.45';
                }
            });
        });
        listEl.querySelectorAll('input.cs-special-chk').forEach(cb => {
            cb.addEventListener('change', () => {
                const sid = parseInt(cb.value);
                if (cb.checked) {
                    specialSet.add(sid);
                } else {
                    specialSet.delete(sid);
                }
                updateSelectedCount(selectedSet, specialSet, countEl, namesEl);
            });
        });
    }

    function getSelectedClassStudentIds() {
        return Array.from(classRegSelectedStudentIds);
    }

    // 수업 등록 폼 초기화 (선생님 옵션 + 학생 목록 로드)
    async function loadClassRegForm() {
        if (!formUserClassReg) return;
        formUserClassReg.reset();
        classRegSelectedStudentIds = new Set();
        classRegStudentSpecialIds = new Set();
        if (classRegMsg) classRegMsg.classList.add('hidden');
        if (classStudentFilter) classStudentFilter.value = '';
        classStudentList.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 학생 목록 로딩 중...</div>';
        try {
            const [tData, sData, cData] = await Promise.all([
                apiFetch('/api/user/teachers-options'),
                apiFetch('/api/user/picker/students?include_ended=true&limit=10000'),
                apiFetch('/api/user/payroll/categories')
            ]);
            const teacherSelect = document.getElementById('class-teacher');
            const regSubtitle = document.getElementById('class-reg-subtitle');
            if (isStaff()) {
                let thtml = '<option value="">-- 담당 선생님 선택 --</option>';
                (tData.teachers || []).forEach(t => {
                    const roleLabel = ROLE_LABELS[t.role] || '선생님';
                    thtml += `<option value="${escapeHtml(t.username)}">${escapeHtml(userName(t.username))} (${roleLabel})</option>`;
                });
                teacherSelect.innerHTML = thtml;
                if (regSubtitle) regSubtitle.textContent = '담당 선생님, 요일·시간, 수강 학생을 지정하여 수업을 등록합니다. 학생은 정규 수업과 특강에 각각 1개씩만 등록할 수 있습니다.';
            } else {
                // 일반 선생님은 본인을 담당 선생님으로 하는 수업만 만들 수 있다.
                teacherSelect.innerHTML = `<option value="${escapeHtml(currentUser.username)}" selected>${escapeHtml(userName(currentUser.username))}</option>`;
                if (regSubtitle) regSubtitle.textContent = '내 수업으로 등록됩니다. 요일·시간과 수강 학생을 지정해 주세요. 학생은 정규 수업과 특강에 각각 1개씩만 등록할 수 있습니다.';
            }
            const categorySelect = document.getElementById('class-category');
            categorySelect.innerHTML = '<option value="">-- 카테고리 선택 --</option>' + (cData.categories || []).map(c => `<option value="${c.Id}">${escapeHtml(c.Name)}</option>`).join('');
            classAllStudentsCache = sData.students || [];
            renderStudentCheckboxList(classStudentList, classStudentFilter, classRegSelectedStudentIds, classRegStudentSpecialIds, classSelectedCount, document.getElementById('class-selected-names'));
        } catch (err) {
            classStudentList.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    // 수업 등록 제출
    async function handleUserClassSubmit(e) {
        e.preventDefault();
        if (classRegMsg) classRegMsg.classList.add('hidden');
        const name = document.getElementById('class-name').value.trim();
        const teacher = document.getElementById('class-teacher').value;
        const day = document.getElementById('class-day').value;
        const time = document.getElementById('class-start-time').value || '';
        const categoryId = parseInt(document.getElementById('class-category').value || '0');
        if (!name) { classRegMsg.className = 'alert alert-danger'; classRegMsg.textContent = '수업명은 필수 입력 항목입니다.'; classRegMsg.classList.remove('hidden'); return; }
        if (!teacher) { classRegMsg.className = 'alert alert-danger'; classRegMsg.textContent = '담당 선생님을 선택해 주세요.'; classRegMsg.classList.remove('hidden'); return; }
        if (!day) { classRegMsg.className = 'alert alert-danger'; classRegMsg.textContent = '요일을 선택해 주세요.'; classRegMsg.classList.remove('hidden'); return; }
        if (!categoryId) { classRegMsg.className = 'alert alert-danger'; classRegMsg.textContent = '수업 카테고리를 선택해 주세요.'; classRegMsg.classList.remove('hidden'); return; }
        const studentIds = getSelectedClassStudentIds();
        const specialMap = {};
        classRegStudentSpecialIds.forEach(sid => {
            if (studentIds.includes(sid)) specialMap[sid] = true;
        });
        try {
            const result = await apiFetch('/api/user/classes', {
                method: 'POST',
                body: JSON.stringify({ ClassName: name, TeacherUsername: teacher, DayOfWeek: day, StartTime: time, CategoryId: categoryId, StudentIds: studentIds, StudentIsSpecial: specialMap })
            });
            classRegMsg.className = 'alert alert-success';
            classRegMsg.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${escapeHtml(result.message)}`;
            classRegMsg.classList.remove('hidden');
            formUserClassReg.reset();
            await loadClassRegForm();
            setTimeout(() => switchView('class-list'), 900);
        } catch (err) {
            classRegMsg.className = 'alert alert-danger';
            classRegMsg.textContent = err.message;
            classRegMsg.classList.remove('hidden');
        }
    }

    // 수업 목록 검색
    async function loadClassSearchResults(directSearch = false) {
        if (!token) return;
        const lookup = globalThis.BgSearch?.begin('class-list', () => loadClassSearchResults(directSearch));
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        if (!token || !classCardsGrid) return;
        try {
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.
            const q = classSearchQ ? classSearchQ.value.trim() : '';
            const params = new URLSearchParams({ page: classSearchPage, limit: classSearchLimit });
            if (q) params.append('q', q);
            if (classSortBy) {
                params.set('sort_by', classSortBy);
                params.set('sort_direction', classSortDirection);
            }
            const data = await apiFetch(`/api/user/classes?${params.toString()}`, {signal: lookup?.signal, headers: {'X-Activity-Intent': directSearch ? 'search' : 'load'}});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            classSearchTotalPages = data.total_pages;
            if (classSearchTotalCount) classSearchTotalCount.textContent = `총 ${data.total_count} 건의 수업`;
            if (classSearchPaginationInfo) classSearchPaginationInfo.textContent = `${classSearchPage} / ${classSearchTotalPages} 페이지 (총 ${data.total_count}건)`;
            if (classSearchCurrentPageSpan) classSearchCurrentPageSpan.textContent = classSearchPage;
            if (btnClassSearchPrev) btnClassSearchPrev.disabled = (classSearchPage <= 1);
            if (btnClassSearchNext) btnClassSearchNext.disabled = (classSearchPage >= classSearchTotalPages);
            renderClassCards(data.classes);
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            feedback.show(err.message, 'error');
            classCardsGrid.innerHTML = `<tr><td colspan="8" class="text-center p-4"><div class="empty-state"><p class="alert alert-danger">${err.message}</p></div></td></tr>`;
        }
    }

    function recordCoverageLevel(filled, total) {
        if (!total) return 'empty';
        if (!filled) return 'none';
        if (filled === total) return 'complete';
        return filled * 2 < total ? 'low' : 'partial';
    }

    function studentRecordCoverageDisplay(student) {
        const coverage = student.RecordCoverage || { total: 0, teacher_filled: 0, content_filled: 0 };
        const total = coverage.total;
        const describe = (label, filled) => {
            // 소수점 반올림으로 미완료 기록이 100%처럼 보이지 않도록 한다.
            const percent = total ? Math.floor(filled * 1000 / total) / 10 : 0;
            const percentLabel = filled > 0 && percent === 0 ? '0.1% 미만' : `${percent}%`;
            return `${label}: ${filled}/${total}건${total ? ` (${percentLabel})` : ' (학습 기록 없음)'}`;
        };
        const description = [
            '학생 전체 학습 기록 · 전체 기간',
            describe('왼쪽 · 실제 진행 선생님', coverage.teacher_filled),
            describe('오른쪽 · 수업 내용', coverage.content_filled),
            '회색: 기록 없음 · 빨강: 0% · 주황: 0% 초과~50% 미만 · 노랑: 50% 이상~100% 미만 · 초록: 100%',
        ].join('\n');
        const lamp = `<span class="student-record-lamp" aria-hidden="true"><span class="record-lamp-half record-lamp-${recordCoverageLevel(coverage.teacher_filled, total)}"></span><span class="record-lamp-half record-lamp-${recordCoverageLevel(coverage.content_filled, total)}"></span></span>`;
        return { description, lamp };
    }

    function recordCompletionButton(student) {
        const { description, lamp } = studentRecordCoverageDisplay(student);
        const coverage = student.RecordCoverage || { total: 0, teacher_filled: 0, content_filled: 0 };
        return `<button type="button" class="record-completion-button" data-student-id="${Number(student.row_id || student.Id)}" data-student-name="${escapeHtml(student.Name || '이름 없음')}" data-coverage="${escapeHtml(JSON.stringify(coverage))}" aria-label="${escapeHtml((student.Name || '이름 없음') + ' 입력 현황 및 미입력 보완. ' + description)}" aria-haspopup="dialog" data-record-tooltip="${escapeHtml(description + '\n클릭하여 미입력 기록 보완')}">${lamp}</button>`;
    }

    function renderStudentSearchName(student) {
        const name = student.Name || '이름 없음';
        return `<span class="record-student-group"><button type="button" class="student-search-name cell-clickable btn-open-student-detail" data-student-id="${Number(student.row_id || student.Id)}" aria-label="${escapeHtml(name + ' 학생 상세 정보')}">${escapeHtml(name)}</button>${recordCompletionButton(student)}</span>`;
    }

    function renderClassStudentBadge(student, interactive = true, showCoverage = true) {
        const name = student.Name || '이름 없음';
        const special = Number(student.IsSpecial) === 1;
        const studentId = Number(student.row_id || student.Id);
        // 휴강 중인 학생은 회색 점선 배지로 비활성을 표시한다.
        const paused = !Number(student.IsClassEnded) && Number(student.IsPaused) === 1;
        const pausedClass = paused ? ' is-paused' : '';
        const pausedLabel = paused ? ' 휴강' : '';
        // 수정 모드에서는 배지를 끌어 달 반으로 옮길 수 있다.
        const movable = interactive && classEditMode && Number.isFinite(studentId);
        const moveAttrs = movable
            ? ` draggable="true" data-move-student-id="${studentId}" data-move-student-name="${escapeHtml(name)}" title="${escapeHtml(name)} 학생을 다른 반이나 휴강 보관함으로 끌어다 놓으세요"`
            : '';
        const nameHtml = interactive
            ? `<button type="button" data-student-id="${studentId}" class="tag-badge ${special ? 'warning' : 'primary'} class-student-badge${pausedClass}${movable ? ' is-movable' : ''}"${moveAttrs} aria-label="${escapeHtml(name + pausedLabel + (special ? ' 특강' : '') + ' 학생 상세 정보' + (movable ? ' · 다른 반이나 휴강 보관함으로 끌어서 이동' : ''))}">${escapeHtml(name)}</button>`
            : `<span class="tag-badge ${special ? 'warning' : 'primary'} class-student-badge${pausedClass}">${escapeHtml(name)}</span>`;
        return `<span class="record-student-group">${nameHtml}${showCoverage ? recordCompletionButton(student) : ''}</span>`;
    }

    let recordCoverageTooltip = null;
    function hideRecordCoverageTooltip() {
        if (recordCoverageTooltip) recordCoverageTooltip.remove();
        recordCoverageTooltip = null;
    }

    function bindRecordCoverageTooltips(container) {
        hideRecordCoverageTooltip();
        container.querySelectorAll('[data-record-tooltip]').forEach(badge => {
            const show = () => {
                hideRecordCoverageTooltip();
                const tooltip = document.createElement('div');
                tooltip.className = 'record-coverage-tooltip';
                tooltip.setAttribute('role', 'tooltip');
                tooltip.textContent = badge.dataset.recordTooltip;
                document.body.appendChild(tooltip);
                recordCoverageTooltip = tooltip;
                const rect = badge.getBoundingClientRect();
                const width = tooltip.offsetWidth;
                const height = tooltip.offsetHeight;
                tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
                tooltip.style.top = `${Math.max(8, rect.bottom + height + 16 <= window.innerHeight ? rect.bottom + 8 : rect.top - height - 8)}px`;
            };
            badge.addEventListener('mouseenter', show);
            badge.addEventListener('focus', show);
            badge.addEventListener('mouseleave', hideRecordCoverageTooltip);
            badge.addEventListener('blur', hideRecordCoverageTooltip);
        });
    }
    document.addEventListener('scroll', hideRecordCoverageTooltip, true);
    document.addEventListener('click', hideRecordCoverageTooltip, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') hideRecordCoverageTooltip();
    });
    window.addEventListener('resize', hideRecordCoverageTooltip);

    function readClassViewMode() {
        try {
            const saved = localStorage.getItem(CLASS_VIEW_STORAGE_KEY);
            return CLASS_VIEW_MODES.includes(saved) ? saved : 'list';
        } catch (err) {
            return 'list';
        }
    }

    function saveClassViewMode(mode) {
        try { localStorage.setItem(CLASS_VIEW_STORAGE_KEY, mode); } catch (err) { /* 저장할 수 없으면 현재 화면만 바뀐다. */ }
    }

    // 보기 방식·수정 모드 상태를 화면에 반영한다.
    function applyClassViewMode() {
        if (classListView) classListView.classList.toggle('hidden', classViewMode !== 'list');
        if (classTimetableView) classTimetableView.classList.toggle('hidden', classViewMode !== 'timetable');
        classViewOptions.forEach(button => {
            const active = button.dataset.classView === classViewMode;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
    }

    function classEmptyStateHtml(message) {
        return `<div class="empty-state"><i class="fa-solid fa-folder-open fa-2x" aria-hidden="true"></i><p>${escapeHtml(message)}</p></div>`;
    }

    // 기존 데이터에는 요일이 '월'과 'MON'처럼 섮여 있어 하나의 요일 키로 맞춘다.
    function normalizeClassDay(value) {
        if (value === null || value === undefined) return '';
        const raw = String(value).trim().toUpperCase();
        if (!raw) return '';
        const map = {
            '월': '월', '화': '화', '수': '수', '목': '목', '금': '금', '토': '토', '일': '일',
            '월요일': '월', '화요일': '화', '수요일': '수', '목요일': '목', '금요일': '금', '토요일': '토', '일요일': '일',
            'MON': '월', 'TUE': '화', 'WED': '수', 'THU': '목', 'FRI': '금', 'SAT': '토', 'SUN': '일',
            'MONDAY': '월', 'TUESDAY': '화', 'WEDNESDAY': '수', 'THURSDAY': '목',
            'FRIDAY': '금', 'SATURDAY': '토', 'SUNDAY': '일'
        };
        return map[raw] || '';
    }

    // 요일별로 나누고 같은 요일 안에서는 시작 시간 순으로 보여 준다.
    function classTimetableGroups(classes) {
        const columns = CLASS_DAY_ORDER.map(day => ({ day, items: [] }));
        const byDay = Object.create(null);
        columns.forEach(column => { byDay[column.day] = column; });
        const unscheduled = [];
        (classes || []).forEach(cls => {
            const column = byDay[normalizeClassDay(cls.DayOfWeek)];
            if (!column) { unscheduled.push(cls); return; }
            column.items.push(cls);
        });
        columns.forEach(column => column.items.sort(compareClassStartTime));
        return { columns, unscheduled };
    }

    function compareClassStartTime(a, b) {
        const left = a && a.StartTime ? String(a.StartTime).trim() : '';
        const right = b && b.StartTime ? String(b.StartTime).trim() : '';
        if (left !== right) {
            if (!left) return 1;
            if (!right) return -1;
            return left < right ? -1 : 1;
        }
        return String((a && a.ClassName) || '').localeCompare(String((b && b.ClassName) || ''), 'ko');
    }

    function classStudentBadgesHtml(students) {
        const list = Array.isArray(students) ? students : [];
        if (!list.length) return '<p class="class-card-empty">배정된 학생이 없습니다.</p>';
        // 시간표에서는 학생을 한 줄에 한 명씩 보여 주어 다른 반으로 끌어 옮기기 쉽게 하고,
        // 입력 현황 표시등은 목록 화면에서만 보여 준다.
        return `<div class="class-student-badges">${list.map(student => renderClassStudentBadge(student, true, false)).join('')}</div>`;
    }

    function classTimetableItemHtml(cls) {
        const cId = Number(cls.Id);
        const students = Array.isArray(cls.Students) ? cls.Students : [];
        const category = cls.CategoryName
            ? `<span class="class-timetable-category"><i class="fa-solid fa-tag" aria-hidden="true"></i> ${escapeHtml(cls.CategoryName)}</span>`
            : '';
        return `<article class="class-view-card class-timetable-item${cls.IsEnded ? ' is-ended' : ''}" data-class-drop-id="${cId}">
            <div class="class-card-head">
                <span class="class-card-time">${cls.StartTime ? escapeHtml(cls.StartTime) : '시간 미지정'}</span>
                ${cls.IsEnded ? '<span class="class-card-ended">종강</span>' : ''}
            </div>
            <button type="button" class="class-name-button class-card-title btn-open-class-detail" data-class-id="${cId}">${escapeHtml(cls.ClassName || '수업명 없음')}</button>
            ${category}
            <p class="class-card-teacher"><i class="fa-solid fa-user-tie" aria-hidden="true"></i> ${escapeHtml(userName(cls.TeacherUsername || '-'))}</p>
            ${classStudentBadgesHtml(students)}
        </article>`;
    }

    function renderClassTimetable(classes) {
        if (!classTimetableEl) return;
        if (!classes.length) {
            classTimetableEl.classList.add('is-empty');
            classTimetableEl.innerHTML = classEmptyStateHtml('등록된 수업이 없습니다.');
            if (classTimetableUnscheduled) {
                classTimetableUnscheduled.classList.add('hidden');
                classTimetableUnscheduled.innerHTML = '';
            }
            return;
        }
        classTimetableEl.classList.remove('is-empty');
        const groups = classTimetableGroups(classes);
        classTimetableEl.innerHTML = groups.columns.map(column => `
            <section class="class-timetable-day" data-day="${column.day}">
                <header class="class-timetable-day-head">
                    <span>${formatDayOfWeek(column.day)}</span>
                    <span class="class-timetable-day-count">${column.items.length}</span>
                </header>
                <div class="class-timetable-day-body">
                    ${column.items.length ? column.items.map(classTimetableItemHtml).join('') : '<p class="class-timetable-empty">수업 없음</p>'}
                </div>
            </section>`).join('');
        bindRecordCoverageTooltips(classTimetableEl);
        bindClassViewActions(classTimetableEl);
        if (!classTimetableUnscheduled) return;
        if (!groups.unscheduled.length) {
            classTimetableUnscheduled.classList.add('hidden');
            classTimetableUnscheduled.innerHTML = '';
            return;
        }
        classTimetableUnscheduled.classList.remove('hidden');
        classTimetableUnscheduled.innerHTML = `
            <h4 class="class-timetable-unscheduled-title"><i class="fa-solid fa-clock" aria-hidden="true"></i> 요일 미지정 ${groups.unscheduled.length}건</h4>
            <div class="class-unscheduled-grid">${groups.unscheduled.map(classTimetableItemHtml).join('')}</div>`;
        bindRecordCoverageTooltips(classTimetableUnscheduled);
        bindClassViewActions(classTimetableUnscheduled);
    }

    // 수정 모드에서 학생 배지를 끌거나 눌러서 다른 반으로 옮긴다.
    function classRecordById(classId) {
        return currentClassResults.find(cls => Number(cls.Id) === Number(classId));
    }

    function updateClassEditHint() {
        if (!classEditModeHint) return;
        if (!classEditMode) {
            classEditModeHint.classList.add('hidden');
            classEditModeHint.textContent = '';
            return;
        }
        classEditModeHint.classList.remove('hidden');
        classEditModeHint.innerHTML = classSelectedMoveStudent
            ? `<i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i> 「${escapeHtml(classSelectedMoveStudent.studentName || '학생')}」 학생을 옮길 반이나 휴강 보관함을 눌러 주세요. 같은 배지를 다시 누르면 취소됩니다.`
            : '<i class="fa-solid fa-hand-pointer" aria-hidden="true"></i> 수정 모드: 학생 배지를 다른 반으로 끌어다 놓으면 이동하고, 휴강 보관함에 놓으면 휴강이 바뀝니다. 휴대폰에서는 배지를 누른 뒤 반이나 보관함을 눌러 주세요.';
    }

    function applyClassEditMode() {
        // 일반 선생님도 본인 수업 사이에서 학생을 옮길 수 있어 역할과 관계없이 허용한다.
        // (이동 가능한 수업 범위는 서버가 다시 검증한다.)
        if (chkClassEditMode) chkClassEditMode.checked = classEditMode;
        if (classPauseZone) classPauseZone.classList.toggle('hidden', !classEditMode);
        classSelectedMoveStudent = null;
        document.getElementById('view-class-list')?.classList.toggle('class-edit-active', classEditMode);
        updateClassEditHint();
        renderClassCards(currentClassResults);
    }

    function selectClassMoveStudent(badge) {
        const studentId = Number(badge.dataset.moveStudentId);
        const zone = badge.closest('[data-class-drop-id]');
        const same = classSelectedMoveStudent && Number(classSelectedMoveStudent.studentId) === studentId;
        document.querySelectorAll('.class-student-badge.is-move-selected').forEach(el => el.classList.remove('is-move-selected'));
        if (same || !zone) {
            classSelectedMoveStudent = null;
            updateClassEditHint();
            return;
        }
        classSelectedMoveStudent = {
            studentId,
            studentName: badge.dataset.moveStudentName || '',
            sourceClassId: Number(zone.dataset.classDropId)
        };
        badge.classList.add('is-move-selected');
        updateClassEditHint();
    }

    function requestClassStudentMove(payload, targetClassId) {
        if (!payload || Number(payload.sourceClassId) === Number(targetClassId)) return;
        const source = classRecordById(payload.sourceClassId);
        const target = classRecordById(targetClassId);
        openClassStudentMoveConfirm({
            studentId: payload.studentId,
            studentName: payload.studentName,
            sourceClassId: Number(payload.sourceClassId),
            sourceClassName: (source && source.ClassName) || `수업 #${payload.sourceClassId}`,
            targetClassId: Number(targetClassId),
            targetClassName: (target && target.ClassName) || `수업 #${targetClassId}`
        });
    }

    function openClassStudentMoveConfirm(payload) {
        if (!modalClassStudentMove || !payload) return;
        if (Number(payload.sourceClassId) === Number(payload.targetClassId)) return;
        classPendingMove = payload;
        if (classStudentMoveError) classStudentMoveError.classList.add('hidden');
        if (classStudentMoveSummary) {
            classStudentMoveSummary.innerHTML = `
                <div><dt>학생</dt><dd>${escapeHtml(payload.studentName || '학생')}</dd></div>
                <div><dt>지금 반</dt><dd>${escapeHtml(payload.sourceClassName || '-')}</dd></div>
                <div><dt>이동할 반</dt><dd>${escapeHtml(payload.targetClassName || '-')}</dd></div>`;
        }
        if (btnConfirmClassStudentMove) btnConfirmClassStudentMove.disabled = false;
        modalClassStudentMove.classList.remove('hidden');
        if (btnConfirmClassStudentMove) btnConfirmClassStudentMove.focus();
    }

    function closeClassStudentMoveModal() {
        classPendingMove = null;
        classMoveSaving = false;
        if (classStudentMoveError) classStudentMoveError.classList.add('hidden');
        if (modalClassStudentMove) modalClassStudentMove.classList.add('hidden');
    }

    async function submitClassStudentMove() {
        if (!classPendingMove || classMoveSaving) return;
        const feedback = createActionFeedback();
        const pending = classPendingMove;
        classMoveSaving = true;
        if (btnConfirmClassStudentMove) btnConfirmClassStudentMove.disabled = true;
        if (classStudentMoveError) classStudentMoveError.classList.add('hidden');
        try {
            const result = await apiFetch(`/api/user/classes/${pending.sourceClassId}/students/move`, {
                method: 'POST',
                body: JSON.stringify({ StudentId: pending.studentId, TargetClassId: pending.targetClassId })
            });
            closeClassStudentMoveModal();
            classSelectedMoveStudent = null;
            updateClassEditHint();
            await loadClassSearchResults();
            feedback.show(result.message || '학생을 이동했습니다.', 'success');
        } catch (err) {
            if (classStudentMoveError) {
                classStudentMoveError.textContent = err.message;
                classStudentMoveError.classList.remove('hidden');
            }
            if (btnConfirmClassStudentMove) btnConfirmClassStudentMove.disabled = false;
        } finally {
            classMoveSaving = false;
        }
    }

    function handleClassDragStart(event) {
        const badge = event.currentTarget;
        const zone = badge.closest('[data-class-drop-id]');
        if (!zone) return;
        classDragPayload = {
            studentId: Number(badge.dataset.moveStudentId),
            studentName: badge.dataset.moveStudentName || '',
            sourceClassId: Number(zone.dataset.classDropId)
        };
        badge.classList.add('is-dragging');
        document.body.classList.add('class-drag-active');
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            try { event.dataTransfer.setData('text/plain', classDragPayload.studentName || '학생'); } catch (err) { /* 일부 브라우저는 drag 데이터 설정을 막는다. */ }
        }
    }

    function clearClassDragState() {
        classDragPayload = null;
        document.body.classList.remove('class-drag-active');
        document.querySelectorAll('.class-student-badge.is-dragging').forEach(el => el.classList.remove('is-dragging'));
        document.querySelectorAll('.class-drop-active').forEach(el => el.classList.remove('class-drop-active'));
        classPauseZone?.classList.remove('class-pause-zone-active');
    }

    function handleClassDragOver(event) {
        if (!classDragPayload) return;
        const zone = event.currentTarget;
        if (Number(zone.dataset.classDropId) === Number(classDragPayload.sourceClassId)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        zone.classList.add('class-drop-active');
    }

    function handleClassDragLeave(event) {
        if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
        event.currentTarget.classList.remove('class-drop-active');
    }

    function handleClassDrop(event) {
        const zone = event.currentTarget;
        if (!classDragPayload) return;
        event.preventDefault();
        const payload = classDragPayload;
        clearClassDragState();
        requestClassStudentMove(payload, Number(zone.dataset.classDropId));
    }

    // 휴대폰 등 끌어놓기가 어려운 환경에서는 배지를 눌러 선택한 뒤 반을 누른다.
    function handleClassDropZoneClick(event) {
        if (!classEditMode || !classSelectedMoveStudent) return;
        if (event.target.closest('.class-student-badge, .record-completion-button, .btn-class-batch')) return;
        requestClassStudentMove(classSelectedMoveStudent, Number(event.currentTarget.dataset.classDropId));
    }

    // 휴강 보관함: 배지를 끌어다 놓으면 휴강/진행 중을 토글한다.
    function findCurrentClassStudent(studentId) {
        for (const cls of currentClassResults) {
            const found = (cls.Students || []).find(s => Number(s.row_id || s.Id) === Number(studentId));
            if (found) return found;
        }
        return null;
    }

    async function toggleClassStudentPause(payload) {
        if (!payload || classPauseSaving) return;
        const student = findCurrentClassStudent(payload.studentId);
        const next = !(student && Number(student.IsPaused));
        const feedback = createActionFeedback();
        classPauseSaving = true;
        classPauseZone?.classList.remove('class-pause-zone-active');
        try {
            const result = await apiFetch(`/api/user/students/${payload.studentId}/pause`, {
                method: 'POST',
                body: JSON.stringify({ IsPaused: next })
            });
            classSelectedMoveStudent = null;
            updateClassEditHint();
            await loadClassSearchResults();
            feedback.show(result.message || (next ? '휴강으로 바꿨습니다.' : '휴강을 해제했습니다.'), 'success');
        } catch (err) {
            feedback.show(err.message, 'error');
        } finally {
            classPauseSaving = false;
        }
    }

    function handlePauseZoneDragOver(event) {
        if (!classEditMode || !classDragPayload) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        classPauseZone?.classList.add('class-pause-zone-active');
    }

    function handlePauseZoneDragLeave(event) {
        if (event.relatedTarget && classPauseZone?.contains(event.relatedTarget)) return;
        classPauseZone?.classList.remove('class-pause-zone-active');
    }

    function handlePauseZoneDrop(event) {
        if (!classDragPayload) return;
        event.preventDefault();
        const payload = classDragPayload;
        clearClassDragState();
        toggleClassStudentPause(payload);
    }

    function handlePauseZoneClick() {
        if (!classEditMode) return;
        if (!classSelectedMoveStudent) {
            createActionFeedback().show('휴강을 바꿀 학생 배지를 먼저 눌러 주세요.', 'warning');
            return;
        }
        toggleClassStudentPause(classSelectedMoveStudent);
    }

    function bindClassViewActions(container) {
        if (!container) return;
        container.querySelectorAll('.btn-open-class-detail').forEach(button => {
            button.addEventListener('click', event => {
                // 수정 모드에서 이동할 학생을 고른 상태면 카드 클릭이 이동으로 이어진다.
                if (classEditMode && classSelectedMoveStudent) return;
                event.stopPropagation();
                openClassDetailModal(Number(button.dataset.classId));
            });
        });
        container.querySelectorAll('.btn-class-batch').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                goToClassBatchReg(Number(button.dataset.classId));
            });
        });
        container.querySelectorAll('.class-student-badge[data-student-id]').forEach(badge => {
            badge.addEventListener('click', event => {
                event.stopPropagation();
                if (classEditMode) { selectClassMoveStudent(badge); return; }
                openStudentDetailModal(badge.dataset.studentId);
            });
        });
        if (!classEditMode) return;
        container.querySelectorAll('[data-move-student-id]').forEach(badge => {
            badge.addEventListener('dragstart', handleClassDragStart);
            badge.addEventListener('dragend', clearClassDragState);
        });
        container.querySelectorAll('[data-class-drop-id]').forEach(zone => {
            zone.addEventListener('dragover', handleClassDragOver);
            zone.addEventListener('dragleave', handleClassDragLeave);
            zone.addEventListener('drop', handleClassDrop);
            zone.addEventListener('click', handleClassDropZoneClick);
        });
    }

    function renderClassCards(classes) {
        currentClassResults = Array.isArray(classes) ? classes : [];
        applyClassViewMode();
        if (classViewMode === 'timetable') renderClassTimetable(currentClassResults);
        else renderClassListRows(currentClassResults);
    }

    function renderClassListRows(classes) {
        if (!classCardsGrid) return;
        if (classes.length === 0) {
            classCardsGrid.innerHTML = '<tr><td colspan="7" class="text-center p-4"><div class="empty-state"><i class="fa-solid fa-folder-open fa-2x"></i><p>등록된 수업이 없습니다.</p></div></td></tr>';
            return;
        }
        let html = '';
        classes.forEach(c => {
            const cId = c.Id;
            const name = escapeHtml(c.ClassName || '수업명 없음');
            const teacher = escapeHtml(userName(c.TeacherUsername || '-'));
            const day = formatDayOfWeek(c.DayOfWeek);
            const time = c.StartTime ? escapeHtml(c.StartTime) : '미지정';
            const category = c.CategoryName
                ? `<span class="tag-badge primary"><i class="fa-solid fa-tag"></i> ${escapeHtml(c.CategoryName)}</span>`
                : '<span class="text-muted">미지정</span>';

            html += `
                <tr data-class-id="${cId}" data-class-drop-id="${cId}">
                    <td><strong>#${cId}</strong></td>
                    <td>
                        <button type="button" class="class-name-button cell-clickable btn-open-class-detail" data-class-id="${cId}">${name}</button>${c.IsEnded ? ' <span class="class-ended-badge">종강</span>' : ''}
                        <div class="class-student-badges">${(c.Students || []).map(student => renderClassStudentBadge(student)).join('')}</div>
                    </td>
                    <td data-sort-value="${Object.keys(DAY_LABELS).indexOf(c.DayOfWeek) + 1}"><span class="tag-badge primary"><i class="fa-solid fa-calendar-days"></i> ${day}</span></td>
                    <td>${time}</td>
                    <td><i class="fa-solid fa-user-tie text-muted"></i> ${teacher}</td>
                    <td>${category}</td>
                    <td>
                        <div class="action-btn-group" style="display: flex; gap: 0.35rem; align-items: center;">
                            <button type="button" class="btn btn-xs btn-outline btn-open-class-detail" data-class-id="${cId}">
                                <i class="fa-solid fa-eye"></i> 상세
                            </button>
                            <button type="button" class="btn btn-xs btn-primary btn-class-batch" data-class-id="${cId}">
                                <i class="fa-solid fa-square-plus"></i> 일괄 등록
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        });
        classCardsGrid.innerHTML = html;
        bindRecordCoverageTooltips(classCardsGrid);
        bindClassViewActions(classCardsGrid);
    }

    // 수업 상세 모달
    async function openClassDetailModal(classId) {
        modalClassDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin fa-2x"></i><p>수업 상세 정보 조회 중...</p></div>';
        modalClassDetailTitle.innerHTML = '<i class="fa-solid fa-chalkboard-user"></i> 수업 상세 정보';
        modalClassDetailActions.innerHTML = '';
        modalClassDetail.classList.remove('hidden');
        try {
            const data = await apiFetch(`/api/user/classes/${classId}`);
            const cls = data.class_;
            const students = data.students || [];
            currentDetailClass = cls;

            // 담당 선생님 본인도 자기 수업명·요일·학생을 고치고 수업을 정리할 수 있다.
            const canManageClass = isStaff() || (cls.TeacherUsername || '') === currentUser.username;
            if (canManageClass) {
                const endedButton = isStaff()
                    ? `<button id="btn-modal-toggle-class-ended" class="btn btn-sm btn-outline">${cls.IsEnded ? '<i class="fa-solid fa-rotate-left"></i> 수업 재개' : '<i class="fa-solid fa-circle-check"></i> 종강 처리'}</button>`
                    : '';
                modalClassDetailActions.innerHTML = `
                    ${endedButton}
                    <button id="btn-modal-edit-class" class="btn btn-sm btn-primary"><i class="fa-solid fa-pen-to-square"></i> 수정</button>
                    <button id="btn-modal-delete-class" class="btn btn-sm btn-danger"><i class="fa-solid fa-trash-can"></i> 수업 삭제</button>
                `;
                if (isStaff()) document.getElementById('btn-modal-toggle-class-ended').addEventListener('click', async (event) => {
                    const button = event.currentTarget;
                    if (button.disabled) return;
                    button.disabled = true;
                    const changed = await toggleClassEnded(classId, cls.IsEnded ? 0 : 1, button);
                    if (!changed) { button.disabled = false; return; }
                    await openClassDetailModal(classId);
                    await loadClassSearchResults();
                });
                document.getElementById('btn-modal-edit-class').addEventListener('click', () => renderClassDetailEditForm(cls, students, classId));
                document.getElementById('btn-modal-delete-class').addEventListener('click', () => openClassDeleteConfirmModal(cls));
            } else {
                modalClassDetailActions.innerHTML = '';
            }

            let studentRows = '';
            if (students.length === 0) {
                studentRows = '<tr><td colspan="3" class="empty-state"><p>배정된 학생이 없습니다.</p></td></tr>';
            } else {
                students.forEach(s => {
                    const sex = formatSex(s.Sex);
                    const referrerText = s.Referrer ? `<span class="text-muted" style="font-size: 0.75rem; margin-left: 0.4rem;"><i class="fa-solid fa-user-plus"></i> 추천: ${formatReferrer(s.Referrer)}</span>` : '';
                    const specialBadge = s.IsSpecial ? '<span class="badge" style="margin-left: 0.4rem; background: rgba(245, 158, 11, 0.2); color: var(--warning); border: 1px solid rgba(245, 158, 11, 0.35);"><i class="fa-solid fa-star"></i> 특강</span>' : '';
                    studentRows += `<tr><td><i class="fa-solid fa-user-graduate" style="color: var(--primary);"></i> ${renderClassStudentBadge(s, false)}${referrerText}${specialBadge}</td><td>${sex}</td><td>${formatGrade(s.Grade)}</td></tr>`;
                });
            }

            const day = formatDayOfWeek(cls.DayOfWeek);
            const time = cls.StartTime ? escapeHtml(cls.StartTime) : '미지정';
            modalClassDetailBody.innerHTML = `
                <div class="class-detail-layout">
                <div class="class-detail-summary">
                <div class="detail-header-block">
                    <div class="detail-title">${escapeHtml(cls.ClassName || '수업명 없음')}</div>
                    <div class="detail-meta-row">
                        <span><i class="fa-solid fa-user-tie"></i> 담당 선생님: <strong>${escapeHtml(userName(cls.TeacherUsername || '-'))}</strong></span>
                        <span><i class="fa-solid fa-tag"></i> 카테고리: <strong>${escapeHtml(cls.CategoryName || '미지정')}</strong></span>
                        <span><i class="fa-solid fa-calendar-days"></i> 요일: <strong>${day}</strong></span>
                        <span><i class="fa-solid fa-clock"></i> 시간: <strong>${time}</strong></span>
                        <span><i class="fa-solid fa-users"></i> 수강 학생: <strong>${students.length}명</strong></span>
                        <span><i class="fa-solid fa-circle-check"></i> 수업 상태: <strong>${cls.IsEnded ? '종강/완료' : '수업 진행 중'}</strong></span>
                    </div>
                </div>
                <div class="class-detail-students">
                    <div class="detail-section-title"><i class="fa-solid fa-users"></i> 수강 학생 명단</div>
                    <p class="record-coverage-legend">표시등 왼쪽: 실제 진행 선생님 · 오른쪽: 수업 내용<br>학생 전체 기록 기준이며, 표시등을 누르면 미입력 기록을 보완할 수 있습니다.</p>
                    <div class="table-responsive">
                        <table class="modern-table">
                            <thead><tr><th>학생 이름</th><th>성별</th><th>학년</th></tr></thead>
                            <tbody>${studentRows}</tbody>
                        </table>
                    </div>
                </div>
                <div class="modal-actions">
                    <button type="button" id="btn-modal-class-batch" class="btn btn-success"><i class="fa-solid fa-square-plus"></i> 학습 이력 일괄 등록</button>
                </div>
                </div>
                <div class="planned-books-section">
                    <div class="detail-section-title">예정 수업 내역 (${(data.planned_books || []).length}건)</div>
                    <div class="planned-lessons-toolbar">
                    <button type="button" id="btn-copy-planned-books" class="btn btn-sm btn-outline" ${(data.planned_books || []).length ? '' : 'disabled'}><i class="fa-solid fa-copy"></i> 목록 복사</button>
                    <button type="button" id="btn-add-planned-break" class="btn btn-sm btn-outline">휴강 주 추가</button>
                    <button type="button" id="btn-fill-planned-dates" class="btn btn-sm btn-outline" disabled>선택 항목 아래 날짜 자동 입력</button>
                    </div>
                    <p class="text-muted">항목을 선택하고 예정일을 지정한 뒤 자동 입력을 누르면, 아래 수업·휴강 날짜를 같은 요일로 1주씩 늘려 덮어씁니다. 휴강 주를 추가한 뒤 순서와 날짜를 지정할 수 있습니다.</p>
                    <span id="planned-copy-status" role="status" aria-live="polite"></span>
                    <div class="table-responsive"><table class="modern-table">
                        <thead><tr><th>순서</th><th>수업 예정일</th><th>도서명 / 휴강</th><th>저자</th><th>출판사</th><th>관리</th></tr></thead>
                        <tbody id="planned-book-rows">${(data.planned_books || []).map(book => `<tr data-planned-id="${Number(book.PlannedId)}">
                            <td><button type="button" class="btn btn-xs btn-outline planned-book-drag" aria-label="${escapeHtml(book.IsBreak ? '휴강' : (book.Title || '도서'))} 순서 변경" title="드래그하거나 위·아래 방향키로 순서를 변경하세요"><i class="fa-solid fa-grip-vertical"></i></button></td>
                            <td><input type="date" class="form-control planned-book-date" aria-label="${escapeHtml(book.IsBreak ? '휴강' : (book.Title || '도서'))} 수업 예정일" data-id="${Number(book.PlannedId)}" value="${escapeHtml(book.PlannedDay || '')}" max="9999-12-31"></td>
                            <td>${book.IsBreak ? '<span class="badge badge-warning">휴강</span>' : escapeHtml(book.Title || '제목 없음')}</td><td>${book.IsBreak ? '—' : escapeHtml(book.Author || '저자 미상')}</td><td>${book.IsBreak ? '—' : escapeHtml(book.Publisher || '출판사 미상')}</td>
                            <td><button type="button" class="btn btn-xs btn-danger btn-remove-planned-book" data-id="${Number(book.PlannedId)}">목록에서 삭제</button></td>
                        </tr>`).join('') || '<tr><td colspan="6" class="empty-state">예정 수업 내역이 없습니다. 도서 검색에서 도서를 추가하거나 휴강 주를 추가해 주세요.</td></tr>'}</tbody>
                    </table></div>
                </div>
                </div>
            `;
            bindRecordCoverageTooltips(modalClassDetailBody);
            const plannedCopyButton = document.getElementById('btn-copy-planned-books');
            plannedCopyButton.addEventListener('click', () => copyBookList(data.planned_books || [], document.getElementById('planned-copy-status'), plannedCopyButton, true));
            const plannedRows = document.getElementById('planned-book-rows');
            let orderSaving = false;
            let dragState = null;
            let selectedPlannedId = null;
            const fillDatesButton = document.getElementById('btn-fill-planned-dates');
            const addBreakButton = document.getElementById('btn-add-planned-break');
            addBreakButton.addEventListener('click', async () => {
                const feedback = createActionFeedback();
                if (addBreakButton.disabled) return;
                orderSaving = true;
                plannedCopyButton.disabled = true;
                plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = true; });
                updatePlannedSelection();
                try {
                    await apiFetch(`/api/user/classes/${classId}/planned-books/breaks`, { method: 'POST' });
                    await openClassDetailModal(classId);
                } catch (err) {
                    feedback.show(err.message, 'error');
                    orderSaving = false;
                    plannedCopyButton.disabled = !data.planned_books.length;
                    plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = false; });
                    updatePlannedSelection();
                }
            });
            function updatePlannedSelection() {
                addBreakButton.disabled = orderSaving || !!dragState || !!plannedRows.querySelector('input:disabled');
                const books = data.planned_books || [];
                const index = books.findIndex(book => Number(book.PlannedId) === selectedPlannedId);
                plannedRows.querySelectorAll('[data-planned-id]').forEach(row => {
                    const selected = Number(row.dataset.plannedId) === selectedPlannedId;
                    row.classList.toggle('planned-book-selected', selected);
                    row.querySelector('.planned-book-drag').setAttribute('aria-pressed', String(selected));
                });
                fillDatesButton.disabled = orderSaving || !!dragState || !!plannedRows.querySelector('input:disabled') || index < 0 || index === books.length - 1 || !books[index].PlannedDay;
            }
            function selectPlannedRow(event) {
                const row = event.target.closest('tr[data-planned-id]');
                if (!row || orderSaving) return;
                selectedPlannedId = Number(row.dataset.plannedId);
                updatePlannedSelection();
            }
            plannedRows.addEventListener('focusin', selectPlannedRow);
            plannedRows.addEventListener('click', selectPlannedRow);
            fillDatesButton.addEventListener('click', async () => {
                const feedback = createActionFeedback();
                if (fillDatesButton.disabled) return;
                const anchor = data.planned_books.find(book => Number(book.PlannedId) === selectedPlannedId);
                orderSaving = true;
                plannedCopyButton.disabled = true;
                plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = true; });
                updatePlannedSelection();
                const status = document.getElementById('planned-copy-status');
                feedback.show('예정일을 자동 입력하는 중입니다...', 'info');
                try {
                    const result = await apiFetch(`/api/user/classes/${classId}/planned-books/weekly-dates`, {
                        method: 'PUT', body: JSON.stringify({ AnchorId: selectedPlannedId, AnchorDay: anchor.PlannedDay, PlannedIds: data.planned_books.map(book => Number(book.PlannedId)) })
                    });
                    result.dates.forEach(item => {
                        data.planned_books.find(book => Number(book.PlannedId) === Number(item.PlannedId)).PlannedDay = item.PlannedDay;
                        plannedRows.querySelector(`[data-planned-id="${Number(item.PlannedId)}"] .planned-book-date`).value = item.PlannedDay;
                    });
                    feedback.show(`${result.dates.length}건의 예정일을 1주 간격으로 저장했습니다.`, 'success');
                } catch (err) {
                    feedback.show(err.message, 'error');
                } finally {
                    orderSaving = false;
                    plannedCopyButton.disabled = false;
                    plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = false; });
                    updatePlannedSelection();
                }
            });
            function showPlannedSlotDates() {
                plannedRows.querySelectorAll('.planned-book-date').forEach((input, index) => {
                    input.value = data.planned_books[index].PlannedDay || '';
                });
            }
            const restorePlannedOrder = () => {
                (data.planned_books || []).forEach(book => {
                    const row = plannedRows.querySelector(`[data-planned-id="${Number(book.PlannedId)}"]`);
                    if (row) plannedRows.appendChild(row);
                });
                showPlannedSlotDates();
            };
            async function savePlannedOrder() {
                const feedback = createActionFeedback();
                const ids = Array.from(plannedRows.querySelectorAll('[data-planned-id]'), row => Number(row.dataset.plannedId));
                if (ids.every((id, index) => id === Number(data.planned_books[index].PlannedId))) return;
                orderSaving = true;
                plannedCopyButton.disabled = true;
                plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = true; });
                const status = document.getElementById('planned-copy-status');
                updatePlannedSelection();
                feedback.show('예정 수업 순서를 저장하는 중입니다...', 'info');
                try {
                    const result = await apiFetch(`/api/user/classes/${classId}/planned-books/order`, {
                        method: 'PUT', body: JSON.stringify({ PlannedIds: ids })
                    });
                    const books = new Map(data.planned_books.map(book => [Number(book.PlannedId), book]));
                    data.planned_books = ids.map(id => books.get(id));
                    result.dates.forEach(item => {
                        books.get(Number(item.PlannedId)).PlannedDay = item.PlannedDay;
                        plannedRows.querySelector(`[data-planned-id="${Number(item.PlannedId)}"] .planned-book-date`).value = item.PlannedDay || '';
                    });
                    feedback.show('예정 수업 순서를 저장했습니다.', 'success');
                } catch (err) {
                    restorePlannedOrder();
                    feedback.show(err.message, 'error');
                } finally {
                    orderSaving = false;
                    plannedCopyButton.disabled = false;
                    plannedRows.querySelectorAll('button, input').forEach(control => { control.disabled = false; });
                    updatePlannedSelection();
                }
            }
            plannedRows.querySelectorAll('.planned-book-drag').forEach(handle => {
                handle.addEventListener('pointerdown', event => {
                    if (event.button !== 0 || orderSaving || plannedRows.querySelector('input:disabled')) return;
                    event.preventDefault();
                    handle.focus();
                    dragState = { row: handle.closest('tr'), pointerId: event.pointerId };
                    selectedPlannedId = Number(dragState.row.dataset.plannedId);
                    updatePlannedSelection();
                    dragState.row.classList.add('planned-book-dragging');
                    handle.setPointerCapture(event.pointerId);
                });
                handle.addEventListener('pointermove', event => {
                    if (!dragState || event.pointerId !== dragState.pointerId) return;
                    const scrollArea = plannedRows.closest('.table-responsive');
                    const bodyRect = scrollArea.getBoundingClientRect();
                    if (event.clientY < bodyRect.top + 50) scrollArea.scrollTop -= 20;
                    if (event.clientY > bodyRect.bottom - 50) scrollArea.scrollTop += 20;
                    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('tr[data-planned-id]');
                    if (!target || target === dragState.row || target.parentElement !== plannedRows) return;
                    const rect = target.getBoundingClientRect();
                    plannedRows.insertBefore(dragState.row, event.clientY < rect.top + rect.height / 2 ? target : target.nextSibling);
                    handle.setPointerCapture(event.pointerId);
                    showPlannedSlotDates();
                });
                const finishDrag = async event => {
                    if (!dragState || event.pointerId !== dragState.pointerId) return;
                    dragState.row.classList.remove('planned-book-dragging');
                    dragState = null;
                    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
                    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') restorePlannedOrder();
                    else await savePlannedOrder();
                    updatePlannedSelection();
                };
                handle.addEventListener('pointerup', finishDrag);
                handle.addEventListener('pointercancel', finishDrag);

                handle.addEventListener('keydown', async event => {
                    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                    event.preventDefault();
                    if (orderSaving || dragState || plannedRows.querySelector('input:disabled')) return;
                    const row = handle.closest('tr');
                    selectedPlannedId = Number(row.dataset.plannedId);
                    updatePlannedSelection();
                    const sibling = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
                    if (!sibling) return;
                    plannedRows.insertBefore(row, event.key === 'ArrowUp' ? sibling : sibling.nextSibling);
                    showPlannedSlotDates();
                    await savePlannedOrder();
                    handle.focus();
                });
            });
            modalClassDetailBody.querySelectorAll('.planned-book-date').forEach(input => {
                input.addEventListener('change', async () => {
                    const feedback = createActionFeedback();
                    const book = data.planned_books.find(item => Number(item.PlannedId) === Number(input.dataset.id));
                    if (!input.checkValidity()) { input.reportValidity(); return; }
                    input.disabled = true;
                    plannedCopyButton.disabled = true;
                    updatePlannedSelection();
                    try {
                        const result = await apiFetch(`/api/user/classes/${classId}/planned-books/${input.dataset.id}`, {
                            method: 'PUT', body: JSON.stringify({ PlannedDay: input.value })
                        });
                        book.PlannedDay = result.PlannedDay;
                        feedback.show('수업 예정일을 저장했습니다.', 'success');
                    } catch (err) {
                        input.value = book.PlannedDay || '';
                        feedback.show(err.message, 'error');
                    } finally {
                        input.disabled = false;
                        plannedCopyButton.disabled = !!modalClassDetailBody.querySelector('.planned-book-date:disabled');
                        updatePlannedSelection();
                    }
                });
            });
            modalClassDetailBody.querySelectorAll('.btn-remove-planned-book').forEach(button => {
                button.addEventListener('click', async () => {
                    const feedback = createActionFeedback();
                    button.disabled = true;
                    try {
                        await apiFetch(`/api/user/classes/${classId}/planned-books/${button.dataset.id}`, { method: 'DELETE' });
                        await openClassDetailModal(classId);
                    } catch (err) {
                        feedback.show(err.message, 'error');
                        button.disabled = false;
                    }
                });
            });
            document.getElementById('btn-modal-class-batch').addEventListener('click', () => {
                modalClassDetail.classList.add('hidden');
                goToClassBatchReg(classId);
            });
        } catch (err) {
            modalClassDetailBody.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    // 수업 상세 모달 내 편집 폼
    async function renderClassDetailEditForm(cls, students, classId) {
        modalClassDetailTitle.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> 수업 정보 수정';
        modalClassDetailActions.innerHTML = '';
        modalClassDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 편집 폼 준비 중...</div>';
        try {
            const [tData, sData, cData] = await Promise.all([
                apiFetch('/api/user/teachers-options'),
                apiFetch('/api/user/picker/students?include_ended=true&limit=10000'),
                apiFetch('/api/user/payroll/categories')
            ]);
            classAllStudentsCache = sData.students || [];
            const checkedIds = new Set(students.map(s => s.row_id || s.Id));
            const specialIds = new Set(students.filter(s => s.IsSpecial).map(s => s.row_id || s.Id));
            // 다른 수업에서 남은 stale 선택 상태 방지를 위해 진입 시 현재 수업 기준으로 초기화
            classEditSelectedStudentIds = new Set(checkedIds);
            classEditStudentSpecialIds = new Set(specialIds);

            const teacherOpts = isStaff()
                ? '<option value="">-- 담당 선생님 선택 --</option>' + teacherOptionsHtml(tData.teachers || [], {
                    currentUsername: cls.TeacherUsername || '', includeRoles: true
                })
                : `<option value="${escapeHtml(currentUser.username)}" selected>${escapeHtml(userName(currentUser.username))}</option>`;
            const dayOpts = ['월', '화', '수', '목', '금', '토', '일'].map(d =>
                `<option value="${d}" ${cls.DayOfWeek === d ? 'selected' : ''}>${DAY_LABELS[d]}</option>`
            ).join('');
            const categoryOpts = '<option value="">-- 카테고리 선택 --</option>' + (cData.categories || []).map(c => `<option value="${c.Id}" ${Number(cls.CategoryId) === Number(c.Id) ? 'selected' : ''}>${escapeHtml(c.Name)}</option>`).join('');

            modalClassDetailBody.innerHTML = `
                <form id="form-modal-edit-class" class="modal-edit-form">

                    <div class="form-section">
                        <h4 class="section-title"><i class="fa-solid fa-circle-info"></i> 수업 기본 정보 수정</h4>
                        <div class="form-grid">
                            <div class="form-group span-2">
                                <label>수업명 <span class="required">*</span></label>
                                <input type="text" name="ClassName" class="form-control" value="${escapeHtml(cls.ClassName || '')}" required>
                            </div>
                            <div class="form-group">
                                <label>수업 카테고리 <span class="required">*</span></label>
                                <select name="CategoryId" class="form-control" required>${categoryOpts}</select>
                            </div>
                            <div class="form-group">
                                <label>담당 선생님 <span class="required">*</span></label>
                                <select name="TeacherUsername" class="form-control">${teacherOpts}</select>
                            </div>
                            <div class="form-group">
                                <label>요일 <span class="required">*</span></label>
                                <select name="DayOfWeek" class="form-control">${dayOpts}</select>
                            </div>
                            <div class="form-group">
                                <label>시작 시간</label>
                                <input type="time" name="StartTime" class="form-control" value="${escapeHtml(cls.StartTime || '')}">
                            </div>
                        </div>
                    </div>
                    <div class="form-section">
                        <h4 class="section-title"><i class="fa-solid fa-users"></i> 수강 학생 배정</h4>
                        <div class="form-group">
                            <div class="picker-input-group">
                                <input type="text" id="modal-class-edit-student-filter" class="form-control" placeholder="학생 이름으로 검색하여 목록을 필터링...">
                            </div>
                            <div id="modal-class-edit-student-list" class="class-student-checkbox-list"></div>
                            <div class="class-selected-info">
                                <i class="fa-solid fa-user-check"></i> 선택된 학생: <strong id="modal-class-edit-selected-count">0</strong>명
                                <div id="modal-class-edit-selected-names" class="class-selected-names"></div>
                            </div>
                        </div>
                    </div>
                    <div class="modal-actions">
                        <button type="button" id="btn-cancel-modal-edit-class" class="btn btn-outline">취소</button>
                        <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 수정 내용 저장</button>
                    </div>
                    <div id="modal-class-edit-alert" data-action-message role="status" aria-live="polite" aria-atomic="true" class="alert hidden"></div>
                </form>
            `;
            document.getElementById('btn-cancel-modal-edit-class').addEventListener('click', () => openClassDetailModal(classId));
            document.getElementById('form-modal-edit-class').addEventListener('submit', (e) => handleAdminSaveDetailClass(e, cls, classId));
            document.getElementById('modal-class-edit-student-filter').addEventListener('input', () => renderStudentCheckboxList(
                document.getElementById('modal-class-edit-student-list'),
                document.getElementById('modal-class-edit-student-filter'),
                classEditSelectedStudentIds,
                classEditStudentSpecialIds,
                document.getElementById('modal-class-edit-selected-count'),
                document.getElementById('modal-class-edit-selected-names')
            ));
            renderStudentCheckboxList(
                document.getElementById('modal-class-edit-student-list'),
                document.getElementById('modal-class-edit-student-filter'),
                classEditSelectedStudentIds,
                classEditStudentSpecialIds,
                document.getElementById('modal-class-edit-selected-count'),
                document.getElementById('modal-class-edit-selected-names')
            );
        } catch (err) {
            modalClassDetailBody.innerHTML = `<div class="alert alert-danger">${err.message}</div>`;
        }
    }

    // 수업 편집 저장
    async function handleAdminSaveDetailClass(e, origClass, classId) {
        e.preventDefault();
        const alertEl = document.getElementById('modal-class-edit-alert');
        if (alertEl) alertEl.classList.add('hidden');
        const f = e.target;
        const name = (f.querySelector('[name="ClassName"]').value || '').trim();
        const teacher = f.querySelector('[name="TeacherUsername"]').value;
        const day = f.querySelector('[name="DayOfWeek"]').value;
        const time = f.querySelector('[name="StartTime"]').value || '';
        const categoryId = parseInt(f.querySelector('[name="CategoryId"]').value || '0');
        const studentIds = Array.from(classEditSelectedStudentIds);
        const specialMap = {};
        classEditStudentSpecialIds.forEach(sid => {
            if (studentIds.includes(sid)) specialMap[sid] = true;
        });
        if (!name) { alertEl.className = 'alert alert-danger'; alertEl.textContent = '수업명은 필수 입력 항목입니다.'; alertEl.classList.remove('hidden'); return; }
        if (!teacher) { alertEl.className = 'alert alert-danger'; alertEl.textContent = '담당 선생님을 선택해 주세요.'; alertEl.classList.remove('hidden'); return; }
        if (!day) { alertEl.className = 'alert alert-danger'; alertEl.textContent = '요일을 선택해 주세요.'; alertEl.classList.remove('hidden'); return; }
        if (!categoryId) { alertEl.className = 'alert alert-danger'; alertEl.textContent = '수업 카테고리를 선택해 주세요.'; alertEl.classList.remove('hidden'); return; }
        try {
            await apiFetch(`/api/user/classes/${classId}`, {
                method: 'PUT',
                body: JSON.stringify({ ClassName: name, TeacherUsername: teacher, DayOfWeek: day, StartTime: time, CategoryId: categoryId, StudentIds: studentIds, StudentIsSpecial: specialMap })
            });
            await openClassDetailModal(classId);
            await loadClassSearchResults();
            createActionFeedback().show('수업 정보를 저장했습니다.', 'success');
        } catch (err) {
            alertEl.className = 'alert alert-danger';
            alertEl.textContent = err.message;
            alertEl.classList.remove('hidden');
        }
    }

    // 수업 삭제 확인 모달
    function openClassDeleteConfirmModal(cls) {
        pendingClassDeleteId = cls.Id;
        pendingClassDeleteName = cls.ClassName || '';
        targetClassDeleteNameDisplay.textContent = pendingClassDeleteName;
        inputConfirmDeleteClassName.value = '';
        btnSubmitClassDeleteConfirm.disabled = true;
        modalClassDeleteConfirm.classList.remove('hidden');
        inputConfirmDeleteClassName.focus();
    }

    async function handleClassDeleteSubmit() {
        const feedback = createActionFeedback();
        if (btnSubmitClassDeleteConfirm.disabled) return;
        try {
            const result = await apiFetch(`/api/user/classes/${pendingClassDeleteId}`, { method: 'DELETE' });
            feedback.show(result.message, 'success');
            modalClassDeleteConfirm.classList.add('hidden');
            modalClassDetail.classList.add('hidden');
            pendingClassDeleteId = null;
            await loadClassSearchResults();
        } catch (err) {
            feedback.show(err.message, 'error');
        }
    }

    // 수업 → 일괄 등록 뷰 이동
    async function goToClassBatchReg(classId) {
        switchView('class-studylog-reg');
        await loadClassOptionsForBatch(classId);
    }

    // 일괄 등록 뷰: 수업 선택 옵션 로드
    async function loadClassOptionsForBatch(preselectClassId) {
        if (!classBatchSelect) return;
        try {
            classBatchSelect.innerHTML = '<option value="">-- 수업을 불러오는 중... --</option>';
            const data = await apiFetch('/api/user/classes?limit=100');
            const classes = data.classes || [];
            classBatchSelect.innerHTML = '<option value="">-- 수업을 선택해 주세요 --</option>' + groupedClassOptions(classes, c => {
                const name = escapeHtml(c.ClassName || '수업명 없음');
                const day = escapeHtml(formatDayOfWeek(c.DayOfWeek));
                const teacher = escapeHtml(userName(c.TeacherUsername || ''));
                return `<option value="${c.Id}">${name} (${day} ${escapeHtml(c.StartTime || '')} · ${teacher})</option>`;
            });
            if (preselectClassId) {
                classBatchSelect.value = String(preselectClassId);
                loadClassBatchForm(preselectClassId);
            }
        } catch (err) {
            classBatchSelect.innerHTML = `<option value="">수업 로딩 실패: ${err.message}</option>`;
        }
    }

    // 일괄 등록 뷰: 수업 상세 + 학생 테이블 로드
    async function loadClassBatchForm(classId) {
        activeBatchClassId = classId;
        const requestSeq = ++batchFormRequestSeq;
        batchPlannedBooks = [];
        document.getElementById('batch-planned-book-options').textContent = '예정 수업 내역을 불러오는 중입니다...';
        if (classBatchResult) classBatchResult.classList.add('hidden');
        try {
            const data = await apiFetch(`/api/user/classes/${classId}/batch-form`);
            if (requestSeq !== batchFormRequestSeq) return;
            batchPlannedBooks = data.planned_books || [];
            renderBatchPlannedBooks();
            const cls = data.class_;
            const students = data.students || [];
            if (batchClassName) batchClassName.textContent = cls.ClassName || '-';
            if (batchClassTeacher) batchClassTeacher.textContent = userName(cls.TeacherUsername);
            if (batchClassSchedule) batchClassSchedule.textContent = `${formatDayOfWeek(cls.DayOfWeek)} ${cls.StartTime ? cls.StartTime : '(시간 미지정)'}`;
            if (batchClassStudentCount) batchClassStudentCount.textContent = `${students.length}명`;
            if (classBatchInfo) classBatchInfo.classList.remove('hidden');
            if (classBatchRegCard) classBatchRegCard.classList.remove('hidden');
            if (!batchStudiedDay.value) batchStudiedDay.value = kstToday();
            if (isStaff()) await loadActualTeacherOptions('batch-actual-teacher', cls.TeacherUsername);
            renderBatchStudentsTable(students);
            loadBatchStudylogCalendar(getBatchMonth(batchStudiedDay.value));
        } catch (err) {
            if (requestSeq !== batchFormRequestSeq) return;
            resetBatchRegView();
            if (classBatchInfo) classBatchInfo.classList.remove('hidden');
            if (batchClassName) batchClassName.textContent = '조회 오류';
            if (batchClassTeacher) batchClassTeacher.textContent = err.message;
        }
    }

    // 학생 한 명의 참석·특강·메모 행 마크업. isExtra=true면 검색으로 직접 추가한 학생이다.
    function batchStudentRowsHtml(s, isExtra) {
        const sId = Number(s.row_id || s.Id);
        const name = escapeHtml(s.Name || '이름 없음');
        const sex = formatSex(s.Sex);
        const specialChecked = s.IsSpecial ? 'checked' : '';
        const extraBadge = isExtra ? '<span class="batch-extra-badge">직접 추가</span>' : '';
        // 휴강 중인 학생은 기본으로 제외하고, 체크하면 보강 수업으로 기록한다.
        const paused = !isExtra && !Number(s.IsClassEnded) && Number(s.IsPaused) === 1;
        const pausedBadge = paused ? '<span class="batch-paused-badge">휴강</span>' : '';
        const attendInput = isExtra
            ? `<input type="checkbox" class="batch-attend" data-student-id="${sId}" data-extra-student="1" checked title="수업에 배정되지 않은 학생은 참석 기록만 등록할 수 있습니다." style="width: 16px; height: 16px; accent-color: var(--success);">`
            : paused
                ? `<input type="checkbox" class="batch-attend" data-student-id="${sId}" title="휴강 중인 학생입니다. 체크하면 보강 수업으로 기록됩니다." style="width: 16px; height: 16px; accent-color: var(--success); cursor: pointer;">`
                : `<input type="checkbox" class="batch-attend" data-student-id="${sId}" checked style="width: 16px; height: 16px; accent-color: var(--success); cursor: pointer;">`;
        const removeButton = isExtra
            ? `<button type="button" class="btn btn-xs btn-outline btn-remove-batch-extra" data-student-id="${sId}" title="추가한 학생 목록에서 제외"><i class="fa-solid fa-xmark"></i> 제외</button>`
            : '';
        return `
            <tr data-batch-row="${sId}"${paused ? ' class="batch-row-paused"' : ''}>
                <td style="text-align: center;">
                    ${attendInput}
                </td>
                <td style="text-align: center;">
                    <input type="checkbox" class="batch-special" data-student-id="${sId}" ${specialChecked} title="특강 수업 여부" style="width: 16px; height: 16px; accent-color: var(--warning); cursor: pointer;">
                </td>
                <td><i class="fa-solid fa-user-graduate" style="color: var(--primary);"></i> ${name} ${extraBadge}${pausedBadge} <span class="text-muted" style="font-size: 0.75rem;">(${sex})${s.Referrer ? ` · 추천: ${formatReferrer(s.Referrer)}` : ''}</span></td>
                <td id="batch-tuition-progress-${sId}" class="text-muted">조회 중...</td>
                <td class="batch-memo-action-cell">
                    <button type="button" class="btn btn-xs btn-outline btn-toggle-batch-memo" data-student-id="${sId}" aria-expanded="false">
                        <i class="fa-solid fa-plus"></i> 추가
                    </button>
                    ${removeButton}
                </td>
            </tr>
            <tr id="batch-absence-row-${sId}" class="batch-memo-row hidden">
                <td colspan="5">
                    <label for="batch-absence-reason-${sId}" class="batch-memo-label">${name} 학생 결석 사유</label>
                    <input id="batch-absence-reason-${sId}" class="form-control batch-absence-reason" data-student-id="${sId}" maxlength="500" placeholder="예: 수업 전 사정으로 (선택사항)" disabled>
                    <p class="batch-absence-guide">월말 문자에 날짜와 함께 ‘입력한 사유 + 수업 불참’으로 표시됩니다. 비워 두면 ‘수업 불참’만 표시됩니다.</p>
                </td>
            </tr>
            <tr id="batch-memo-row-${sId}" class="batch-memo-row hidden">
                <td colspan="5">
                    <label for="batch-description-${sId}" class="batch-memo-label"><i class="fa-solid fa-note-sticky"></i> ${name} 학생 메모</label>
                    <textarea id="batch-description-${sId}" class="form-control batch-description" data-student-id="${sId}" rows="3" placeholder="이 학생에게만 저장할 수업 메모를 입력하세요. (선택사항)"></textarea>
                </td>
            </tr>
        `;
    }

    // 이미 붙인 행에 리스너를 중복으로 달지 않도록 새로 만든 범위에서만 연결한다.
    function bindBatchStudentRowEvents(root) {
        root.querySelectorAll('.batch-attend').forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                const studentId = checkbox.dataset.studentId;
                // 수업에 배정되지 않은 학생은 참석 기록만 등록할 수 있으므로 해제를 되돌리고 이유를 안내한다.
                if (checkbox.dataset.extraStudent === '1' && !checkbox.checked) {
                    checkbox.checked = true;
                    showBatchNotice('수업에 배정되지 않은 학생은 참석 기록만 등록할 수 있습니다. 결석은 그 학생의 수업에서 등록해 주세요.', 'warning');
                    return;
                }
                document.getElementById(`batch-absence-row-${studentId}`).classList.toggle('hidden', checkbox.checked);
                document.getElementById(`batch-absence-reason-${studentId}`).disabled = checkbox.checked;
                const memoButton = root.querySelector(`.btn-toggle-batch-memo[data-student-id="${studentId}"]`);
                if (!memoButton) return;
                memoButton.disabled = !checkbox.checked;
                if (!checkbox.checked) {
                    document.getElementById(`batch-memo-row-${studentId}`).classList.add('hidden');
                    memoButton.setAttribute('aria-expanded', 'false');
                    memoButton.innerHTML = '<i class="fa-solid fa-plus"></i> 추가';
                }
            });
        });
        root.querySelectorAll('.btn-toggle-batch-memo').forEach(button => {
            button.addEventListener('click', () => {
                const studentId = button.dataset.studentId;
                const memoRow = document.getElementById(`batch-memo-row-${studentId}`);
                const isOpen = !memoRow.classList.contains('hidden');
                memoRow.classList.toggle('hidden', isOpen);
                button.setAttribute('aria-expanded', String(!isOpen));
                button.innerHTML = isOpen
                    ? '<i class="fa-solid fa-plus"></i> 추가'
                    : '<i class="fa-solid fa-minus"></i> 닫기';
            });
        });
        root.querySelectorAll('.btn-remove-batch-extra').forEach(button => {
            button.addEventListener('click', () => removeBatchExtraStudent(button.dataset.studentId));
        });
    }

    function loadBatchTuitionProgress(students) {        students.forEach(async (s) => {
            const sId = Number(s.row_id || s.Id);
            const cell = document.getElementById(`batch-tuition-progress-${sId}`);
            if (!cell) return;
            try {
                const p = await apiFetch(`/api/user/students/${sId}/tuition-progress`);
                cell.innerHTML = p.has_payment
                    ? (p.next_lesson > p.total_lessons
                        ? `결제 ${p.total_lessons}회 모두 사용<br><strong>새 주기 ${p.next_lesson - p.total_lessons}차시</strong> 등록`
                        : `총 ${p.total_lessons}회 중 <strong>${p.next_lesson}번째</strong><br><span class="text-muted">등록 후 잔여 ${p.remaining_lessons - 1}회</span>`)
                    : '<span class="text-warning">결제 정보 없음</span>';
            } catch (_) { cell.textContent = '-'; }
        });
    }

    function showBatchNotice(message, kind) {
        if (!classBatchResult) return;
        classBatchResult.className = `alert alert-${kind || 'info'}`;
        classBatchResult.textContent = message;
        classBatchResult.classList.remove('hidden');
    }

    function updateBatchStudentCount() {
        if (!batchClassStudentCount) return;
        batchClassStudentCount.textContent = batchExtraStudents.length
            ? `${batchAssignedStudents.length + batchExtraStudents.length}명 (배정 ${batchAssignedStudents.length}명 + 직접 추가 ${batchExtraStudents.length}명)`
            : `${batchAssignedStudents.length}명`;
    }

    function clearBatchExtraStudentSearch() {
        batchExtraStudentCandidates = [];
        batchExtraStudentRequestSeq++;
        if (batchExtraStudentQ) batchExtraStudentQ.value = '';
        if (batchExtraStudentResults) {
            batchExtraStudentResults.innerHTML = '';
            batchExtraStudentResults.classList.add('hidden');
        }
    }

    function renderBatchStudentsTable(students) {
        batchAssignedStudents = Array.isArray(students) ? students : [];
        batchExtraStudents = [];
        clearBatchExtraStudentSearch();
        if (!classBatchStudentsBody) return;
        if (batchAssignedStudents.length === 0) {
            classBatchStudentsBody.innerHTML = '<tr><td colspan="5" class="empty-state"><p>이 수업에 배정된 학생이 없습니다.</p></td></tr>';
            updateBatchPausedSummary();
            updateBatchStudentCount();
            return;
        }
        classBatchStudentsBody.innerHTML = batchAssignedStudents.map(s => batchStudentRowsHtml(s, false)).join('');
        bindBatchStudentRowEvents(classBatchStudentsBody);
        loadBatchTuitionProgress(batchAssignedStudents);
        updateBatchPausedSummary();
        updateBatchStudentCount();
    }

    // 휴강 학생 수를 안내하고, 기본은 접어 두어 명단이 길어지지 않게 한다.
    function updateBatchPausedSummary() {
        if (!batchPausedSummary) return;
        const pausedCount = batchAssignedStudents.filter(s => !Number(s.IsClassEnded) && Number(s.IsPaused) === 1).length;
        batchPausedSummary.classList.toggle('hidden', !pausedCount);
        if (batchPausedCount) batchPausedCount.textContent = String(pausedCount);
    }

    function toggleBatchPausedRows() {
        if (!classBatchStudentsBody || !btnToggleBatchPaused) return;
        const show = !classBatchStudentsBody.classList.contains('show-paused');
        classBatchStudentsBody.classList.toggle('show-paused', show);
        btnToggleBatchPaused.setAttribute('aria-expanded', String(show));
        btnToggleBatchPaused.textContent = show ? '휴강 학생 접기' : '휴강 학생 보기';
    }

    function addBatchExtraStudent(student) {
        const sId = Number(student.row_id || student.Id);
        if (!sId || !classBatchStudentsBody) return;
        if (batchExtraStudents.some(item => Number(item.row_id || item.Id) === sId)) return;
        const entry = { ...student, row_id: sId, IsSpecial: student.SuggestedIsSpecial === true };
        batchExtraStudents.push(entry);
        const emptyRow = classBatchStudentsBody.querySelector('.empty-state');
        if (emptyRow) classBatchStudentsBody.innerHTML = '';
        const holder = document.createElement('tbody');
        holder.innerHTML = batchStudentRowsHtml(entry, true);
        bindBatchStudentRowEvents(holder);
        while (holder.firstElementChild) classBatchStudentsBody.appendChild(holder.firstElementChild);
        loadBatchTuitionProgress([entry]);
        updateBatchStudentCount();
        clearBatchExtraStudentSearch();
    }

    function removeBatchExtraStudent(studentId) {
        const sId = Number(studentId);
        batchExtraStudents = batchExtraStudents.filter(item => Number(item.row_id || item.Id) !== sId);
        classBatchStudentsBody?.querySelector(`tr[data-batch-row="${sId}"]`)?.remove();
        document.getElementById(`batch-absence-row-${sId}`)?.remove();
        document.getElementById(`batch-memo-row-${sId}`)?.remove();
        if (batchAssignedStudents.length === 0 && batchExtraStudents.length === 0 && classBatchStudentsBody) {
            classBatchStudentsBody.innerHTML = '<tr><td colspan="5" class="empty-state"><p>이 수업에 배정된 학생이 없습니다.</p></td></tr>';
        }
        updateBatchStudentCount();
    }

    // 현재 이 수업에 배정되지 않은 학생을 이름으로 찾는다. 검색어가 없으면 추가할 수 있는 학생부터 보여 준다.
    async function searchBatchExtraStudents() {
        if (!batchExtraStudentQ || !batchExtraStudentResults || !activeBatchClassId) return;
        const query = batchExtraStudentQ.value.trim();
        const requestSeq = ++batchExtraStudentRequestSeq;
        try {
            const data = await apiFetch(`/api/user/classes/${activeBatchClassId}/student-candidates${query ? `?q=${encodeURIComponent(query)}` : ''}`);
            if (requestSeq !== batchExtraStudentRequestSeq) return;
            batchExtraStudentCandidates = (data.students || []).filter(student =>
                !batchExtraStudents.some(item => Number(item.row_id || item.Id) === Number(student.row_id || student.Id)));
            batchExtraStudentResults.innerHTML = batchExtraStudentCandidates.length
                ? batchExtraStudentCandidates.map(student => {
                    const meta = [];
                    if (student.PastRecordCount) meta.push(`이 수업 기존 기록 ${student.PastRecordCount}건`);
                    if (student.SuggestedIsSpecial === true) meta.push('특강 추천');
                    else if (student.SuggestedIsSpecial === false) meta.push('일반 추천');
                    const detail = [formatSex(student.Sex), student.Grade ? formatGrade(student.Grade) : ''].filter(Boolean).join(' · ');
                    return `<button type="button" class="batch-extra-result" data-row-id="${Number(student.row_id || student.Id)}" role="option">
                        <span class="batch-extra-result-main">
                            <strong>${escapeHtml(student.Name || '이름 없음')}</strong>
                            <span class="batch-extra-result-meta">${escapeHtml([detail, meta.join(' · ')].filter(Boolean).join(' · '))}</span>
                        </span>
                        <span class="batch-extra-result-meta"><i class="fa-solid fa-plus"></i> 추가</span>
                    </button>`;
                }).join('')
                : '<div class="empty-state-sm">조건에 맞는 학생이 없습니다.</div>';
            batchExtraStudentResults.classList.remove('hidden');
        } catch (err) {
            if (requestSeq !== batchExtraStudentRequestSeq) return;
            batchExtraStudentCandidates = [];
            batchExtraStudentResults.innerHTML = `<div class="empty-state-sm">${escapeHtml(err.message)}</div>`;
            batchExtraStudentResults.classList.remove('hidden');
        }
    }

    function getBatchMonth(dateValue) {
        return (dateValue || new Date().toISOString().slice(0, 10)).slice(0, 7);
    }

    function getBatchMonthWithOffset(month, offset) {
        const [year, monthNumber] = month.split('-').map(Number);
        const date = new Date(year, monthNumber - 1 + offset, 1);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    }

    async function loadActualTeacherOptions(selectId, assignedTeacher) {
        const select = document.getElementById(selectId);
        if (!select) return;
        const data = await apiFetch('/api/user/teachers-options');
        select.innerHTML = '<option value="">수업 담당 선생님</option>' + teacherOptionsHtml(data.teachers || [], {
            assignedUsername: assignedTeacher || '', selectedUsername: assignedTeacher || ''
        });
    }



    async function loadClassRateSettings() {
        const feedback = createActionFeedback('#rate-category-name');
        try {
            const [categoriesData, ratesData, specialRatesData, classesData] = await Promise.all([
                apiFetch('/api/user/payroll/categories'), apiFetch('/api/user/payroll/rates'), apiFetch('/api/user/payroll/special-rates'), apiFetch('/api/user/classes?limit=100')
            ]);
            const categories = categoriesData.categories || [];
            document.getElementById('class-category-list').innerHTML = categories.length ? categories.map(c => `<span class="badge"><i class="fa-solid fa-tag"></i> ${escapeHtml(c.Name)}</span>`).join('') : '<span class="text-muted">등록된 카테고리가 없습니다.</span>';
            document.getElementById('rate-category').innerHTML = '<option value="">-- 카테고리 선택 --</option>' + categories.map(c => `<option value="${c.Id}">${escapeHtml(c.Name)}</option>`).join('');
            const classes = (classesData.classes || []).filter(cls => !cls.CategoryId);
            const assignmentBody = document.getElementById('class-category-assignment-body');
            assignmentBody.innerHTML = classes.length ? classes.map(cls => {
                const options = '<option value="">-- 카테고리 선택 --</option>' + categories.map(c => `<option value="${c.Id}" ${Number(cls.CategoryId) === Number(c.Id) ? 'selected' : ''}>${escapeHtml(c.Name)}</option>`).join('');
                return `<tr><td><strong>${escapeHtml(cls.ClassName)}</strong></td><td>${escapeHtml(userName(cls.TeacherUsername || '-'))}</td><td><select class="form-control class-category-assignment" data-class-id="${cls.Id}">${options}</select></td><td><button type="button" class="btn btn-xs btn-primary btn-save-class-category" data-class-id="${cls.Id}"><i class="fa-solid fa-floppy-disk"></i> 저장</button></td></tr>`;
            }).join('') : '<tr><td colspan="4" class="empty-state">카테고리가 미설정된 수업이 없습니다.</td></tr>';
            assignmentBody.querySelectorAll('.btn-save-class-category').forEach(button => button.addEventListener('click', () => saveClassCategoryAssignment(button.dataset.classId)));
            const rates = ratesData.rates || [];
            document.getElementById('class-pay-rate-body').innerHTML = rates.length ? rates.map(r => `<tr><td>${escapeHtml(r.CategoryName)}</td><td>${escapeHtml(r.GradeGroup)}</td><td>${Number(r.UnitAmount).toLocaleString()}원</td><td>${escapeHtml(r.EffectiveFrom)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty-state">등록된 일반 수업 단가가 없습니다.</td></tr>';
            const specialRates = specialRatesData.rates || [];
            document.getElementById('special-pay-rate-body').innerHTML = specialRates.length ? specialRates.map(r => `<tr><td>${Number(r.UnitAmount).toLocaleString()}원</td><td>${escapeHtml(r.EffectiveFrom)}</td></tr>`).join('') : '<tr><td colspan="2" class="empty-state">등록된 특강 학생수당 단가가 없습니다.</td></tr>';
            const today = new Date().toISOString().slice(0, 10);
            if (!document.getElementById('rate-effective-from').value) document.getElementById('rate-effective-from').value = today;
            if (!document.getElementById('special-rate-date').value) document.getElementById('special-rate-date').value = today;
        } catch (err) { feedback.show(err.message, 'error'); }
    }

    async function submitClassCategory(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        const name = document.getElementById('rate-category-name').value.trim();
        try { await apiFetch(`/api/user/payroll/categories?name=${encodeURIComponent(name)}`, { method: 'POST' }); e.target.reset(); feedback.show('수업 카테고리를 등록했습니다.', 'success'); await loadClassRateSettings(); }
        catch (err) { feedback.show(err.message, 'error'); }
    }

    async function saveClassCategoryAssignment(classId) {
        const feedback = createActionFeedback(`.btn-save-class-category[data-class-id="${classId}"]`);
        const select = document.querySelector(`.class-category-assignment[data-class-id="${classId}"]`);
        const categoryId = Number(select?.value || 0);
        if (!categoryId) { feedback.show('저장할 수업 카테고리를 선택해 주세요.', 'error'); return; }
        try {
            const result = await apiFetch(`/api/user/classes/${classId}/category`, { method: 'PUT', body: JSON.stringify({ CategoryId: categoryId }) });
            feedback.show(result.message, 'success');
            await loadClassRateSettings();
        } catch (err) { feedback.show(err.message, 'error'); }
    }

    async function submitClassPayRate(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        const payload = { CategoryId: Number(document.getElementById('rate-category').value), GradeGroup: document.getElementById('rate-grade-group').value, UnitAmount: Number(document.getElementById('rate-unit-amount').value), EffectiveFrom: document.getElementById('rate-effective-from').value };
        try { await apiFetch('/api/user/payroll/rates', { method: 'POST', body: JSON.stringify(payload) }); feedback.show('일반 수업 단가를 저장했습니다.', 'success'); await loadClassRateSettings(); }
        catch (err) { feedback.show(err.message, 'error'); }
    }

    async function submitSpecialPayRate(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        const payload = { UnitAmount: Number(document.getElementById('special-rate-amount').value), EffectiveFrom: document.getElementById('special-rate-date').value };
        try { await apiFetch('/api/user/payroll/special-rates', { method: 'POST', body: JSON.stringify(payload) }); feedback.show('특강 학생수당 단가를 저장했습니다.', 'success'); await loadClassRateSettings(); }
        catch (err) { feedback.show(err.message, 'error'); }
    }

    async function loadBatchStudylogCalendar(month = getBatchMonth(batchStudiedDay?.value)) {
        if (!activeBatchClassId || !batchCalendarStatus) return;
        batchCalendarMonth = month;
        batchCalendarDays = {};
        batchCalendarCancellations = {};
        batchCalendarStatus.textContent = '기존 학습 이력을 불러오는 중입니다...';
        batchCalendarStatus.className = 'batch-calendar-status loading';
        if (batchCalendarGrid) batchCalendarGrid.classList.add('hidden');
        if (batchExistingRecords) batchExistingRecords.classList.add('hidden');
        try {
            const months = [-1, 0, 1].map(offset => getBatchMonthWithOffset(month, offset));
            const results = await Promise.all(months.map(calendarMonth =>
                apiFetch(`/api/user/classes/${activeBatchClassId}/studylog-calendar?month=${encodeURIComponent(calendarMonth)}`)
            ));
            if (activeBatchClassId === null || batchCalendarMonth !== month) return;
            batchCalendarDays = results.reduce((daysByMonth, data, index) => {
                daysByMonth[months[index]] = data.days || {};
                return daysByMonth;
            }, {});
            batchCalendarCancellations = results.reduce((cancellationsByMonth, data, index) => {
                cancellationsByMonth[months[index]] = data.cancellations || {};
                return cancellationsByMonth;
            }, {});
            renderBatchStudylogCalendar();
            showBatchExistingRecords(batchStudiedDay?.value || '');
        } catch (err) {
            batchCalendarStatus.textContent = `기존 학습 이력을 불러오지 못했습니다: ${err.message}`;
            batchCalendarStatus.className = 'batch-calendar-status error';
        }
    }

    function renderBatchStudylogCalendar() {
        if (!batchCalendarGrid || !batchCalendarStatus || !batchCalendarMonth) return;
        const selectedDay = batchStudiedDay?.value || '';
        const labels = ['일', '월', '화', '수', '목', '금', '토'];
        const months = [-1, 0, 1].map(offset => getBatchMonthWithOffset(batchCalendarMonth, offset));
        const html = months.map(calendarMonth => {
            const [year, month] = calendarMonth.split('-').map(Number);
            const firstWeekday = new Date(year, month - 1, 1).getDay();
            const lastDay = new Date(year, month, 0).getDate();
            const days = batchCalendarDays[calendarMonth] || {};
            const cancellations = batchCalendarCancellations[calendarMonth] || {};
            let calendarHtml = labels.map(label => `<div class="batch-calendar-weekday">${label}</div>`).join('');
            calendarHtml += '<div class="batch-calendar-blank"></div>'.repeat(firstWeekday);
            for (let day = 1; day <= lastDay; day++) {
                const date = `${calendarMonth}-${String(day).padStart(2, '0')}`;
                const count = (days[date] || []).length;
                const isCancelled = !!cancellations[date];
                // 미래 날짜에는 학습 이력을 등록할 수 없으므로 달력에서 선택할 수 없게 표시한다.
                const isFuture = date > kstToday();
                const classes = ['batch-calendar-day'];
                if (count) classes.push('has-records');
                if (isCancelled) classes.push('has-cancellation');
                if (isFuture) classes.push('is-future');
                if (date === selectedDay && !isFuture) classes.push('selected');
                const marker = isCancelled ? '<b>휴</b>' : (count ? `<b>${count}</b>` : '');
                const label = `${date}${isFuture ? ', 학습 이력 등록 불가' : ''}${isCancelled ? ', 휴강' : ''}${count ? `, 기존 기록 ${count}건` : ''}`;
                calendarHtml += `<button type="button" class="${classes.join(' ')}" data-batch-date="${date}" aria-label="${label}"${isFuture ? ' disabled' : ''}><span>${day}</span>${marker}</button>`;
            }
            return `<section class="batch-calendar-month" aria-label="${year}년 ${month}월"><h5>${year}년 ${month}월</h5><div class="batch-calendar-grid">${calendarHtml}</div></section>`;
        }).join('');
        if (batchCalendarMonthLabel) {
            const [selectedYear, selectedMonth] = batchCalendarMonth.split('-').map(Number);
            batchCalendarMonthLabel.textContent = `${selectedYear}년 ${selectedMonth}월`;
        }
        batchCalendarGrid.innerHTML = html;
        batchCalendarGrid.classList.remove('hidden');
        batchCalendarGrid.querySelectorAll('[data-batch-date]').forEach(button => button.addEventListener('click', () => selectBatchCalendarDate(button.dataset.batchDate)));
        const total = Object.values(batchCalendarDays).reduce((sum, days) => sum + Object.values(days).reduce((daySum, records) => daySum + records.length, 0), 0);
        const cancellationCount = Object.values(batchCalendarCancellations).reduce((sum, cancellations) => sum + Object.keys(cancellations).length, 0);
        batchCalendarStatus.textContent = (total || cancellationCount)
            ? `이전·선택·다음 달의 학습 기록 ${total}건과 휴강 ${cancellationCount}건을 표시했습니다.`
            : '표시 중인 세 달에는 학습 기록 또는 휴강 일정이 없습니다.';
        batchCalendarStatus.className = 'batch-calendar-status';
    }

    function selectBatchCalendarDate(date) {
        // 미래 날짜는 등록 대상이 아니므로 달력에서 눌러도 날짜를 바꾸지 않는다.
        if (studiedDayFutureWarning(date)) return;
        if (batchStudiedDay) batchStudiedDay.value = date;
        renderBatchStudylogCalendar();
        showBatchExistingRecords(date);
    }

    function showBatchExistingRecords(date) {
        if (!batchExistingRecords) return;
        const records = batchCalendarDays[date.slice(0, 7)]?.[date] || [];
        const cancellation = batchCalendarCancellations[date.slice(0, 7)]?.[date];
        if (!date || (!records.length && !cancellation)) {
            batchExistingRecords.classList.add('hidden');
            batchExistingRecords.innerHTML = '';
            return;
        }
        if (cancellation) {
            const reason = cancellation.Reason || '사유 미입력';
            batchExistingRecords.innerHTML = `
                <div><strong><i class="fa-solid fa-ban"></i> ${date} 휴강 등록됨</strong><p>사유: ${escapeHtml(reason)}</p></div>
                <div class="batch-record-summary">
                    <div class="batch-record-representative"><strong>등록자 · ${escapeHtml(userName(cancellation.CreatedBy || '정보 없음'))}</strong><span>휴강은 도서·학생별 학습 이력을 만들지 않습니다.</span></div>
                    <button type="button" class="btn btn-xs btn-danger" id="btn-delete-batch-cancellation" data-cancellation-id="${cancellation.Id}"><i class="fa-solid fa-rotate-left"></i> 휴강 해제</button>
                </div>`;
            batchExistingRecords.classList.remove('hidden');
            document.getElementById('btn-delete-batch-cancellation')?.addEventListener('click', () => deleteBatchCancellation(cancellation.Id, date));
            return;
        }
        const representative = records[0];
        const detail = representative.lesson_content || representative.description || '수업 내용 미입력';
        const studentNames = [...new Set(records.map(record => record.student_name || '학생 정보 없음'))];
        const namesHtml = studentNames.map(name => `<span class="batch-record-student-name"><i class="fa-solid fa-user-graduate"></i> ${escapeHtml(name)}</span>`).join('');
        batchExistingRecords.innerHTML = `
            <div><strong><i class="fa-solid fa-circle-info"></i> ${date} 기존 학습 기록 ${records.length}건</strong><p>동일 날짜에도 필요하면 추가 등록할 수 있습니다.</p></div>
            <div class="batch-record-summary">
                <div class="batch-record-representative"><strong>대표 기록 · ${escapeHtml(representative.student_name)}</strong> · ${escapeHtml(representative.book_title)}<span>${escapeHtml(detail)}</span></div>
                <div class="batch-record-student-list"><strong>등록 학생 (${studentNames.length}명)</strong><div>${namesHtml}</div></div>
            </div>`;
        batchExistingRecords.classList.remove('hidden');
    }

    async function deleteBatchCancellation(cancellationId, date) {
        const feedback = createActionFeedback();
        if (!activeBatchClassId || !(await feedback.confirm(`${date} 휴강 등록을 해제하시겠습니까?`))) return;
        try {
            const result = await apiFetch(`/api/user/classes/${activeBatchClassId}/cancellations/${cancellationId}`, { method: 'DELETE' });
            feedback.show(result.message, 'success');
            loadBatchStudylogCalendar(getBatchMonth(date));
        } catch (err) {
            feedback.show(err.message, 'error');
        }
    }

    function handleBatchDateChange() {
        const month = getBatchMonth(batchStudiedDay?.value);
        if (month !== batchCalendarMonth) loadBatchStudylogCalendar(month);
        else { renderBatchStudylogCalendar(); showBatchExistingRecords(batchStudiedDay?.value || ''); }
    }

    function changeBatchCalendarMonth(offset) {
        loadBatchStudylogCalendar(getBatchMonthWithOffset(batchCalendarMonth || getBatchMonth(), offset));
    }

    function updateBatchRegistrationMode() {
        const isCancelled = !!batchIsCancelled?.checked;
        document.querySelectorAll('.batch-studylog-section').forEach(section => section.classList.toggle('hidden', isCancelled));
        if (batchCancellationSection) batchCancellationSection.classList.toggle('hidden', !isCancelled);
        if (btnSubmitClassBatch) {
            btnSubmitClassBatch.innerHTML = isCancelled
                ? '<i class="fa-solid fa-ban"></i> 휴강 등록'
                : '<i class="fa-solid fa-floppy-disk"></i> 선택 학생 학습 기록 일괄 등록';
            btnSubmitClassBatch.classList.toggle('btn-danger', isCancelled);
            btnSubmitClassBatch.classList.toggle('btn-success', !isCancelled);
        }
    }

    function resetBatchRegView() {
        batchFormRequestSeq++;
        batchPlannedBooks = [];
        batchAssignedStudents = [];
        batchExtraStudents = [];
        clearBatchExtraStudentSearch();
        renderBatchPlannedBooks();
        activeBatchClassId = null;
        if (classBatchInfo) classBatchInfo.classList.add('hidden');
        if (classBatchRegCard) classBatchRegCard.classList.add('hidden');
        if (classBatchResult) classBatchResult.classList.add('hidden');
        if (classBatchStudentsBody) classBatchStudentsBody.innerHTML = '';
        if (classBatchStudentsBody) classBatchStudentsBody.classList.remove('show-paused');
        if (batchPausedSummary) batchPausedSummary.classList.add('hidden');
        if (btnToggleBatchPaused) {
            btnToggleBatchPaused.setAttribute('aria-expanded', 'false');
            btnToggleBatchPaused.textContent = '휴강 학생 보기';
        }
        if (formClassBatchStudyLog) formClassBatchStudyLog.reset();
        batchCalendarDays = {};
        batchCalendarCancellations = {};
        batchCalendarMonth = '';
        if (batchCalendarGrid) { batchCalendarGrid.innerHTML = ''; batchCalendarGrid.classList.add('hidden'); }
        if (batchExistingRecords) { batchExistingRecords.innerHTML = ''; batchExistingRecords.classList.add('hidden'); }
        if (batchCalendarStatus) { batchCalendarStatus.textContent = '수업을 선택하면 기존 학습 이력을 불러옵니다.'; batchCalendarStatus.className = 'batch-calendar-status'; }
        const bId = document.getElementById('batch-book-id');
        const bDisp = document.getElementById('batch-book-display');
        const bPrev = document.getElementById('preview-batch-book');
        if (bId) bId.value = '';
        if (bDisp) bDisp.value = '';
        if (bPrev) { bPrev.innerHTML = ''; bPrev.classList.add('hidden'); }
        selectedBatchBooks.clear();
        loadBatchRecentLessonContents();
        updateBatchBookPickerCount();
        updateBatchRegistrationMode();
    }

    async function confirmBatchStudylogDate(classId, date) {
        const feedback = createActionFeedback('#btn-submit-class-batch');
        const warning = await apiFetch(`/api/user/classes/${classId}/studylog-date-warning?studied_day=${encodeURIComponent(date)}`);
        if (!warning.should_warn) return true;
        return (await feedback.confirm(`날짜를 다시 확인해 주세요.\n\n${warning.two_weeks_ago_day}에는 이 수업 학생의 학습 기록이 ${warning.two_weeks_ago_count}건 있지만, ` +
            `${warning.previous_week_day}에는 기록이 없습니다.\n\n선택한 ${date}로 일괄 등록하시겠습니까?`));
    }

    // 일괄 학습 기록 등록 제출 (공통 수업 내용, 학생별 참석·특강·메모)
    async function handleBatchStudyLogSubmit(e) {
        const feedback = createActionFeedback(e);
        e.preventDefault();
        if (classBatchResult) classBatchResult.classList.add('hidden');
        if (!activeBatchClassId) { feedback.show('먼저 수업을 선택해 주세요.', 'warning'); return; }
        const isCancelled = !!batchIsCancelled?.checked;
        const dateVal = batchStudiedDay ? batchStudiedDay.value : '';
        if (!dateVal) {
            classBatchResult.className = 'alert alert-danger';
            classBatchResult.textContent = '수업 일자를 입력해 주세요.';
            classBatchResult.classList.remove('hidden');
            return;
        }
        if (isCancelled) {
            const reason = document.getElementById('batch-cancellation-reason')?.value.trim() || '';
            if (!(await feedback.confirm(`${dateVal} 수업을 휴강으로 등록하시겠습니까?\n휴강은 학생별 학습 이력이나 도서 기록을 만들지 않습니다.`))) return;
            try {
                const result = await apiFetch(`/api/user/classes/${activeBatchClassId}/studylogs`, {
                    method: 'POST',
                    body: JSON.stringify({ StudiedDay: dateVal, IsCancelled: true, CancellationReason: reason })
                });
                classBatchResult.className = 'alert alert-success';
                classBatchResult.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${escapeHtml(result.message)}`;
                classBatchResult.classList.remove('hidden');
                const reasonEl = document.getElementById('batch-cancellation-reason');
                if (reasonEl) reasonEl.value = '';
                loadBatchStudylogCalendar(getBatchMonth(dateVal));
            } catch (err) {
                classBatchResult.className = 'alert alert-danger';
                classBatchResult.textContent = err.message;
                classBatchResult.classList.remove('hidden');
            }
            return;
        }
        const futureDayWarning = studiedDayFutureWarning(dateVal);
        if (futureDayWarning) {
            classBatchResult.className = 'alert alert-danger';
            classBatchResult.textContent = futureDayWarning;
            classBatchResult.classList.remove('hidden');
            return;
        }
        const bookIds = Array.from(selectedBatchBooks.values()).map(book => book.id);
        if (bookIds.length === 0 && (classBatchStudentsBody || document).querySelector('.batch-attend:checked')) {
            classBatchResult.className = 'alert alert-danger';
            classBatchResult.textContent = '도서를 선택해 주세요.';
            classBatchResult.classList.remove('hidden');
            return;
        }
        const contentEl = document.getElementById('batch-lesson-content');
        const content = contentEl ? contentEl.value.trim() : '';

        const logs = [];
        let pausedSkipped = 0;
        const extraStudentIds = new Set(batchExtraStudents.map(student => Number(student.row_id || student.Id)));
        (classBatchStudentsBody || document).querySelectorAll('.batch-attend').forEach(chk => {
            const sid = parseInt(chk.getAttribute('data-student-id'));
            // 휴강 학생은 체크하지 않으면 보내지 않는다. (서버도 결석으로 저장하지 않는다)
            if (!chk.checked && chk.closest('tr')?.classList.contains('batch-row-paused')) {
                pausedSkipped++;
                return;
            }
            const specialEl = document.querySelector(`.batch-special[data-student-id="${sid}"]`);
            const descriptionEl = document.querySelector(`.batch-description[data-student-id="${sid}"]`);
            const absenceReasonEl = document.getElementById(`batch-absence-reason-${sid}`);
            const isExtra = extraStudentIds.has(sid);
            logs.push({ StudentId: sid, include: chk.checked || isExtra, is_special: specialEl ? specialEl.checked : false, Description: descriptionEl ? descriptionEl.value.trim() : '', AbsenceReason: !chk.checked && !isExtra && absenceReasonEl ? absenceReasonEl.value.trim() : '', allow_not_assigned: isExtra });
        });
        if (logs.length === 0) {
            classBatchResult.className = 'alert alert-danger';
            classBatchResult.textContent = pausedSkipped
                ? `휴강 중인 학생 ${pausedSkipped}명은 자동으로 제외되었습니다. 등록할 학생이 없습니다.`
                : '등록할 학생이 없습니다.';
            classBatchResult.classList.remove('hidden');
            return;
        }
        try {
            const shouldContinue = await confirmBatchStudylogDate(activeBatchClassId, dateVal);
            if (!shouldContinue) return;
            const result = await apiFetch(`/api/user/classes/${activeBatchClassId}/studylogs`, {
                method: 'POST',
                body: JSON.stringify({ BookIds: bookIds, StudiedDay: dateVal, LessonContent: content, ActualTeacherUsername: isStaff() ? (document.getElementById('batch-actual-teacher')?.value || '') : '', logs: logs })
            });
            let resList = '';
            (result.results || []).forEach(r => {
                const statusClass = BATCH_STATUS_CLASS[r.status] || '';
                const icon = BATCH_STATUS_ICON[r.status] || 'fa-circle-info';
                const resultTarget = r.BookId ? `${r.Name || `학생 #${r.StudentId}`} · ${r.BookTitle || `도서 #${r.BookId}`}` : (r.Name || `학생 #${r.StudentId}`);
                resList += `<div class="res-row"><span>${escapeHtml(resultTarget)}</span><span class="${statusClass}"><i class="fa-solid ${icon}"></i> ${escapeHtml(r.message || '')}</span></div>`;
            });
            classBatchResult.className = 'alert alert-success';
            classBatchResult.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${escapeHtml(result.message)}${resList ? `<div class="class-batch-result-list">${resList}</div>` : ''}`;
            classBatchResult.classList.remove('hidden');
            createActionFeedback().show(result.message, 'success');
            // 도서 선택 초기화 (연속 등록 편의)
            const bId = document.getElementById('batch-book-id');
            const bDisp = document.getElementById('batch-book-display');
            const bPrev = document.getElementById('preview-batch-book');
            if (bId) bId.value = '';
            if (bDisp) bDisp.value = '';
            if (bPrev) { bPrev.innerHTML = ''; bPrev.classList.add('hidden'); }
            selectedBatchBooks.clear();
            renderBatchPlannedBooks();
            loadBatchRecentLessonContents();
            updateBatchBookPickerCount();
            loadBatchStudylogCalendar(getBatchMonth(dateVal));
        } catch (err) {
            classBatchResult.className = 'alert alert-danger';
            classBatchResult.textContent = err.message;
            classBatchResult.classList.remove('hidden');
        }
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // --- 월말 보고 문자 양식 자동 생성 로직 ---
    function getKoreanNameWithYi(name) {
        if (!name || name.length === 0) return '';
        const lastChar = name.charCodeAt(name.length - 1);
        if (lastChar >= 0xAC00 && lastChar <= 0xD7A3) {
            const hasPatchim = (lastChar - 0xAC00) % 28 > 0;
            return hasPatchim ? name + '이' : name;
        }
        return name;
    }

    function formatDateKorean(studiedDay) {
        if (!studiedDay) return '';
        const cleanDate = String(studiedDay).trim().split('T')[0].split(' ')[0];
        const parts = cleanDate.replace(/\./g, '-').replace(/\//g, '-').split('-');
        if (parts.length >= 3) {
            const y = parseInt(parts[0], 10);
            const m = parseInt(parts[1], 10);
            const d = parseInt(parts[2], 10);
            if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
                const dateObj = new Date(y, m - 1, d);
                const daysKr = ['일', '월', '화', '수', '목', '금', '토'];
                const dow = daysKr[dateObj.getDay()];
                return `${m}/${d}(${dow})`;
            }
        }
        return studiedDay;
    }

    function monthlyLessonSessionKey(log) {
        const teacher = [log.EffectiveTeacherUsername, log.ActualTeacherUsername, log.TeacherUsername]
            .map(value => String(value || '').trim()).find(Boolean) || '';
        const classId = String(log.ClassId || '');
        return [String(log.StudentRowId ?? log.StudentId ?? ''),
            String(log.StudiedDay || log.studied_day || '').trim().slice(0, 10), teacher, classId,
            classId ? '' : String(log.PayrollCategoryId || ''),
            ['1', 'true'].includes(String(log.IsSpecial ?? log.is_special ?? 0).toLowerCase()),
            String(log.LessonContent || log.lesson_content || '').trim()];
    }

    function generateMonthlyReportText(skipAutoLecture = false, force = false) {
        // 완료로 저장한 월말보고는 불러온 문구를 보호하기 위해 자동 작성하지 않는다.
        if (monthlyReportLocked) return;
        // 직접 수정한 문구는 기록 선택이 바뀌어도 자동으로 덮어쓰지 않는다.
        if (monthlyReportManualEdit && !force) {
            showMonthlyReportRegenerateNotice();
            return;
        }
        const studentSelect = document.getElementById('monthly-report-student-select');
        const yearMonthInput = document.getElementById('monthly-report-year-month');
        const startLectureInput = document.getElementById('monthly-report-start-lecture');
        const resultTextarea = document.getElementById('monthly-report-result-text');

        if (!resultTextarea) return;

        let studentName = '';
        if (studentSelect && studentSelect.selectedIndex >= 0) {
            const selectedOpt = studentSelect.options[studentSelect.selectedIndex];
            if (selectedOpt && selectedOpt.value) {
                studentName = selectedOpt.dataset.studentName || '';
            }
        }

        const reportMonth = monthlyReportMonthText(yearMonthInput ? yearMonthInput.value : '');
        let startLectureNum = startLectureInput ? parseInt(startLectureInput.value, 10) : 1;
        if (isNaN(startLectureNum) || startLectureNum < 1) startLectureNum = 1;
        // 자동 계산된 번호는 결제 차시를 넘으면 1강부터 다시 센다. 직접 입력한 번호는 그대로 둔다.
        const lectureCycle = monthlyLectureStartIsAuto && monthlyLectureCycleLength > 0 ? monthlyLectureCycleLength : 0;
        if (lectureCycle > 0 && startLectureNum > lectureCycle) {
            startLectureNum = ((startLectureNum - 1) % lectureCycle) + 1;
        }

        const container = document.getElementById('monthly-report-logs-container');
        const checkedLogItems = [];

        if (container) {
            const itemRows = container.querySelectorAll('.report-log-item');
            itemRows.forEach(row => {
                const chk = row.querySelector('.chk-log-include');
                if (chk && chk.checked) {
                    const logIndex = parseInt(row.getAttribute('data-index'), 10);
                    if (!isNaN(logIndex) && currentMonthlyLogs[logIndex]) {
                        checkedLogItems.push(currentMonthlyLogs[logIndex]);
                    }
                }
            });
        }

        // 포함할 기록이 없으면 머리말만 있는 문구를 만들지 않는다.
        if (checkedLogItems.length === 0) {
            resultTextarea.value = '';
            monthlyReportManualEdit = false;
            hideMonthlyReportRegenerateNotice();
            setMonthlyReportSaveState(null);
            updateMonthlyReportSaveAvailability();
            return;
        }

        // 선택된 기록들은 문자에 작성할 때 날짜 오름차순(StudiedDay ASC)으로 정렬하여 <N강> 번호 부여
        checkedLogItems.sort((a, b) => {
            const dayA = String(a.StudiedDay || a.studied_day || '');
            const dayB = String(b.StudiedDay || b.studied_day || '');
            if (dayA < dayB) return -1;
            if (dayA > dayB) return 1;
            const idA = a.row_id || a.Id || 0;
            const idB = b.row_id || b.Id || 0;
            return idA - idB;
        });

        // 학생·날짜·교사·수업·일반/특강·내용이 같으면 도서명을 합쳐 한 강으로 출력한다.
        const groupedLogMap = new Map();
        const groupedLogItems = [];
        checkedLogItems.forEach((log, logIndex) => {
            const studiedDay = String(log.StudiedDay || log.studied_day || '').trim();
            const lessonContent = String(log.LessonContent || log.lesson_content || log.Description || '').trim();
            const isBreak = isMonthlyReportBreak(log);
            const key = studiedDay && !log.IsAbsence
                ? JSON.stringify([...monthlyLessonSessionKey(log), isBreak, isBreak ? lessonContent : ''])
                : JSON.stringify(['__single__', logIndex]);
            if (!groupedLogMap.has(key)) {
                const grouped = { ...log, _bookTitles: [], _lessonContents: [], _isBreak: isBreak };
                groupedLogMap.set(key, grouped);
                groupedLogItems.push(grouped);
            }
            const title = String(log.BookTitle || log.book_title || log.Title || '').trim();
            const titles = groupedLogMap.get(key)._bookTitles;
            if (title && !titles.includes(title)) titles.push(title);
            const contents = groupedLogMap.get(key)._lessonContents;
            if (lessonContent && !contents.includes(lessonContent)) contents.push(lessonContent);
        });

        const trimmedName = (studentName || '').replace(/\([^()]*\)|（[^（）]*）/g, '').trim();
        const givenName = trimmedName.split(',')
            .map(name => name.trim())
            .filter(Boolean)
            .map(name => name.length > 1 ? name.slice(1) : name)
            .join(', ');
        const nameYi = getKoreanNameWithYi(givenName);
        const lines = [];
        lines.push(`${nameYi} 어머님`);
        lines.push('안녕하세요');

        if (reportMonth) {
            lines.push(`${reportMonth} 수업보고드립니다^^`);
        } else {
            lines.push('수업보고드립니다^^');
        }

        lines.push('');

        let currentLecture = startLectureNum;
        // 보고 기간에 결제 주기가 둘 이상 걸치면 주기마다 번호를 따로 센다.
        const useLectureCycles = monthlyLectureStartIsAuto && Array.isArray(monthlyLectureCycles) && monthlyLectureCycles.length > 1;
        const cycleCounters = useLectureCycles
            ? monthlyLectureCycles.map(cycle => {
                // 결제 차시를 이미 다 쓴 주기는 기존 규칙대로 1강으로 감싼다.
                const total = Number(cycle.total_lessons) || 0;
                const start = Number(cycle.start_num) || 1;
                return total > 0 && start > total ? ((start - 1) % total) + 1 : start;
            })
            : null;
        groupedLogItems.forEach((log, idx) => {
            if (log.IsAbsence) {
                if (idx > 0) lines.push('');
                lines.push(`${formatDateKorean(log.StudiedDay)} ${formatMonthlyAbsenceReason(log.AbsenceReason)}`.trim());
                return;
            }
            if (log._isBreak) {
                const dateStr = formatDateKorean(log.StudiedDay || log.studied_day || '');
                const reason = String(log.LessonContent || log.lesson_content || log.Description || '').trim();
                lines.push(`${dateStr} ${reason || '휴강'}`.trim().replace(/\s+/g, ' '));
                return;
            }
            if (idx > 0) {
                lines.push('');
            }

            const isSpecial = ['1', 'true'].includes(String(log.IsSpecial ?? log.is_special ?? 0).toLowerCase());
            if (isSpecial) {
                lines.push('<특강>');
            } else {
                let lectureNumber = currentLecture;
                if (useLectureCycles) {
                    const lectureDay = String(log.StudiedDay || log.studied_day || '').slice(0, 10);
                    let cycleIndex = 0;
                    monthlyLectureCycles.forEach((cycle, index) => {
                        if (cycle.payment_start && cycle.payment_start <= lectureDay) cycleIndex = index;
                    });
                    lectureNumber = cycleCounters[cycleIndex];
                    cycleCounters[cycleIndex] = lectureNumber + 1;
                    const cycleTotal = Number(monthlyLectureCycles[cycleIndex].total_lessons) || 0;
                    if (cycleTotal > 0 && cycleCounters[cycleIndex] > cycleTotal) cycleCounters[cycleIndex] = 1;
                }
                lines.push(`<${lectureNumber}강>`);
                currentLecture++;
                if (lectureCycle > 0 && currentLecture > lectureCycle) currentLecture = 1;
            }

            lines.push(`도서 : ${log._bookTitles.join(', ')}`);

            const dateStr = formatDateKorean(log.StudiedDay || log.studied_day || '');
            const lessonContent = log._lessonContents.join('\n');
            if (dateStr && lessonContent) {
                lines.push(`${dateStr} ${lessonContent}`);
            } else if (dateStr) {
                lines.push(`${dateStr}`);
            } else if (lessonContent) {
                lines.push(`${lessonContent}`);
            }
        });

        resultTextarea.value = lines.join('\n');
        monthlyReportManualEdit = false;
        hideMonthlyReportRegenerateNotice();
        setMonthlyReportSaveState(null);
        updateMonthlyReportSaveAvailability();
        if (!skipAutoLecture) updateMonthlyStartLecture(checkedLogItems);
    }

    function formatMonthlyAbsenceReason(reason) {
        const text = String(reason || '').trim().replace(/\s+/g, ' ');
        if (!text) return '수업 불참';
        return text.endsWith('수업 불참') ? text : `${text} 수업 불참`;
    }

    function isMonthlyReportBreak(log) {
        const title = String(log.BookTitle || log.book_title || log.Title || '').trim();
        const content = String(log.LessonContent || log.lesson_content || log.Description || '').trim();
        return title === '휴일' || title === '휴강'
            || (!title && /(?:^|\s)(?:휴일|휴강)[.!。]*$/.test(content));
    }

    async function updateMonthlyStartLecture(selectedLogs = getSelectedMonthlyLogs()) {
        const guide = document.getElementById('monthly-report-lecture-guide');
        const input = document.getElementById('monthly-report-start-lecture');
        const studentId = document.getElementById('monthly-report-student-select')?.value;
        const generalDates = selectedLogs
            .filter(log => !log.IsAbsence && !(log.IsSpecial || log.is_special) && !isMonthlyReportBreak(log))
            .map(log => String(log.StudiedDay || log.studied_day || '').slice(0, 10))
            .filter(Boolean)
            .sort();
        const requestSeq = ++monthlyLectureRequestSeq;
        if (!studentId || !generalDates.length) {
            monthlyLectureCycleLength = 0;
            monthlyLectureCycles = null;
            monthlyLectureStartIsAuto = false;
            if (guide) {
                guide.className = 'monthly-report-lecture-guide';
                guide.textContent = '학생과 일반 학습 기록을 선택하면 결제 이력에 맞춰 자동 계산됩니다.';
            }
            return;
        }
        if (guide) {
            guide.className = 'monthly-report-lecture-guide';
            guide.textContent = '결제 이력을 확인하여 강의 번호를 계산하는 중입니다...';
        }
        try {
            const params = new URLSearchParams({
                student_id: studentId,
                first_studied_day: generalDates[0],
                last_studied_day: generalDates[generalDates.length - 1]
            });
            const progress = await apiFetch(`/api/user/monthly-report/start-lecture?${params.toString()}`);
            if (requestSeq !== monthlyLectureRequestSeq) return;
            if (!progress.has_payment) {
                monthlyLectureCycleLength = 0;
                monthlyLectureCycles = null;
                monthlyLectureStartIsAuto = false;
                if (guide) {
                    guide.className = 'monthly-report-lecture-guide is-warning';
                    guide.textContent = '해당 수업일 이전의 결제 정보가 없어 입력값을 유지합니다.';
                }
                return;
            }
            const nextNumber = Number(progress.start_lecture_num) || 1;
            const cycleLength = Number(progress.total_lessons) || 0;
            monthlyLectureCycles = Array.isArray(progress.cycles) && progress.cycles.length > 1
                ? progress.cycles.map(cycle => ({
                    payment_start: String(cycle.payment_start || '').slice(0, 10),
                    start_num: Number(cycle.start_num) || 1,
                    total_lessons: Number(cycle.total_lessons) || 0
                }))
                : null;
            const cycleChanged = monthlyLectureCycleLength !== cycleLength || !monthlyLectureStartIsAuto;
            monthlyLectureCycleLength = cycleLength;
            monthlyLectureStartIsAuto = true;
            if (input && Number(input.value) !== nextNumber) {
                input.value = String(nextNumber);
                generateMonthlyReportText(true);
            } else if (cycleChanged) {
                generateMonthlyReportText(true);
            }
            if (guide) {
                guide.className = 'monthly-report-lecture-guide is-calculated';
                const cycleNote = cycleLength > 0 ? ` · 결제 ${cycleLength}회 기준이라 ${cycleLength}강 다음은 1강으로 다시 셈` : '';
                const boundaryNote = (Array.isArray(progress.cycles) && progress.cycles.length > 1)
                    ? ` · ${formatMonthlyReportMonth(String(progress.cycles[progress.cycles.length - 1].payment_start || '').slice(0, 7))} 결제부터 1강으로 다시 셈`
                    : '';
                guide.textContent = `현재 결제 시작일 ${progress.payment_start}부터 ${progress.used_before}회 수강 · ${nextNumber}강부터 시작${cycleNote}${boundaryNote}`;
            }
        } catch (err) {
            if (requestSeq !== monthlyLectureRequestSeq) return;
            monthlyLectureStartIsAuto = false;
            if (guide) {
                guide.className = 'monthly-report-lecture-guide is-warning';
                guide.textContent = '강의 번호를 자동 계산하지 못해 입력값을 유지합니다.';
            }
        }
    }

    const MONTHLY_REPORT_LOCKABLE_IDS = [
        'monthly-report-year-month', 'monthly-report-log-date-from', 'monthly-report-log-date-to',
        'monthly-report-start-lecture', 'btn-apply-monthly-log-period', 'btn-monthly-select-all',
        'btn-monthly-deselect-all', 'btn-fetch-monthly-logs', 'btn-save-monthly-draft', 'btn-save-monthly-completed'
    ];
    const MONTHLY_REPORT_LOCK_HINT = '완료로 저장한 월말보고는 사이트 관리자만 수정할 수 있습니다.';

    // 완료로 저장한 월말보고는 관리자를 제외하고 잠가 실수로 덮어쓰는 것을 막는다.
    function applyMonthlyReportLock(report) {
        const locked = !!(report && report.Status === 'completed' && !isSiteAdmin());
        monthlyReportLocked = locked;
        const setLocked = el => {
            if (!el) return;
            if (locked) {
                if (!el.disabled) el.dataset.lockDisabled = '1';
                el.disabled = true;
            } else if (el.dataset.lockDisabled === '1') {
                el.disabled = false;
                delete el.dataset.lockDisabled;
            }
        };
        MONTHLY_REPORT_LOCKABLE_IDS.forEach(id => setLocked(document.getElementById(id)));
        document.querySelectorAll('#monthly-report-logs-container .chk-log-include, #monthly-report-logs-container .report-log-type-select')
            .forEach(setLocked);
        const textarea = document.getElementById('monthly-report-result-text');
        if (textarea) {
            textarea.readOnly = locked;
            textarea.classList.toggle('is-locked', locked);
        }
        ['btn-save-monthly-draft', 'btn-save-monthly-completed'].forEach(id => {
            const button = document.getElementById(id);
            if (!button) return;
            if (locked) button.title = MONTHLY_REPORT_LOCK_HINT;
            else button.removeAttribute('title');
        });
        const notice = document.getElementById('monthly-report-lock-notice');
        if (notice) notice.classList.toggle('hidden', !locked);
        return locked;
    }

    function setMonthlyReportSaveState(report) {
        const state = document.getElementById('monthly-report-save-state');
        const badge = document.getElementById('monthly-report-status-badge');
        if (!state || !badge) return;
        badge.classList.remove('completed');
        if (!report) {
            state.textContent = currentMonthlyReportId ? '저장 후 내용이 변경되었습니다.' : '아직 저장되지 않은 문서입니다.';
            badge.classList.add('hidden');
            applyMonthlyReportLock(null);
            updateMonthlyReportDocumentLabel(null);
            return;
        }
        currentMonthlyReportId = report.Id;
        const completed = report.Status === 'completed';
        badge.textContent = completed ? '저장 완료' : '임시 저장';
        badge.classList.toggle('completed', completed);
        badge.classList.remove('hidden');
        const locked = applyMonthlyReportLock(report);
        const updatedAt = `${userName(report.UpdatedBy || report.CreatedBy)} · ${report.UpdatedAt || report.CreatedAt || ''} 수정`;
        state.textContent = locked ? `${updatedAt} · 사이트 관리자만 수정할 수 있습니다.` : updatedAt;
        updateMonthlyReportDocumentLabel(report);
    }

    function renderMonthlyReportLogItems(logs, selectAll = false) {
        const container = document.getElementById('monthly-report-logs-container');
        if (!container) return;
        if (!logs.length) {
            container.innerHTML = '<div class="empty-state-sm"><i class="fa-solid fa-folder-open"></i><p>포함된 학습 기록이 없습니다.</p></div>';
            return;
        }
        container.innerHTML = logs.map((log, idx) => {
            const isSpecial = !!(log.IsSpecial || log.is_special);
            const canChangeType = log.CanEdit === true && Number(log.row_id) > 0;
            const blockedReason = log.MutationBlockedReason || '원본 기록의 수정 권한을 확인하려면 기록을 다시 불러와 주세요.';
            const typeDisabledReason = monthlyReportLocked
                ? '완료로 저장한 월말보고는 수업 구분을 바꿀 수 없습니다.'
                : (canChangeType ? '' : blockedReason);
            return `
                <div class="report-log-item" data-index="${idx}">
                    <input type="checkbox" class="chk-log-include" id="chk-log-${idx}" ${selectAll ? 'checked' : ''}${monthlyReportLocked ? ' disabled' : ''}>
                    <div class="report-log-info">
                        <div class="report-log-header"><span class="report-log-date">${formatDateKorean(log.StudiedDay || log.studied_day)}</span>
                            ${log.IsAbsence ? '<span class="tag-badge warning">결석 · 강의 번호 제외</span>' : isMonthlyReportBreak(log) ? '<span class="tag-badge warning">휴일·휴강 · 강의 번호 제외</span>' : `
                                <label class="report-log-type-control" for="report-log-type-${idx}">수업 구분
                                    <select id="report-log-type-${idx}" class="form-control report-log-type-select" ${typeDisabledReason ? `disabled title="${escapeHtml(typeDisabledReason)}"` : ''}>
                                        <option value="general" ${isSpecial ? '' : 'selected'}>일반강의</option>
                                        <option value="special" ${isSpecial ? 'selected' : ''}>특강</option>
                                    </select>
                                </label>`}</div>
                        ${log.IsAbsence ? '' : `<div class="report-log-book">도서: ${escapeHtml(log.BookTitle || log.book_title || '도서 제목 미입력')}</div>`}
                        <div class="report-log-content">${escapeHtml(log.IsAbsence ? formatMonthlyAbsenceReason(log.AbsenceReason) : log.LessonContent || log.lesson_content || log.Description || '수업 내용 미입력')}</div>
                        ${!log.IsAbsence && !isMonthlyReportBreak(log) && !canChangeType ? `<div class="report-log-content">${escapeHtml(blockedReason)}</div>` : ''}
                    </div>
                </div>`;
        }).join('');
        container.querySelectorAll('.chk-log-include').forEach(chk => chk.addEventListener('change', () => generateMonthlyReportText()));
        container.querySelectorAll('.report-log-type-select').forEach(select => select.addEventListener('change', () => updateMonthlyReportLogType(select)));
        container.querySelectorAll('.report-log-item').forEach(item => item.addEventListener('click', e => {
            if (monthlyReportLocked) return;
            if (!e.target.closest('input, select, option, label')) {
                const chk = item.querySelector('.chk-log-include');
                chk.checked = !chk.checked;
                generateMonthlyReportText();
            }
        }));
    }

    async function updateMonthlyReportLogType(select) {
        const feedback = createActionFeedback(select);
        const logs = currentMonthlyLogs;
        const index = Number(select.closest('.report-log-item').dataset.index);
        const log = logs[index];
        const oldValue = (log.IsSpecial || log.is_special) ? 'special' : 'general';
        const isSpecial = select.value === 'special';
        const controls = Array.from(document.querySelectorAll('#monthly-report-logs-container .report-log-type-select'))
            .filter(control => logs[Number(control.closest('.report-log-item').dataset.index)].row_id === log.row_id);
        controls.forEach(control => { control.disabled = true; });
        monthlyLogTypeSavingCount++;
        try {
            await apiFetch(`/api/user/studylogs/${log.row_id}`, {
                method: 'PUT', body: JSON.stringify({ data: { IsSpecial: isSpecial ? 1 : 0 } })
            });
            // 같은 원본이 도서 조인으로 여러 번 표시되어도 모든 스냅샷을 함께 갱신한다.
            logs.filter(item => !item.IsAbsence && item.row_id === log.row_id).forEach(item => {
                item.IsSpecial = isSpecial;
                item.is_special = isSpecial;
            });
            if (currentMonthlyLogs === logs) {
                document.querySelectorAll('#monthly-report-logs-container .report-log-type-select').forEach(control => {
                    const item = logs[Number(control.closest('.report-log-item').dataset.index)];
                    if (item.row_id === log.row_id) control.value = isSpecial ? 'special' : 'general';
                });
                generateMonthlyReportText();
            }
            feedback.show('원본 학습 기록의 수업 구분을 변경했습니다. 기존에 저장한 월말 보고 문구는 자동 변경되지 않습니다.', 'success');
        } catch (err) {
            controls.forEach(control => { control.value = oldValue; });
            feedback.show(`수업 구분 변경 실패: ${err.message}`, 'error');
        } finally {
            controls.forEach(control => { control.disabled = false; });
            monthlyLogTypeSavingCount--;
        }
    }

    async function loadMonthlyReportLogs(options = {}) {
        const selectAll = options.selectAll !== false;
        const feedback = createActionFeedback();
        const studentSelect = document.getElementById('monthly-report-student-select');
        const container = document.getElementById('monthly-report-logs-container');
        const dateFromInput = document.getElementById('monthly-report-log-date-from');
        const dateToInput = document.getElementById('monthly-report-log-date-to');

        if (!studentSelect || !container) return;

        const studentId = studentSelect.value;
        if (!studentId) {
            feedback.show('학생을 선택해 주세요.', 'warning');
            return;
        }

        const dateFrom = dateFromInput ? dateFromInput.value : '';
        const dateTo = dateToInput ? dateToInput.value : '';
        if (dateFrom && dateTo && dateFrom > dateTo) {
            feedback.show('학습 시작일은 종료일보다 늦을 수 없습니다.', 'warning');
            return;
        }

        container.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 학습 기록 불러오는 중...</div>';
        currentMonthlyLogs = [];

        try {
            const params = new URLSearchParams({ student_id: studentId });
            if (dateFrom) params.set('date_from', dateFrom);
            if (dateTo) params.set('date_to', dateTo);
            const res = await apiFetch(`/api/user/monthly-report/studylogs?${params.toString()}`);
            currentMonthlyLogs = [
                ...(res.logs || []),
                ...(res.absences || []).map(absence => ({ ...absence, IsAbsence: true }))
            ].sort((a, b) => String(b.StudiedDay || '').localeCompare(String(a.StudiedDay || '')));

            if (currentMonthlyLogs.length === 0) {
                container.innerHTML = `
                    <div class="empty-state-sm">
                        <i class="fa-solid fa-folder-open"></i>
                        <p>선택한 기간에 등록된 학습 기록이나 결석 내역이 없습니다.</p>
                    </div>
                `;
                generateMonthlyReportText(false, true);
                return;
            }

            renderMonthlyReportLogItems(currentMonthlyLogs, selectAll);

            generateMonthlyReportText(false, true);

        } catch (err) {
            feedback.show(err.message, 'error');
            container.innerHTML = `<div class="alert alert-danger">학습 기록 로딩 실패: ${err.message}</div>`;
        }
    }

    async function loadMonthlyReportStudentOptions(selectedStudentId) {
        const select = document.getElementById('monthly-report-student-select');
        if (!select) return;
        const selectedOption = Array.from(select.options).find(option => option.value === String(selectedStudentId));
        try {
            const data = await apiFetch('/api/user/students-options?monthly_report_order=true');
            const students = data.students || [];
            if (students.length === 0 && !selectedOption) {
                select.innerHTML = '<option value="">등록된 학생이 없습니다</option>';
                return;
            }
            let html = '<option value="">-- 학생을 선택하세요 --</option>';
            students.forEach(s => {
                const sId = s.row_id || s.Id;
                const name = escapeHtml(s.Name || '이름 없음');
                const sex = formatSex(s.Sex);
                html += `<option value="${sId}" data-student-name="${name}">${name} (${sex}) - 학년 ${formatGrade(s.Grade)}, 추천 ${s.Referrer ? formatReferrer(s.Referrer) : '미입력'} [#${sId}]</option>`;
            });
            select.innerHTML = html;
            if (selectedStudentId) {
                // 상세에서 선택한 종료 학생도 저장 후 선택 상태를 유지한다.
                if (selectedOption && !students.some(s => String(s.row_id || s.Id) === String(selectedStudentId))) {
                    select.appendChild(selectedOption);
                }
                select.value = selectedStudentId;
            }
        } catch (err) {
            select.innerHTML = `<option value="">학생 로딩 실패: ${err.message}</option>`;
        }
    }

    let monthlyTuitionRequestSeq = 0;

    // 선택 학생의 수업료 결제 이력을 결제 이력 조회와 같은 항목으로 보여 준다(staff 전용).
    async function loadMonthlyReportTuitionSummary() {
        const panel = document.getElementById('monthly-report-tuition-summary');
        const body = document.getElementById('monthly-report-tuition-body');
        if (!panel || !body) return;
        const studentSelect = document.getElementById('monthly-report-student-select');
        const studentId = studentSelect ? studentSelect.value : '';
        const seq = ++monthlyTuitionRequestSeq;
        if (!studentId || !isStaff()) {
            panel.classList.add('hidden');
            body.innerHTML = '';
            return;
        }
        panel.classList.remove('hidden');
        body.innerHTML = '<p class="monthly-tuition-summary-note">결제 이력을 불러오는 중입니다.</p>';
        try {
            const data = await apiFetch(`/api/user/tuition-payments?student_id=${encodeURIComponent(studentId)}&include_progress=true&include_ended=true`);
            if (seq !== monthlyTuitionRequestSeq) return;
            const payments = data.payments || [];
            if (!payments.length) {
                body.innerHTML = '<p class="monthly-tuition-summary-note">등록된 결제 이력이 없습니다.</p>';
                return;
            }
            const rows = payments.slice(0, 5).map(payment => `
                <tr>
                    <td class="monthly-tuition-date">${escapeHtml(payment.StartDate || '-')}</td>
                    <td class="monthly-tuition-date">${escapeHtml(payment.PaidDate || '-')}</td>
                    <td>${escapeHtml(payment.ClassType || '미지정')}</td>
                    <td><div class="tuition-lesson-status"><span>${Number(payment.PaidLessons) || 0}회 / ${Number(payment.ServiceLessons) || 0}회</span>${tuitionPaymentProgressDisplay(payment)}</div></td>
                </tr>`).join('');
            body.innerHTML = `
                <div class="monthly-tuition-table-wrap">
                    <table class="monthly-tuition-table">
                        <thead><tr><th>차시 시작일</th><th>결제일</th><th>반</th><th>결제 / 서비스</th></tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                <p class="monthly-tuition-summary-note">잔여 차시는 특강을 제외한 일반 수업 수강 기준입니다.${payments.length > 5 ? ' 최근 5건만 보여 주며 전체 이력은 결제 이력 조회에서 볼 수 있습니다.' : ''}</p>`;
        } catch (err) {
            if (seq !== monthlyTuitionRequestSeq) return;
            body.innerHTML = `<p class="monthly-tuition-summary-note">결제 이력을 불러오지 못했습니다: ${escapeHtml(err.message)}</p>`;
        }
    }

    let monthlySurveyRequestSeq = 0;

    // 선택 학생의 최근 설문 응답을 참고용으로 보여 준다(자동으로 문구에 넣지 않는다).
    async function loadMonthlyReportSurveySummary() {
        const panel = document.getElementById('monthly-report-survey-summary');
        const body = document.getElementById('monthly-report-survey-body');
        if (!panel || !body) return;
        const studentSelect = document.getElementById('monthly-report-student-select');
        const studentId = studentSelect ? studentSelect.value : '';
        const seq = ++monthlySurveyRequestSeq;
        if (!studentId) {
            panel.classList.add('hidden');
            body.innerHTML = '';
            return;
        }
        panel.classList.remove('hidden');
        body.innerHTML = '<p class="monthly-tuition-summary-note">설문 응답을 불러오는 중입니다.</p>';
        try {
            const data = await apiFetch(`/api/user/students/${encodeURIComponent(studentId)}/survey-responses?limit=3`);
            if (seq !== monthlySurveyRequestSeq) return;
            const items = data.items || [];
            if (!items.length) {
                panel.classList.add('hidden');
                body.innerHTML = '';
                return;
            }
            body.innerHTML = items.map(item => `
                <div class="monthly-survey-item">
                    <div class="monthly-survey-head">
                        <b>${escapeHtml(item.survey_title || '설문')}</b>
                        <span>${escapeHtml(String(item.submitted_at || '').slice(0, 10))}</span>
                    </div>
                    ${(item.answers || []).map(answer => `
                        <div class="monthly-survey-answer">
                            <span>${escapeHtml(answer.prompt)}</span>
                            <b>${escapeHtml(answer.text || '응답 없음')}</b>
                        </div>`).join('')}
                </div>`).join('')
                + '<p class="monthly-tuition-summary-note">문자에 쓸 참고용입니다. 문구에 자동으로 들어가지는 않습니다.</p>';
        } catch (err) {
            if (seq !== monthlySurveyRequestSeq) return;
            panel.classList.add('hidden');
            body.innerHTML = '';
        }
    }

    async function setMonthlyReportDefaultLogPeriod() {
        const dateFromInput = document.getElementById('monthly-report-log-date-from');
        const dateToInput = document.getElementById('monthly-report-log-date-to');
        if (!dateFromInput || !dateToInput || dateFromInput.value || dateToInput.value) return;

        try {
            const data = await apiFetch('/api/user/monthly-report/default-period');
            dateFromInput.value = data.date_from || '';
            dateToInput.value = data.date_to || '';
            const yearMonthInput = document.getElementById('monthly-report-year-month');
            if (yearMonthInput && !yearMonthInput.value && data.date_to) {
                yearMonthInput.value = data.date_to.slice(0, 7);
            }
        } catch (err) {
            console.warn('월말보고 기본 조회 기간을 불러오지 못했습니다.', err);
        }
    }

    async function initMonthlyReportView(preselectStudentId) {
        const startLectureInput = document.getElementById('monthly-report-start-lecture');

        applyMonthlyReportLock(null);

        if (startLectureInput && !startLectureInput.value) {
            startLectureInput.value = '1';
        }

        await Promise.all([
            loadMonthlyReportStudentOptions(preselectStudentId),
            setMonthlyReportDefaultLogPeriod()
        ]);

        updateMonthlyReportDocumentLabel(null);
        updateMonthlyReportSaveAvailability();

        // 수업 종료 학생은 students-options(기본 exclude)에 없으므로,
        // 상세 모달에서 넘어온 preselectStudentId가 셀렉트에 없으면
        // 해당 학생을 직접 조회해 "(수업 종료)" 옵션으로 추가한다.
        if (preselectStudentId) {
            const select = document.getElementById('monthly-report-student-select');
            if (select && select.value !== String(preselectStudentId)) {
                try {
                    const data = await apiFetch(`/api/user/students/${preselectStudentId}`);
                    const s = data.student;
                    const sId = s.row_id || s.Id;
                    const opt = document.createElement('option');
                    opt.value = String(sId);
                    opt.dataset.studentName = s.Name || '이름 없음';
                    opt.textContent = `${s.Name || '이름 없음'} (${formatSex(s.Sex)}) - 학년 ${formatGrade(s.Grade)}, 추천 ${s.Referrer ? formatReferrer(s.Referrer) : '미입력'} (수업 종료) [#${sId}]`;
                    select.appendChild(opt);
                    select.value = String(sId);
                } catch (e) {
                    /* 조용히 무시 */
                }
            }
        }

        if (preselectStudentId) {
            await loadMonthlyReportLogs();
        }
        await loadMonthlyReportTuitionSummary();
        await loadMonthlyReportSurveySummary();
        await loadSavedMonthlyReports();
    }

    function getSelectedMonthlyLogs() {
        const selected = [];
        document.querySelectorAll('#monthly-report-logs-container .report-log-item').forEach(row => {
            const checkbox = row.querySelector('.chk-log-include');
            const index = Number(row.dataset.index);
            if (checkbox && checkbox.checked && currentMonthlyLogs[index]) selected.push(currentMonthlyLogs[index]);
        });
        return selected;
    }

    async function saveMonthlyReport(status) {
        const feedback = createActionFeedback();
        if (monthlyReportLocked) return feedback.show(MONTHLY_REPORT_LOCK_HINT, 'warning');
        if (monthlyLogTypeSavingCount) return feedback.show('수업 구분 저장이 끝난 후 월말 보고를 저장해 주세요.', 'warning');
        const studentId = document.getElementById('monthly-report-student-select')?.value;
        const yearMonth = document.getElementById('monthly-report-year-month')?.value;
        const content = document.getElementById('monthly-report-result-text')?.value.trim();
        if (!studentId) return feedback.show('학생을 선택해 주세요.', 'warning');
        if (!yearMonth) return feedback.show('저장할 보고 월을 선택해 주세요.', 'warning');
        if (!currentMonthlyReportId && monthlyReportReferenceList.some(report => String(report.ReportYearMonth) === yearMonth)) {
            return feedback.show(`${formatMonthlyReportMonth(yearMonth)} 문서가 이미 있습니다. [지난 보고 수정]으로 열어 수정해 주세요.`, 'warning');
        }
        if (!content) return feedback.show('저장할 문자 내용을 입력해 주세요.', 'warning');
        if (!getSelectedMonthlyLogs().length && !currentMonthlyReportId) return feedback.show('포함할 학습 기록이나 결석 내역을 선택해 주세요.', 'warning');
        const buttons = [document.getElementById('btn-save-monthly-draft'), document.getElementById('btn-save-monthly-completed')];
        buttons.forEach(button => { if (button) button.disabled = true; });
        try {
            const data = await apiFetch('/api/user/monthly-reports', {
                method: 'POST',
                body: JSON.stringify({
                    student_id: Number(studentId), report_year_month: yearMonth,
                    start_lecture_num: Number(document.getElementById('monthly-report-start-lecture')?.value) || 1,
                    logs: getSelectedMonthlyLogs(), content, status
                })
            });
            setMonthlyReportSaveState(data.report);
            feedback.show(status === 'completed' ? '월말보고를 저장 완료했습니다.' : '월말보고를 임시 저장했습니다.', 'success');
            await loadSavedMonthlyReports();
            await loadMonthlyReportStudentOptions(studentId);
        } catch (err) {
            feedback.show(`월말보고 저장 실패: ${err.message}`, 'error');
        } finally {
            buttons.forEach(button => { if (button) button.disabled = monthlyReportLocked; });
            updateMonthlyReportSaveAvailability();
        }
    }

    async function loadSavedMonthlyReports() {
        const select = document.getElementById('monthly-report-history-select');
        const studentId = document.getElementById('monthly-report-student-select')?.value;
        monthlyReportReferenceList = [];
        monthlyReportReference = null;
        if (!studentId) {
            renderMonthlyReportReference(null);
            updateMonthlyReportDraftButton();
            if (select) {
                select.innerHTML = '<option value="">학생을 선택해 주세요.</option>';
                select.disabled = true;
            }
            toggleMonthlyReportHistoryPicker(false);
            return;
        }
        if (select) {
            select.innerHTML = '<option value="">저장 목록을 불러오는 중...</option>';
            select.disabled = true;
        }
        try {
            const data = await apiFetch(`/api/user/monthly-reports?student_id=${encodeURIComponent(studentId)}`);
            monthlyReportReferenceList = data.reports || [];
            const current = currentMonthlyReportId
                ? monthlyReportReferenceList.find(report => Number(report.Id) === Number(currentMonthlyReportId))
                : null;
            monthlyReportReference = current || monthlyReportReferenceList[0] || null;
            renderMonthlyReportReference(monthlyReportReference);
            updateMonthlyReportDraftButton();
            if (select) {
                if (!monthlyReportReferenceList.length) {
                    select.innerHTML = '<option value="">저장된 월말보고가 없습니다.</option>';
                    select.disabled = true;
                } else {
                    select.innerHTML = '<option value="">저장된 기록을 선택하세요.</option>' + monthlyReportReferenceList.map(report => {
                        const status = report.Status === 'completed' ? '완료' : '임시';
                        const updatedAt = String(report.UpdatedAt || report.CreatedAt || '').slice(0, 16);
                        return `<option value="${report.Id}">${escapeHtml(report.ReportYearMonth)} · ${status} · ${escapeHtml(updatedAt)}</option>`;
                    }).join('');
                    select.disabled = false;
                    if (monthlyReportReference) select.value = String(monthlyReportReference.Id);
                }
            }
            toggleMonthlyReportHistoryPicker(monthlyReportReferenceList.length > 1);
        } catch (err) {
            renderMonthlyReportReference(null);
            if (select) {
                select.innerHTML = `<option value="">저장 목록 로딩 실패: ${escapeHtml(err.message)}</option>`;
                select.disabled = true;
            }
        }
    }

    function toggleMonthlyReportHistoryPicker(show) {
        const picker = document.getElementById('monthly-report-history-picker');
        if (!picker) return;
        picker.classList.toggle('hidden', !show);
    }

    // 가장 최근 달의 임시 저장 문서를 찾는다(완료 문서는 이어서 쓸 수 없다).
    function pickLatestMonthlyDraft(reports) {
        return (reports || []).find(report => (report.Status || 'draft') !== 'completed') || null;
    }

    function updateMonthlyReportDraftButton() {
        const button = document.getElementById('btn-resume-monthly-draft');
        if (!button) return;
        const draft = pickLatestMonthlyDraft(monthlyReportReferenceList);
        button.classList.toggle('hidden', !draft);
        button.disabled = !draft;
        if (draft) button.title = `${formatMonthlyReportMonth(draft.ReportYearMonth)} 임시 저장 문서를 이어서 수정합니다.`;
        else button.removeAttribute('title');
    }

    // 지난 보고 목록만 다시 불러온다. 학생 선택과 작성 중인 문구는 그대로 둔다.
    async function refreshMonthlyReportReference() {
        const feedback = createActionFeedback();
        const studentSelect = document.getElementById('monthly-report-student-select');
        const previewTextarea = document.getElementById('monthly-report-result-text');
        const studentId = studentSelect ? studentSelect.value : '';
        const previewText = previewTextarea ? previewTextarea.value : '';

        await loadSavedMonthlyReports();

        // 목록을 다시 읽는 사이 학생 선택이 비워졌다면 원래 학생으로 되돌리고 그 학생 기준으로 다시 읽는다.
        if (studentSelect && studentId && studentSelect.value !== studentId) {
            const hasOption = Array.from(studentSelect.options).some(option => option.value === studentId);
            if (hasOption) {
                studentSelect.value = studentId;
                await loadSavedMonthlyReports();
            }
        }
        // 어떤 이유로든 선택이 풀렸다면 마지막으로 한 번 더 되돌린다.
        if (studentSelect && studentId && studentSelect.value !== studentId
            && Array.from(studentSelect.options).some(option => option.value === studentId)) {
            studentSelect.value = studentId;
        }
        // 작성 중인 문구가 사라졌다면 되살린다.
        if (previewTextarea && previewText && !previewTextarea.value.trim()) {
            previewTextarea.value = previewText;
        }
        feedback.show('지난 보고를 새로 불러왔습니다. 선택한 학생과 작성 중인 내용은 그대로 두었습니다.', 'success');
    }

    function formatMonthlyReportMonth(yearMonth) {
        const value = String(yearMonth || '').trim();
        const match = value.match(/^(\d{4})-(\d{2})$/);
        return match ? `${match[1]}년 ${Number(match[2])}월` : value;
    }

    // 오늘 기준 이번 달(Y-M). 이번 달 보고 작성은 참고한 문서의 다음 달이 아니라 항상 이번 달을 쓴다.
    function currentYearMonth() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }

    // 보고 월을 문자 표기(12월)로 바꾼다. 저장 월과 문자 표기는 같은 달이다.
    function monthlyReportMonthText(yearMonth) {
        const match = String(yearMonth || '').trim().match(/^\d{4}-(\d{2})$/);
        if (match) return `${Number(match[1])}월`;
        return `${new Date().getMonth() + 1}월`;
    }

    function lastDayOfYearMonth(yearMonth) {
        const match = String(yearMonth || '').trim().match(/^(\d{4})-(\d{2})$/);
        if (!match) return '';
        const base = new Date(Number(match[1]), Number(match[2]), 0);
        return `${match[1]}-${match[2]}-${String(base.getDate()).padStart(2, '0')}`;
    }

    // 보고 월을 바꾸면 학습 기간을 그 달 1일~말일로 맞추고, 필요하면 기록을 다시 불러온다.
    function applyMonthlyReportMonthPeriod(options = {}) {
        const yearMonthInput = document.getElementById('monthly-report-year-month');
        const fromInput = document.getElementById('monthly-report-log-date-from');
        const toInput = document.getElementById('monthly-report-log-date-to');
        const yearMonth = yearMonthInput ? yearMonthInput.value : '';
        if (!/^\d{4}-\d{2}$/.test(yearMonth)) return false;
        if (fromInput) fromInput.value = `${yearMonth}-01`;
        if (toInput) toInput.value = lastDayOfYearMonth(yearMonth);
        updateMonthlyReportDocumentLabel(null);
        if (options.reload !== false) reloadMonthlyReportLogsForMonth();
        return true;
    }

    // 문구를 직접 고친 상태면 자동 조회를 건너뛰고 [기록 불러오기]를 직접 누르게 한다.
    function reloadMonthlyReportLogsForMonth() {
        if (monthlyReportManualEdit) return;
        const studentId = document.getElementById('monthly-report-student-select')?.value;
        if (!studentId) return;
        loadMonthlyReportLogs({ selectAll: true });
    }

    // 미리보기 패널에 지금 작성 중인 문서(또는 새 보고서)의 대상을 표시한다.
    function updateMonthlyReportDocumentLabel(report) {
        const label = document.getElementById('monthly-report-document-label');
        if (!label) return;
        const yearMonth = (report && report.ReportYearMonth) || document.getElementById('monthly-report-year-month')?.value || '';
        const monthText = formatMonthlyReportMonth(yearMonth);
        if (!report) {
            if (currentMonthlyReportId) {
                label.textContent = `${monthText} 문서 수정 중`;
            } else {
                label.textContent = monthText ? `새 보고서 · ${monthText}` : '새 보고서';
            }
            return;
        }
        const status = report.Status === 'completed' ? '완료' : '임시';
        label.textContent = `${monthText} · ${status} 문서`;
    }

    function showMonthlyReportRegenerateNotice() {
        const notice = document.getElementById('monthly-report-regenerate-notice');
        if (notice) notice.classList.remove('hidden');
    }

    function hideMonthlyReportRegenerateNotice() {
        const notice = document.getElementById('monthly-report-regenerate-notice');
        if (notice) notice.classList.add('hidden');
    }

    // 선택한 차시가 없으면 머리말만 있는 문구를 저장하지 않도록 버튼을 잠근다.
    // 이미 저장된 문서를 여는 경우에는 기존 문구를 고쳐 다시 저장할 수 있어야 한다.
    function updateMonthlyReportSaveAvailability() {
        const hasSelection = getSelectedMonthlyLogs().length > 0 || !!currentMonthlyReportId;
        ['btn-save-monthly-draft', 'btn-save-monthly-completed'].forEach(id => {
            const button = document.getElementById(id);
            if (!button || monthlyReportLocked) return;
            button.disabled = !hasSelection;
            if (hasSelection) button.removeAttribute('title');
            else button.title = '포함할 학습 기록이나 결석 내역을 선택해 주세요.';
        });
    }

    // 학생의 최근 저장 보고는 참고용으로만 보여 준다(편집 대상이 아니다).
    function renderMonthlyReportReference(report) {
        const body = document.getElementById('monthly-report-reference-body');
        const copyButton = document.getElementById('btn-copy-monthly-reference');
        const editButton = document.getElementById('btn-edit-monthly-report');
        const newButton = document.getElementById('btn-new-monthly-report');
        if (!body) return;
        const studentId = document.getElementById('monthly-report-student-select')?.value || '';
        if (newButton) newButton.disabled = !studentId;
        if (!report) {
            body.innerHTML = '<p class="monthly-report-reference-note">학생을 선택하면 가장 최근에 저장한 보고를 여기에 보여 줍니다.</p>';
            if (copyButton) copyButton.disabled = true;
            if (editButton) editButton.disabled = true;
            return;
        }
        if (copyButton) copyButton.disabled = false;
        const statusText = report.Status === 'completed' ? '완료' : '임시';
        // 완료 문서는 사이트 관리자만 고칠 수 있다. 그 외에는 열람과 새 보고서 작성만 한다.
        const lockedForMe = report.Status === 'completed' && !isSiteAdmin();
        if (editButton) {
            editButton.disabled = lockedForMe;
            if (lockedForMe) editButton.title = MONTHLY_REPORT_LOCK_HINT;
            else editButton.removeAttribute('title');
        }
        const updatedAt = `${userName(report.UpdatedBy || report.CreatedBy)} · ${report.UpdatedAt || report.CreatedAt || ''} 수정`;
        const guideNote = lockedForMe
            ? '참고용입니다. 완료로 저장한 보고는 사이트 관리자만 수정할 수 있어 이 문구는 변경되지 않습니다. 새 보고서는 [이번 달 보고 작성]으로 시작합니다.'
            : (report.Status === 'completed'
                ? '참고용입니다. 이 문구는 수정되지 않습니다. 새 보고서는 [이번 달 보고 작성]으로 시작하고, 고쳐야 할 때만 [지난 보고 수정]을 씁니다.'
                : '임시 저장 문서입니다. 선생님 누구나 이어서 수정하고 다시 저장할 수 있습니다. 새 보고서는 [이번 달 보고 작성]으로 시작합니다.');
        body.innerHTML = `
            <div class="monthly-report-reference-meta">
                <span class="tag-badge${report.Status === 'completed' ? ' success' : ''}">${statusText}</span>
                <span>${escapeHtml(formatMonthlyReportMonth(report.ReportYearMonth))} 보고</span>
                <span>${escapeHtml(updatedAt)}</span>
            </div>
            <pre class="monthly-report-reference-content">${escapeHtml(report.Content || '문구가 비어 있습니다.')}</pre>
            <p class="monthly-report-reference-note">${guideNote}</p>`;
    }

    // 지난 보고를 참고한 뒤 같은 학생의 다음 달 보고서를 새로 시작한다.
    // 지정한 달로 보고서를 새로 시작한다. allowExisting=false면 그 달 문서가 이미 있을 때 시작하지 않는다.
    async function startMonthlyReportForMonth(targetMonth, options = {}) {
        const allowExisting = options.allowExisting !== false;
        const feedback = createActionFeedback();
        const studentId = document.getElementById('monthly-report-student-select')?.value || '';
        if (!studentId) return feedback.show('학생을 선택해 주세요.', 'warning');
        if (!targetMonth) return feedback.show('보고 월을 선택해 주세요.', 'warning');

        {
            const existing = monthlyReportReferenceList.find(report => String(report.ReportYearMonth) === targetMonth);
            if (existing) {
                // 마법사에서 고른 달에 문서가 이미 있으면 덮어쓰지 않고 시작도 하지 않는다.
                if (!allowExisting) {
                    monthlyReportReference = existing;
                    renderMonthlyReportReference(existing);
                    updateMonthlyReportDraftButton();
                    feedback.show(`${formatMonthlyReportMonth(targetMonth)} 문서가 이미 있습니다. 다른 달을 고르거나 [지난 보고 수정]으로 이어서 수정해 주세요.`, 'warning');
                    return;
                }
                // 완료 문서는 사이트 관리자만 수정할 수 있으므로 그 외에는 편집기로 열지 않는다.
                if (existing.Status === 'completed' && !isSiteAdmin()) {
                    monthlyReportReference = existing;
                    renderMonthlyReportReference(existing);
                    feedback.show(`${formatMonthlyReportMonth(targetMonth)} 보고서는 이미 완료되어 사이트 관리자만 수정할 수 있습니다.`, 'warning');
                    return;
                }
                await loadSavedMonthlyReport(existing.Id);
                feedback.show(`${formatMonthlyReportMonth(targetMonth)} 보고서가 이미 있어 불러왔습니다. 이어서 수정해 주세요.`, 'warning');
                return;
            }
        }

        if (targetMonth) {
            const yearMonthInput = document.getElementById('monthly-report-year-month');
            const dateFromInput = document.getElementById('monthly-report-log-date-from');
            const dateToInput = document.getElementById('monthly-report-log-date-to');
            if (yearMonthInput) yearMonthInput.value = targetMonth;
            if (dateFromInput) dateFromInput.value = `${targetMonth}-01`;
            if (dateToInput) dateToInput.value = lastDayOfYearMonth(targetMonth);
        }

        currentMonthlyReportId = null;
        monthlyReportManualEdit = false;
        monthlyLectureStartIsAuto = false;
        monthlyLectureCycleLength = 0;
        monthlyLectureCycles = null;
        hideMonthlyReportRegenerateNotice();
        const startLectureInput = document.getElementById('monthly-report-start-lecture');
        if (startLectureInput) startLectureInput.value = '1';
        const resultTextarea = document.getElementById('monthly-report-result-text');
        if (resultTextarea) resultTextarea.value = '';
        setMonthlyReportSaveState(null);
        await loadMonthlyReportLogs({ selectAll: true });
        const monthText = formatMonthlyReportMonth(targetMonth);
        feedback.show(`${monthText ? monthText + ' ' : ''}보고서를 새로 시작했습니다. 포함할 수업을 확인해 주세요.`, 'success');
    }

    function startNewMonthlyReport() {
        return startMonthlyReportForMonth(currentYearMonth(), { allowExisting: true });
    }

    // 보고서를 시작할 달을 골라 왼쪽 설정을 대신 채우는 마법사.
    function updateMonthlyStartMonthPreview() {
        const input = document.getElementById('monthly-start-month');
        const summary = document.getElementById('monthly-start-month-summary');
        const warning = document.getElementById('monthly-start-month-warning');
        const confirmButton = document.getElementById('btn-confirm-monthly-start');
        if (!input || !summary) return;
        const month = input.value;
        if (!month) {
            summary.textContent = '보고 월을 선택해 주세요.';
            if (confirmButton) confirmButton.disabled = true;
            if (warning) warning.classList.add('hidden');
            return;
        }
        summary.innerHTML = `보고 월 <strong>${escapeHtml(formatMonthlyReportMonth(month))}</strong><br>` +
            ` 문자 표기 <strong>${escapeHtml(monthlyReportMonthText(month))} 수업보고드립니다^^</strong><br>` +
            ` 학습 기간 <strong>${escapeHtml(month)}-01 ~ ${escapeHtml(lastDayOfYearMonth(month))}</strong>`;
        const existing = monthlyReportReferenceList.find(report => String(report.ReportYearMonth) === month);
        if (warning) {
            if (existing) {
                const statusText = existing.Status === 'completed' ? '완료' : '임시';
                warning.textContent = `${formatMonthlyReportMonth(month)} ${statusText} 문서가 이미 있습니다. 다른 달을 고르거나 [지난 보고 수정]으로 이어서 수정해 주세요.`;
                warning.classList.remove('hidden');
            } else {
                warning.classList.add('hidden');
            }
        }
        if (confirmButton) confirmButton.disabled = !!existing;
    }

    function openMonthlyStartPicker() {
        const studentId = document.getElementById('monthly-report-student-select')?.value || '';
        if (!studentId) return createActionFeedback().show('학생을 선택해 주세요.', 'warning');
        const modal = document.getElementById('modal-monthly-start');
        const input = document.getElementById('monthly-start-month');
        if (input) input.value = currentYearMonth();
        updateMonthlyStartMonthPreview();
        if (modal) modal.classList.remove('hidden');
        input?.focus();
    }

    function closeMonthlyStartPicker() {
        document.getElementById('modal-monthly-start')?.classList.add('hidden');
    }

    function copyMonthlyReportReference() {
        const feedback = createActionFeedback();
        const content = monthlyReportReference && monthlyReportReference.Content ? monthlyReportReference.Content : '';
        if (!content.trim()) return feedback.show('복사할 지난 보고 문구가 없습니다.', 'warning');
        navigator.clipboard.writeText(content).then(() => {
            feedback.show('지난 보고 문구를 클립보드에 복사했습니다.', 'success');
        }).catch(err => feedback.show(`복사 실패: ${err.message}`, 'error'));
    }

    async function loadSavedMonthlyReport(reportId) {
        const feedback = createActionFeedback();
        try {
            const data = await apiFetch(`/api/user/monthly-reports/${reportId}`);
            const report = data.report;
            // 완료 문서는 사이트 관리자만 수정한다. 그 외에는 참고 패널로만 보여 준다.
            if (report.Status === 'completed' && !isSiteAdmin()) {
                monthlyReportReference = report;
                renderMonthlyReportReference(report);
                feedback.show('완료로 저장한 월말보고는 사이트 관리자만 수정할 수 있습니다. 참고로만 볼 수 있습니다.', 'warning');
                return;
            }
            document.getElementById('monthly-report-year-month').value = report.ReportYearMonth || '';
            document.getElementById('monthly-report-start-lecture').value = report.StartLectureNum || 1;
            monthlyLectureStartIsAuto = false; // 저장된 문서의 강의 번호를 그대로 유지한다.
            monthlyLectureCycles = null;
            currentMonthlyLogs = report.StudyLogSnapshot || [];
            // 저장 당시 조회한 기간을 복원해 화면의 기간과 목록이 어긋나지 않게 한다.
            const studiedDays = currentMonthlyLogs
                .map(log => String(log.StudiedDay || log.studied_day || '').slice(0, 10))
                .filter(Boolean)
                .sort();
            if (studiedDays.length) {
                document.getElementById('monthly-report-log-date-from').value = studiedDays[0];
                document.getElementById('monthly-report-log-date-to').value = studiedDays[studiedDays.length - 1];
            }
            setMonthlyReportSaveState(report);
            renderMonthlyReportLogItems(currentMonthlyLogs, true);
            document.getElementById('monthly-report-result-text').value = report.Content || '';
            monthlyReportManualEdit = false;
            monthlyLectureRequestSeq++; // 불러온 문구를 늦게 도착한 자동 계산이 덮어쓰지 않게 한다.
            hideMonthlyReportRegenerateNotice();
            updateMonthlyReportDocumentLabel(report);
            updateMonthlyReportSaveAvailability();
            feedback.show('저장된 월말보고를 불러왔습니다. 문구를 고쳐 다시 저장할 수 있습니다.', 'success');
        } catch (err) {
            feedback.show(`월말보고 불러오기 실패: ${err.message}`, 'error');
        }
    }

    // Attach Monthly Report Control Listeners
    const btnFetchMonthlyLogs = document.getElementById('btn-fetch-monthly-logs');
    if (btnFetchMonthlyLogs) {
        btnFetchMonthlyLogs.addEventListener('click', () => loadMonthlyReportLogs());
    }

    const studentSelectEl = document.getElementById('monthly-report-student-select');
    if (studentSelectEl) {
        studentSelectEl.addEventListener('change', () => {
            currentMonthlyReportId = null;
            monthlyReportManualEdit = false;
            hideMonthlyReportRegenerateNotice();
            setMonthlyReportSaveState(null);
            if (studentSelectEl.value) {
                const selectedId = studentSelectEl.value;
                monthlyStudentSelectionSave = monthlyStudentSelectionSave
                    .then(() => apiFetch(`/api/user/monthly-report/recent-students/${encodeURIComponent(selectedId)}`, { method: 'POST' }))
                    .catch(err => createActionFeedback().show(`최근 학생 선택 저장 실패: ${err.message}`, 'error'));
                loadMonthlyReportLogs({ selectAll: true });
            } else {
                generateMonthlyReportText();
            }
            loadSavedMonthlyReports();
            loadMonthlyReportTuitionSummary();
            loadMonthlyReportSurveySummary();
        });
    }

    const btnApplyMonthlyLogPeriod = document.getElementById('btn-apply-monthly-log-period');
    if (btnApplyMonthlyLogPeriod) {
        btnApplyMonthlyLogPeriod.addEventListener('click', () => loadMonthlyReportLogs({ selectAll: true }));
    }

    const btnMonthlySelectAll = document.getElementById('btn-monthly-select-all');
    if (btnMonthlySelectAll) {
        btnMonthlySelectAll.addEventListener('click', () => {
            const container = document.getElementById('monthly-report-logs-container');
            if (container) {
                container.querySelectorAll('.chk-log-include').forEach(chk => chk.checked = true);
                generateMonthlyReportText(false, true);
            }
        });
    }

    const btnMonthlyDeselectAll = document.getElementById('btn-monthly-deselect-all');
    if (btnMonthlyDeselectAll) {
        btnMonthlyDeselectAll.addEventListener('click', () => {
            const container = document.getElementById('monthly-report-logs-container');
            if (container) {
                container.querySelectorAll('.chk-log-include').forEach(chk => chk.checked = false);
                generateMonthlyReportText(false, true);
            }
        });
    }

    const btnRefreshMonthlyTuition = document.getElementById('btn-refresh-monthly-tuition');
    if (btnRefreshMonthlyTuition) {
        btnRefreshMonthlyTuition.addEventListener('click', () => loadMonthlyReportTuitionSummary());
    }

    const btnRefreshMonthlySurvey = document.getElementById('btn-refresh-monthly-survey');
    if (btnRefreshMonthlySurvey) {
        btnRefreshMonthlySurvey.addEventListener('click', () => loadMonthlyReportSurveySummary());
    }

    const btnCopyMonthlyReport = document.getElementById('btn-copy-monthly-report');
    if (btnCopyMonthlyReport) {
        btnCopyMonthlyReport.addEventListener('click', () => {
            const feedback = createActionFeedback();
            const textarea = document.getElementById('monthly-report-result-text');
            if (!textarea || !textarea.value.trim()) {
                feedback.show('복사할 문자 내용이 없습니다.', 'warning');
                return;
            }
            navigator.clipboard.writeText(textarea.value).then(() => {
                feedback.show('월말 보고 문자가 클립보드에 복사되었습니다!', 'success');
            }).catch(err => {
                textarea.select();
                document.execCommand('copy');
                feedback.show('월말 보고 문자가 클립보드에 복사되었습니다!', 'success');
            });
        });
    }

    // --- 감사 로그(변경 이력) 조회 (Admin Only) ---
    let auditLogPage = 1;
    let auditLogLimit = 30;
    let auditLogTotalPages = 1;
    let auditUserOptionsLoaded = false;

    const auditFilterUsername = document.getElementById('audit-filter-username');
    const auditFilterDateFrom = document.getElementById('audit-filter-date-from');
    const auditFilterDateTo = document.getElementById('audit-filter-date-to');
    const auditFilterTable = document.getElementById('audit-filter-table');
    const auditLogBody = document.getElementById('audit-log-body');
    const auditLogTotalCount = document.getElementById('audit-log-total-count');
    const auditLogPaginationInfo = document.getElementById('audit-log-pagination-info');
    const auditLogCurrentPage = document.getElementById('audit-log-current-page');
    const btnAuditLogPrev = document.getElementById('btn-audit-log-prev');
    const btnAuditLogNext = document.getElementById('btn-audit-log-next');
    const btnDoAuditSearch = document.getElementById('btn-do-audit-search');
    const btnResetAuditFilter = document.getElementById('btn-reset-audit-filter');
    const modalAuditDetail = document.getElementById('modal-audit-detail');
    const modalAuditDetailBody = document.getElementById('modal-audit-detail-body');
    const btnCloseAuditDetail = document.getElementById('btn-close-audit-detail');

    const AUDIT_TABLE_LABELS = {
        Books: '도서', Students: '학생', StudyLogs: '학습 기록', Classes: '수업',
        ClassStudents: '수업 학생 배정',
        MonthlyReports: '월말보고', _app_users: '계정'
    };
    const AUDIT_ACTION_LABELS = { INSERT: '등록', UPDATE: '수정', DELETE: '삭제' };
    const AUDIT_ACTION_CLASSES = {
        INSERT: 'audit-action-insert', UPDATE: 'audit-action-update', DELETE: 'audit-action-delete'
    };
    const AUDIT_META_FIELDS = ['row_id', 'CreatedBy', 'UpdatedBy', 'UpdatedAt', 'password_hash'];

    function applyAuditFilterFromUrl() {
        const params = new URLSearchParams(location.search);
        auditFilterUsername.value = params.get('username') || '';
        auditFilterDateFrom.value = params.get('date_from') || '';
        auditFilterDateTo.value = params.get('date_to') || '';
        auditFilterTable.value = params.get('table_name') || '';
        const actionParam = params.get('action');
        document.querySelectorAll('.audit-filter-action').forEach(cb => {
            cb.checked = !actionParam || actionParam.split(',').includes(cb.value);
        });
        const page = parseInt(params.get('page'), 10);
        auditLogPage = page > 0 ? page : 1;
    }

    async function loadAuditUserOptions() {
        if (auditUserOptionsLoaded) return;
        try {
            const data = await apiFetch('/api/admin/audit-logs/users');
            const users = data.users || [];
            const current = auditFilterUsername.value;
            let opts = '<option value="">전체 계정</option>';
            users.forEach(u => {
                opts += `<option value="${escapeHtml(u.username)}">${escapeHtml(userName(u.username))}</option>`;
            });
            auditFilterUsername.innerHTML = opts;
            if (current) auditFilterUsername.value = current;
            auditUserOptionsLoaded = true;
        } catch (err) {
            /* 계정 목록 로드 실패는 치명적이지 않음 */
        }
    }

    async function loadAuditLogs() {
        const lookup = globalThis.BgSearch?.begin('audit-log', () => loadAuditLogs());
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        const params = new URLSearchParams();
        params.set('page', auditLogPage);
        params.set('limit', auditLogLimit);
        if (auditFilterUsername.value) params.set('username', auditFilterUsername.value);
        if (auditFilterDateFrom.value) params.set('date_from', auditFilterDateFrom.value);
        if (auditFilterDateTo.value) params.set('date_to', auditFilterDateTo.value);
        if (auditFilterTable.value) params.set('table_name', auditFilterTable.value);
        const actions = [...document.querySelectorAll('.audit-filter-action:checked')].map(cb => cb.value);
        if (actions.length) params.set('action', actions.join(','));
        if (auditSortBy) {
            params.set('sort_by', auditSortBy);
            params.set('sort_direction', auditSortDirection);
        }

        const urlParams = new URLSearchParams(params.toString());
        urlParams.set('view', 'audit-log');
        history.replaceState(null, '', `${location.pathname}?${urlParams.toString()}`);

        try {
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.
            const data = await apiFetch(`/api/admin/audit-logs?${params.toString()}`, {signal: lookup?.signal});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            renderAuditLogs(data);
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            feedback.show(err.message, 'error');
            auditLogBody.innerHTML = `<tr><td colspan="6" class="empty-state"><p class="alert alert-danger">${err.message}</p></td></tr>`;
        }
    }

    function renderAuditLogs(data) {
        auditLogTotalPages = data.total_pages || 1;
        auditLogTotalCount.textContent = `총 ${data.total_count} 건의 변경 이력`;
        auditLogPaginationInfo.textContent = `${data.page} / ${auditLogTotalPages} 페이지`;
        auditLogCurrentPage.textContent = data.page;
        btnAuditLogPrev.disabled = data.page <= 1;
        btnAuditLogNext.disabled = data.page >= auditLogTotalPages;

        const logs = data.logs || [];
        if (logs.length === 0) {
            auditLogBody.innerHTML = '<tr><td colspan="6" class="empty-state"><i class="fa-solid fa-magnifying-glass fa-2x"></i><p>조건에 해당하는 변경 이력이 없습니다.</p></td></tr>';
            return;
        }

        let html = '';
        logs.forEach((log, idx) => {
            const tableLabel = AUDIT_TABLE_LABELS[log.table_name] || log.table_name;
            const actionLabel = AUDIT_ACTION_LABELS[log.action] || log.action;
            const actionClass = AUDIT_ACTION_CLASSES[log.action] || '';
            let summary = '';
            if (log.action === 'INSERT') {
                summary = '신규 등록';
            } else if (log.action === 'DELETE') {
                summary = '행 삭제';
            } else {
                const changed = (log.changed_fields || []).filter(f => !AUDIT_META_FIELDS.includes(f));
                summary = changed.length
                    ? changed.map(escapeHtml).join(', ') + ' 변경'
                    : '내용 변경';
            }
            html += `
                <tr class="audit-log-row" data-audit-index="${idx}" style="cursor: pointer;">
                    <td class="text-nowrap">${escapeHtml(log.created_at || '-')}</td>
                    <td><strong>${escapeHtml(userName(log.username))}</strong></td>
                    <td>${escapeHtml(tableLabel)}</td>
                    <td>#${escapeHtml(log.record_id || '-')}</td>
                    <td><span class="audit-action-badge ${actionClass}">${actionLabel}</span></td>
                    <td>${summary}</td>
                </tr>`;
        });
        auditLogBody.innerHTML = html;

        auditLogBody.querySelectorAll('.audit-log-row').forEach(row => {
            row.addEventListener('click', () => {
                const log = logs[parseInt(row.getAttribute('data-audit-index'), 10)];
                openAuditDetailModal(log);
            });
        });
    }

    function renderAuditJsonTable(data, changedSet) {
        if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
            return '<div class="text-muted" style="padding: 0.5rem 0;">기록된 데이터가 없습니다.</div>';
        }
        const rows = Object.entries(data)
            .filter(([k]) => !['row_id', 'password_hash'].includes(k))
            .map(([k, v]) => {
                let val = v;
                if (v === null || v === undefined) val = '';
                else if (typeof v === 'object') val = JSON.stringify(v);
                else if (['username', 'TeacherUsername', 'ActualTeacherUsername', 'CreatedBy', 'UpdatedBy', 'RequestedBy', 'ReviewedBy', 'ClosedBy'].includes(k)) val = userName(v);
                const cls = changedSet && changedSet.has(k) ? ' class="audit-changed-row"' : '';
                return `<tr${cls}><td class="audit-key-cell">${escapeHtml(k)}</td><td>${escapeHtml(String(val))}</td></tr>`;
            }).join('');
        return `<table class="modern-table audit-json-table"><tbody>${rows}</tbody></table>`;
    }

    function openAuditDetailModal(log) {
        const tableLabel = AUDIT_TABLE_LABELS[log.table_name] || log.table_name;
        const actionLabel = AUDIT_ACTION_LABELS[log.action] || log.action;
        const actionClass = AUDIT_ACTION_CLASSES[log.action] || '';
        const changedSet = new Set(
            (log.changed_fields || []).filter(f => !AUDIT_META_FIELDS.includes(f))
        );

        let sections = '';
        if (log.action === 'DELETE') {
            sections += `<div class="audit-section">
                <h4><i class="fa-solid fa-trash-can"></i> 삭제 전 데이터</h4>
                ${renderAuditJsonTable(log.old_data, null)}
            </div>`;
        } else if (log.action === 'INSERT') {
            sections += `<div class="audit-section">
                <h4><i class="fa-solid fa-plus"></i> 등록된 데이터</h4>
                ${renderAuditJsonTable(log.new_data, null)}
            </div>`;
        } else {
            sections += `<div class="audit-section">
                <h4><i class="fa-solid fa-arrow-right-arrow-left"></i> 변경 전</h4>
                ${renderAuditJsonTable(log.old_data, changedSet)}
            </div>
            <div class="audit-section">
                <h4><i class="fa-solid fa-arrow-right-arrow-left"></i> 변경 후</h4>
                ${renderAuditJsonTable(log.new_data, changedSet)}
            </div>`;
        }

        modalAuditDetailBody.innerHTML = `
            <div class="audit-detail-meta">
                <div><span class="text-muted">일시:</span> ${escapeHtml(log.created_at || '-')}</div>
                <div><span class="text-muted">계정:</span> <strong>${escapeHtml(userName(log.username))}</strong> <span class="role-pill ${escapeHtml(log.user_role || '')}">${escapeHtml(log.user_role || '')}</span></div>
                <div><span class="text-muted">대상:</span> ${escapeHtml(tableLabel)} (레코드 #${escapeHtml(log.record_id || '-')})</div>
                <div><span class="text-muted">액션:</span> <span class="audit-action-badge ${actionClass}">${actionLabel}</span></div>
            </div>
            ${sections}`;
        modalAuditDetail.classList.remove('hidden');
    }

    // 수업료 결제 관리
    const TUITION_CLASS_TYPES = ['초등부 독서반', '초등부 기초글쓰기반', '초등부 토론반', '중등부 독서반', '중등부 기초글쓰기반', '중등부 토론반', '심화반'];
    let tuitionSettingsCache = [];
    let tuitionPaymentsCache = [];

    function formatWon(value) { return `${Number(value || 0).toLocaleString('ko-KR')}원`; }
    function parseCurrency(value) { return Number(String(value || '').replace(/[^0-9]/g, '')) || 0; }
    function formatCurrencyInput(input) {
        const digits = String(input.value || '').replace(/[^0-9]/g, '');
        input.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    }

    document.getElementById('btn-save-monthly-draft')?.addEventListener('click', () => saveMonthlyReport('draft'));
    document.getElementById('btn-save-monthly-completed')?.addEventListener('click', () => saveMonthlyReport('completed'));
    document.getElementById('btn-refresh-monthly-reports')?.addEventListener('click', () => refreshMonthlyReportReference());
    document.getElementById('btn-new-monthly-report')?.addEventListener('click', () => startNewMonthlyReport());
    document.getElementById('btn-monthly-start-picker')?.addEventListener('click', () => openMonthlyStartPicker());
    document.getElementById('monthly-start-month')?.addEventListener('input', () => updateMonthlyStartMonthPreview());
    document.getElementById('btn-cancel-monthly-start')?.addEventListener('click', () => closeMonthlyStartPicker());
    document.getElementById('btn-close-monthly-start')?.addEventListener('click', () => closeMonthlyStartPicker());
    document.getElementById('modal-monthly-start')?.addEventListener('click', event => {
        if (event.target && event.target.id === 'modal-monthly-start') closeMonthlyStartPicker();
    });
    document.getElementById('btn-confirm-monthly-start')?.addEventListener('click', async () => {
        const month = document.getElementById('monthly-start-month')?.value || '';
        closeMonthlyStartPicker();
        await startMonthlyReportForMonth(month, { allowExisting: false });
    });
    document.getElementById('btn-resume-monthly-draft')?.addEventListener('click', () => {
        const draft = pickLatestMonthlyDraft(monthlyReportReferenceList);
        if (!draft) {
            createActionFeedback().show('이어서 쓸 임시 저장 문서가 없습니다.', 'warning');
            return;
        }
        loadSavedMonthlyReport(draft.Id);
    });
    document.getElementById('btn-edit-monthly-report')?.addEventListener('click', () => {
        if (!monthlyReportReference) {
            createActionFeedback().show('불러올 지난 보고가 없습니다.', 'warning');
            return;
        }
        if (monthlyReportReference.Status === 'completed' && !isSiteAdmin()) {
            createActionFeedback().show(MONTHLY_REPORT_LOCK_HINT, 'warning');
            return;
        }
        loadSavedMonthlyReport(monthlyReportReference.Id);
    });
    document.getElementById('btn-copy-monthly-reference')?.addEventListener('click', () => copyMonthlyReportReference());
    document.getElementById('btn-regenerate-monthly-text')?.addEventListener('click', () => generateMonthlyReportText(false, true));
    document.getElementById('monthly-report-history-select')?.addEventListener('change', event => {
        const selected = monthlyReportReferenceList.find(report => Number(report.Id) === Number(event.target.value));
        if (!selected) return;
        monthlyReportReference = selected;
        renderMonthlyReportReference(selected);
    });
    document.getElementById('monthly-report-result-text')?.addEventListener('input', () => {
        if (monthlyReportLocked) return;
        // 직접 고친 문구는 기록 선택이 바뀌어도 자동으로 덮어쓰지 않는다.
        monthlyReportManualEdit = true;
        hideMonthlyReportRegenerateNotice();
        setMonthlyReportSaveState(null);
    });
    // 보고 월을 바꾸면 학습 기간을 1일~말일로 맞추고, 문구를 직접 고치지 않았다면 기록을 다시 불러온다.
    document.getElementById('monthly-report-year-month')?.addEventListener('change', () => {
        applyMonthlyReportMonthPeriod({ reload: true });
    });

    async function loadTuitionPaymentView() {
        const feedback = createActionFeedback('#tuition-student-search');
        const studentInput = document.getElementById('tuition-student-search');
        if (!studentInput) return;
        if (!document.getElementById('tuition-paid-date').value) {
            const today = new Date().toISOString().slice(0, 10);
            document.getElementById('tuition-paid-date').value = today;
        }
        try {
            const settingData = await apiFetch('/api/user/tuition-fee-settings');
            tuitionSettingsCache = settingData.settings || [];
            await loadTuitionPayments();
        } catch (err) { feedback.show(`기본 수업료를 불러오지 못했습니다: ${err.message}`, 'error'); }
    }

    async function searchTuitionStudents() {
        const input = document.getElementById('tuition-student-search');
        const results = document.getElementById('tuition-student-results');
        if (!input || !results) return;
        const query = input.value.trim();
        results.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 학생 검색 중...</div>';
        results.classList.remove('hidden');
        try {
            const data = await apiFetch(`/api/user/picker/students?q=${encodeURIComponent(query)}`);
            if (input.value.trim() !== query) return;
            const students = data.students || [];
            results.innerHTML = students.length ? students.map(s => {
                const id = s.row_id || s.Id;
                return `<button type="button" class="picker-result-item btn-select-tuition-student" data-id="${id}" data-name="${escapeHtml(s.Name || '')}" data-grade="${escapeHtml(s.Grade || '')}"><strong>${escapeHtml(s.Name || '이름 없음')} ${recentPickerBadge(s, query)}</strong><span>${escapeHtml(s.Grade || '학년 미입력')} · ${escapeHtml(formatSex(s.Sex))}</span></button>`;
            }).join('') : '<div class="empty-state"><p>검색 결과가 없습니다.</p></div>';
            results.querySelectorAll('.btn-select-tuition-student').forEach(btn => btn.addEventListener('click', () => {
                document.getElementById('tuition-student').value = btn.dataset.id;
                input.value = btn.dataset.name;
                document.getElementById('tuition-selected-student').innerHTML = `<i class="fa-solid fa-circle-check"></i> 선택된 학생: <strong>${escapeHtml(btn.dataset.name)}</strong>${btn.dataset.grade ? ` (${escapeHtml(btn.dataset.grade)})` : ''}`;
                results.classList.add('hidden');
                showTuitionProgress();
            }));
        } catch (err) { results.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`; }
    }

    function applyDefaultTuitionFee() {
        const classType = document.getElementById('tuition-class-type')?.value;
        const paidLessons = parseInt(document.getElementById('tuition-paid-lessons')?.value || '0');
        const setting = tuitionSettingsCache.find(s => s.ClassType === classType && Number(s.PaidLessons) === paidLessons);
        if (setting) {
            const input = document.getElementById('tuition-fee-amount');
            input.value = setting.DefaultFee;
            formatCurrencyInput(input);
        }
    }

    async function showTuitionProgress() {
        const studentId = document.getElementById('tuition-student')?.value;
        const box = document.getElementById('tuition-progress-preview');
        if (!studentId || !box) { if (box) box.classList.add('hidden'); return; }
        try {
            const p = await apiFetch(`/api/user/students/${studentId}/tuition-progress`);
            box.className = `alert ${p.has_payment && !p.is_exhausted ? 'alert-info' : 'alert-warning'}`;
            const cycle = tuitionCycleStatus(p);
            box.innerHTML = p.has_payment
                ? `<i class="fa-solid fa-chart-line"></i> 현재 결제 수강 현황: <strong>총 ${p.total_lessons}회 중 ${p.used_lessons}회 사용</strong>${p.is_exhausted ? ` · 차시 소진${cycle.overage ? ` · 새 주기 ${cycle.overage}차시 진행` : ''} · 다음 수업은 새 주기 ${cycle.nextCycleLesson}차시` : ` · 잔여 ${p.remaining_lessons}회 · 다음 수업은 ${p.next_lesson}번째`} · ${escapeHtml(p.payment_start || '')} 시작 기준`
                : '<i class="fa-solid fa-circle-exclamation"></i> 유효한 결제 이력이 없습니다.';
            box.classList.remove('hidden');
        } catch (_) { box.classList.add('hidden'); }
    }

    async function loadTuitionPayments() {
        const feedback = createActionFeedback();
        const body = document.getElementById('tuition-payments-body');
        if (!body) return;
        try {
            // 결제 관리의 전체 이력은 유지하고, 종료 학생 기본 제외는 조회 화면에 적용한다.
            const data = await apiFetch('/api/user/tuition-payments?include_ended=true');
            const rows = data.payments || [];
            tuitionPaymentsCache = rows;
            body.innerHTML = rows.length ? rows.map(p => `<tr><td>${escapeHtml(p.StartDate || '-')}</td><td>${escapeHtml(p.PaidDate || '-')}</td><td><strong>${escapeHtml(p.StudentName || '학생 미상')}</strong></td><td>${escapeHtml(p.ClassType)}</td><td>${p.PaidLessons}회 / ${p.ServiceLessons}회</td><td>${formatWon(p.FeeAmount)}${tuitionRefundNote(p)}</td><td><button class="btn btn-xs btn-outline btn-refund-tuition" data-id="${p.row_id || p.Id}"><i class="fa-solid fa-rotate-left"></i> 환불</button> <button class="btn btn-xs btn-outline btn-edit-tuition" data-id="${p.row_id || p.Id}"><i class="fa-solid fa-pen"></i> 수정</button> <button class="btn btn-xs btn-danger btn-delete-tuition" data-id="${p.row_id || p.Id}"><i class="fa-solid fa-trash-can"></i> 삭제</button></td></tr>`).join('') : '<tr><td colspan="7" class="text-center">등록된 결제 이력이 없습니다.</td></tr>';
            body.querySelectorAll('.btn-refund-tuition').forEach(btn => btn.addEventListener('click', () => showTuitionPaymentDetail(btn.dataset.id, false, true)));
            body.querySelectorAll('.btn-edit-tuition').forEach(btn => btn.addEventListener('click', () => editTuitionPayment(btn.dataset.id)));
            body.querySelectorAll('.btn-delete-tuition').forEach(btn => btn.addEventListener('click', async () => {
                const feedback = createActionFeedback();
                if (!(await feedback.confirm('이 결제 정보를 삭제하시겠습니까?'))) return;
                try { await apiFetch(`/api/user/tuition-payments/${btn.dataset.id}`, { method: 'DELETE' }); await loadTuitionPayments(); feedback.show('결제 정보가 삭제되었습니다.', 'success'); } catch (err) { feedback.show(err.message, 'error'); }
            }));
        } catch (err) {
            feedback.show(err.message, 'error'); body.innerHTML = `<tr><td colspan="7">${escapeHtml(err.message)}</td></tr>`; }
    }

    async function editTuitionPayment(id) {
        await showTuitionPaymentDetail(id, true);
    }

    async function loadTuitionFeeSettings() {
        const feedback = createActionFeedback();
        const body = document.getElementById('tuition-settings-body');
        if (!body) return;
        try {
            const data = await apiFetch('/api/user/tuition-fee-settings');
            tuitionSettingsCache = data.settings || [];
            body.innerHTML = TUITION_CLASS_TYPES.flatMap(type => [10, 20, 30].map(lessons => {
                const setting = tuitionSettingsCache.find(s => s.ClassType === type && Number(s.PaidLessons) === lessons);
                const fee = setting ? Number(setting.DefaultFee).toLocaleString('ko-KR') : '';
                return `<tr><td>${type}</td><td>${lessons}차시</td><td><div class="currency-input-wrap"><input class="form-control tuition-setting-fee currency-input" type="text" inputmode="numeric" value="${fee}" data-class-type="${type}" data-paid-lessons="${lessons}" placeholder="금액 입력"><span>원</span></div></td></tr>`;
            })).join('');
        } catch (err) {
            feedback.show(err.message, 'error'); body.innerHTML = `<tr><td colspan="4">${escapeHtml(err.message)}</td></tr>`; }
    }

    document.getElementById('tuition-class-type')?.addEventListener('change', applyDefaultTuitionFee);
    document.getElementById('tuition-paid-lessons')?.addEventListener('change', applyDefaultTuitionFee);
    document.addEventListener('input', (e) => {
        if (e.target.classList.contains('currency-input')) formatCurrencyInput(e.target);
    });
    document.getElementById('monthly-report-start-lecture')?.addEventListener('input', () => { monthlyLectureStartIsAuto = false; generateMonthlyReportText(true); });
    let tuitionStudentSearchTimer = null;
    document.getElementById('tuition-student-search')?.addEventListener('input', () => {
        document.getElementById('tuition-student').value = '';
        document.getElementById('tuition-selected-student').textContent = '학생을 검색해 선택해 주세요.';
        clearTimeout(tuitionStudentSearchTimer);
        tuitionStudentSearchTimer = setTimeout(searchTuitionStudents, 250);
    });
    document.getElementById('form-tuition-payment')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('tuition-payment-msg');
        const payload = { StudentId: Number(document.getElementById('tuition-student').value), ClassType: document.getElementById('tuition-class-type').value, PaidLessons: Number(document.getElementById('tuition-paid-lessons').value), ServiceLessons: Number(document.getElementById('tuition-service-lessons').value), PaidDate: document.getElementById('tuition-paid-date').value, FeeAmount: parseCurrency(document.getElementById('tuition-fee-amount').value), Memo: document.getElementById('tuition-memo').value.trim() };
        try { const result = await apiFetch('/api/user/tuition-payments', { method: 'POST', body: JSON.stringify(payload) }); msg.className = 'alert alert-success'; msg.textContent = result.message; msg.classList.remove('hidden'); await loadTuitionPayments(); await showTuitionProgress(); } catch (err) { msg.className = 'alert alert-danger'; msg.textContent = err.message; msg.classList.remove('hidden'); }
    });

    // 최신 적용 결제에만 잔여 차시를 표시해 과거 결제의 중복 경고를 방지한다.
    // 결제 차시를 모두 쓴 뒤에 진행한 수업은 새 주기로 보고 1차시부터 다시 센다.
    function tuitionCycleStatus(progress) {
        const source = progress || {};
        const total = Number(source.total_lessons) || 0;
        const used = Number(source.used_lessons) || 0;
        const remaining = Number(source.remaining_lessons);
        const supplied = Number(source.overage_lessons);
        const overage = Number.isFinite(supplied) ? Math.max(0, supplied) : Math.max(0, used - total);
        return {
            total,
            used,
            overage,
            nextCycleLesson: overage + 1,
            exhausted: Number.isFinite(remaining) ? remaining <= 0 : used >= total,
        };
    }

    function tuitionRefundChip(payment) {
        const lessons = Number(payment.RefundLessons || 0);
        if (!lessons) return '';
        return `<span class="tuition-refund-chip"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> 환불 ${lessons}차시</span>`;
    }

    function tuitionPaymentProgressDisplay(payment) {
        const progress = payment.TuitionProgress;
        if (payment.ProgressState !== 'current' || !progress ||
            !Number.isFinite(progress.remaining_lessons)) {
            const label = payment.ProgressState === 'previous' ? '이전 결제' :
                payment.ProgressState === 'upcoming' ? '시작 예정' : '잔여 차시 확인 불가';
            return `<span class="tuition-progress-note">${label}</span>${tuitionRefundChip(payment)}`;
        }
        const remaining = progress.remaining_lessons;
        const state = remaining <= 0 ? 'exhausted' : remaining < 5 ? 'low' : 'normal';
        const cycle = tuitionCycleStatus(progress);
        const label = remaining < 0 ? `차시 소진 · 새 주기 ${cycle.overage}차시` :
            remaining === 0 ? '차시 소진 · 잔여 0회' :
                `잔여 ${remaining}회${state === 'low' ? ' · 결제 확인 필요' : ''}`;
        const icon = state === 'normal' ? 'fa-circle-check' : 'fa-triangle-exclamation';
        const cycleNote = cycle.exhausted ? ` · 다음 수업은 새 주기 ${cycle.nextCycleLesson}차시` : '';
        return `<span class="tuition-remaining-badge is-${state}"><i class="fa-solid ${icon}" aria-hidden="true"></i> ${label}</span><span class="tuition-progress-note">현재 결제 총 ${progress.total_lessons}회 · ${progress.used_lessons}회 사용${cycleNote}</span>${tuitionRefundChip(payment)}`;
    }

    let tuitionPaymentSearchVersion = 0;
    async function loadTuitionPaymentSearch() {
        const lookup = globalThis.BgSearch?.begin('tuition-payment-search', () => loadTuitionPaymentSearch());
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        const body = document.getElementById('tuition-search-body');
        if (!body) return;
        const q = document.getElementById('tuition-search-q').value.trim();
        const classType = document.getElementById('tuition-search-class').value;
        const progressState = document.getElementById('tuition-search-progress').value;
        const includeEnded = document.getElementById('tuition-search-include-ended').checked;
        const version = ++tuitionPaymentSearchVersion;
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.
        try {
            const progressQuery = progressState ? `&progress_state=${encodeURIComponent(progressState)}` : '';
            const data = await apiFetch(`/api/user/tuition-payments?q=${encodeURIComponent(q)}&class_type=${encodeURIComponent(classType)}&include_progress=true&include_ended=${includeEnded}${progressQuery}`, {signal: lookup?.signal});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            if (version !== tuitionPaymentSearchVersion) return;
            const rows = data.payments || [];
            body.innerHTML = rows.length ? rows.map(p => `<tr><td>${escapeHtml(p.StartDate || '-')}</td><td>${escapeHtml(p.PaidDate || '-')}</td><td><strong>${escapeHtml(p.StudentName || '학생 미상')}</strong></td><td>${escapeHtml(p.ClassType)}</td><td data-sort-value="${p.ProgressState === 'current' && Number.isFinite(p.TuitionProgress?.remaining_lessons) ? p.TuitionProgress.remaining_lessons : ''}"><div class="tuition-lesson-status"><span>${p.PaidLessons}회 / ${p.ServiceLessons}회</span>${tuitionPaymentProgressDisplay(p)}</div></td><td>${formatWon(p.FeeAmount)}${tuitionRefundNote(p)}</td><td><button class="btn btn-xs btn-outline btn-refund-tuition" data-id="${p.row_id || p.Id}"><i class="fa-solid fa-rotate-left"></i> 환불</button> <button class="btn btn-xs btn-outline btn-tuition-detail" data-id="${p.row_id || p.Id}"><i class="fa-solid fa-eye"></i> 상세</button></td></tr>`).join('') : '<tr><td colspan="7" class="text-center">검색 결과가 없습니다.</td></tr>';
            body.querySelectorAll('.btn-refund-tuition').forEach(btn => btn.addEventListener('click', () => showTuitionPaymentDetail(btn.dataset.id, false, true)));
            body.querySelectorAll('.btn-tuition-detail').forEach(btn => btn.addEventListener('click', () => showTuitionPaymentDetail(btn.dataset.id)));
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            if (version !== tuitionPaymentSearchVersion) return;
            feedback.show(err.message, 'error'); body.innerHTML = `<tr><td colspan="7">${escapeHtml(err.message)}</td></tr>`; }
    }

    function tuitionRefundNote(payment) {
        const lessons = Number(payment.RefundLessons || 0);
        const amount = Number(payment.RefundAmount || 0);
        if (!amount) return '';
        return `<div class="tuition-refund-note"><i class="fa-solid fa-rotate-left"></i> 환불 ${formatWon(amount)}</div>`;
    }

    async function refreshTuitionViewsAfterRefund() {
        try { await loadTuitionPayments(); } catch (_) { /* 결제 관리 화면이 아니면 무시한다. */ }
        if (document.getElementById('tuition-search-body')) {
            try { await loadTuitionPaymentSearch(); } catch (_) { /* 조회 화면이 아니면 무시한다. */ }
        }
        try { await showTuitionProgress(); } catch (_) { /* 진행 현황이 없으면 무시한다. */ }
    }

    async function showTuitionRefundPanel(payment, id) {
        modalTuitionDetailTitle.innerHTML = '<i class="fa-solid fa-rotate-left"></i> 환불 관리';
        modalTuitionDetailActions.innerHTML = '<button id="btn-modal-refund-back" class="btn btn-sm btn-outline">결제 상세로</button>';
        modalTuitionDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 환불 내역을 불러오는 중입니다.</div>';
        try {
            const data = await apiFetch(`/api/user/tuition-refunds?payment_id=${id}`);
            renderTuitionRefundPanel(payment, id, data);
        } catch (err) {
            modalTuitionDetailBody.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
        }
    }

    function renderTuitionRefundPanel(payment, id, data) {
        const refunds = data.refunds || [];
        const totalLessons = Number(payment.PaidLessons || 0) + Number(payment.ServiceLessons || 0);
        const refundedLessons = Number(data.total_lessons || 0);
        const refundedAmount = Number(data.total_amount || 0);
        const remainingAmount = Math.max(0, Number(payment.FeeAmount || 0) - refundedAmount);
        const remainingLessons = Math.max(0, totalLessons - refundedLessons);
        const today = new Date().toISOString().slice(0, 10);
        modalTuitionDetailBody.innerHTML = `
            <div class="detail-header-block">
                <div class="detail-title">${escapeHtml(payment.StudentName || '학생 미상')} · ${escapeHtml(payment.ClassType || '')}</div>
                <div class="detail-meta-row">
                    <span><i class="fa-solid fa-calendar-day"></i> 차시 시작일: <strong>${escapeHtml(payment.StartDate || '-')}</strong></span>
                    <span><i class="fa-solid fa-money-check-dollar"></i> 납부일: <strong>${escapeHtml(payment.PaidDate || '-')}</strong></span>
                </div>
            </div>
            <div class="tuition-detail-summary-grid tuition-refund-summary">
                <div class="detail-info-item"><div class="label">결제 수업료</div><div class="val">${formatWon(payment.FeeAmount)}</div></div>
                <div class="detail-info-item"><div class="label">환불 누계</div><div class="val tuition-refund-amount">${formatWon(refundedAmount)}</div></div>
                <div class="detail-info-item"><div class="label">남은 금액</div><div class="val">${formatWon(remainingAmount)}</div></div>
                <div class="detail-info-item"><div class="label">환불 / 남은 차시</div><div class="val">${refundedLessons}회 / ${remainingLessons}회</div></div>
            </div>
            <div class="tuition-refund-history">
                <h4><i class="fa-solid fa-clock-rotate-left"></i> 환불 내역</h4>
                ${refunds.length ? refunds.map(refund => `
                    <div class="tuition-refund-row">
                        <div class="tuition-refund-body">
                            <div class="tuition-refund-line"><strong>${escapeHtml(refund.refund_date || '')}</strong><span>${formatWon(refund.refund_amount)} · ${Number(refund.refund_lessons || 0)}차시</span></div>
                            ${refund.reason ? `<div class="tuition-refund-reason">${escapeHtml(refund.reason)}</div>` : ''}
                            <div class="tuition-refund-meta">${escapeHtml(refund.created_by || '')} 등록</div>
                        </div>
                        <button type="button" class="btn btn-xs btn-danger btn-delete-refund" data-id="${refund.id}">삭제</button>
                    </div>`).join('') : '<p class="tuition-refund-empty">등록된 환불이 없습니다.</p>'}
            </div>
            <form id="form-tuition-refund" class="modal-edit-form">
                <div class="form-group"><label for="refund-date">환불일 <span class="required">*</span></label><input id="refund-date" class="form-control" type="date" value="${today}" required></div>
                <div class="form-group"><label for="refund-lessons">환불 차시</label><input id="refund-lessons" class="form-control" type="number" min="0" max="${remainingLessons}" value="0"></div>
                <div class="form-group span-2"><label for="refund-amount">환불 금액</label><div class="currency-input-wrap"><input id="refund-amount" class="form-control currency-input" type="text" inputmode="numeric" value="0"><span>원</span></div><p class="form-help">남은 금액 ${formatWon(remainingAmount)}까지 등록할 수 있습니다.</p></div>
                <div class="form-group span-2"><label for="refund-reason">사유</label><textarea id="refund-reason" class="form-control" rows="3" placeholder="예: 중도 퇴원으로 남은 5차시 환불"></textarea></div>
                <div class="form-group span-2"><button type="submit" class="btn btn-primary"><i class="fa-solid fa-plus"></i> 환불 등록</button></div>
            </form>`;
        document.getElementById('btn-modal-refund-back')?.addEventListener('click', () => showTuitionPaymentDetail(id));
        modalTuitionDetailBody.querySelectorAll('.btn-delete-refund').forEach(btn => btn.addEventListener('click', async () => {
            const feedback = createActionFeedback();
            if (!(await feedback.confirm('이 환불 기록을 삭제하시겠습니까?'))) return;
            try {
                await apiFetch(`/api/user/tuition-refunds/${btn.dataset.id}`, { method: 'DELETE' });
                feedback.show('환불 기록을 삭제했습니다.', 'success');
                await refreshTuitionViewsAfterRefund();
                showTuitionRefundPanel(payment, id);
            } catch (err) { feedback.show(err.message, 'error'); }
        }));
        document.getElementById('form-tuition-refund')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            const feedback = createActionFeedback();
            const amountInput = document.getElementById('refund-amount');
            const lessonsInput = document.getElementById('refund-lessons');
            const refundAmount = Number(String(amountInput?.value || '').replace(/[^0-9]/g, '')) || 0;
            const refundLessons = Number(lessonsInput?.value || 0) || 0;
            const refundDate = document.getElementById('refund-date')?.value || '';
            const reason = document.getElementById('refund-reason')?.value.trim() || '';
            if (!refundDate) return feedback.show('환불일을 선택해 주세요.', 'warning');
            if (!refundAmount && !refundLessons) return feedback.show('환불 금액이나 차시를 하나 이상 입력해 주세요.', 'warning');
            if (refundLessons > remainingLessons) {
                const proceed = await feedback.confirm(`이 결제의 남은 차시(${remainingLessons}회)보다 많이 환불합니다. 그래도 등록할까요?`);
                if (!proceed) return;
            }
            try {
                const result = await apiFetch('/api/user/tuition-refunds', {
                    method: 'POST',
                    body: JSON.stringify({ payment_id: Number(id), refund_date: refundDate, refund_lessons: refundLessons, refund_amount: refundAmount, reason })
                });
                feedback.show(result.message || '환불을 등록했습니다.', 'success');
                await refreshTuitionViewsAfterRefund();
                showTuitionRefundPanel(payment, id);
            } catch (err) { feedback.show(err.message, 'error'); }
        });
    }

    function renderTuitionPaymentDetail(payment, id) {
        modalTuitionDetailTitle.innerHTML = '<i class="fa-solid fa-receipt"></i> 결제 상세 정보';
        modalTuitionDetailActions.innerHTML = isStaff()
            ? '<button id="btn-modal-refund-tuition" class="btn btn-sm btn-outline"><i class="fa-solid fa-rotate-left"></i> 환불 관리</button> <button id="btn-modal-edit-tuition" class="btn btn-sm btn-primary"><i class="fa-solid fa-pen-to-square"></i> 수정</button>'
            : '';
        modalTuitionDetailBody.innerHTML = `
            <div class="detail-header-block">
                <div class="detail-title">${escapeHtml(payment.StudentName || '학생 미상')}</div>
                <div class="detail-meta-row">
                    ${payment.StudentGrade ? `<span><i class="fa-solid fa-graduation-cap"></i> 학년: <strong>${escapeHtml(payment.StudentGrade)}</strong></span>` : ''}
                    <span><i class="fa-solid fa-users"></i> 반: <strong>${escapeHtml(payment.ClassType)}</strong></span>
                    <span><i class="fa-solid fa-calendar-day"></i> 차시 시작일: <strong>${escapeHtml(payment.StartDate || '-')}</strong></span>
                    <span><i class="fa-solid fa-money-check-dollar"></i> 납부일: <strong>${escapeHtml(payment.PaidDate || '-')}</strong></span>
                </div>
            </div>
            <div class="tuition-detail-summary-grid">
                <div class="detail-info-item"><div class="label">결제 차시</div><div class="val">${Number(payment.PaidLessons || 0)}회</div></div>
                <div class="detail-info-item"><div class="label">서비스 차시</div><div class="val">${Number(payment.ServiceLessons || 0)}회</div></div>
                <div class="detail-info-item"><div class="label">총 제공 차시</div><div class="val">${Number(payment.PaidLessons || 0) + Number(payment.ServiceLessons || 0)}회</div></div>
                <div class="detail-info-item"><div class="label">수업료</div><div class="val tuition-detail-fee">${formatWon(payment.FeeAmount)}</div></div>
                <div class="detail-info-item"><div class="label">환불 누계</div><div class="val">${Number(payment.RefundAmount || 0) ? `${formatWon(payment.RefundAmount)} · ${Number(payment.RefundLessons || 0)}차시` : "없음"}</div></div>
            </div>
            <div class="detail-desc-box"><strong><i class="fa-solid fa-note-sticky"></i> 비고</strong><p>${escapeHtml(payment.Memo || '입력된 비고가 없습니다.')}</p></div>
        `;
        document.getElementById('btn-modal-refund-tuition')?.addEventListener('click', () => showTuitionRefundPanel(payment, id));
        document.getElementById('btn-modal-edit-tuition')?.addEventListener('click', () => renderTuitionPaymentEditForm(payment, id));
    }

    function renderTuitionPaymentEditForm(payment, id) {
        modalTuitionDetailTitle.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> 결제 정보 수정';
        // 결제를 고치다가 바로 환불로 넘어갈 수 있게 관리 화면에서도 진입점을 둔다.
        modalTuitionDetailActions.innerHTML = isStaff()
            ? '<button id="btn-modal-refund-from-edit" class="btn btn-sm btn-outline"><i class="fa-solid fa-rotate-left"></i> 환불 관리</button>'
            : '';
        modalTuitionDetailBody.innerHTML = `
            <form id="form-edit-tuition-payment" class="modal-edit-form">
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-user-graduate"></i> 학생 및 반 정보</h4>
                    <div class="form-grid">
                        <div class="form-group"><label>학생</label><input class="form-control" value="${escapeHtml(payment.StudentName || '학생 미상')}" disabled></div>
                        <div class="form-group"><label for="edit-tuition-class-type">반 정보 <span class="required">*</span></label><select id="edit-tuition-class-type" class="form-control" required>${TUITION_CLASS_TYPES.map(type => `<option value="${escapeHtml(type)}" ${type === payment.ClassType ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}</select></div>
                    </div>
                </div>
                <div class="form-section">
                    <h4 class="section-title"><i class="fa-solid fa-receipt"></i> 결제 정보</h4>
                    <div class="form-grid">
                        <div class="form-group"><label for="edit-tuition-paid-lessons">결제차시 <span class="required">*</span></label><select id="edit-tuition-paid-lessons" class="form-control">${[0, 10, 20, 30].map(value => `<option value="${value}" ${Number(payment.PaidLessons) === value ? 'selected' : ''}>${value}차시</option>`).join('')}</select></div>
                        <div class="form-group"><label for="edit-tuition-service-lessons">서비스차시</label><input id="edit-tuition-service-lessons" class="form-control" type="number" min="0" max="10" value="${Number(payment.ServiceLessons || 0)}"></div>
                        <div class="form-group"><label for="edit-tuition-start-date">차시 시작일</label><input id="edit-tuition-start-date" class="form-control" type="date" value="${escapeHtml(payment.StartDate || '')}"><div class="text-muted">비워 두면 학습 기록을 보고 다시 정합니다(첫 결제는 첫 수업일, 이후는 이전 차시를 다 쓴 다음 첫 수업일).</div></div>
                        <div class="form-group"><label for="edit-tuition-paid-date">납부일 <span class="required">*</span></label><input id="edit-tuition-paid-date" class="form-control" type="date" value="${escapeHtml(payment.PaidDate || '')}" required></div>
                        <div class="form-group span-2"><label for="edit-tuition-fee-amount">수업료 <span class="required">*</span></label><div class="currency-input-wrap"><input id="edit-tuition-fee-amount" class="form-control currency-input" type="text" inputmode="numeric" value="${Number(payment.FeeAmount || 0).toLocaleString('ko-KR')}" required><span>원</span></div></div>
                        <div class="form-group span-2"><label for="edit-tuition-memo">비고</label><textarea id="edit-tuition-memo" class="form-control" rows="4">${escapeHtml(payment.Memo || '')}</textarea></div>
                    </div>
                </div>
                <div class="modal-actions">
                    <button type="button" id="btn-cancel-edit-tuition" class="btn btn-outline">취소</button>
                    <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 변경사항 저장</button>
                </div>
            </form>
        `;
        document.getElementById('btn-cancel-edit-tuition').addEventListener('click', () => renderTuitionPaymentDetail(payment, id));
        document.getElementById('btn-modal-refund-from-edit')?.addEventListener('click', () => showTuitionRefundPanel(payment, id));
        document.getElementById('form-edit-tuition-payment').addEventListener('submit', async event => {
            const feedback = createActionFeedback(event);
            event.preventDefault();
            const payload = {
                StudentId: Number(payment.StudentId),
                ClassType: document.getElementById('edit-tuition-class-type').value,
                PaidLessons: Number(document.getElementById('edit-tuition-paid-lessons').value),
                ServiceLessons: Number(document.getElementById('edit-tuition-service-lessons').value),
                StartDate: document.getElementById('edit-tuition-start-date').value,
                PaidDate: document.getElementById('edit-tuition-paid-date').value,
                FeeAmount: parseCurrency(document.getElementById('edit-tuition-fee-amount').value),
                Memo: document.getElementById('edit-tuition-memo').value.trim()
            };
            try {
                await apiFetch(`/api/user/tuition-payments/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
                feedback.show('결제 정보가 수정되었습니다.', 'success');
                await Promise.all([loadTuitionPayments(), loadTuitionPaymentSearch()]);
                await showTuitionPaymentDetail(id);
            } catch (err) {
                feedback.show(err.message, 'error');
            }
        });
    }

    async function showTuitionPaymentDetail(id, openEdit = false, openRefund = false) {
        modalTuitionDetail.classList.remove('hidden');
        modalTuitionDetailTitle.innerHTML = '<i class="fa-solid fa-receipt"></i> 결제 상세 정보';
        modalTuitionDetailActions.innerHTML = '';
        modalTuitionDetailBody.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 상세 정보를 불러오는 중입니다.</div>';
        try {
            const p = (await apiFetch(`/api/user/tuition-payments/${id}`)).payment;
            if (openRefund && isStaff()) showTuitionRefundPanel(p, id);
            else if (openEdit && isStaff()) renderTuitionPaymentEditForm(p, id);
            else renderTuitionPaymentDetail(p, id);
        } catch (err) { modalTuitionDetailBody.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`; }
    }

    btnCloseTuitionDetail?.addEventListener('click', () => modalTuitionDetail.classList.add('hidden'));
    modalTuitionDetail?.addEventListener('click', event => {
        if (event.target === modalTuitionDetail) modalTuitionDetail.classList.add('hidden');
    });

    document.getElementById('btn-tuition-search')?.addEventListener('click', loadTuitionPaymentSearch);
    document.getElementById('tuition-search-progress')?.addEventListener('change', loadTuitionPaymentSearch);
    document.getElementById('tuition-search-include-ended')?.addEventListener('change', loadTuitionPaymentSearch);
    document.getElementById('tuition-search-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadTuitionPaymentSearch(); } });
    document.getElementById('btn-save-all-tuition-settings')?.addEventListener('click', async () => {
        const msg = document.getElementById('tuition-settings-msg');
        const inputs = Array.from(document.querySelectorAll('.tuition-setting-fee'));
        const settings = [];
        for (const input of inputs) {
            if (input.value === '') continue;
            if (Number(input.value) < 0) { msg.className = 'alert alert-danger'; msg.textContent = '수업료는 0원 이상으로 입력해 주세요.'; msg.classList.remove('hidden'); return; }
            settings.push({ ClassType: input.dataset.classType, PaidLessons: Number(input.dataset.paidLessons), DefaultFee: parseCurrency(input.value) });
        }
        if (!settings.length) { msg.className = 'alert alert-warning'; msg.textContent = '저장할 수업료를 1개 이상 입력해 주세요.'; msg.classList.remove('hidden'); return; }
        try {
            await Promise.all(settings.map(setting => apiFetch('/api/user/tuition-fee-settings', { method: 'POST', body: JSON.stringify(setting) })));
            msg.className = 'alert alert-success'; msg.textContent = `${settings.length}개 기본 수업료를 저장했습니다.`; msg.classList.remove('hidden');
            await loadTuitionFeeSettings();
        } catch (err) { msg.className = 'alert alert-danger'; msg.textContent = err.message; msg.classList.remove('hidden'); }
    });

    document.getElementById('tuition-student-search')?.addEventListener('focus', searchTuitionStudents);
    document.getElementById('student-referrer-search')?.addEventListener('focus', searchStudentReferrer);
    bookStudyStudentQ?.addEventListener('focus', loadBookStudyStudentCandidates);

    let studentReferrerSearchTimer = null;
    async function searchStudentReferrer() {
        const input = document.getElementById('student-referrer-search');
        const results = document.getElementById('student-referrer-results');
        if (!input || !results) return;
        const query = input.value.trim();
        results.classList.remove('hidden');
        results.innerHTML = '<div class="loading-spinner"><i class="fa-solid fa-circle-notch fa-spin"></i> 학생 검색 중...</div>';
        try {
            const data = await apiFetch(`/api/user/picker/students?q=${encodeURIComponent(query)}`);
            if (input.value.trim() !== query) return;
            const students = data.students || [];
            results.innerHTML = students.length ? students.map(s => `<button type="button" class="picker-result-item btn-select-student-referrer" data-name="${escapeHtml(s.Name || '')}" data-grade="${escapeHtml(s.Grade || '')}"><strong>${escapeHtml(s.Name || '이름 없음')} ${recentPickerBadge(s, query)}</strong><span>${escapeHtml(s.Grade || '학년 미입력')} · ${escapeHtml(formatSex(s.Sex))}</span></button>`).join('') : '<div class="empty-state"><p>검색 결과가 없습니다.</p></div>';
            results.querySelectorAll('.btn-select-student-referrer').forEach(btn => btn.addEventListener('click', () => {
                document.getElementById('student-referrer').value = btn.dataset.name;
                input.value = btn.dataset.name;
                document.getElementById('student-referrer-selected').innerHTML = `<i class="fa-solid fa-circle-check"></i> 선택된 추천 학생: <strong>${escapeHtml(btn.dataset.name)}</strong>${btn.dataset.grade ? ` (${escapeHtml(btn.dataset.grade)})` : ''}`;
                results.classList.add('hidden');
            }));
        } catch (err) { results.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`; }
    }
    document.getElementById('student-referrer-search')?.addEventListener('input', () => {
        document.getElementById('student-referrer').value = '';
        document.getElementById('student-referrer-selected').textContent = '추천 학생을 검색해 선택해 주세요. (선택사항)';
        clearTimeout(studentReferrerSearchTimer);
        studentReferrerSearchTimer = setTimeout(searchStudentReferrer, 250);
    });

    if (btnDoAuditSearch) {
        btnDoAuditSearch.addEventListener('click', () => {
            auditLogPage = 1;
            loadAuditLogs();
        });
    }
    if (btnResetAuditFilter) {
        btnResetAuditFilter.addEventListener('click', () => {
            auditFilterUsername.value = '';
            auditFilterDateFrom.value = '';
            auditFilterDateTo.value = '';
            auditFilterTable.value = '';
            document.querySelectorAll('.audit-filter-action').forEach(cb => { cb.checked = true; });
            auditLogPage = 1;
            loadAuditLogs();
        });
    }
    if (btnAuditLogPrev) {
        btnAuditLogPrev.addEventListener('click', () => {
            if (auditLogPage > 1) { auditLogPage--; loadAuditLogs(); }
        });
    }
    if (btnAuditLogNext) {
        btnAuditLogNext.addEventListener('click', () => {
            if (auditLogPage < auditLogTotalPages) { auditLogPage++; loadAuditLogs(); }
        });
    }
    if (btnCloseAuditDetail) {
        btnCloseAuditDetail.addEventListener('click', () => modalAuditDetail.classList.add('hidden'));
    }
    // --- 정산 종합 조회: 선생님별 월 정산액 ---
    const PAYROLL_SUMMARY_SOURCES = [
        { count: 'lesson_sessions', amount: 'lessons', label: '수업', unit: '차시' },
        { count: 'consultation_count', amount: 'consultations', label: '상담', unit: '건' },
        { count: 'claim_count', amount: 'claims', label: '추가 청구', unit: '건' },
        { count: 'material_count', amount: 'materials', label: '자료 제작비', unit: '건' }
    ];
    let payrollSummaryTarget = null;
    let payrollSummaryRequest = 0;
    let payrollSummaryBound = false;
    let payrollSummaryData = null;

    function payrollSummaryWon(value) {
        return `${Number(value || 0).toLocaleString()}원`;
    }

    function payrollSummaryMonthLabel(month) {
        return `${Number(String(month).slice(5, 7))}월`;
    }

    // 화면에 보이는 이름 순서를 복사문에도 그대로 쓴다.
    function payrollSummarySortedRows(data) {
        return ((data && data.teachers) || []).slice().sort((a, b) =>
            String(userName(a.username)).localeCompare(String(userName(b.username)), 'ko', { numeric: true })
            || String(a.username).localeCompare(String(b.username)));
    }

    // 첨부한 문자 형식처럼 `이름 금액`만 한 줄에 하나씩 만들고, 그 달 기록이 없는 선생님은 뺀다.
    function payrollSummaryMonthText(data, month) {
        return payrollSummarySortedRows(data)
            .map(row => ({ row, cell: (row.cells || []).find(cell => cell.month === month) }))
            .filter(item => item.cell && item.cell.has_activity)
            .map(item => `${userName(item.row.username)} ${payrollSummaryWon(item.cell.total)}`)
            .join('\n');
    }

    async function writePayrollSummaryClipboard(text, button) {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return;
        }
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.className = 'book-clipboard-buffer';
        document.body.appendChild(textarea);
        try {
            textarea.select();
            if (!document.execCommand('copy')) throw new Error('복사 실패');
        } finally {
            textarea.remove();
            button?.focus();
        }
    }

    async function copyPayrollSummaryMonth(month, button) {
        const feedback = createActionFeedback(button);
        const label = payrollSummaryMonthLabel(month);
        const text = payrollSummaryMonthText(payrollSummaryData, month);
        if (!text) {
            feedback.show(`${label}에 복사할 정산 내역이 없습니다.`, 'warning');
            return;
        }
        try {
            await writePayrollSummaryClipboard(text, button);
            feedback.show(`${label} 정산 ${text.split('\n').length}명 금액을 복사했습니다.`, 'success');
        } catch (err) {
            feedback.show('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', 'error');
        }
    }

    function payrollSummaryCellTitle(cell) {
        const lines = PAYROLL_SUMMARY_SOURCES
            .filter(source => Number(cell[source.count]) > 0)
            .map(source => `${source.label} ${Number(cell[source.count])}${source.unit} · ${payrollSummaryWon(cell[source.amount])}`);
        if (Number(cell.unconfigured) > 0) lines.push(`단가 미설정 ${Number(cell.unconfigured)}건 · 합계 제외`);
        lines.push(cell.closed ? '정산 마감 완료' : '정산 진행 중');
        return lines.join('\n');
    }

    function payrollSummaryCellHtml(cell, teacher) {
        if (!cell || !cell.has_activity) {
            return '<td class="payroll-summary-cell"><span class="payroll-summary-empty">-</span></td>';
        }
        const monthLabel = `${Number(String(cell.month).slice(5, 7))}월`;
        const lock = cell.closed ? '<i class="fa-solid fa-lock" aria-hidden="true"></i>' : '';
        const label = `${userName(teacher)} ${monthLabel} 정산 ${payrollSummaryWon(cell.total)}${cell.closed ? ' 마감 완료' : ''}`;
        return `<td class="payroll-summary-cell"><button type="button" class="payroll-summary-cell-button" data-teacher="${escapeHtml(teacher)}" data-month="${escapeHtml(cell.month)}" title="${escapeHtml(payrollSummaryCellTitle(cell))}" aria-label="${escapeHtml(label)}">${lock}<span>${payrollSummaryWon(cell.total)}</span></button></td>`;
    }

    function payrollSummaryTeacherHtml(row) {
        const meta = [ROLE_LABELS[row.role] || '', row.closed_count ? `마감 ${row.closed_count}개월` : '',
            row.open_count ? `미마감 ${row.open_count}개월` : ''].filter(Boolean);
        return `<td class="payroll-summary-teacher"><span class="payroll-summary-teacher-name">${escapeHtml(userName(row.username))}</span><span class="payroll-summary-teacher-meta">${escapeHtml(meta.join(' · '))}</span></td>`;
    }

    function renderPayrollSummaryYears(data) {
        const select = document.getElementById('payroll-summary-year');
        const years = (data.years && data.years.length ? data.years : [data.year]).map(Number);
        if (!years.includes(Number(data.year))) years.unshift(Number(data.year));
        select.innerHTML = years.map(year => `<option value="${year}">${year}년</option>`).join('');
        select.value = String(data.year);
    }

    // 월 머리글에 그 달 금액만 복사하는 버튼을 붙인다.
    function renderPayrollSummaryMonthHeaders(data) {
        const months = (data.months && data.months.length === 12)
            ? data.months
            : Array.from({ length: 12 }, (_, index) => `${data.year}-${String(index + 1).padStart(2, '0')}`);
        months.forEach((month, index) => {
            const header = document.getElementById(`payroll-summary-month-${index + 1}`);
            if (!header) return;
            const label = payrollSummaryMonthLabel(month);
            const hint = `${label} 정산 내용 복사`;
            header.innerHTML = `<span>${escapeHtml(label)}</span>`
                + `<button type="button" class="payroll-summary-month-copy" data-month="${escapeHtml(month)}" title="${escapeHtml(hint)}" aria-label="${escapeHtml(hint)}"><i class="fa-regular fa-copy" aria-hidden="true"></i></button>`;
        });
    }

    function renderPayrollSummary(data) {
        payrollSummaryData = data;
        const body = document.getElementById('payroll-summary-body');
        const foot = document.getElementById('payroll-summary-foot');
        const rows = payrollSummarySortedRows(data);
        renderPayrollSummaryMonthHeaders(data);
        if (!rows.length) {
            body.innerHTML = `<tr><td colspan="14" class="empty-state">${escapeHtml(String(data.year))}년에 정산할 내역이 없습니다.</td></tr>`;
            foot.innerHTML = '';
        } else {
            body.innerHTML = rows.map(row => `<tr>${payrollSummaryTeacherHtml(row)}${(row.cells || []).map(cell => payrollSummaryCellHtml(cell, row.username)).join('')}<td class="payroll-summary-total-cell">${payrollSummaryWon(row.total)}</td></tr>`).join('');
            foot.innerHTML = `<tr><td>월 합계</td>${(data.month_totals || []).map(month =>
                month.total ? `<td>${payrollSummaryWon(month.total)}</td>` : '<td><span class="payroll-summary-empty">-</span></td>').join('')}<td>${payrollSummaryWon(data.grand_total)}</td></tr>`;
        }
        document.getElementById('payroll-summary-total').innerHTML =
            `<span class="payroll-summary-label">${escapeHtml(String(data.year))}년 정산 합계</span><strong>${payrollSummaryWon(data.grand_total)}</strong>`
            + `<em>선생님 ${rows.length}명 · 마감 ${Number(data.closed_count || 0)}월</em>`
            + (Number(data.open_count || 0) > 0 ? `<em class="is-open">미마감 ${Number(data.open_count)}월</em>` : '');
        const totals = data.totals || {};
        document.getElementById('payroll-summary-caption').textContent = PAYROLL_SUMMARY_SOURCES
            .map(source => `${source.label} ${payrollSummaryWon(totals[source.amount])}`).join(' · ');
        const notices = [];
        if (Number(data.unconfigured_count || 0) > 0) {
            notices.push(`<span class="badge badge-warning">단가 미설정 ${Number(data.unconfigured_count)}건 합계 제외</span>`);
        }
        // 숨김·정산 제외 선생님도 목록과 합계에서 뺐음은 화면에 남겨 둔다.
        if (Number(data.omitted_count || 0) > 0) {
            const omittedTotal = Number(data.omitted_total || 0);
            notices.push('<span class="payroll-summary-omitted">'
                + `숨김·정산 제외 선생님 ${Number(data.omitted_count)}명은 표시하지 않습니다`
                + (omittedTotal > 0 ? ` (${payrollSummaryWon(omittedTotal)} 합계 제외)` : '') + '</span>');
        }
        document.getElementById('payroll-summary-count').innerHTML = notices.join('');
    }

    async function initPayrollSummaryView() {
        if (!payrollSummaryBound) {
            payrollSummaryBound = true;
            document.getElementById('btn-load-payroll-summary').addEventListener('click', loadPayrollSummary);
            document.getElementById('payroll-summary-year').addEventListener('change', loadPayrollSummary);
            document.getElementById('payroll-summary-body').addEventListener('click', event => {
                const button = event.target.closest('.payroll-summary-cell-button');
                if (!button || !isStaff()) return;
                payrollSummaryTarget = { teacher: button.dataset.teacher || '', month: button.dataset.month || '' };
                switchView('teacher-payroll');
            });
            // 머리글은 다시 그려지지 않으므로 월별 복사 버튼 처리를 한 번만 묶어 둔다.
            for (let index = 1; index <= 12; index++) {
                document.getElementById(`payroll-summary-month-${index}`)?.addEventListener('click', event => {
                    const button = event.target.closest('.payroll-summary-month-copy');
                    if (button) copyPayrollSummaryMonth(button.dataset.month || '', button);
                });
            }
        }
        await loadPayrollSummary();
    }

    async function loadPayrollSummary() {
        const year = document.getElementById('payroll-summary-year').value.trim();
        const request = ++payrollSummaryRequest;
        document.getElementById('payroll-summary-body').innerHTML = '<tr><td colspan="14" class="empty-state">정산 내역을 불러오는 중입니다.</td></tr>';
        document.getElementById('payroll-summary-foot').innerHTML = '';
        try {
            const data = await apiFetch(`/api/user/payroll/summary${year ? `?year=${encodeURIComponent(year)}` : ''}`);
            if (request !== payrollSummaryRequest) return;
            renderPayrollSummaryYears(data);
            renderPayrollSummary(data);
        } catch (err) {
            if (request !== payrollSummaryRequest) return;
            document.getElementById('payroll-summary-body').innerHTML = `<tr><td colspan="14" class="empty-state">${escapeHtml(err.message || '정산 내역을 불러오지 못했습니다.')}</td></tr>`;
            document.getElementById('payroll-summary-caption').textContent = '정산 내역을 불러오지 못했습니다. 조회를 다시 시도해 주세요.';
            document.getElementById('payroll-summary-total').innerHTML = '<span>정산 내역을 불러오지 못했습니다.</span>';
        }
    }

    async function initTeacherPayrollView() {
        const month = document.getElementById('payroll-month');
        if (!month.value) month.value = new Date().toISOString().slice(0, 7);
        const teacherGroup = document.getElementById('payroll-teacher-group');
        teacherGroup.classList.toggle('hidden', !isStaff());
        if (isStaff()) {
            await loadPayrollTeacherOptions();
        }
        // 정산 종합 조회에서 넘어온 경우 해당 선생님·월로 바로 조회한다.
        if (payrollSummaryTarget) {
            if (payrollSummaryTarget.month) month.value = payrollSummaryTarget.month;
            const teacherSelect = document.getElementById('payroll-teacher');
            if (isStaff() && payrollSummaryTarget.teacher) teacherSelect.value = payrollSummaryTarget.teacher;
            payrollSummaryTarget = null;
        }
        await loadTeacherPayroll();
    }

    async function loadPayrollTeacherOptions() {
        const teacherSelect = document.getElementById('payroll-teacher');
        const selectedTeacher = teacherSelect.value;
        const data = await apiFetch('/api/user/teachers-options');
        let options = '<option value="">전체 선생님</option>';
        payrollTeacherOptions = data.teachers || [];
        payrollTeacherOptions.forEach(teacher => {
            const roleLabel = ROLE_LABELS[teacher.role] || '선생님';
            options += `<option value="${escapeHtml(teacher.username)}">${escapeHtml(userName(teacher.username))} (${roleLabel})</option>`;
        });
        teacherSelect.innerHTML = options;
        teacherSelect.value = payrollTeacherOptions.some(t => t.username === selectedTeacher) ? selectedTeacher : '';
    }

    async function loadTeacherPayroll() {
        const month = document.getElementById('payroll-month').value;
        const teacher = isStaff() ? document.getElementById('payroll-teacher').value.trim() : '';
        if (!month) return;
        payrollSelectedSessions.clear();
        const data = await apiFetch(`/api/user/payroll?month=${encodeURIComponent(month)}${teacher ? `&teacher_username=${encodeURIComponent(teacher)}` : ''}`);
        const payrollLines = data.lines || [];
        const excludedLines = data.excluded_lines || [];
        payrollRecordRows.clear();
        [...payrollLines, ...excludedLines].forEach(line => {
            (line.StudyLogIds || [line.StudyLogId]).forEach(id => {
                const book = (line.RecordBooks || []).find(item => Number(item.StudyLogId) === Number(id));
                payrollRecordRows.set(Number(id), { ...line, StudyLogId: id, BookTitle: book ? book.BookTitle : '' });
            });
        });
        const unconfiguredLines = payrollLines.filter(line => line.IsRateConfigured === false);
        const canTransfer = Boolean(isStaff() && teacher && !data.closed);
        renderPayrollTransferPanel(canTransfer, teacher);
        renderPayrollUnconfiguredLines(unconfiguredLines);
        renderPayrollTeamCards(payrollLines.filter(line => line.IsRateConfigured !== false), canTransfer, data.team_students || []);
        renderPayrollExcludedLines(excludedLines, canTransfer);
        renderPayrollClaims(data.claims || [], Boolean(data.closed));
        renderPayrollMaterials(data.material_requests || []);
        renderPayrollConsultations(data.consultation_lines || [], data.excluded_consultations || []);
        const claimCard = document.getElementById('payroll-claim-card');
        claimCard.classList.toggle('hidden', Boolean(isStaff() && !teacher && !document.getElementById('payroll-claim-id').value));
        // 마감된 달에는 청구 등록·수정을 잠그고, 관리 선생님 이상에게는 마감 해제 버튼을 보여 준다.
        payrollClaimLocked = Boolean(data.closed);
        applyPayrollClaimLock();
        const total = Object.values(data.totals).reduce((a,b) => a + Number(b), 0);
        document.getElementById('payroll-summary').innerHTML = `<span class="payroll-summary-label">${escapeHtml(month)} 정산 합계</span><strong>${total.toLocaleString()}원</strong>${data.closed ? '<em><i class="fa-solid fa-lock"></i> 마감 완료</em>' : '<em class="is-open"><i class="fa-solid fa-lock-open"></i> 정산 진행 중</em>'}`;
        document.getElementById('btn-close-payroll').classList.toggle('hidden', !isStaff() || !teacher || data.closed);
        document.getElementById('btn-reopen-payroll').classList.toggle('hidden', !isStaff() || !teacher || !data.closed);
    }

    function renderPayrollTransferPanel(canTransfer, sourceTeacher) {
        const panel = document.getElementById('payroll-transfer-panel');
        panel.classList.toggle('hidden', !canTransfer);
        const targetSelect = document.getElementById('payroll-transfer-teacher');
        targetSelect.innerHTML = '<option value="">이전할 선생님 선택</option>' + payrollTeacherOptions
            .filter(teacher => teacher.username !== sourceTeacher)
            .map(teacher => `<option value="${escapeHtml(teacher.username)}">${escapeHtml(userName(teacher.username))}</option>`)
            .join('');
        updatePayrollTransferSelection();
    }

    function payrollSessionKey(classId, studiedDay) {
        return `${classId}|${studiedDay}`;
    }

    function payrollTransferCheckbox(line, canTransfer) {
        if (!canTransfer || !line.ClassId || !line.StudiedDay) return '';
        const key = payrollSessionKey(line.ClassId, line.StudiedDay);
        return `<label class="payroll-transfer-check" title="이 차시의 담당 선생님 이전"><input type="checkbox" class="payroll-session-transfer-checkbox" data-session-key="${escapeHtml(key)}" data-class-id="${Number(line.ClassId)}" data-studied-day="${escapeHtml(line.StudiedDay)}" data-class-name="${escapeHtml(line.ClassName || '수업 정보 미연결')}"><span>선택</span></label>`;
    }

    // 정산 차시의 원본 학습 기록을 삭제하는 버튼. 삭제 가능 여부는 서버가 계산한 CanDelete만 신뢰한다.
    function payrollRecordDeleteButton(line) {
        if (!line || !line.CanDelete) return '';
        const ids = (line.StudyLogIds || [line.StudyLogId]).map(Number).filter(id => id > 0).join(',');
        if (!ids) return '';
        const label = `${line.StudentName || '학생'} ${line.StudiedDay || ''} 학습 기록 삭제`;
        return `<button type="button" class="btn btn-xs btn-outline payroll-record-delete-button" data-log-ids="${ids}" aria-label="${escapeHtml(label)}">기록 삭제</button>`;
    }

    // 정산 차시의 수업 구분(특강·일반)을 바꾸는 버튼. 서버가 계산한 CanChangeLessonType만 신뢰한다.
    function payrollLessonTypeToggle(studentName, studiedDay, lines) {
        if (!lines.length || lines.some(line => !line.CanChangeLessonType)) return '';
        const states = new Set(lines.map(line => Number(line.IsSpecial) === 1 ? 'special' : 'regular'));
        // 한 차시에 일반·특강이 섞여 있으면 어느 쪽으로 바꿀지 정할 수 없으므로 바꾸지 않는다.
        if (states.size !== 1) return '';
        const state = [...states][0];
        const ids = lines.flatMap(line => line.StudyLogIds || [line.StudyLogId]).map(Number).filter(id => id > 0);
        if (!ids.length) return '';
        const label = state === 'special' ? '특강' : '일반';
        const target = state === 'special' ? '일반' : '특강';
        const hint = `${studentName} ${studiedDay} 현재 ${label} · 눌러서 ${target}으로 정정`;
        return `<button type="button" class="payroll-type-toggle is-${state}" data-log-ids="${ids.join(',')}" data-current="${state}" title="${escapeHtml(hint)}" aria-label="${escapeHtml(hint)}">${label}</button>`;
    }

    // 체크 칸에 마우스를 올리면 수업 횟수와 함께 학습 이력의 도서명·수업 내용, 보존한 정산 기준을 안내한다.
    function payrollAttendanceTooltip(count, lines, basisText) {
        const unique = values => [...new Set(values)];
        const books = unique((lines || []).flatMap(line => (line.RecordBooks || [])
            .map(item => String(item.BookTitle || '').trim()))
            .filter(title => title && title !== '도서 정보 없음'));
        const contents = unique((lines || []).map(line => String(line.LessonContent || '').trim()).filter(Boolean));
        const parts = [`수업 ${count}회`];
        if (books.length) parts.push(`도서: ${books.join(', ')}`);
        if (contents.length) parts.push(`수업 내용: ${contents.join(' / ')}`);
        if (basisText) parts.push(basisText);
        return escapeHtml(parts.join('\n'));
    }

    function updatePayrollTransferSelection() {
        const count = payrollSelectedSessions.size;
        const label = document.getElementById('payroll-transfer-selection');
        const button = document.getElementById('btn-transfer-payroll-sessions');
        if (label) label.textContent = count ? `${count}개 차시 선택됨` : '선택한 차시 없음';
        if (button) button.disabled = !count || !document.getElementById('payroll-transfer-teacher')?.value;
    }

    function payrollLessonTypeBadge(student) {
        const lines = student.lines || [];
        const specialCount = lines.filter(line => Number(line.IsSpecial) === 1).length;
        const regularCount = lines.length - specialCount;
        const type = lines.length
            ? (specialCount && regularCount ? 'mixed' : specialCount ? 'special' : 'regular')
            : (Number(student.IsSpecial) === 1 ? 'special' : 'regular');
        const label = { regular: '일반', special: '특강', mixed: '일반·특강' }[type];
        const detail = lines.length
            ? `해당 월 정산 기록 기준 · 일반 ${regularCount}건 · 특강 ${specialCount}건`
            : '정산 기록 없음 · 현재 반 설정 기준';
        return `<span class="payroll-lesson-type is-${type}" tabindex="0" title="${detail}" aria-label="${label} · ${detail}">${label}</span>${lines.length ? '' : '<small class="payroll-lesson-type-note">현재 반 기준</small>'}`;
    }

    function renderPayrollTeamCards(lines, canTransfer = false, teamStudents = []) {
        const container = document.getElementById('payroll-team-cards');
        const teams = new Map();
        lines.forEach(line => {
            const teamKey = `${line.ClassId || 'unlinked'}|${line.ClassName || '수업 정보 미연결'}`;
            if (!teams.has(teamKey)) teams.set(teamKey, []);
            teams.get(teamKey).push(line);
        });
        if (!teams.size) {
            container.innerHTML = '<div class="card payroll-empty-state"><i class="fa-solid fa-calendar-xmark"></i><p>해당 월에 정산할 수업 내역이 없습니다.</p></div>';
            return;
        }
        const dayOrder = day => {
            const value = String(day || '').trim().replace(/요일$/, '').toUpperCase();
            const index = ['월', '화', '수', '목', '금', '토', '일'].indexOf(value);
            const legacyIndex = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].indexOf(value);
            return index >= 0 ? index : legacyIndex >= 0 ? legacyIndex : 7;
        };
        const compare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'ko', { numeric: true });
        const sortedTeams = [...teams.values()].sort(([a], [b]) =>
            dayOrder(a.DayOfWeek) - dayOrder(b.DayOfWeek)
            || compare(a.StartTime || '99:99', b.StartTime || '99:99')
            || compare(a.ClassName, b.ClassName)
            || compare(a.ClassId, b.ClassId)
        );
        container.innerHTML = sortedTeams.map(teamLines => {
            const teamName = teamLines[0].ClassName || '수업 정보 미연결';
            const lessonDates = [...new Set(teamLines.map(line => line.StudiedDay).filter(Boolean))].sort();
            // 정산 표는 비교하기 쉽게 항상 1~5차시 칸을 유지한다.
            const dates = Array.from({ length: 5 }, (_, index) => lessonDates[index] || '');
            const students = new Map();
            teamLines.forEach(line => {
                const formattedGrade = formatPayrollGrade(line.GradeSnapshot || line.CurrentGrade);
                const key = line.StudentRowId != null ? `student:${line.StudentRowId}` : `${line.StudentName || '-'}|${formattedGrade}`;
                if (!students.has(key)) students.set(key, { name: line.StudentName || '-', grade: formattedGrade, lines: [] });
                students.get(key).lines.push(line);
            });
            // 수업 기록이 전혀 없는 팀 소속 학생도 결석 칸과 함께 표시한다.
            teamStudents.filter(student => student.ClassId === teamLines[0].ClassId).forEach(student => {
                const key = `student:${student.StudentRowId}`;
                if (!students.has(key)) students.set(key, {
                    name: student.StudentName || '-', grade: formatPayrollGrade(student.CurrentGrade), IsSpecial: student.IsSpecial, lines: []
                });
            });
            const teamTotal = teamLines.reduce((sum, line) => sum + Number(line.Amount || 0), 0);
            const headerCells = dates.map((date, index) => {
                const sessionLine = date ? teamLines.find(line => line.StudiedDay === date) : null;
                const checkbox = sessionLine ? payrollTransferCheckbox(sessionLine, canTransfer) : '';
                return `<th><span>${index + 1}차시</span><small>${date ? escapeHtml(date.slice(5).replace('-', '/')) : '&nbsp;'}</small>${checkbox}</th>`;
            }).join('');
            const rows = [...students.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(student => {
                const attendanceCounts = new Map();
                student.lines.forEach(line => {
                    const date = line.StudiedDay;
                    attendanceCounts.set(date, (attendanceCounts.get(date) || 0) + 1);
                });
                const amount = student.lines.reduce((sum, line) => sum + Number(line.Amount || 0), 0);
                const attendanceCells = dates.map(date => {
                    const count = date ? (attendanceCounts.get(date) || 0) : 0;
                    const dateLines = student.lines.filter(line => line.StudiedDay === date);
                    const deleteButton = count ? payrollRecordDeleteButton({
                        StudentName: student.name, StudiedDay: date,
                        StudyLogIds: dateLines.flatMap(line => line.StudyLogIds || [line.StudyLogId]),
                        CanDelete: dateLines.every(line => line.CanDelete),
                    }) : '';
                    const basisText = dateLines.map(line => line.PayrollBasisLabel
                        ? `${line.IsSpecial ? '특강' : (line.CategoryName || '종류 미설정')} · ${Number(line.UnitAmount).toLocaleString()}원 · ${line.PayrollBasisLabel}`
                        : '').filter(Boolean).join(' / ');
                    if (!count) return '<td>-</td>';
                    const tooltip = payrollAttendanceTooltip(count, dateLines, basisText);
                    const typeToggle = payrollLessonTypeToggle(student.name, date, dateLines);
                    return `<td class="is-attended" aria-label="${tooltip}" title="${tooltip}"><span class="payroll-attendance-marks" aria-hidden="true">${'<i class="fa-solid fa-check"></i>'.repeat(count)}</span>${typeToggle}${deleteButton}</td>`;
                }).join('');
                return `<tr><td class="payroll-grade">${escapeHtml(student.grade)}</td><td class="payroll-student-name">${escapeHtml(student.name)}</td><td>${payrollLessonTypeBadge(student)}</td>${attendanceCells}<td><b>${student.lines.length}회</b></td><td class="payroll-amount">${amount.toLocaleString()}원</td></tr>`;
            }).join('');
            return `<article class="card payroll-team-card"><header><div><span class="payroll-team-eyebrow">수업 팀</span><h3>${escapeHtml(teamName)}</h3></div><div class="payroll-team-total"><span>팀 정산액</span><strong>${teamTotal.toLocaleString()}원</strong></div></header><div class="table-responsive"><table class="modern-table payroll-session-table"><thead><tr><th>학년</th><th>이름</th><th>수업 구분</th>${headerCells}<th>총 차시</th><th>정산액</th></tr></thead><tbody>${rows}</tbody></table></div></article>`;
        }).join('');
    }

    function renderPayrollUnconfiguredLines(lines) {
        const card = document.getElementById('payroll-unconfigured-card');
        card.classList.toggle('hidden', !lines.length);
        if (!lines.length) return;
        document.getElementById('payroll-unconfigured-count').textContent = `${lines.length}건`;
        document.getElementById('payroll-unconfigured-body').innerHTML = lines.map(line => {
            const grade = formatPayrollGrade(line.GradeSnapshot || line.CurrentGrade);
            const lessonType = line.IsSpecial ? '특강' : '일반 수업';
            const deleteButton = payrollRecordDeleteButton(line);
            return `<tr><td>${escapeHtml(line.ClassName || '수업 정보 미연결')}</td><td>${escapeHtml(grade)}</td><td><b>${escapeHtml(line.StudentName || '-')}</b></td><td>${escapeHtml(line.StudiedDay || '-')}</td><td>${lessonType}</td><td class="payroll-unconfigured-reason">${escapeHtml(line.Reason || '정산 기준 미설정')}${deleteButton}</td></tr>`;
        }).join('');
    }

    function renderPayrollExcludedLines(lines, canRestore) {
        const card = document.getElementById('payroll-excluded-card');
        card.classList.toggle('hidden', !lines.length);
        document.getElementById('payroll-excluded-body').innerHTML = lines.map(line => {
            const restoreControl = canRestore && !line.IsPayrollClosed && !line.IsTeacherExcluded
                ? `<button type="button" class="btn btn-xs btn-outline payroll-restore-button" data-log-ids="${Number(line.StudyLogId)}">정산에 다시 포함</button>`
                : (line.IsPayrollClosed ? '마감 완료' : (line.IsTeacherExcluded ? '계정 관리에서 해제' : '-'));
            const deleteButton = payrollRecordDeleteButton(line);
            return `<tr><td>${escapeHtml(userName(line.TeacherUsername))}</td><td>${escapeHtml(line.ClassName || '수업 정보 미연결')}</td><td>${escapeHtml(line.StudentName || '-')}</td><td>${escapeHtml(line.StudiedDay)}<small>기록 #${Number(line.StudyLogId)}</small></td><td>${line.IsSpecial ? '특강' : '일반'}</td><td>${escapeHtml(line.ExclusionReason || '정산에서만 제외')}</td><td class="payroll-excluded-actions">${restoreControl}${deleteButton}</td></tr>`;
        }).join('');
    }

    let payrollDeleteTargets = [];
    let isPayrollDeleting = false;

    // 잘못 기록한 학습 기록을 삭제하기 전에 학생·날짜·도서·기록 번호를 확인시킨다.
    function openPayrollRecordDeleteModal(records) {
        const dialog = document.getElementById('modal-payroll-record-delete');
        if (!dialog || !records.length) return;
        payrollDeleteTargets = records;
        isPayrollDeleting = false;
        const first = records[0];
        document.getElementById('payroll-record-delete-count').textContent =
            `${first.StudentName || '학생 미상'} · ${first.StudiedDay || '일자 미상'} 학습 기록 ${records.length}건을 삭제합니다.`;
        document.getElementById('payroll-record-delete-list').innerHTML = records.map(record =>
            `<div class="studylog-bulk-delete-item"><strong>#${Number(record.StudyLogId)}</strong><span>${escapeHtml(record.BookTitle || '도서 미상')}</span><span>${escapeHtml(record.ClassName || '수업 정보 미연결')}</span><time>${escapeHtml(record.StudiedDay || '')}</time></div>`).join('');
        const error = document.getElementById('payroll-record-delete-error');
        error.textContent = '';
        error.classList.add('hidden');
        const submit = document.getElementById('btn-submit-payroll-record-delete');
        submit.disabled = false;
        dialog.classList.remove('hidden');
        document.getElementById('btn-cancel-payroll-record-delete').focus();
    }

    function closePayrollRecordDeleteModal() {
        if (isPayrollDeleting) return;
        document.getElementById('modal-payroll-record-delete').classList.add('hidden');
        payrollDeleteTargets = [];
    }

    async function submitPayrollRecordDelete() {
        if (isPayrollDeleting || !payrollDeleteTargets.length) return;
        const records = payrollDeleteTargets;
        const submit = document.getElementById('btn-submit-payroll-record-delete');
        const error = document.getElementById('payroll-record-delete-error');
        isPayrollDeleting = true;
        submit.disabled = true;
        try {
            const result = await apiFetch('/api/user/payroll/records/delete', { method: 'POST', body: JSON.stringify({
                PayrollMonth: document.getElementById('payroll-month').value,
                TeacherUsername: records[0].TeacherUsername || '',
                LogIds: records.map(record => Number(record.StudyLogId)),
                Confirmation: '학습 기록 삭제'
            }) });
            document.getElementById('modal-payroll-record-delete').classList.add('hidden');
            payrollDeleteTargets = [];
            createActionFeedback().show(result.message || '학습 기록을 삭제했습니다.', 'success');
            await loadTeacherPayroll();
        } catch (err) {
            error.textContent = `기록을 삭제하지 못했습니다. ${err.message}`;
            error.classList.remove('hidden');
            submit.disabled = false;
        } finally {
            isPayrollDeleting = false;
        }
    }

    let payrollLessonTypeTargets = [];
    let isPayrollLessonTypeSaving = false;

    // 잘못 입력한 수업 구분(특강·일반)을 바로잡기 전에 학생·날짜·도서·기록 번호와 변경 방향을 확인시킨다.
    function openPayrollLessonTypeModal(button) {
        const dialog = document.getElementById('modal-payroll-lesson-type');
        if (!dialog) return;
        const records = button.dataset.logIds.split(',').map(id => payrollRecordRows.get(Number(id))).filter(Boolean);
        if (!records.length) {
            createActionFeedback(button).show('변경할 학습 기록을 다시 조회해 주세요.', 'warning');
            return;
        }
        const isSpecial = button.dataset.current !== 'special';
        payrollLessonTypeTargets = { records, isSpecial };
        isPayrollLessonTypeSaving = false;
        const first = records[0];
        document.getElementById('payroll-lesson-type-summary').textContent =
            `${first.StudentName || '학생 미상'} · ${first.StudiedDay || '일자 미상'} · ${first.ClassName || '수업 정보 미연결'}`;
        document.getElementById('payroll-lesson-type-target').textContent = isSpecial ? '특강' : '일반';
        document.getElementById('payroll-lesson-type-note').textContent = isSpecial
            ? '특강 학생수당 단가로 다시 계산됩니다. 마감 전 정산 금액만 바뀌고 학습 내용·도서·날짜는 그대로입니다.'
            : '해당 수업 종류의 일반 수업 단가로 다시 계산됩니다. 마감 전 정산 금액만 바뀌고 학습 내용·도서·날짜는 그대로입니다.';
        document.getElementById('payroll-lesson-type-list').innerHTML = records.map(record =>
            `<div class="studylog-bulk-delete-item"><strong>#${Number(record.StudyLogId)}</strong><span>${escapeHtml(record.BookTitle || '도서 미상')}</span><span>${escapeHtml(userName(record.TeacherUsername))}</span><time>${escapeHtml(record.StudiedDay || '')}</time></div>`).join('');
        const error = document.getElementById('payroll-lesson-type-error');
        error.textContent = '';
        error.classList.add('hidden');
        document.getElementById('btn-submit-payroll-lesson-type').disabled = false;
        dialog.classList.remove('hidden');
        document.getElementById('btn-cancel-payroll-lesson-type').focus();
    }

    function closePayrollLessonTypeModal() {
        if (isPayrollLessonTypeSaving) return;
        document.getElementById('modal-payroll-lesson-type').classList.add('hidden');
        payrollLessonTypeTargets = [];
    }

    async function submitPayrollLessonType() {
        if (isPayrollLessonTypeSaving || !payrollLessonTypeTargets.records) return;
        const { records, isSpecial } = payrollLessonTypeTargets;
        const submit = document.getElementById('btn-submit-payroll-lesson-type');
        const error = document.getElementById('payroll-lesson-type-error');
        submit.disabled = true;
        isPayrollLessonTypeSaving = true;
        try {
            const result = await apiFetch('/api/user/payroll/lesson-type', { method: 'POST', body: JSON.stringify({
                PayrollMonth: document.getElementById('payroll-month').value,
                TeacherUsername: records[0].TeacherUsername || '',
                LogIds: records.map(record => Number(record.StudyLogId)),
                IsSpecial: isSpecial,
                Confirmation: '수업 구분 변경'
            }) });
            document.getElementById('modal-payroll-lesson-type').classList.add('hidden');
            payrollLessonTypeTargets = [];
            createActionFeedback().show(result.message || '수업 구분을 바꿨습니다.', 'success');
            await loadTeacherPayroll();
        } catch (err) {
            error.textContent = `수업 구분을 바꾸지 못했습니다. ${err.message}`;
            error.classList.remove('hidden');
            submit.disabled = false;
        } finally {
            isPayrollLessonTypeSaving = false;
        }
    }

    function formatPayrollGrade(grade) {
        const value = String(grade || '').replace(/\s+/g, '');
        const elementary = value.match(/^초(?:등)?(?:학교)?([1-6])(?:학년)?$/) || value.match(/^([1-6])(?:학년)?$/);
        if (elementary) return `초${elementary[1]}`;
        const middle = value.match(/^중(?:등)?(?:학교)?([1-3])(?:학년)?$/);
        if (middle) return `중${middle[1]}`;
        const middleNumber = value.match(/^([7-9])(?:학년)?$/);
        if (middleNumber) return `중${Number(middleNumber[1]) - 6}`;
        return value || '-';
    }

    function renderPayrollMaterials(requests) {
        document.getElementById('payroll-material-card').classList.toggle('hidden', !requests.length);
        const total = requests.reduce((sum, item) => sum + Number(item.ApprovedAmount || 0), 0);
        document.getElementById('payroll-material-total').textContent = `${total.toLocaleString()}원`;
        document.getElementById('payroll-material-body').innerHTML = requests.map(item => {
            const fields = (item.MaterialFields || []).map(field => field === 'IsPdfExist' ? pdfStatusLabel(item.BookData?.IsPdfExist || 1) : MATERIAL_FIELD_LABELS[field] || field).join(', ') || '도서만 등록';
            const manage = isStaff() ? `<button type="button" class="btn btn-xs btn-danger btn-material-delete" data-id="${Number(item.Id)}">삭제</button>` : '-';
            return `<tr><td>${escapeHtml(userName(item.RequestedBy || '-'))}</td><td>${escapeHtml((item.ReviewedAt || '').slice(0, 10) || '-')}</td><td>${escapeHtml(requestBookTitle(item))}</td><td>${escapeHtml(item.BookCategoryLabel || '-')}</td><td>${escapeHtml(fields)}</td><td class="payroll-amount">${Number(item.ApprovedAmount || 0).toLocaleString()}원</td><td>${manage}</td></tr>`;
        }).join('');
        document.getElementById('payroll-material-body').querySelectorAll('.btn-material-delete').forEach(btn => btn.addEventListener('click', () => deleteBookMaterialRequest(btn.dataset.id, loadTeacherPayroll)));
    }

    function renderPayrollClaims(claims, closed = false) {
        const card = document.getElementById('payroll-claim-list-card');
        // 일반 선생님도 본인 청구 내역을 확인할 수 있게 빈 목록도 안내와 함께 보여 준다.
        card.classList.toggle('hidden', !claims.length && isStaff());
        payrollClaimsById.clear();
        claims.forEach(claim => payrollClaimsById.set(Number(claim.Id), claim));
        document.getElementById('payroll-claims-body').innerHTML = claims.length ? claims.map(claim => {
            // 마감된 달의 청구는 서버가 변경을 막으므로 화면에서도 버튼을 두지 않는다.
            const actions = closed ? '<span class="text-muted">마감됨</span>'
                : `<button type="button" class="btn btn-xs btn-outline btn-edit-payroll-claim" data-id="${Number(claim.Id)}">수정</button> <button type="button" class="btn btn-xs btn-danger btn-delete-payroll-claim" data-id="${Number(claim.Id)}">삭제</button>`;
            return `<tr><td>${escapeHtml(userName(claim.TeacherUsername))}</td><td>${escapeHtml(claim.ClaimDate || '-')}</td><td>${escapeHtml(claim.ItemName)}</td><td>${escapeHtml(claim.Description || '-')}</td><td class="payroll-amount">${Number(claim.Amount || 0).toLocaleString()}원</td><td>${actions}</td></tr>`;
        }).join('') : '<tr><td colspan="6" class="empty-state">이 달에 등록한 추가 청구가 없습니다.</td></tr>';
    }

    // 마감된 달에는 청구를 등록·수정할 수 없으므로 서버 오류를 기다리지 않고 화면에서 먼저 잠근다.
    function applyPayrollClaimLock() {
        ['payroll-claim-date', 'payroll-claim-name', 'payroll-claim-amount', 'payroll-claim-description'].forEach(id => {
            const input = document.getElementById(id);
            if (input) input.disabled = payrollClaimLocked;
        });
        const submit = document.getElementById('btn-submit-payroll-claim');
        if (submit) submit.disabled = payrollClaimLocked;
        document.getElementById('payroll-claim-locked-note')?.classList.toggle('hidden', !payrollClaimLocked);
    }

    function payrollClaimFormTitle(text) {
        document.getElementById('payroll-claim-form-title').innerHTML = text;
    }

    function payrollClaimSubtitle(text) {
        const subtitle = document.getElementById('payroll-claim-subtitle');
        if (subtitle) subtitle.textContent = text;
    }

    function todayForInput() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    function resetPayrollClaimForm() {
        document.getElementById('form-payroll-claim').reset();
        document.getElementById('payroll-claim-id').value = '';
        payrollEditingClaimTeacher = '';
        if (!isStaff()) {
            // 일반 선생님은 본인 명의로만 청구하며, 청구일은 오늘로 미리 채운다.
            document.getElementById('payroll-claim-date').value = todayForInput();
            payrollClaimFormTitle(`<i class="fa-solid fa-circle-plus"></i> 내 추가 청구 등록`);
            payrollClaimSubtitle(`${userName(currentUser?.username || '')} 선생님 명의로 등록되어 정산에 바로 반영됩니다.`);
        } else {
            payrollClaimFormTitle('<i class="fa-solid fa-circle-plus"></i> 추가 청구 등록');
            payrollClaimSubtitle('등록한 금액은 선택한 정산월에 즉시 포함됩니다.');
        }
        document.getElementById('btn-submit-payroll-claim').innerHTML = '<i class="fa-solid fa-plus"></i> 청구 등록';
        document.getElementById('btn-cancel-payroll-claim-edit').classList.add('hidden');
        const selectedTeacher = document.getElementById('payroll-teacher')?.value.trim();
        document.getElementById('payroll-claim-card').classList.toggle('hidden', Boolean(isStaff() && !selectedTeacher));
        applyPayrollClaimLock();
    }

    function startPayrollClaimEdit(claim) {
        document.getElementById('payroll-claim-id').value = claim.Id;
        document.getElementById('payroll-month').value = claim.PayrollMonth;
        document.getElementById('payroll-claim-date').value = claim.ClaimDate || '';
        document.getElementById('payroll-claim-name').value = claim.ItemName || '';
        document.getElementById('payroll-claim-amount').value = Number(claim.Amount || 0);
        document.getElementById('payroll-claim-description').value = claim.Description || '';
        payrollEditingClaimTeacher = claim.TeacherUsername;
        payrollClaimFormTitle(`<i class="fa-solid fa-pen"></i> ${escapeHtml(userName(claim.TeacherUsername))} 추가 청구 수정`);
        document.getElementById('btn-submit-payroll-claim').innerHTML = '<i class="fa-solid fa-check"></i> 수정 저장';
        document.getElementById('btn-cancel-payroll-claim-edit').classList.remove('hidden');
        const card = document.getElementById('payroll-claim-card');
        card.classList.remove('hidden');
        applyPayrollClaimLock();
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    document.getElementById('btn-load-payroll')?.addEventListener('click', () => { const feedback = createActionFeedback('#btn-load-payroll'); loadTeacherPayroll().catch(e => feedback.show(e.message, 'error')); });
    document.getElementById('payroll-teacher')?.addEventListener('change', () => {
        const feedback = createActionFeedback(); resetPayrollClaimForm(); loadTeacherPayroll().catch(e => feedback.show(e.message, 'error')); });
    document.getElementById('payroll-month')?.addEventListener('change', () => {
        const feedback = createActionFeedback(); resetPayrollClaimForm(); loadTeacherPayroll().catch(e => feedback.show(e.message, 'error')); });
    document.getElementById('payroll-transfer-teacher')?.addEventListener('change', updatePayrollTransferSelection);
    document.getElementById('view-teacher-payroll')?.addEventListener('click', async event => {
        const typeButton = event.target.closest('.payroll-type-toggle');
        if (typeButton && !typeButton.disabled) {
            openPayrollLessonTypeModal(typeButton);
            return;
        }
        const deleteButton = event.target.closest('.payroll-record-delete-button');
        if (deleteButton && !deleteButton.disabled) {
            const records = deleteButton.dataset.logIds.split(',').map(id => payrollRecordRows.get(Number(id))).filter(Boolean);
            if (!records.length) {
                createActionFeedback(event).show('삭제할 학습 기록을 다시 조회해 주세요.', 'warning');
                return;
            }
            openPayrollRecordDeleteModal(records);
            return;
        }
        const button = event.target.closest('.payroll-restore-button');
        if (!button || button.disabled || !isStaff()) return;
        const feedback = createActionFeedback(event);
        const lines = button.dataset.logIds.split(',').map(id => payrollRecordRows.get(Number(id)));
        if (!lines.length || lines.some(line => !line)) return;
        const first = lines[0];
        const month = document.getElementById('payroll-month').value;
        const preview = lines.map(line => `${line.StudentName} · ${line.ClassName || '수업 미연결'} · ${line.StudiedDay} · 기록 #${line.StudyLogId}`).join('\n');
        try {
            if (!(await feedback.confirm(`${userName(first.TeacherUsername)} 선생님의 다음 ${lines.length}건을 정산에 다시 포함할까요?\n\n${preview}\n\n학습 기록과 월말 보고는 유지되며, 정산 차시와 금액만 다시 계산됩니다.`))) return;
            button.disabled = true;
            const result = await apiFetch('/api/user/payroll/exclusions', {method: 'POST', body: JSON.stringify({
                PayrollMonth: month, TeacherUsername: first.TeacherUsername, StudentRowId: first.StudentRowId,
                StudiedDay: first.StudiedDay, LogIds: lines.map(line => Number(line.StudyLogId)), Excluded: false
            })});
            await loadTeacherPayroll();
            feedback.show(result.message, 'success');
        } catch (err) {
            feedback.show(err.message, 'error');
        } finally { button.disabled = false; }
    });
    document.getElementById('btn-cancel-payroll-record-delete')?.addEventListener('click', closePayrollRecordDeleteModal);
    document.getElementById('btn-close-payroll-record-delete')?.addEventListener('click', closePayrollRecordDeleteModal);
    document.getElementById('btn-submit-payroll-record-delete')?.addEventListener('click', submitPayrollRecordDelete);
    document.getElementById('btn-cancel-payroll-lesson-type')?.addEventListener('click', closePayrollLessonTypeModal);
    document.getElementById('btn-close-payroll-lesson-type')?.addEventListener('click', closePayrollLessonTypeModal);
    document.getElementById('btn-submit-payroll-lesson-type')?.addEventListener('click', submitPayrollLessonType);
    document.getElementById('view-teacher-payroll')?.addEventListener('change', event => {
        const checkbox = event.target.closest('.payroll-session-transfer-checkbox');
        if (!checkbox) return;
        const key = checkbox.dataset.sessionKey;
        if (checkbox.checked) {
            payrollSelectedSessions.set(key, {
                ClassId: Number(checkbox.dataset.classId),
                StudiedDay: checkbox.dataset.studiedDay,
                ClassName: checkbox.dataset.className
            });
        } else {
            payrollSelectedSessions.delete(key);
        }
        document.querySelectorAll('.payroll-session-transfer-checkbox').forEach(item => {
            if (item.dataset.sessionKey === key) item.checked = checkbox.checked;
        });
        updatePayrollTransferSelection();
    });
    document.getElementById('btn-transfer-payroll-sessions')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        try {
        const month = document.getElementById('payroll-month').value;
        const sourceTeacher = document.getElementById('payroll-teacher').value.trim();
        const targetTeacher = document.getElementById('payroll-transfer-teacher').value.trim();
        const sessions = [...payrollSelectedSessions.values()];
        if (!month || !sourceTeacher || !targetTeacher || !sessions.length) return;
        const sessionSummary = sessions.map(item => `${item.ClassName} ${item.StudiedDay}`).join('\n');
        if (!(await feedback.confirm(`${sourceTeacher} 선생님의 아래 ${sessions.length}개 차시를 ${targetTeacher} 선생님에게 이전할까요?\n\n${sessionSummary}\n\n이전 즉시 두 선생님의 정산 금액이 다시 계산됩니다.`))) return;
        const result = await apiFetch('/api/user/payroll/transfer-sessions', {
            method: 'POST',
            body: JSON.stringify({
                PayrollMonth: month,
                SourceTeacherUsername: sourceTeacher,
                TargetTeacherUsername: targetTeacher,
                Sessions: sessions.map(({ ClassId, StudiedDay }) => ({ ClassId, StudiedDay }))
            })
        });
        feedback.show(result.message, 'success');
        await loadTeacherPayroll();
        } catch (err) { feedback.show(err.message, 'error'); }
    });
    // 탭은 표시만 전환하여 파일·입력값·미리보기 상태를 유지한다.
    function switchUtilityTab(key, focus = false) {
        const tabs = [...document.querySelectorAll('#view-utilities [data-utility-tab]')];
        const selected = tabs.find(tab => tab.dataset.utilityTab === key);
        if (!selected) return;
        tabs.forEach(tab => {
            const active = tab === selected;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
        });
        if (focus) selected.focus();
    }

    document.querySelectorAll('#view-utilities [data-utility-tab]').forEach(tab => {
        tab.addEventListener('click', () => switchUtilityTab(tab.dataset.utilityTab));
        tab.addEventListener('keydown', event => {
            const tabs = [...document.querySelectorAll('#view-utilities [data-utility-tab]')];
            const index = tabs.indexOf(tab);
            let next;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            switchUtilityTab(tabs[next].dataset.utilityTab, true);
        });
    });

    async function initUtilitiesView() {
        const month = document.getElementById('utility-backfill-month');
        if (!month.value) month.value = new Date().toISOString().slice(0, 7);
        const teacherSelect = document.getElementById('teacher-assignment-teacher');
        const previousTeacher = teacherSelect.value;
        const data = await apiFetch('/api/user/teachers-options');
        teacherSelect.innerHTML = '<option value="">선생님 선택</option>' + (data.teachers || []).map(t =>
            `<option value="${escapeHtml(t.username)}">${escapeHtml(t.name || t.username)} (${escapeHtml(t.username)})</option>`).join('');
        teacherSelect.value = (data.teachers || []).some(t => t.username === previousTeacher) ? previousTeacher : '';
        if (teacherSelect.value !== previousTeacher) resetTeacherAssignment();
        await loadDuplicateBooksPreview();
        await loadStudyLogCsvRuns();
    }

    let teacherAssignmentPreview = null;
    let teacherAssignmentVersion = 0;
    let teacherAssignmentBusy = false;

    function resetTeacherAssignment() {
        teacherAssignmentVersion++;
        teacherAssignmentPreview = null;
        document.getElementById('teacher-assignment-preview-card').classList.add('hidden');
        document.getElementById('btn-apply-teacher-assignment').disabled = true;
        document.getElementById('teacher-assignment-summary').textContent = '조건을 확인하고 미리보기를 실행해 주세요.';
    }

    function updateTeacherAssignmentSelection() {
        const boxes = [...document.querySelectorAll('.teacher-assignment-checkbox')];
        const selected = boxes.filter(box => box.checked).length;
        const all = document.getElementById('teacher-assignment-select-all');
        all.checked = boxes.length > 0 && selected === boxes.length;
        all.indeterminate = selected > 0 && selected < boxes.length;
        all.disabled = !boxes.length || teacherAssignmentBusy;
        document.getElementById('btn-apply-teacher-assignment').disabled = !selected || teacherAssignmentBusy;
        if (teacherAssignmentPreview) {
            const p = teacherAssignmentPreview;
            document.getElementById('teacher-assignment-summary').textContent = `${p.teacher.name || p.teacher.username} · 파일 ${p.source_count ?? p.total_count}차시 · 미리보기 ${p.total_count}건 · 지정 가능 ${p.ready_count}건 · 제외 ${p.total_count - p.ready_count}건 · 선택 ${selected}건`;
        }
    }

    function setTeacherAssignmentBusy(busy) {
        teacherAssignmentBusy = busy;
        ['teacher-assignment-file', 'teacher-assignment-teacher', 'teacher-assignment-month', 'btn-preview-teacher-assignment'].forEach(id => {
            document.getElementById(id).disabled = busy;
        });
        document.querySelectorAll('.teacher-assignment-checkbox').forEach(box => { box.disabled = busy; });
        updateTeacherAssignmentSelection();
    }

    ['teacher-assignment-file', 'teacher-assignment-teacher', 'teacher-assignment-month'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', resetTeacherAssignment);
    });
    document.getElementById('teacher-assignment-select-all')?.addEventListener('change', event => {
        document.querySelectorAll('.teacher-assignment-checkbox').forEach(box => { box.checked = event.target.checked; });
        updateTeacherAssignmentSelection();
    });
    document.getElementById('teacher-assignment-preview-body')?.addEventListener('change', updateTeacherAssignmentSelection);
    document.getElementById('btn-preview-teacher-assignment')?.addEventListener('click', async () => {
        const feedback = createActionFeedback('#btn-preview-teacher-assignment');
        resetTeacherAssignment();
        const version = teacherAssignmentVersion;
        try {
            const file = document.getElementById('teacher-assignment-file').files[0];
            const teacher = document.getElementById('teacher-assignment-teacher').value;
            if (!file || !teacher) return feedback.show('파일과 실제 진행 선생님을 선택해 주세요.', 'warning');
            if (file.size > 5 * 1024 * 1024) return feedback.show('파일은 5MB 이하로 준비해 주세요.', 'warning');
            const form = new FormData();
            form.append('file', file);
            form.append('teacher_username', teacher);
            form.append('month', document.getElementById('teacher-assignment-month').value);
            setTeacherAssignmentBusy(true);
            const data = await apiFetch('/api/user/utilities/teacher-assignment/preview', { method: 'POST', body: form });
            if (version !== teacherAssignmentVersion) return;
            teacherAssignmentPreview = data;
            document.getElementById('teacher-assignment-preview-body').innerHTML = data.rows.map((row, index) =>
                `<tr><td>${row.ready ? `<input type="checkbox" class="teacher-assignment-checkbox" data-index="${index}" ${row.auto_select ? 'checked' : ''} aria-label="${escapeHtml(row.server_student_name || row.student_name)} ${escapeHtml(row.studied_day)} 기록 ${Number(row.studylog_id)} 선택">` : '—'}</td><td>${escapeHtml(row.sheet)} / ${row.row_number}행 / ${escapeHtml(row.column)}</td><td>${escapeHtml(row.student_name)}<br><small>서버: ${escapeHtml(row.server_student_name || '—')}${row.server_student_id != null ? ` (#${Number(row.server_student_id)})` : ''}</small></td><td>${escapeHtml(row.studied_day)}</td><td>${row.studylog_id ? `#${Number(row.studylog_id)} ` : ''}${escapeHtml(row.book_title || '—')}</td><td>${escapeHtml(row.current_teacher ? userName(row.current_teacher) : '미지정')}</td><td>${escapeHtml(row.message)}</td></tr>`).join('');
            document.getElementById('teacher-assignment-preview-card').classList.remove('hidden');
        } catch (err) { feedback.show(err.message, 'error'); }
        finally { setTeacherAssignmentBusy(false); }
    });
    document.getElementById('btn-export-teacher-assignment')?.addEventListener('click', () => {
        const preview = teacherAssignmentPreview;
        if (!preview) return;
        const feedback = createActionFeedback('#btn-export-teacher-assignment');
        try {
            const selected = new Set([...document.querySelectorAll('.teacher-assignment-checkbox:checked')].map(box => Number(box.dataset.index)));
            const sourceFile = document.getElementById('teacher-assignment-file').files[0]?.name || '';
            const month = document.getElementById('teacher-assignment-month').value;
            const rows = [['선택 여부', '원본 파일', '대상 월', '지정 선생님', '지정 선생님 계정', '시트', '행', '차시', '파일 학생명', '서버 학생명', '서버 학생 ID', '실제 학습일', '학습 기록 ID', '도서', '현재 선생님', '현재 선생님 계정', '지정 가능 여부', '판정 사유'],
                ...preview.rows.map((row, index) => [selected.has(index) ? '선택' : '미선택', sourceFile, month,
                    preview.teacher.name || preview.teacher.username, preview.teacher.username,
                    row.sheet, row.row_number, row.column, row.student_name, row.server_student_name, row.server_student_id, row.studied_day,
                    row.studylog_id ?? '', row.book_title, row.current_teacher ? userName(row.current_teacher) : '미지정',
                    row.current_teacher, row.ready ? '가능' : '제외', row.message])];
            const csvCell = value => {
                let text = String(value ?? '');
                // 엑셀이 입력 문자열을 수식으로 실행하지 않도록 처리한다.
                if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
                return '"' + text.replace(/"/g, '""') + '"';
            };
            const content = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
            const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = `선생님_지정_미리보기_${new Date().toISOString().slice(0, 10)}.csv`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            feedback.show(`미리보기 전체 ${preview.total_count}건을 CSV로 내보냈습니다.`, 'success');
        } catch (err) { feedback.show(`CSV 내보내기 실패: ${err.message}`, 'error'); }
    });
    document.getElementById('btn-apply-teacher-assignment')?.addEventListener('click', async () => {
        const feedback = createActionFeedback('#btn-apply-teacher-assignment');
        if (!teacherAssignmentPreview || teacherAssignmentBusy) return;
        const preview = teacherAssignmentPreview;
        const tokens = [...document.querySelectorAll('.teacher-assignment-checkbox:checked')].map(box => preview.rows[Number(box.dataset.index)].token);
        if (!tokens.length) return;
        setTeacherAssignmentBusy(true);
        try {
            if (!(await feedback.confirm(`선택한 ${tokens.length}건의 실제 진행 선생님을 ${preview.teacher.name || preview.teacher.username} (${preview.teacher.username}) 선생님으로 지정할까요?\n\n변경 이력이 기록됩니다. 이미 수업·정산에 연결된 기록은 정산 결과가 달라질 수 있습니다.`))) return;
            const result = await apiFetch('/api/user/utilities/teacher-assignment/apply', { method: 'POST', body: JSON.stringify({ tokens }) });
            resetTeacherAssignment();
            document.getElementById('teacher-assignment-summary').textContent = result.message + ' 변경 이력 조회에서 확인할 수 있습니다.';
            feedback.show(result.message, 'success');
        } catch (err) {
            resetTeacherAssignment();
            feedback.show(err.message, 'error');
        } finally { setTeacherAssignmentBusy(false); }
    });

    let studyLogCsvPreview = null;
    let studyLogCsvFileName = '';
    let studyLogCsvPreviewVersion = 0;

    function parseCsvText(text) {
        const rows = [];
        let row = [], field = '', quoted = false;
        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            if (char === '"') {
                if (quoted && text[i + 1] === '"') { field += '"'; i++; }
                else quoted = !quoted;
            } else if (char === ',' && !quoted) { row.push(field); field = ''; }
            else if ((char === '\n' || char === '\r') && !quoted) {
                if (char === '\r' && text[i + 1] === '\n') i++;
                row.push(field); rows.push(row); row = []; field = '';
            } else field += char;
        }
        if (field || row.length) { row.push(field); rows.push(row); }
        return rows;
    }

    function studyLogCsvRowStatus(row) {
        const messages = [...(row.errors || []).map(message => `<span class="utility-row-message is-error">${escapeHtml(message)}</span>`), ...(row.warnings || []).map(message => `<span class="utility-row-message is-warning">${escapeHtml(message)}</span>`)].join('');
        return (row.ready ? '<span class="badge badge-success">등록 가능</span>' : '<span class="badge badge-danger">확인 필요</span>') + messages;
    }

    function updateStudyLogCsvSummary() {
        const rows = studyLogCsvPreview?.rows || [];
        document.getElementById('btn-import-studylog-csv').disabled = !rows.some(row => row.ready);
        const ready = rows.filter(row => row.ready).length;
        document.getElementById('studylog-csv-summary').textContent = `전체 ${rows.length}건 · 등록 가능 ${ready}건 · 확인 필요 ${rows.length - ready}건`;
    }

    function renderStudyLogCsvPreview() {
        const body = document.getElementById('studylog-csv-preview-body');
        const card = document.getElementById('studylog-csv-preview-card');
        const rows = studyLogCsvPreview?.rows || [];
        body.innerHTML = rows.map(row => {
            const selected = Number(row.book_id || 0);
            const options = ['<option value="">도서 후보 선택</option>', ...(row.book_candidates || []).map(book => `<option value="${Number(book.book_id)}" ${Number(book.book_id) === selected ? 'selected' : ''}>${escapeHtml(book.title)} (${(Number(book.score) * 100).toFixed(1)}%)${book.author ? ` · ${escapeHtml(book.author)}` : ''}</option>`)].join('');
            return `<tr><td>${Number(row.row_number)}</td><td>${escapeHtml(row.student_name)}</td><td>${escapeHtml(row.studied_day)}</td><td><b>${escapeHtml(row.book_title)}</b><small><select class="form-control utility-match-select" data-row-number="${Number(row.row_number)}">${options}</select></small></td><td class="utility-csv-content">${escapeHtml(row.lesson_content || '-')}</td><td>${studyLogCsvRowStatus(row)}</td></tr>`;
        }).join('');
        card.classList.remove('hidden');
        updateStudyLogCsvSummary();
    }

    let studyLogCsvClassLinksPreview = null;
    let studyLogCsvClassLinksVersion = 0;
    let studyLogCsvClassLinksBusy = false;
    let studyLogCsvClassLinksExpiresAt = 0;
    let studyLogCsvClassLinksTimer = null;
    let studyLogCsvRunsVersion = 0;

    function resetStudyLogCsvClassLinks(message = '실행 이력을 선택하고 미리보기를 실행해 주세요.') {
        studyLogCsvClassLinksVersion++;
        studyLogCsvClassLinksPreview = null;
        studyLogCsvClassLinksExpiresAt = 0;
        clearTimeout(studyLogCsvClassLinksTimer);
        document.getElementById('studylog-csv-class-links-preview-card').classList.add('hidden');
        document.getElementById('studylog-csv-class-links-preview-body').innerHTML = '';
        document.getElementById('studylog-csv-class-links-summary').textContent = message;
        updateStudyLogCsvClassLinksSelection();
    }

    function csvClassLinkOptions(row, classes) {
        return classes.filter(item => !row.current_teacher || item.teacher_username === row.current_teacher);
    }

    function updateStudyLogCsvClassLinksSelection() {
        const boxes = [...document.querySelectorAll('.csv-class-link-checkbox')];
        const ready = boxes.filter(box => {
            const index = Number(box.dataset.index);
            const row = studyLogCsvClassLinksPreview?.rows[index];
            const select = document.getElementById('csv-class-link-class-' + index);
            const valid = Boolean(row?.token && select?.value);
            box.disabled = studyLogCsvClassLinksBusy || !valid;
            if (!valid) box.checked = false;
            return valid;
        });
        const selected = ready.filter(box => box.checked).length;
        const all = document.getElementById('studylog-csv-class-links-select-all');
        all.checked = ready.length > 0 && selected === ready.length;
        all.indeterminate = selected > 0 && selected < ready.length;
        all.disabled = studyLogCsvClassLinksBusy || !ready.length;
        document.getElementById('btn-apply-studylog-csv-class-links').disabled = studyLogCsvClassLinksBusy || !selected;
        const runSelect = document.getElementById('studylog-csv-class-links-run');
        document.getElementById('btn-preview-studylog-csv-class-links').disabled = studyLogCsvClassLinksBusy || !runSelect.value;
        if (studyLogCsvClassLinksPreview) {
            const p = studyLogCsvClassLinksPreview;
            document.getElementById('studylog-csv-class-links-summary').textContent = '실행 #' + p.run_id + ' · ' + (p.source_file || '-') + ' · 전체 ' + p.total_count + '건 · 수업 선택 완료 ' + ready.length + '건 · 체크 ' + selected + '건';
        }
    }

    function setStudyLogCsvClassLinksBusy(busy) {
        studyLogCsvClassLinksBusy = busy;
        document.getElementById('studylog-csv-class-links-run').disabled = busy;
        document.querySelectorAll('.csv-class-link-class').forEach(select => {
            select.disabled = busy || !studyLogCsvClassLinksPreview?.rows[Number(select.dataset.index)]?.token;
        });
        updateStudyLogCsvClassLinksSelection();
    }

    function renderStudyLogCsvClassLinks() {
        const preview = studyLogCsvClassLinksPreview;
        document.getElementById('studylog-csv-class-links-preview-body').innerHTML = preview.rows.map((row, index) => {
            const classes = csvClassLinkOptions(row, preview.classes || []);
            const groupedClasses = classes.map(item => ({ ...item, Id: item.id, ClassName: item.name, TeacherUsername: item.teacher_username, TeacherName: item.teacher_name }));
            const options = '<option value="">수업 선택 안 함</option>' + groupedClassOptions(groupedClasses, item => '<option value="' + Number(item.id) + '" ' + (Number(item.id) === Number(row.suggested_class_id) ? 'selected' : '') + '>' + escapeHtml(item.name + ' · ' + (item.teacher_name || userName(item.teacher_username)) + ' (' + item.teacher_username + ')') + '</option>');
            const teacher = (preview.classes || []).find(item => item.teacher_username === row.current_teacher);
            const teacherName = row.current_teacher ? (teacher?.teacher_name || userName(row.current_teacher)) : '미지정';
            const suggested = classes.some(item => Number(item.id) === Number(row.suggested_class_id));
            return '<tr><td><input type="checkbox" class="csv-class-link-checkbox" data-index="' + index + '" aria-label="' + escapeHtml(row.student_name + ' ' + row.studied_day + ' 기록 ' + row.studylog_id + ' 선택') + '" disabled></td><td>#' + Number(row.studylog_id) + '</td><td>' + escapeHtml(row.student_name || '-') + '</td><td>' + escapeHtml(row.book_title || '-') + '</td><td>' + escapeHtml(row.studied_day || '-') + '<br><small>' + (row.is_special ? '특강' : '일반') + '</small></td><td>' + escapeHtml(teacherName) + '</td><td>' + escapeHtml(row.class_name || '미연결') + '</td><td><select id="csv-class-link-class-' + index + '" class="form-control csv-class-link-class" data-index="' + index + '" aria-label="기록 ' + Number(row.studylog_id) + ' 연결할 수업" ' + (!row.token ? 'disabled' : '') + '>' + options + '</select>' + (suggested ? '<small class="utility-row-message is-warning">현재 소속 기준 추천, 과거 수업 확인 필요</small>' : '') + '</td><td><span class="badge ' + (row.token ? 'badge-success' : 'badge-danger') + '">' + (row.token ? '선택 가능' : '연결 불가') + '</span><small class="utility-row-message">' + escapeHtml(row.reason || '') + '</small></td></tr>';
        }).join('') || '<tr><td colspan="9" class="empty-state">이 실행 이력에 연결 대상 기록이 없습니다.</td></tr>';
        document.getElementById('studylog-csv-class-links-preview-card').classList.remove('hidden');
        updateStudyLogCsvClassLinksSelection();
    }

    async function loadStudyLogCsvClassLinks() {
        const runId = document.getElementById('studylog-csv-class-links-run').value;
        resetStudyLogCsvClassLinks();
        if (!runId) return;
        const version = studyLogCsvClassLinksVersion;
        const feedback = createActionFeedback('#btn-preview-studylog-csv-class-links');
        setStudyLogCsvClassLinksBusy(true);
        try {
            const data = await apiFetch('/api/user/utilities/studylog-csv/runs/' + Number(runId) + '/class-links');
            if (version !== studyLogCsvClassLinksVersion) return;
            studyLogCsvClassLinksPreview = data;
            studyLogCsvClassLinksExpiresAt = Date.now() + 30 * 60 * 1000;
            studyLogCsvClassLinksTimer = setTimeout(() => resetStudyLogCsvClassLinks('미리보기 유효 시간 30분이 지났습니다. 다시 불러와 주세요.'), 30 * 60 * 1000);
            renderStudyLogCsvClassLinks();
        } catch (err) {
            if (version === studyLogCsvClassLinksVersion) {
                resetStudyLogCsvClassLinks('미리보기를 불러오지 못했습니다. 다시 시도해 주세요.');
                feedback.show(err.message, 'error');
            }
        } finally { setStudyLogCsvClassLinksBusy(false); }
    }

    document.getElementById('studylog-csv-class-links-run')?.addEventListener('change', () => resetStudyLogCsvClassLinks());
    document.getElementById('btn-preview-studylog-csv-class-links')?.addEventListener('click', loadStudyLogCsvClassLinks);
    document.getElementById('studylog-csv-class-links-preview-body')?.addEventListener('change', updateStudyLogCsvClassLinksSelection);
    document.getElementById('studylog-csv-class-links-select-all')?.addEventListener('change', event => {
        document.querySelectorAll('.csv-class-link-checkbox').forEach(box => { box.checked = !box.disabled && event.target.checked; });
        updateStudyLogCsvClassLinksSelection();
    });
    document.getElementById('btn-apply-studylog-csv-class-links')?.addEventListener('click', async () => {
        if (!studyLogCsvClassLinksPreview || studyLogCsvClassLinksBusy) return;
        const feedback = createActionFeedback('#btn-apply-studylog-csv-class-links');
        const version = studyLogCsvClassLinksVersion;
        const links = [...document.querySelectorAll('.csv-class-link-checkbox:checked')].filter(box => !box.disabled).map(box => {
            const index = Number(box.dataset.index);
            return { token: studyLogCsvClassLinksPreview.rows[index].token, class_id: Number(document.getElementById('csv-class-link-class-' + index).value) };
        }).filter(link => link.token && link.class_id);
        if (!links.length) return;
        setStudyLogCsvClassLinksBusy(true);
        try {
            if (!(await feedback.confirm('선택한 ' + links.length + '건을 지정한 수업에 연결할까요?\n\n수업 담당 선생님을 실제 진행 선생님으로 지정하며 정산에 반영될 수 있습니다. 현재 소속 추천은 과거 수업을 보장하지 않습니다. 학생·도서·학습일과 과거 수업을 직접 확인해 주세요.'))) return;
            if (version !== studyLogCsvClassLinksVersion || Date.now() >= studyLogCsvClassLinksExpiresAt) {
                resetStudyLogCsvClassLinks('미리보기가 변경되었거나 만료되었습니다. 다시 불러와 주세요.');
                return feedback.show('미리보기를 다시 불러온 뒤 선택해 주세요.', 'warning');
            }
            const result = await apiFetch('/api/user/utilities/studylog-csv/class-links/apply', { method: 'POST', body: JSON.stringify({ links }) });
            feedback.show(result.message || ('수업 연결 ' + result.linked_count + '건을 완료했습니다.'), 'success');
            await loadStudyLogCsvClassLinks();
        } catch (err) {
            resetStudyLogCsvClassLinks('저장하지 못했습니다. 최신 미리보기를 다시 불러와 주세요.');
            feedback.show(err.message, 'error');
        } finally { setStudyLogCsvClassLinksBusy(false); }
    });

    async function loadStudyLogCsvRuns() {
        const feedback = createActionFeedback();
        const body = document.getElementById('studylog-csv-runs-body');
        const select = document.getElementById('studylog-csv-class-links-run');
        const previousRun = select.value;
        const version = ++studyLogCsvRunsVersion;
        resetStudyLogCsvClassLinks();
        select.innerHTML = '<option value="">실행 이력을 불러오는 중입니다.</option>';
        updateStudyLogCsvClassLinksSelection();
        try {
            const data = await apiFetch('/api/user/utilities/studylog-csv/runs?all_runs=true');
            if (version !== studyLogCsvRunsVersion) return;
            select.innerHTML = '<option value="">실행 이력 선택</option>' + data.runs.map(run => '<option value="' + Number(run.id) + '">#' + Number(run.id) + ' · ' + escapeHtml(run.source_file || '-') + ' · ' + escapeHtml(run.created_at) + '</option>').join('');
            select.value = previousRun;
            updateStudyLogCsvClassLinksSelection();
            body.innerHTML = data.runs.length ? data.runs.slice(0, 20).map(run => `<tr><td>${escapeHtml(run.created_at)}</td><td>${escapeHtml(run.source_file || '-')}</td><td>${escapeHtml(userName(run.username))}</td><td>${Number(run.total_count)}</td><td>${Number(run.success_count)}</td><td>${Number(run.failure_count)}</td><td><button class="btn btn-sm btn-outline btn-studylog-csv-run-detail" data-run-id="${Number(run.id)}">보기</button></td></tr>`).join('') : '<tr><td colspan="7" class="empty-state">아직 CSV 실행 이력이 없습니다.</td></tr>';
        } catch (error) {
            if (version !== studyLogCsvRunsVersion) return;
            select.innerHTML = '<option value="">실행 이력을 불러오지 못했습니다.</option>';
            updateStudyLogCsvClassLinksSelection();
            feedback.show(error.message, 'error'); body.innerHTML = `<tr><td colspan="7" class="empty-state">${escapeHtml(error.message)}</td></tr>`; }
    }

    document.getElementById('studylog-csv-runs-body')?.addEventListener('click', async event => {
        const button = event.target.closest('.btn-studylog-csv-run-detail');
        if (!button) return;
        const run = await apiFetch(`/api/user/utilities/studylog-csv/runs/${Number(button.dataset.runId)}`);
        document.getElementById('studylog-csv-run-detail-title').textContent = `${run.created_at} · ${run.source_file || '-'} · 성공 ${run.success_count}건 / 실패 ${run.failure_count}건`;
        document.getElementById('studylog-csv-run-detail-body').innerHTML = run.results.map(item => `<tr><td>${Number(item.row_number)}</td><td>${escapeHtml(item.student_name || '-')}</td><td>${escapeHtml(item.book_title || '-')}</td><td>${escapeHtml(item.studied_day || '-')}</td><td><span class="badge ${item.status === 'success' ? 'badge-success' : 'badge-danger'}">${item.status === 'success' ? '성공' : '실패'}</span></td><td>${escapeHtml(item.message || '')}</td></tr>`).join('');
        document.getElementById('studylog-csv-run-detail-card').classList.remove('hidden');
    });

    document.getElementById('studylog-csv-file')?.addEventListener('change', () => {
        studyLogCsvPreviewVersion++;
        studyLogCsvPreview = null;
        studyLogCsvFileName = '';
        document.getElementById('studylog-csv-preview-card').classList.add('hidden');
        document.getElementById('btn-import-studylog-csv').disabled = true;
        document.getElementById('studylog-csv-summary').textContent = 'CSV 파일을 선택하고 미리보기를 실행해 주세요.';
        resetStudyLogCsvClassLinks();
    });

    document.getElementById('btn-preview-studylog-csv')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        const version = ++studyLogCsvPreviewVersion;
        studyLogCsvPreview = null;
        document.getElementById('studylog-csv-preview-card').classList.add('hidden');
        document.getElementById('btn-import-studylog-csv').disabled = true;
        resetStudyLogCsvClassLinks();
        try {
            const file = document.getElementById('studylog-csv-file').files[0];
            if (!file) return feedback.show('CSV 파일을 선택해 주세요.', 'warning');
            const bytes = await file.arrayBuffer();
            let text = new TextDecoder('utf-8').decode(bytes);
            if (text.includes('\uFFFD')) text = new TextDecoder('euc-kr').decode(bytes);
            const parsed = parseCsvText(text.replace(/^\uFEFF/, ''));
            const headers = (parsed.shift() || []).map(value => value.trim());
            const required = ['이름', '도서', '일자', '수업기록'];
            if (!required.every(name => headers.includes(name))) return feedback.show('CSV 헤더는 이름, 도서, 일자, 수업기록이어야 합니다.', 'error');
            const indexes = Object.fromEntries(required.map(name => [name, headers.indexOf(name)]));
            const rows = parsed.map((values, index) => ({ row_number: index + 2, student_name: (values[indexes['이름']] || '').trim(), book_title: (values[indexes['도서']] || '').trim(), studied_day: (values[indexes['일자']] || '').trim(), lesson_content: (values[indexes['수업기록']] || '').trim() })).filter(row => row.student_name || row.book_title || row.studied_day || row.lesson_content);
            if (!rows.length) return feedback.show('가져올 데이터 행이 없습니다.', 'warning');
            const preview = await apiFetch('/api/user/utilities/studylog-csv/preview', { method: 'POST', body: JSON.stringify({ source_file: file.name, rows }) });
            if (version !== studyLogCsvPreviewVersion) return;
            studyLogCsvFileName = file.name;
            studyLogCsvPreview = preview;
            renderStudyLogCsvPreview();
        } catch (err) { feedback.show(err.message, 'error'); }
    });

    document.getElementById('studylog-csv-preview-body')?.addEventListener('change', event => {
        const select = event.target.closest('.utility-match-select');
        if (!select || !studyLogCsvPreview) return;
        const row = studyLogCsvPreview.rows.find(item => Number(item.row_number) === Number(select.dataset.rowNumber));
        if (!row) return;
        row.book_id = Number(select.value) || null;
        row.errors = (row.errors || []).filter(message => !message.startsWith('도서 후보가 불확실') && !message.startsWith('같은 학생·도서') && message !== '도서를 선택해 주세요.');
        if (!row.book_id) row.errors.push('도서를 선택해 주세요.');
        row.ready = Boolean(row.student_id && row.book_id && !row.errors.length);
        // 표 전체를 다시 그리지 않아 사용자가 정렬한 행 순서와 입력 초점을 유지한다.
        select.closest('tr').cells[5].innerHTML = studyLogCsvRowStatus(row);
        updateStudyLogCsvSummary();
    });

    document.getElementById('btn-import-studylog-csv')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        const version = studyLogCsvPreviewVersion;
        try {
            const rows = studyLogCsvPreview?.rows || [];
            const readyCount = rows.filter(row => row.ready).length;
            if (!readyCount || !(await feedback.confirm(`등록 가능한 ${readyCount}건을 학습 기록에 추가할까요?\n\n확인 필요 ${rows.length - readyCount}건은 실패 사유와 함께 실행 이력에 남습니다. 수업·정산·실제 진행 선생님에는 연결하지 않고 등록합니다. 등록 후 CSV 가져온 기록 수업 연결 기능으로 연결할 수 있습니다.`))) return;
            if (version !== studyLogCsvPreviewVersion) return feedback.show('CSV 파일이 변경되었습니다. 다시 미리보기를 실행해 주세요.', 'warning');
            const button = document.getElementById('btn-import-studylog-csv');
            button.disabled = true;
            const result = await apiFetch('/api/user/utilities/studylog-csv/import', { method: 'POST', body: JSON.stringify({ source_file: studyLogCsvFileName, rows }) });
            feedback.show(result.message, result.failure_count ? 'warning' : 'success');
            document.getElementById('studylog-csv-summary').textContent = `실행 완료 · 성공 ${result.success_count}건 · 실패 ${result.failure_count}건 (실행 #${result.run_id})`;
            await loadStudyLogCsvRuns();
            studyLogCsvPreview = null;
            document.getElementById('studylog-csv-preview-card').classList.add('hidden');
        } catch (err) {
            document.getElementById('btn-import-studylog-csv').disabled = false;
            feedback.show(err.message, 'error');
        }
    });

    async function loadDuplicateBooksPreview() {
        const feedback = createActionFeedback();
        const summary = document.getElementById('duplicate-books-summary');
        const mergeButton = document.getElementById('btn-merge-duplicate-books');
        const previewCard = document.getElementById('duplicate-books-preview-card');
        summary.textContent = '병합 대상을 확인하는 중입니다.';
        mergeButton.disabled = true;
        previewCard.classList.add('hidden');
        try {
            const data = await apiFetch('/api/user/utilities/duplicate-books');
            duplicateBooksPreviewData = data;
            summary.textContent = data.group_count
                ? `${data.group_count}개 그룹 · 중복 ${data.duplicate_count}권 · 이동할 참조 ${data.reference_count}건`
                : '현재 병합할 중복 도서가 없습니다.';
            mergeButton.disabled = !data.duplicate_count;
            if (data.group_count) {
                const tableLabels = { StudyLogs: '학습 이력', BookMaterialRequests: '도서·자료 요청' };
                document.getElementById('duplicate-books-preview-body').innerHTML = data.groups.map(group => {
                    const survivor = group.SurvivorBook;
                    const removed = group.RemovedBooks.map(book => `<span class="utility-book-id is-removed">rowid ${Number(book.RowId)} / ID ${Number(book.Id)}</span>`).join('');
                    const references = Object.entries(group.ReferencesByTable)
                        .map(([table, count]) => `<span class="utility-reference-item"><b>${escapeHtml(tableLabels[table] || table)}</b> ${Number(count)}건</span>`)
                        .join('') || '<span class="utility-no-reference">수정할 참조 없음</span>';
                    return `<tr><td><b>${escapeHtml(group.Title || '(도서명 없음)')}</b></td><td>${escapeHtml(group.Author || '-')}<small>${escapeHtml(group.Publisher || '-')}</small></td><td><span class="utility-book-id is-survivor">rowid ${Number(survivor.RowId)} / ID ${Number(survivor.Id)}</span></td><td>${removed}</td><td>${references}</td></tr>`;
                }).join('');
                previewCard.classList.remove('hidden');
            }
        } catch (error) {
            feedback.show(error.message, 'error');
            duplicateBooksPreviewData = null;
            summary.textContent = error.message;
        }
    }

    document.getElementById('btn-refresh-duplicate-books')?.addEventListener('click', () => loadDuplicateBooksPreview());
    document.getElementById('btn-backfill-payroll-class-links')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        try {
            const month = document.getElementById('utility-backfill-month').value;
            if (!month || !(await feedback.confirm(`${month}의 수업 연결이 비어 있는 학습 이력을 자동 연결할까요?\n\n학생별 일반/특강 수업이 각각 정확히 하나인 경우에만 처리하며, 기존 연결은 변경하지 않습니다.`))) return;
            const result = await apiFetch(`/api/user/payroll/backfill-class-links?month=${encodeURIComponent(month)}`, { method: 'POST' });
            feedback.show(`${result.message}${result.unmatched_count ? ` 자동 연결하지 않은 기록 ${result.unmatched_count}건` : ''}`, result.linked_count ? 'success' : 'info');
        } catch (err) { feedback.show(err.message, 'error'); }
    });
    document.getElementById('btn-merge-duplicate-books')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        try {
            const preview = duplicateBooksPreviewData;
            if (!preview?.duplicate_count) return;
            if (!(await feedback.confirm(`표시된 수정 목록대로 병합할까요?\n\n중복 그룹: ${preview.group_count}개\n삭제될 도서: ${preview.duplicate_count}권\n수정될 참조: ${preview.reference_count}건\n\n가장 오래된 도서를 남기며, 이 작업은 되돌릴 수 없습니다.`))) return;
            const button = document.getElementById('btn-merge-duplicate-books');
            button.disabled = true;
            const result = await apiFetch('/api/user/utilities/merge-duplicate-books', { method: 'POST' });
            feedback.show(result.message, result.deleted_count ? 'success' : 'info');
            await loadDuplicateBooksPreview();
        } catch (err) {
            document.getElementById('btn-merge-duplicate-books').disabled = false;
            feedback.show(err.message, 'error');
        }
    });
    document.getElementById('btn-close-payroll')?.addEventListener('click', async () => {
        const feedback = createActionFeedback();
        try {
            const month=document.getElementById('payroll-month').value, teacher=document.getElementById('payroll-teacher').value.trim(); if (!teacher || !(await feedback.confirm(`${userName(teacher)} 선생님의 ${month} 정산을 마감할까요?`))) return; await apiFetch(`/api/user/payroll/${month}/close?teacher_username=${encodeURIComponent(teacher)}`, {method:'POST'}); await loadTeacherPayroll();
        } catch (err) { feedback.show(err.message, 'error'); }
    });
    document.getElementById('btn-reopen-payroll')?.addEventListener('click', async () => {
        const feedback = createActionFeedback('#btn-reopen-payroll');
        const button = document.getElementById('btn-reopen-payroll');
        try {
            const month = document.getElementById('payroll-month').value;
            const teacher = document.getElementById('payroll-teacher').value.trim();
            if (!teacher) return feedback.show('마감을 해제할 선생님을 선택해 주세요.', 'warning');
            // 확정 금액은 서버가 알려주므로 확인 창에는 무엇이 바뀌는지만 적는다.
            if (!(await feedback.confirm(`${userName(teacher)} 선생님의 ${month} 정산 마감을 해제할까요?\n\n마감 때 확정 저장한 수업·상담 금액이 삭제되고 현재 단가로 다시 계산됩니다.\n추가 청구·자료 제작비 내역은 그대로 남습니다.\n해제한 기록은 변경 이력에 남습니다.`))) return;
            button.disabled = true;
            const result = await apiFetch(`/api/user/payroll/${month}/reopen?teacher_username=${encodeURIComponent(teacher)}`, { method: 'POST' });
            await loadTeacherPayroll();
            feedback.show(result.message, 'success');
        } catch (err) {
            button.disabled = false;
            feedback.show(err.message, 'error');
        }
    });
    document.getElementById('btn-cancel-payroll-claim-edit')?.addEventListener('click', resetPayrollClaimForm);
    document.getElementById('payroll-claims-body')?.addEventListener('click', async event => {
        const feedback = createActionFeedback(event);
        try {
            const editButton = event.target.closest('.btn-edit-payroll-claim');
            const deleteButton = event.target.closest('.btn-delete-payroll-claim');
            const claimId = Number((editButton || deleteButton)?.dataset.id);
            const claim = payrollClaimsById.get(claimId);
            if (!claim) return;
            if (editButton) {
                startPayrollClaimEdit(claim);
                return;
            }
            if (!(await feedback.confirm(`${userName(claim.TeacherUsername)} 선생님의 '${claim.ItemName}' 추가 청구를 삭제할까요?\n\n삭제 즉시 정산 합계에서 제외됩니다.`))) return;
            const result = await apiFetch(`/api/user/payroll/claims/${claimId}`, { method: 'DELETE' });
            if (Number(document.getElementById('payroll-claim-id').value) === claimId) resetPayrollClaimForm();
            await loadTeacherPayroll();
            feedback.show(result.message, 'success');
        } catch (err) { feedback.show(err.message, 'error'); }
    });
    document.getElementById('form-payroll-claim')?.addEventListener('submit', async e => {
        const feedback = createActionFeedback(e);
        try {
            e.preventDefault();
            const claimId = document.getElementById('payroll-claim-id').value;
            const selectedTeacher = isStaff() ? document.getElementById('payroll-teacher').value.trim() : currentUser.username;
            const payload = {
                PayrollMonth: document.getElementById('payroll-month').value,
                ClaimDate: document.getElementById('payroll-claim-date').value,
                ItemName: document.getElementById('payroll-claim-name').value,
                Amount: Number(document.getElementById('payroll-claim-amount').value),
                Description: document.getElementById('payroll-claim-description').value,
                TeacherUsername: payrollEditingClaimTeacher || selectedTeacher
            };
            const result = await apiFetch(claimId ? `/api/user/payroll/claims/${claimId}` : '/api/user/payroll/claims', {
                method: claimId ? 'PUT' : 'POST',
                body: JSON.stringify(payload)
            });
            resetPayrollClaimForm();
            await loadTeacherPayroll();
            feedback.show(result.message, 'success');
        } catch (err) { feedback.show(err.message, 'error'); }
    });

    /* 모든 목록 테이블 공통 정렬 */
    const NON_SORTABLE_HEADER_PATTERN = /^(관리|작업|처리|상세|저장|선택|이전)$/;

    // 서버에서 전체 결과를 정렬하는 목록: tbody id → {열 인덱스: API 정렬 키}
    const SERVER_SORT_COLUMNS = {
        'book-cards-grid': {
            1: 'row_id', 2: 'Title', 3: 'Author', 4: 'Publisher', 5: 'Target', 6: 'BookLength',
            7: 'StudyStudentCount', 8: 'HasReadingQuestion', 9: 'IsPdfExist'
        },
        'studylog-cards-grid': {
            1: 'row_id', 2: 'StudiedDay', 3: 'StudentName', 4: 'TeacherName', 5: 'BookTitle',
            6: 'IsSpecial', 7: 'LessonContent', 8: 'Description'
        },
        'student-cards-grid': { 0: 'row_id', 1: 'Name', 2: 'Sex', 3: 'Grade', 4: 'Referrer', 5: 'Description', 6: 'IsClassEnded' },
        'class-cards-grid': { 0: 'Id', 1: 'ClassName', 2: 'DayOfWeek', 3: 'StartTime', 4: 'TeacherUsername', 5: 'CategoryName' },
        'activity-body': { 0: 'created_at', 1: 'username', 2: 'event', 3: 'area', 5: 'status_code' },
        'audit-log-body': { 0: 'created_at', 1: 'username', 2: 'table_name', 3: 'record_id', 4: 'action' },
        'tc-body': { 0: 'student', 1: 'remaining', 2: 'status', 3: 'reminder_count', 4: 'last_sent_at', 5: 'next_followup' }
    };

    function serverSortTarget(table, columnIndex) {
        for (const [gridId, columns] of Object.entries(SERVER_SORT_COLUMNS)) {
            if (!table.querySelector('#' + gridId)) continue;
            const key = columns[columnIndex];
            return key ? { gridId, key } : null;
        }
        return null;
    }

    function isSortableTableHeader(header) {
        if (!header || header.dataset.sortable === 'false' || header.colSpan > 1) return false;
        const label = header.textContent.replace(/\s+/g, ' ').trim();
        if (!label || NON_SORTABLE_HEADER_PATTERN.test(label)) return false;
        const table = header.closest('table');
        const columnIndex = Array.from(header.parentElement.children).indexOf(header);
        if (!table || columnIndex < 0 || header.querySelector('input, button, select, a')) return false;
        // 서버 정렬을 지원하는 열은 셀 안의 버튼(학생 상세·빠른 수정 등)과 관계없이 정렬할 수 있다.
        if (serverSortTarget(table, columnIndex)) return true;
        // 데이터 그리드 Studio: 동적 열 이름을 API 정렬 키로 쓴다.
        if (studioColumnForHeader(table, columnIndex)) return true;
        // 빠른 수정 배지 버튼은 셀 값 자체를 보여 주므로 정렬 가능한 열로 본다.
        return !Array.from(table.tBodies).some(body =>
            Array.from(body.rows).some(row => {
                const control = row.cells[columnIndex]?.querySelector('input, button, select, a');
                return Boolean(control) && !control.classList.contains('list-quick-choice');
            })
        );
    }

    // 데이터 그리드 Studio의 동적 열: 헤더 열 순서와 스키마 열 이름을 같은 순서로 본다.
    function studioColumnForHeader(table, columnIndex) {
        if (typeof tableHeadTr === 'undefined' || !tableHeadTr || !table.contains?.(tableHeadTr)) return null;
        const schema = typeof tableSchema !== 'undefined' ? tableSchema : [];
        const offset = (typeof isAdmin === 'function' && isAdmin()) ? 1 : 0;
        return schema[columnIndex - offset]?.name || null;
    }

    function enhanceSortableTable(table) {
        table.querySelectorAll('thead th').forEach(header => {
            const sortable = isSortableTableHeader(header);
            header.classList.toggle('sortable-header', sortable);
            if (sortable) {
                header.tabIndex = 0;
                header.setAttribute('role', 'button');
                header.setAttribute('title', '클릭하여 정렬');
                const active = table.dataset.sortColumn != null && Number(table.dataset.sortColumn) === header.cellIndex;
                header.classList.toggle('sort-asc', active && table.dataset.sortDirection === 'asc');
                header.classList.toggle('sort-desc', active && table.dataset.sortDirection === 'desc');
                header.setAttribute('aria-sort', active ? (table.dataset.sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
            } else {
                header.removeAttribute('tabindex');
                header.removeAttribute('role');
                header.removeAttribute('title');
                header.removeAttribute('aria-sort');
            }
        });
    }

    function getSortableCellValue(cell) {
        const raw = (cell?.dataset.sortValue ?? cell?.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!raw || raw === '-') return { type: 'empty', value: '' };
        const dateMatch = raw.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
        if (dateMatch) {
            return { type: 'number', value: Number(`${dateMatch[1]}${dateMatch[2].padStart(2, '0')}${dateMatch[3].padStart(2, '0')}`) };
        }
        const numericText = raw.replace(/^#/, '').replace(/,/g, '').replace(/\s*(원|회|건|명|권|%|페이지)$/u, '');
        if (/^-?\d+(?:\.\d+)?$/.test(numericText)) return { type: 'number', value: Number(numericText) };
        return { type: 'text', value: raw };
    }

    function sortTableByHeader(header) {
        if (!isSortableTableHeader(header)) return;
        const table = header.closest('table');
        const columnIndex = Array.from(header.parentElement.children).indexOf(header);
        Array.from(table.tBodies).forEach(body => { listRowOrders.delete(body); listOrderResets.delete(body); });
        table.dataset.sortMode = 'client';
        const previousColumn = Number(table.dataset.sortColumn);
        const direction = previousColumn === columnIndex && table.dataset.sortDirection === 'asc' ? 'desc' : 'asc';

        table.querySelectorAll('thead th').forEach(item => {
            item.classList.remove('sort-asc', 'sort-desc');
            if (item.classList.contains('sortable-header')) item.setAttribute('aria-sort', 'none');
        });
        header.classList.add(direction === 'asc' ? 'sort-asc' : 'sort-desc');
        header.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
        table.dataset.sortColumn = String(columnIndex);
        table.dataset.sortDirection = direction;

        // 도서·학습 기록·학생·수업·활동·변경 이력·납입 관리는 전체 검색 결과 기준으로 정렬한다.
        const serverSort = serverSortTarget(table, columnIndex);
        if (serverSort) {
            Array.from(table.tBodies).forEach(body => { if (body.rows.length) listOrderResets.set(body, body.rows[0]); });
            table.dataset.sortMode = 'server';
            applyServerSort(serverSort.gridId, serverSort.key, direction);
            return;
        }

        // 데이터 그리드 Studio도 현재 페이지가 아니라 전체 행을 정렬한다.
        const studioColumn = studioColumnForHeader(table, columnIndex);
        if (studioColumn) {
            Array.from(table.tBodies).forEach(body => { if (body.rows.length) listOrderResets.set(body, body.rows[0]); });
            table.dataset.sortMode = 'server';
            studioSortBy = studioColumn;
            studioSortDirection = direction;
            currentPage = 1;
            loadTableData();
            return;
        }

        applyTableSort(table, columnIndex, direction);
        preserveTableOrder(table);
    }

    function applyServerSort(gridId, sortKey, direction) {
        switch (gridId) {
            case 'book-cards-grid':
                bookSortBy = sortKey; bookSortDirection = direction; searchPage = 1; loadBookSearchResults();
                return;
            case 'studylog-cards-grid':
                studylogSortBy = sortKey; studylogSortDirection = direction; studylogSearchPage = 1; loadStudyLogSearchResults();
                return;
            case 'student-cards-grid':
                studentSortBy = sortKey; studentSortDirection = direction; studentSearchPage = 1; loadStudentSearchResults();
                return;
            case 'class-cards-grid':
                classSortBy = sortKey; classSortDirection = direction; classSearchPage = 1; loadClassSearchResults();
                return;
            case 'activity-body':
                activitySortBy = sortKey; activitySortDirection = direction; loadActivityLogs(1);
                return;
            case 'audit-log-body':
                auditSortBy = sortKey; auditSortDirection = direction; auditLogPage = 1; loadAuditLogs();
                return;
            case 'tc-body':
                tuitionCollection.setSort(sortKey, direction);
                return;
            default:
                return;
        }
    }

    function applyTableSort(table, columnIndex, direction) {
        Array.from(table.tBodies).forEach(body => {
            const rows = Array.from(body.rows);
            if (rows.length < 2 || rows.some(row => row.cells.length <= columnIndex || row.cells[0]?.colSpan > 1)) return;
            rows.sort((leftRow, rightRow) => {
                const left = getSortableCellValue(leftRow.cells[columnIndex]);
                const right = getSortableCellValue(rightRow.cells[columnIndex]);
                if (left.type === 'empty' && right.type !== 'empty') return 1;
                if (right.type === 'empty' && left.type !== 'empty') return -1;
                const result = left.type === 'number' && right.type === 'number'
                    ? left.value - right.value
                    : String(left.value).localeCompare(String(right.value), 'ko', { numeric: true, sensitivity: 'base' });
                return direction === 'asc' ? result : -result;
            });
            if (rows.some((row, index) => row !== body.rows[index])) rows.forEach(row => body.appendChild(row));
        });
    }

    // 표시 중인 행의 식별자만 기억한다. 로딩/오류 안내 행은 기존 순서를 지우지 않는다.
    const listRowOrders = new WeakMap();
    const listOrderResets = new WeakMap();
    function listRowKey(row) {
        for (const name of ['listKey', 'logId', 'bookId', 'studentId', 'classId', 'completionRow']) {
            if (row.dataset[name] != null) return name + ':' + row.dataset[name];
        }
        const control = row.querySelector('[data-id], [data-student], [data-row-id], [data-run-id], [data-user-id]');
        if (!control) return null;
        for (const name of ['id', 'student', 'rowId', 'runId', 'userId']) {
            if (control.dataset[name] != null) return name + ':' + control.dataset[name];
        }
        return null;
    }

    function preserveTableOrder(table) {
        Array.from(table.tBodies).forEach(body => {
            const rows = Array.from(body.rows);
            if (!rows.length || rows.some(row => row.cells[0]?.colSpan > 1)) return;
            if (listOrderResets.has(body)) {
                if (rows.includes(listOrderResets.get(body))) return;
                listOrderResets.delete(body);
            }
            const keys = rows.map(listRowKey);
            const previous = listRowOrders.get(body);
            if (previous && keys.every(Boolean) && new Set(keys).size === keys.length) {
                const rank = new Map(previous.map((key, index) => [key, index]));
                const ordered = rows.map((row, index) => ({ row, index, rank: rank.get(keys[index]) ?? Infinity }))
                    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(item => item.row);
                // 불필요한 DOM 변경과 MutationObserver 재호출을 막는다.
                if (ordered.some((row, index) => row !== rows[index])) ordered.forEach(row => body.appendChild(row));
            } else if (table.dataset.sortMode === 'client' && table.dataset.sortColumn != null) {
                applyTableSort(table, Number(table.dataset.sortColumn), table.dataset.sortDirection);
            }
            const currentKeys = Array.from(body.rows).map(listRowKey);
            if (currentKeys.every(Boolean) && new Set(currentKeys).size === currentKeys.length) listRowOrders.set(body, currentKeys);
        });
    }

    // 검색 조건·페이지를 직접 바꾸면 새 결과 집합을 사용하되 선택한 정렬은 유지한다.
    function resetViewRowOrder(event) {
        const target = event.target;
        const studioFilter = target.matches?.('#select-active-table, #input-search');
        const view = target.closest?.('.workspace-view') || (studioFilter ? document.getElementById('data-table')?.closest('.workspace-view') : null);
        if (!view || target.closest('table, .modal, dialog')) return;
        if (!target.closest('.search-filter-card, .search-pagination-bar, .pagination-controls, .pagination, #tc-filters, #tc-summary') &&
            !studioFilter && !target.matches('#tc-prev, #tc-next')) return;
        if (event.type === 'click' && !target.closest('button, a, input[type="checkbox"], input[type="radio"]')) return;
        view.querySelectorAll('table.modern-table tbody').forEach(body => {
            listRowOrders.delete(body);
            if (body.rows.length) listOrderResets.set(body, body.rows[0]);
        });
    }
    ['change', 'submit', 'click'].forEach(type => document.addEventListener(type, resetViewRowOrder, true));
    document.getElementById('input-search')?.addEventListener('input', resetViewRowOrder);

    document.querySelectorAll('table.modern-table').forEach(table => {
        enhanceSortableTable(table);
        preserveTableOrder(table);
    });
    const sortableTableObserver = new MutationObserver(mutations => {
        const tables = new Set();
        mutations.forEach(mutation => {
            const table = mutation.target.nodeType === Node.ELEMENT_NODE
                ? mutation.target.closest?.('table.modern-table')
                : mutation.target.parentElement?.closest('table.modern-table');
            if (table) tables.add(table);
            mutation.addedNodes.forEach(node => {
                if (node.nodeType !== Node.ELEMENT_NODE) return;
                if (node.matches?.('table.modern-table')) tables.add(node);
                node.querySelectorAll?.('table.modern-table').forEach(item => tables.add(item));
            });
        });
        tables.forEach(table => {
            enhanceSortableTable(table);
            preserveTableOrder(table);
        });
    });
    sortableTableObserver.observe(document.querySelector('main'), { childList: true, subtree: true });

    document.addEventListener('click', event => {
        const header = event.target.closest('table.modern-table thead th.sortable-header');
        if (header) sortTableByHeader(header);
    });
    document.addEventListener('keydown', event => {
        const header = event.target.closest('table.modern-table thead th.sortable-header');
        if (header && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            sortTableByHeader(header);
        }
    });

    if (modalAuditDetail) {
        modalAuditDetail.addEventListener('click', (e) => {
            if (e.target === modalAuditDetail) modalAuditDetail.classList.add('hidden');
        });
    }

    // 사용자 활동은 변경 이력과 독립적으로 조회한다.
    let activityPage = 1;
    let activityTotalPages = 1;
    let activityItems = [];
    let activityEvents = {};
    let activityAreas = {};
    let activityVersion = 0;
    let lastActivityView = '';
    const activityEl = id => document.getElementById(`activity-${id}`);
    const activityDate = value => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(value);
    const activityTime = value => new Date(value.replace(' ', 'T') + 'Z').toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', hour12: false});
    const activityScreenName = value => document.querySelector(`.menu-nav-item[data-view="${CSS.escape(value)}"] span`)?.textContent || value;

    function reportActivityView(view) {
        if (!token || !currentUser || lastActivityView === `${currentUser.username}:${view}`) return;
        lastActivityView = `${currentUser.username}:${view}`;
        fetch('/api/user/activity-events', {
            method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
            body: JSON.stringify({view}), keepalive: true
        }).catch(() => {});
    }

    function resetActivityDates() {
        const now = new Date();
        activityEl('date-to').value = activityDate(now);
        activityEl('date-from').value = activityDate(new Date(now.getTime() - 6 * 86400000));
    }

    async function initActivityView() {
        if (!isAdmin()) return;
        if (!activityEl('date-from').value) resetActivityDates();
        try {
            const data = await apiFetch('/api/admin/activity-logs/options');
            if (!isAdmin()) return;
            activityEvents = data.events;
            activityAreas = data.areas;
            for (const [id, options] of [['username', Object.fromEntries(data.users.map(u => [u, userName(u)]))], ['event', data.events], ['area', data.areas]]) {
                const select = activityEl(id);
                const value = select.value;
                select.options.length = 1;
                Object.entries(options).forEach(([key, label]) => select.add(new Option(label, key)));
                select.value = value;
            }
            await loadActivityLogs(1);
        } catch (err) {
            activityEl('summary').textContent = err.message;
        }
    }

    async function loadActivityLogs(page = 1) {
        if (!isAdmin()) return;
        const lookup = globalThis.BgSearch?.begin('activity-log', () => loadActivityLogs(page));
        if (lookup && !await lookup.ready) return;
        const feedback = createActionFeedback();
        if (!isAdmin()) return;
        const version = ++activityVersion;
        const params = new URLSearchParams({page, limit: 30});
        for (const [id, key] of [['username','username'], ['date-from','date_from'], ['date-to','date_to'], ['event','event'], ['area','area'], ['result','result']]) {
            if (activityEl(id).value) params.set(key, activityEl(id).value);
        }
        if (activitySortBy) {
            params.set('sort_by', activitySortBy);
            params.set('sort_direction', activitySortDirection);
        }
        // 조회 중에도 기존 요약과 페이지 이동 상태를 유지한다.
        // 페이지 이동은 새 조회가 성공한 뒤 갱신한다.
            // 새 결과가 도착할 때까지 기존 목록을 유지한다.
        try {
            const data = await apiFetch(`/api/admin/activity-logs?${params}`, {signal: lookup?.signal});
            if (lookup && !lookup.current()) return;
            lookup?.success();
            if (version !== activityVersion || !isAdmin()) return;
            activityPage = data.page;
            activityTotalPages = data.total_pages;
            activityItems = data.items;
            const summary = data.summary;
            activityEl('summary').textContent = `총 ${summary.total.toLocaleString()}건 · 활동 계정 ${summary.users}명 · 로그인 성공 ${summary.logins}건 · 실패 ${summary.failures}건`;
            activityEl('body').innerHTML = data.items.length ? data.items.map((row, index) => {
                const account = (row.username ? userName(row.username) : '') || (row.attempted_username ? `${userName(row.attempted_username)} (로그인 시도)` : '미인증');
                const target = row.event === 'VIEW' ? activityScreenName(row.target_id) : row.target_id ? `#${row.target_id}` : '—';
                const result = row.status_code < 400 ? '성공' : row.status_code === 403 ? '권한 거부' : '실패';
                return `<tr><td class="text-nowrap">${escapeHtml(activityTime(row.created_at))}</td><td>${escapeHtml(account)}<br><small>${escapeHtml(ROLE_LABELS[row.user_role] || '')}</small></td><td>${escapeHtml(activityEvents[row.event] || row.event)}</td><td>${escapeHtml(activityAreas[row.area] || row.area)}</td><td>${escapeHtml(target)}</td><td class="${row.status_code >= 400 ? 'activity-failure' : ''}">${result} (${row.status_code})</td><td><button class="btn btn-sm btn-outline" data-activity-index="${index}">상세</button></td></tr>`;
            }).join('') : '<tr><td colspan="7" class="empty-state">조건에 해당하는 활동 이력이 없습니다.</td></tr>';
            activityEl('page-info').textContent = `${activityPage} / ${activityTotalPages} 페이지`;
            activityEl('prev').disabled = activityPage <= 1;
            activityEl('next').disabled = activityPage >= activityTotalPages;
        } catch (err) {
            if (lookup) { lookup.fail(err); return; }
            if (version !== activityVersion) return;
            feedback.show(err.message, 'error');
            activityItems = [];
            activityEl('summary').textContent = err.message;
            activityEl('body').innerHTML = '<tr><td colspan="7" class="empty-state">조회하지 못했습니다. 필터를 확인한 뒤 다시 조회해 주세요.</td></tr>';
        }
    }

    activityEl('filter-form').addEventListener('submit', event => { event.preventDefault(); loadActivityLogs(1); });
    activityEl('reset').addEventListener('click', () => { activityEl('filter-form').reset(); resetActivityDates(); loadActivityLogs(1); });
    activityEl('prev').addEventListener('click', () => loadActivityLogs(activityPage - 1));
    activityEl('next').addEventListener('click', () => loadActivityLogs(activityPage + 1));
    activityEl('detail-close').addEventListener('click', () => activityEl('detail').close());
    activityEl('body').addEventListener('click', event => {
        const button = event.target.closest('[data-activity-index]');
        if (!button || !isAdmin()) return;
        const row = activityItems[Number(button.dataset.activityIndex)];
        if (!row) return;
        const fields = {
            '발생 시각': activityTime(row.created_at), '계정': row.username ? userName(row.username) : '미인증',
            '역할': ROLE_LABELS[row.user_role] || '—', '로그인 시도 이름': row.attempted_username ? userName(row.attempted_username) : '—',
            '활동': activityEvents[row.event], '업무 영역': activityAreas[row.area],
            '대상': row.event === 'VIEW' ? activityScreenName(row.target_id) : row.target_id || '—',
            '결과': `${row.status_code < 400 ? '성공' : '실패'} (${row.status_code})`,
            '처리 시간': `${row.duration_ms} ms`, '기록 출처': row.source === 'client' ? '화면 진입 (클라이언트 보고)' : '서버 처리 결과',
            '요청': `${row.method} ${row.route}`, '필터 종류 (값 미저장)': row.metadata.filter_keys?.join(', ') || '없음',
            '요청 ID': row.request_id, '로그인 세션 ID': row.session_id || '없음 (기존 로그인 또는 미인증)'
        };
        activityEl('detail-body').innerHTML = Object.entries(fields).map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(String(value || '—'))}</dd>`).join('');
        activityEl('detail').showModal();
    });
    // 학생별 빈 항목 보완: 다른 기록의 미저장 입력은 행 저장 후에도 유지한다.
    const completionState = { studentId: null, field: 'content', page: 1, pages: 1, rows: [], teachers: [], drafts: new Map(), version: 0, searchVersion: 0, busy: false, origin: null, url: '', pending: null, selected: new Set(), bulkNeedsRefresh: false };
    const completionEl = suffix => document.getElementById(`completion-${suffix}`);
    let coverageTrigger = null;

    function confirmCompletionLeave() {
        if (completionState.busy) {
            completionEl('status').textContent = '저장 중입니다. 완료 후 이동해 주세요.';
            return false;
        }
        if (completionState.drafts.size && !window.confirm('저장하지 않은 입력이 있습니다. 입력을 버리고 이동할까요?')) return false;
        completionState.drafts.clear();
        return true;
    }

    function captureCompletionOrigin() {
        const view = document.querySelector('.workspace-view.active');
        return {
            view: view ? view.id.replace('view-', '') : 'student-search',
            url: location.href,
            classId: !modalClassDetail.classList.contains('hidden') ? currentDetailClass?.Id : null,
            scrolls: [...(view ? [view, ...view.querySelectorAll('*')] : []), modalClassDetail, modalClassDetailBody].filter(el => el.scrollTop || el.scrollLeft).map(el => ({ el, top: el.scrollTop, left: el.scrollLeft })),
            triggerStudentId: coverageTrigger?.dataset.studentId,
        };
    }

    function completionUrl() {
        const url = new URL(location.href);
        url.search = '';
        url.searchParams.set('view', 'studylog-completion');
        if (completionState.studentId) url.searchParams.set('student_id', completionState.studentId);
        url.searchParams.set('field', completionState.field);
        url.searchParams.set('page', completionState.page);
        history.replaceState(null, '', url);
        completionState.url = url.href;
    }

    function openCompletion(studentId, field = 'content') {
        if (!confirmCompletionLeave()) return;
        if (!completionEl('body').closest('.workspace-view').classList.contains('active')) completionState.origin = captureCompletionOrigin();
        completionState.studentId = Number(studentId) || null;
        completionState.field = isStaff() && field === 'teacher' ? 'teacher' : 'content';
        completionState.page = 1;
        const url = new URL(location.href);
        url.search = '';
        url.searchParams.set('view', 'studylog-completion');
        if (completionState.studentId) url.searchParams.set('student_id', completionState.studentId);
        url.searchParams.set('field', completionState.field);
        history.pushState(null, '', url);
        switchView('studylog-completion');
    }

    function initCompletionView() {
        const params = new URLSearchParams(location.search);
        completionState.studentId = Number(params.get('student_id')) || null;
        completionState.field = isStaff() && params.get('field') === 'teacher' ? 'teacher' : 'content';
        completionState.page = Math.max(1, Number(params.get('page')) || 1);
        completionEl('field').value = completionState.field;
        completionEl('field').querySelector('[value="teacher"]').disabled = !isStaff();
        completionEl('student-results').replaceChildren();
        completionEl('student-picker').open = !completionState.studentId;
        completionEl('back').textContent = completionState.origin?.view === 'class-list' ? '수업 목록으로 돌아가기' : completionState.origin?.view === 'utilities' ? '유틸리티로 돌아가기' : !completionState.origin || completionState.origin.view === 'student-search' ? '학생 검색으로 돌아가기' : '이전 화면으로 돌아가기';
        completionUrl();
        loadCompletionRows(true);
    }

    document.addEventListener('click', event => {
        const button = event.target.closest('.record-completion-button');
        if (!button) return;
        event.stopPropagation();
        coverageTrigger = button;
        hideRecordCoverageTooltip();
        const coverage = JSON.parse(button.dataset.coverage);
        const total = Number(coverage.total) || 0;
        document.getElementById('record-coverage-title').textContent = `${button.dataset.studentName} · 입력 현황`;
        document.getElementById('record-coverage-body').innerHTML = ['teacher', 'content'].map(field => {
            const filled = Number(coverage[`${field}_filled`]) || 0;
            const missing = total - filled;
            const canOpen = field !== 'teacher' || isStaff();
            return `<div class="coverage-action"><div><strong>${field === 'teacher' ? '실제 진행 선생님' : '수업 내용'}</strong><p>${filled} / ${total}건 입력</p></div><button type="button" class="btn ${missing && canOpen ? 'btn-primary' : 'btn-outline'}" data-completion-field="${field}" ${!missing || !canOpen ? 'disabled' : ''}>${!total ? '기록 없음' : !missing ? '입력 완료' : `미입력 ${missing}건 보완하기`}</button></div>`;
        }).join('') + (!isStaff() ? '<p class="text-muted">실제 진행 선생님 지정은 관리 선생님에게 요청해 주세요. 수업 내용은 본인이 수정 가능한 기록만 보완합니다.</p>' : '') + (!total ? '<p>보완할 기존 학습 기록이 없습니다. 새 기록은 학습 이력 등록에서 추가해 주세요.</p>' : '');
        document.getElementById('record-coverage-dialog').showModal();
    });
    document.getElementById('record-coverage-body').addEventListener('click', event => {
        const button = event.target.closest('[data-completion-field]');
        if (button) openCompletion(coverageTrigger.dataset.studentId, button.dataset.completionField);
    });
    document.getElementById('record-coverage-close').addEventListener('click', () => document.getElementById('record-coverage-dialog').close());
    document.getElementById('record-coverage-dialog').addEventListener('close', () => { hideRecordCoverageTooltip(); });
    document.getElementById('utility-open-completion').addEventListener('click', () => openCompletion(null));


    function completionBulkMode() {
        return isStaff() && completionState.field === 'teacher';
    }

    function completionSelectableRows() {
        if (!completionBulkMode() || completionState.bulkNeedsRefresh) return [];
        return completionState.rows.filter(row => row.CanEdit && row.token && !row.ActualTeacherUsername.trim());
    }

    function resetCompletionSelection() {
        completionState.selected.clear();
        completionState.bulkNeedsRefresh = false;
        completionEl('bulk-teacher').value = '';
        updateCompletionSelection();
    }

    function updateCompletionSelection() {
        const active = completionBulkMode();
        const eligible = completionSelectableRows();
        const ids = new Set(eligible.map(row => row.row_id));
        for (const id of completionState.selected) if (!ids.has(id)) completionState.selected.delete(id);
        const count = completionState.selected.size;
        completionEl('bulk-toolbar').hidden = !active;
        completionEl('select-heading').hidden = !active;
        completionEl('selected-count').textContent = `선택 ${count}건`;
        const all = completionEl('select-all');
        all.checked = eligible.length > 0 && count === eligible.length;
        all.indeterminate = count > 0 && count < eligible.length;
        all.disabled = completionState.busy || !eligible.length;
        completionEl('bulk-teacher').disabled = completionState.busy || !eligible.length;
        const validTeacher = completionState.teachers.some(t => t.username === completionEl('bulk-teacher').value);
        completionEl('bulk-preview').disabled = !active || completionState.busy || !count || !validTeacher;
        completionEl('bulk-clear').disabled = completionState.busy || !count;
        completionEl('body').querySelectorAll('.completion-row-select').forEach(box => {
            const id = Number(box.dataset.rowId);
            box.checked = completionState.selected.has(id);
            box.disabled = completionState.busy || !ids.has(id);
            box.closest('tr').classList.toggle('completion-selected', box.checked);
        });
    }

    function openCompletionBulkPreview() {
        if (!completionBulkMode() || completionState.busy || completionState.bulkNeedsRefresh) return;
        const teacher = completionState.teachers.find(t => t.username === completionEl('bulk-teacher').value);
        const rows = completionSelectableRows().filter(row => completionState.selected.has(row.row_id));
        if (!teacher || !rows.length || rows.length > 50) return;
        // 확인창은 열 때의 대상과 교사만 저장하며 이후 선택 변경에 영향받지 않는다.
        completionState.pending = { kind: 'bulk-teacher', teacher: teacher.username, teacherName: teacher.name || teacher.username, rows: rows.map(row => ({ ...row })) };
        const hasDrafts = rows.some(row => completionState.drafts.has(row.row_id));
        completionEl('confirm-title').textContent = '실제 진행 선생님 일괄 지정 확인';
        completionEl('confirm-save').textContent = `${rows.length}건 확인 후 저장`;
        completionEl('confirm-body').innerHTML = `<p><strong>${escapeHtml(completionEl('student-name').textContent)}</strong></p><p>선택한 <strong>${rows.length}건</strong>의 실제 진행 선생님을 <strong>${escapeHtml(teacher.name || teacher.username)} (${escapeHtml(teacher.username)})</strong>으로 지정합니다.</p><p>${hasDrafts ? '선택한 행에서 개별 입력 중인 선생님 대신 위 선생님을 적용합니다. ' : ''}선택하지 않은 기록과 기존 입력값은 변경하지 않습니다. 한 건이라도 적용할 수 없으면 전체 저장을 취소합니다.</p><div class="completion-bulk-preview-list"><table class="modern-table"><thead><tr><th data-sortable="false">기록 번호</th><th data-sortable="false">날짜</th><th data-sortable="false">수업 / 도서</th></tr></thead><tbody>${rows.map(row => `<tr><td>#${row.row_id}</td><td>${escapeHtml(row.StudiedDay || '-')}</td><td>${escapeHtml(row.ClassName || '수업 미연결')}<br>${escapeHtml(row.BookTitle || '도서 정보 없음')}</td></tr>`).join('')}</tbody></table></div>`;
        completionEl('confirm-dialog').showModal();
    }

    completionEl('select-all').addEventListener('change', event => {
        if (completionState.busy) return;
        const checked = event.target.checked;
        completionState.selected.clear();
        if (checked) completionSelectableRows().forEach(row => completionState.selected.add(row.row_id));
        updateCompletionSelection();
    });
    completionEl('body').addEventListener('change', event => {
        const box = event.target.closest('.completion-row-select');
        if (!box || completionState.busy) return;
        const id = Number(box.dataset.rowId);
        if (box.checked && completionSelectableRows().some(row => row.row_id === id)) completionState.selected.add(id);
        else completionState.selected.delete(id);
        updateCompletionSelection();
    });
    completionEl('bulk-teacher').addEventListener('change', updateCompletionSelection);
    completionEl('bulk-clear').addEventListener('click', () => {
        if (completionState.busy) return;
        completionState.selected.clear();
        updateCompletionSelection();
    });
    completionEl('bulk-preview').addEventListener('click', openCompletionBulkPreview);

    function renderCompletionRows(data) {
        completionState.rows = data.rows;
        completionState.teachers = data.teachers || [];
        completionState.pages = data.total_pages;
        completionEl('bulk-teacher').innerHTML = '<option value="">선생님 선택</option>' + completionState.teachers.map(t => `<option value="${escapeHtml(t.username)}">${escapeHtml(t.name || t.username)} (${escapeHtml(t.username)})</option>`).join('');
        completionEl('student-name').textContent = `${data.student.Name} · #${data.student.row_id}`;
        const c = data.coverage;
        completionEl('summary').textContent = `전체 ${c.total}건 · 선생님 미입력 ${c.total - c.teacher_filled}건 · 수업 내용 미입력 ${c.total - c.content_filled}건`;
        completionEl('count').textContent = `조회 가능한 미입력 ${data.total_count}건`;
        completionEl('page').textContent = `${data.page} / ${data.total_pages} 페이지`;
        completionEl('prev').disabled = data.page <= 1;
        completionEl('next').disabled = data.page >= data.total_pages;
        completionEl('body').innerHTML = data.rows.map(row => {
            const savedDraft = completionState.drafts.get(row.row_id) || '';
            const invalidTeacherDraft = completionState.field === 'teacher' && savedDraft && !completionState.teachers.some(t => t.username === savedDraft);
            const draft = invalidTeacherDraft ? '' : savedDraft;
            const label = `${row.StudiedDay || '날짜 없음'} 기록 ${row.row_id}`;
            const teacherName = row.ActualTeacherUsername.trim() ? (data.teachers || []).find(t => t.username === row.ActualTeacherUsername)?.name || userName(row.ActualTeacherUsername) : '미입력';
            const input = completionState.field === 'teacher'
                ? `<select class="form-control completion-input" data-row-id="${row.row_id}" aria-label="${escapeHtml(label)} 실제 진행 선생님" ${!row.CanEdit ? 'disabled' : ''}><option value="">선생님 선택</option>${(data.teachers || []).map(t => `<option value="${escapeHtml(t.username)}" ${draft === t.username ? 'selected' : ''}>${escapeHtml(t.name || t.username)}</option>`).join('')}</select>`
                : `<textarea class="form-control completion-input" data-row-id="${row.row_id}" aria-label="${escapeHtml(label)} 수업 내용" rows="2" maxlength="10000" placeholder="수업 내용을 입력하세요" ${!row.CanEdit ? 'disabled' : ''}>${escapeHtml(draft)}</textarea>`;
            return `<tr data-completion-row="${row.row_id}" class="${draft ? 'completion-dirty' : ''}"><td class="completion-select-cell" ${completionBulkMode() ? '' : 'hidden'}><input type="checkbox" class="completion-row-select" data-row-id="${row.row_id}" aria-label="${escapeHtml(label)} 선생님 일괄 지정 선택" ${!row.CanEdit || !row.token ? 'disabled' : ''}></td><td>${escapeHtml(row.StudiedDay || '-')}<small>#${row.row_id}</small></td><td class="completion-book-cell">${escapeHtml(row.ClassName || '수업 미연결')}<small>${escapeHtml(row.BookTitle || '도서 정보 없음')}</small></td><td>${completionState.field === 'teacher' ? input : escapeHtml(teacherName)}</td><td class="completion-content-cell">${completionState.field === 'content' ? input : `<span class="completion-content">${escapeHtml(row.LessonContent || '미입력')}</span>`}</td><td><button type="button" class="btn btn-primary completion-save" data-row-id="${row.row_id}" ${!row.CanEdit || !draft.trim() ? 'disabled' : ''}>확인·저장</button><small class="completion-row-state">${escapeHtml(row.CanEdit ? invalidTeacherDraft ? '선택 목록에서 제외된 선생님입니다. 다시 선택해 주세요.' : draft ? '저장 전' : '빈칸만 보완' : row.MutationBlockedReason || '수정할 수 없습니다.')}</small></td></tr>`;
        }).join('') || `<tr><td colspan="${completionBulkMode() ? 6 : 5}" class="empty-state">${!c.total ? '보완할 기존 기록이 없습니다.' : '조회 가능한 미입력 기록이 없습니다.'}</td></tr>`;
        updateCompletionSelection();
    }

    async function loadCompletionRows(focus = false) {
        const version = ++completionState.version;
        completionState.rows = [];
        resetCompletionSelection();
        completionUrl();
        completionEl('status').textContent = '';
        if (!completionState.studentId) {
            completionState.rows = [];
            completionEl('student-name').textContent = '학생을 선택해 주세요';
            completionEl('summary').textContent = '학생 이름 옆 표시등에서도 바로 들어올 수 있습니다.';
            completionEl('count').textContent = '';
            completionEl('body').innerHTML = '<tr><td colspan="5" class="empty-state">학생을 검색하거나 표시등에서 보완할 항목을 선택해 주세요.</td></tr>';
            completionEl('prev').disabled = completionEl('next').disabled = true;
            completionEl('page').textContent = '1 / 1 페이지';
            return;
        }
        completionEl('prev').disabled = completionEl('next').disabled = true;
        completionEl('body').innerHTML = '<tr><td colspan="5" class="empty-state">미입력 기록을 불러오는 중입니다.</td></tr>';
        try {
            const params = new URLSearchParams({ student_id: completionState.studentId, field: completionState.field, page: completionState.page, limit: 30 });
            const data = await apiFetch(`/api/user/studylog-completion?${params}`);
            if (version !== completionState.version || !document.getElementById('view-studylog-completion').classList.contains('active')) return;
            if (data.page > data.total_pages) {
                completionState.page = data.total_pages;
                return loadCompletionRows(focus);
            }
            renderCompletionRows(data);
            if (focus) completionEl('body').querySelector('.completion-input:not(:disabled)')?.focus();
        } catch (err) {
            if (version !== completionState.version) return;
            completionEl('body').innerHTML = '<tr><td colspan="5" class="empty-state">목록을 불러오지 못했습니다. 새로고침으로 다시 시도해 주세요.</td></tr>';
            completionEl('status').textContent = err.message;
        }
    }

    completionEl('student-form').addEventListener('submit', async event => {
        event.preventDefault();
        const q = completionEl('student-q').value.trim();
        if (!q) { completionEl('student-results').textContent = '검색할 학생 이름을 입력해 주세요.'; return; }
        const version = ++completionState.searchVersion;
        completionEl('student-results').textContent = '학생을 찾는 중입니다.';
        try {
            const params = new URLSearchParams({ q, page: 1, limit: 20, include_ended: 'true' });
            const data = await apiFetch(`/api/user/students/search?${params}`);
            if (version !== completionState.searchVersion) return;
            completionEl('student-results').innerHTML = data.students.map(s => `<button type="button" class="btn btn-outline" data-completion-student="${Number(s.row_id)}">${escapeHtml(s.Name)} · #${Number(s.row_id)} · ${escapeHtml(formatGrade(s.Grade))}${s.IsClassEnded ? ' · 수업 종료' : ''}</button>`).join('') + (data.total_count > 20 ? '<p>처음 20명만 표시합니다. 이름을 더 자세히 입력해 주세요.</p>' : '') || '검색된 학생이 없습니다.';
        } catch (err) { if (version === completionState.searchVersion) completionEl('student-results').textContent = err.message; }
    });
    completionEl('student-results').addEventListener('click', event => {
        const button = event.target.closest('[data-completion-student]');
        if (button) openCompletion(button.dataset.completionStudent, completionState.field);
    });
    completionEl('field').addEventListener('change', () => {
        const field = completionEl('field').value;
        if (!confirmCompletionLeave()) { completionEl('field').value = completionState.field; return; }
        completionState.field = field;
        completionState.page = 1;
        loadCompletionRows(true);
    });
    completionEl('refresh').addEventListener('click', () => { if (confirmCompletionLeave()) loadCompletionRows(true); });
    for (const [key, delta] of [['prev', -1], ['next', 1]]) completionEl(key).addEventListener('click', () => {
        if (!confirmCompletionLeave()) return;
        completionState.page += delta;
        loadCompletionRows(true);
    });
    completionEl('body').addEventListener('input', event => {
        const input = event.target.closest('.completion-input');
        if (!input) return;
        const rowId = Number(input.dataset.rowId);
        if (input.value.trim()) completionState.drafts.set(rowId, input.value); else completionState.drafts.delete(rowId);
        const tr = input.closest('tr');
        tr.classList.toggle('completion-dirty', !!input.value.trim());
        tr.querySelector('.completion-save').disabled = !input.value.trim();
        tr.querySelector('.completion-row-state').textContent = input.value.trim() ? '저장 전' : '빈칸만 보완';
    });
    completionEl('body').addEventListener('click', event => {
        const button = event.target.closest('.completion-save');
        if (!button || completionState.busy) return;
        const row = completionState.rows.find(r => r.row_id === Number(button.dataset.rowId));
        const value = completionState.drafts.get(row.row_id)?.trim();
        if (!value || !row.CanEdit || (completionState.field === 'teacher' && !completionState.teachers.some(t => t.username === value))) return;
        completionState.pending = { row, value, field: completionState.field };
        completionEl('confirm-title').textContent = '보완 내용 확인';
        completionEl('confirm-save').textContent = '확인 후 저장';
        const text = completionState.field === 'teacher' ? completionState.teachers.find(t => t.username === value)?.name || value : value;
        completionEl('confirm-body').innerHTML = `<p><strong>${escapeHtml(completionEl('student-name').textContent)}</strong><br>${escapeHtml(row.StudiedDay || '')} · 기록 #${row.row_id}<br>${escapeHtml(row.ClassName || '수업 미연결')} · ${escapeHtml(row.BookTitle || '도서 정보 없음')}</p><p>${completionState.field === 'teacher' ? '실제 진행 선생님' : '수업 내용'}: 미입력 →</p><div class="completion-preview">${escapeHtml(text)}</div>`;
        completionEl('confirm-dialog').showModal();
    });
    async function saveCompletionBulk() {
        const pending = completionState.pending;
        if (!completionBulkMode() || completionState.busy || !pending || pending.kind !== 'bulk-teacher' || !pending.rows.length || pending.rows.length > 50) return;
        completionState.busy = true;
        completionEl('confirm-save').disabled = completionEl('confirm-cancel').disabled = true;
        completionEl('confirm-save').textContent = '일괄 저장 중…';
        updateCompletionSelection();
        try {
            const result = await apiFetch('/api/user/studylog-completion/bulk-teacher', { method: 'POST', body: JSON.stringify({ teacher_username: pending.teacher, records: pending.rows.map(row => ({ row_id: row.row_id, token: row.token })) }) });
            pending.rows.forEach(row => completionState.drafts.delete(row.row_id));
            completionEl('confirm-dialog').close();
            await loadCompletionRows(true);
            completionEl('status').textContent = `${result.updated_count}건의 실제 진행 선생님을 ${pending.teacherName} 선생님으로 지정했습니다. 남은 미입력 기록을 확인해 주세요.`;
            createActionFeedback().show(`${result.updated_count}건의 실제 진행 선생님을 ${pending.teacherName} 선생님으로 지정했습니다.`, 'success');
        } catch (err) {
            completionEl('confirm-dialog').close();
            completionState.selected.clear();
            completionState.bulkNeedsRefresh = true;
            completionEl('status').textContent = `${err.message} 개별 입력은 유지했습니다. 중복 적용을 피하려면 새로고침으로 저장 결과와 최신 상태를 확인한 뒤 다시 선택해 주세요.`;
        } finally {
            completionState.busy = false;
            completionState.pending = null;
            completionEl('confirm-save').disabled = completionEl('confirm-cancel').disabled = false;
            completionEl('confirm-save').textContent = '확인 후 저장';
            updateCompletionSelection();
        }
    }

    completionEl('confirm-cancel').addEventListener('click', () => { if (!completionState.busy) completionEl('confirm-dialog').close(); });
    completionEl('confirm-dialog').addEventListener('close', () => { completionState.pending = null; });
    completionEl('confirm-dialog').addEventListener('cancel', event => { if (completionState.busy) event.preventDefault(); });
    completionEl('confirm-save').addEventListener('click', async () => {
        if (completionState.busy || !completionState.pending) return;
        if (completionState.pending.kind === 'bulk-teacher') return saveCompletionBulk();
        const { row, value, field } = completionState.pending;
        if (field === 'teacher' && !completionState.teachers.some(t => t.username === value)) {
            completionEl('confirm-dialog').close();
            completionEl('status').textContent = '선택할 수 없는 선생님입니다. 목록을 새로고침하고 다시 선택해 주세요.';
            return;
        }
        completionState.busy = true;
        completionEl('confirm-save').disabled = completionEl('confirm-cancel').disabled = true;
        completionEl('confirm-save').textContent = '저장 중…';
        try {
            await apiFetch(`/api/user/studylog-completion/${row.row_id}`, { method: 'POST', body: JSON.stringify({ field, value, token: row.token }) });
            completionState.drafts.delete(row.row_id);
            completionEl('confirm-dialog').close();
            await loadCompletionRows(true);
            completionEl('status').textContent = `기록 #${row.row_id}의 ${field === 'teacher' ? '실제 진행 선생님' : '수업 내용'}을 저장했습니다. 남은 미입력 기록을 확인해 주세요.`;
        } catch (err) {
            completionEl('confirm-dialog').close();
            completionEl('status').textContent = `${err.message} 입력한 내용은 유지했습니다. 최신 상태 확인은 새로고침을 이용해 주세요.`;
        } finally {
            completionState.busy = false;
            completionEl('confirm-save').disabled = completionEl('confirm-cancel').disabled = false;
            completionEl('confirm-save').textContent = '확인 후 저장';
            completionState.pending = null;
            updateCompletionSelection();
        }
    });
    completionEl('back').addEventListener('click', async () => {
        if (!confirmCompletionLeave()) return;
        const origin = completionState.origin;
        completionState.version++;
        const result = await switchView(origin?.view || 'student-search');
        if (result === false) return;
        if (origin) {
            history.replaceState(null, '', origin.url);
            if (origin.classId) await openClassDetailModal(origin.classId);
            origin.scrolls.forEach(({ el, top, left }) => { if (el.isConnected) { el.scrollTop = top; el.scrollLeft = left; } });
            const container = origin.classId ? modalClassDetailBody : document.querySelector('.workspace-view.active');
            const trigger = [...container.querySelectorAll('.record-completion-button')].find(el => el.dataset.studentId === origin.triggerStudentId);
            trigger?.focus({ preventScroll: true });
            hideRecordCoverageTooltip();
        }
    });
    window.addEventListener('beforeunload', event => {
        if (completionState.drafts.size || completionState.busy) { event.preventDefault(); event.returnValue = ''; }
    });

});
