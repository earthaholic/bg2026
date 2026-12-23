// 실행: node --test tests/test_quiz_survey_ui.js
// 문제지를 풀기 전 설문 화면과 교사 화면을 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const adminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../static/js/app.js'), 'utf8');

test('설문 목록·편집·결과 화면이 있다', () => {
    assert.match(template, /data-view="quiz-survey"/);
    assert.match(template, /id="view-quiz-survey"/);
    assert.match(template, /id="quiz-survey-list-body"/);
    assert.match(template, /id="view-quiz-survey-editor"/);
    assert.match(template, /id="quiz-survey-tree"/);
    assert.match(template, /id="view-quiz-survey-results"/);
    assert.match(template, /id="quiz-survey-results-body"/);
    assert.match(app, /targetView === 'quiz-survey'/);
});

test('문제지에는 설문을 붙이지 않고 낼 때 고른다', () => {
    assert.doesNotMatch(template, /id="quiz-editor-survey"/);
    assert.doesNotMatch(admin, /renderSurveyPicker/);
    assert.match(admin, /'문항 ' \+ \(state\.set\.questions \|\| \[\]\)\.length \+ '개'/);
    assert.match(admin, /function renderDeploySurvey\(\)/);
});

test('설문 문항은 네 가지 유형과 필수 여부를 쓴다', () => {
    assert.match(template, /<option value="choice">하나 고르기<\/option>/);
    assert.match(template, /<option value="multi">여러 개 고르기<\/option>/);
    assert.match(template, /<option value="scale">1~5 단계<\/option>/);
    assert.match(template, /<option value="text">한 줄 쓰기<\/option>/);
    assert.match(template, /id="quiz-survey-field-required" checked/);
    assert.match(admin, /function collectSurveyQuestion\(\)/);
    assert.match(admin, /return payload;/);
});

test('설문은 만들기·수정만 staff가 하고 일반 선생님은 보기만 한다', () => {
    assert.match(template, /id="btn-quiz-survey-new" class="btn btn-primary staff-only hidden"/);
    assert.match(admin, /document\.querySelectorAll\('\[id\^="view-quiz"\] \.staff-only'\)/);
    assert.match(admin, /if \(isStaff\(\)\) \{\n\s+var edit = make\('button', 'btn btn-sm btn-outline', '편집'\);[\s\S]{0,300}go\('quiz-survey-editor'/);
});

test('학생은 이름을 정한 뒤 설문을 먼저 하고 문제를 푼다', () => {
    // 이름 화면에서는 설문을 미리 알리지 않는다. 설문 화면에서만 보인다.
    assert.doesNotMatch(player, /appendSurveyNotice/);
    assert.doesNotMatch(player, /시작하기를 누르면 설문/);
    assert.match(player, /fetch\('\/api\/quiz\/' \+ encodeURIComponent\(token\) \+ '\/enter'/);
    assert.match(player, /if \(body\.survey_required && !body\.survey_answered\) \{\n\s+startSurvey\(\);/);
    assert.match(player, /if \(state\.step === 'survey'\) return renderSurvey\(\);/);
    assert.match(player, /설문 내고 문제 풀기/);
    // 설문을 내면 준비 화면으로 넘어간다.
    assert.match(player, /function submitSurvey\(\)[\s\S]{0,900}showReady\(\);/);
    // 테스트 풀기도 같은 화면을 보여 주되 저장하지 않는다.
    assert.match(player, /if \(state\.preview\) \{\n\s+showReady\(\);/);
});

test('설문을 낸 뒤 문제로 넘어가기 전 안내 화면을 한 번 보여 준다', () => {
    assert.match(player, /if \(state\.step === 'ready'\) return renderReady\(\);/);
    assert.match(player, /function showReady\(\) \{\n\s+state\.step = 'ready';/);
    // 문장을 구 단위로 끊어 큰 글씨로 한 줄씩 쌓는다.
    assert.match(player, /readyLines\('q-ready-lead', \['수업관련 설문조사가', '끝났습니다\.'\]\)/);
    assert.match(player, /readyLines\('q-ready-lead', \['이제 문해력 레벨테스트를', '진행합니다\.'\]\)/);
    assert.match(player, /'꼭 수업에 참여하는 학생이', '테스트를 직접 할 수', '있도록 해주세요\.'/);
    assert.match(player, /readyLines\('q-ready-hint', \['준비가 되면', '시작하기 버튼을 눌러주세요'\]\)/);
    // 이 화면에서 시작하기를 눌러야 풀이 시간이 걸린다.
    assert.match(player, /go\.addEventListener\('click', beginQuiz\)/);
    assert.match(quizCss, /\.q-ready-lead \{ font-size: 27px/);
    assert.match(quizCss, /\.q-ready \{[^}]*text-align: left;/);
    assert.match(quizCss, /\.q-ready-foot \.quiz-btn \{ width: 100%; \}/);
});

test('설문을 하는 동안은 이름을 다시 묻지 않는다', () => {
    assert.match(player, /var ENTRY_KEY = 'quiz-entry:' \+ token;/);
    assert.match(player, /function saveEntry\(\)/);
    assert.match(player, /function restoreEntry\(\)/);
    assert.match(player, /data\.survey && \(data\.survey\.questions \|\| \[\]\)\.length && restoreEntry\(\)/);
    // 문제가 시작되거나 나가면 지운다.
    assert.match(player, /state\.step = 'done';\n\s+clearEntry\(\);/);
    assert.match(player, /function resetToStart\(\) \{\n\s+stopTimer\(\);\n\s+clearEntry\(\);/);
});

test('설문 응답은 설문을 낸 그 순간 저장된다', () => {
    assert.match(player, /'\/survey', \{\n\s+method: 'POST'/);
    assert.match(player, /if \(res\.status === 409\) return body;/);
    assert.match(player, /state\.step === 'question' \|\| state\.step === 'survey'/);
    assert.match(quizCss, /\.q-scale \{/);
    assert.match(quizCss, /\.q-scale-item\.on \{/);
    assert.match(quizCss, /\.quiz-track\.survey i \{/);
});

test('배포 결과에서 설문 분포와 답을 본다', () => {
    assert.match(template, /data-quiz-view="survey"/);
    assert.match(template, /id="quiz-results-survey-view"/);
    assert.match(template, /id="btn-quiz-results-survey-csv"/);
    assert.match(admin, /function renderResultsSurvey\(data\)/);
    assert.match(admin, /function surveyDistributionNode\(questions, responseCount\)/);
    assert.match(admin, /if \(view === 'questions' \|\| view === 'survey'\) state\.resultsView = view;/);
    assert.match(admin, /aria-selected/);
    assert.match(admin, /_설문응답\.csv/);
    assert.match(adminCss, /\.quiz-survey-bar \{/);
    assert.match(adminCss, /\.quiz-survey-bar-track i \{/);
});

test('초안·AI 요청에 설문 절을 함께 만들 수 있다', () => {
    assert.match(template, /id="quiz-ai-survey"/);
    assert.match(admin, /if \(el\('quiz-ai-survey'\) && el\('quiz-ai-survey'\)\.checked\)/);
    assert.match(admin, /문제를 풀기 전에 낼 설문 3문항을 초안 맨 끝에 붙여 주세요/);
    assert.match(admin, /saved\.draft_survey/);
    assert.match(admin, /낼 때 배포 화면에서 고르세요/);
});

test('학생 상세와 월말보고에서 설문 응답을 본다', () => {
    assert.match(app, /id="student-survey-records-section"/);
    assert.match(app, /async function loadStudentSurveyRecords\(studentRowId\)/);
    assert.match(app, /\/survey-responses\?limit=5/);
    assert.match(template, /id="monthly-report-survey-summary"/);
    assert.match(template, /id="monthly-report-survey-body"/);
    assert.match(app, /async function loadMonthlyReportSurveySummary\(\)/);
    assert.match(app, /\/survey-responses\?limit=3/);
    assert.match(app, /문구에 자동으로 들어가지는 않습니다/);
    assert.match(app, /monthlySurveyRequestSeq/);
});

test('읽기 전·후 비교 화면이 두 링크를 골라 보여 준다', () => {
    assert.match(template, /id="quiz-survey-compare-card"/);
    assert.match(template, /id="quiz-survey-compare-before"/);
    assert.match(template, /id="quiz-survey-compare-after"/);
    assert.match(template, /id="btn-quiz-survey-compare"/);
    assert.match(admin, /function loadSurveyComparison\(beforeId, afterId\)/);
    assert.match(admin, /\/comparison'/);
    assert.match(admin, /function renderSurveyComparison\(data\)/);
    assert.match(admin, /답이 바뀐 학생 '/);
    assert.match(admin, /같이 응답한 학생 '/);
    assert.match(admin, /두 링크의 설문 문항이 달라/);
    assert.match(adminCss, /\.quiz-survey-compare-table \{/);
});

test('설문 원본 응답 CSV를 내려받는다', () => {
    assert.match(template, /id="btn-quiz-survey-raw-csv"/);
    assert.match(template, /id="btn-quiz-results-survey-raw-csv"/);
    assert.match(admin, /function buildSurveyRawCsv\(data\)/);
    assert.match(admin, /'응답번호', '설문버전', '링크번호', '링크', '이름', '익명',/);
    assert.match(admin, /_원본응답\.csv/);
    assert.match(admin, /\/api\/user\/surveys\/' \+ state\.surveyId \+ '\/responses'/);
    assert.match(admin, /if \(versionBar\) versionBar\.classList\.toggle\('hidden', !\(data\.response_count \|\| 0\)\);/);
    // 원본 응답 CSV는 지금 보는 버전 탭 옆에 두고 설문 색으로 구분한다.
    assert.match(template, /id="quiz-survey-version-bar"/);
    assert.match(template, /id="quiz-survey-version-tabs"/);
    assert.match(template, /id="btn-quiz-survey-raw-csv" class="btn btn-sm quiz-survey-csv"/);
    assert.match(adminCss, /\.quiz-survey-csv \{ color: var\(--warning\);/);
    assert.match(adminCss, /\.quiz-survey-version-bar \.quiz-survey-csv \{ margin-left: auto; \}/);
    // 누적 결과 CSV는 지금 고른 버전만 담고, 버전이 여럿이면 파일 이름에 차수를 붙인다.
    assert.match(admin, /function surveyVersionData\(data, versionId\)/);
    assert.match(admin, /var scoped = surveyVersionData\(data, chosen \? chosen\.version_id : 0\);/);
    assert.match(admin, /'\_' \+ chosen\.version_no \+ '차'/);
});

test('설문 결과는 버전별로 길게 쌓지 않고 탭으로 골라 본다', () => {
    assert.match(admin, /function chooseSurveyVersion\(versions\)/);
    assert.match(admin, /function renderSurveyVersionTabs\(versions, chosen\)/);
    assert.match(admin, /function renderSurveyVersionBlock\(\)/);
    assert.match(admin, /state\.surveyVersionId = 0;/);
    assert.match(admin, /renderSurveyVersionTabs\(versions, chosen\);\n/);
    assert.match(admin, /state\.surveyVersionId = version\.version_id;/);
    assert.match(adminCss, /\.quiz-survey-version-switch \{/);
});

test('설문은 낼 때 고르고 기본값은 두지 않는다', () => {
    assert.match(template, /id="quiz-deploy-survey"/);
    assert.match(admin, /function renderDeploySurvey\(\)/);
    assert.match(admin, /function deploySurveyId\(\)/);
    assert.match(admin, /survey_id: deploySurveyId\(\)/);
    assert.match(admin, /\+ \(surveyId \? surveyLabel : ' · 설문 없음'\)/);
    assert.match(admin, /surveySelect\.addEventListener\('change', renderDeploySummary\)/);
    assert.doesNotMatch(admin, /문제지 기본/);
});
