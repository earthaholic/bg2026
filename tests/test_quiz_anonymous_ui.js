// 실행: node --test tests/test_quiz_anonymous_ui.js
// 익명 응시(이름·시험 일자) 등록과 익명 시험 기록 연결 화면을 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const solve = fs.readFileSync(path.join(__dirname, '../templates/quiz_solve.html'), 'utf8');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../static/js/app.js'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const adminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('학생 화면은 이름만 묻고 시험 일자는 오늘로 남긴다', () => {
    assert.match(player, /function renderOneName\(\)/);
    assert.match(player, /input\.className = 'q-name-input'/);
    assert.match(player, /startButton = make\('button', 'q-name-go', '시작하기'\)/);
    assert.match(player, /state\.examDate = data\.today \|\| ''/);
    assert.match(player, /exam_date: anonymous \? \(state\.examDate \|\| ''\) : ''/);
    // 시험 일자를 묻지 않고, 설명 문구도 두지 않는다.
    assert.doesNotMatch(player, /type = 'date'/);
    assert.doesNotMatch(player, /renderAnonymousForm/);
    assert.doesNotMatch(player, /이름과 시험 일자만/);
    assert.doesNotMatch(quizCss, /\.q-anon-form \{/);
    assert.match(quizCss, /\.q-name-piece \{/);
    assert.match(quizCss, /\.q-name-go \{/);
});

test('수업 없이 익명으로 받는 링크를 만들 수 있다', () => {
    assert.match(template, /id="btn-quiz-start-open"/);
    assert.match(admin, /function startOpenDeploy\(\)/);
    assert.match(admin, /\/api\/user\/quizzes\/' \+ state\.setId \+ '\/open'/);
    assert.match(admin, /el\('btn-quiz-start-deploy'\)\.addEventListener\('click', startDeploy\);/);
    assert.match(admin, /var openButton = el\('btn-quiz-start-open'\);/);
    assert.match(admin, /if \(openButton\) openButton\.addEventListener\('click', startOpenDeploy\);/);
});

test('익명 시험 기록 화면에 이름·시험 일자·연결 상태 필터가 있다', () => {
    const view = template.slice(template.indexOf('<section id="view-quiz-anonymous"'),
        template.indexOf('</main>'));
    for (const id of ['quiz-anon-q', 'quiz-anon-from', 'quiz-anon-to', 'quiz-anon-set',
        'quiz-anon-linked', 'quiz-anon-body', 'btn-quiz-anon-link', 'quiz-anon-check-all']) {
        assert.match(view, new RegExp('id="' + id + '"'));
    }
    assert.match(admin, /api\('\/api\/user\/quiz-anonymous' \+ query\)/);
    assert.match(admin, /date_from: \(el\('quiz-anon-from'\) \|\| \{\}\)\.value \|\| ''/);
    assert.match(admin, /linked: \(el\('quiz-anon-linked'\) \|\| \{\}\)\.value \|\| ''/);
    assert.match(adminCss, /#view-quiz-anonymous \.quiz-anon-filter/);
});

test('익명 기록은 골라서 학생에 연결하고 해제할 수 있다', () => {
    assert.match(admin, /\/api\/user\/quiz-anonymous\/link/);
    assert.match(admin, /\/api\/user\/quiz-anonymous\/unlink/);
    assert.match(admin, /function linkAttempts\(attemptIds, student\)/);
    assert.match(admin, /attempt_ids: attemptIds/);
    assert.match(admin, /function openStudentPicker\(title, description, onPick\)/);
    assert.match(admin, /state\.anonymous\.selected\.length/);
    assert.match(template, /익명 시험 기록은 지워지지 않고 계속 보관됩니다/);
});

test('익명 시험 기록 화면은 staff 메뉴에만 있다', () => {
    assert.match(template, /class="menu-nav-item staff-only hidden" data-view="quiz-anonymous"/);
    assert.match(app, /'payroll-summary', 'quiz-anonymous'\]/);
    assert.match(app, /\|\| targetView === 'quiz-anonymous'\) \{/);
    assert.match(app, /globalThis\.QuizAdmin\?\.open\(targetView\)/);
    assert.match(admin, /else if \(view === 'quiz-anonymous'\) loadAnonymous\(1\);/);
});

test('새 학생을 등록할 때 익명 시험 기록을 골라 연결한다', () => {
    assert.match(template, /id="student-quiz-link-section"/);
    assert.match(template, /id="student-quiz-link-q"/);
    assert.match(template, /id="btn-student-quiz-link-search"/);
    assert.match(template, /id="student-quiz-link-results"/);
    assert.match(app, /async function searchStudentQuizLinks\(\)/);
    assert.match(app, /\/api\/user\/quiz-anonymous\?linked=no&limit=20&q=/);
    assert.match(app, /async function linkStudentQuizRecords\(studentRowId\)/);
    assert.match(app, /const linked = await linkStudentQuizRecords\(result\.student_id\);/);
    assert.match(app, /익명 시험 기록 \$\{linkedQuizCount\}건도 함께 연결했습니다/);
});

test('학생 상세는 연결한 익명 시험 기록을 보여 준다', () => {
    assert.match(app, /id="student-quiz-records-section"/);
    assert.match(app, /loadStudentQuizRecords\(studentId\)/);
    assert.match(app, /student_row_id='/);
});

test('풀이 화면 자산 버전이 갱신되어 있다', () => {
    assert.match(solve, /quiz_player\.js\?v=\d{8}-[a-z0-9-]+/);
    assert.match(solve, /quiz\.css\?v=\d{8}-[a-z0-9-]+/);
    assert.match(template, /app\.js\?v=\d{8}-[a-z0-9-]+/);
});
