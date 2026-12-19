// 실행: node --test tests/test_quiz_deploy_students_ui.js
// 배포 화면이 반이 아니라 학생을 고르는 구조인지 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

function deploySection() {
    return template.slice(template.indexOf('<section id="view-quiz-deploy"'),
        template.indexOf('<!-- View: 교실 진행'));
}

test('배포 화면은 학생을 고른다', () => {
    const view = deploySection();
    assert.match(view, /누구에게 낼까요\?/);
    assert.match(view, /id="quiz-student-search"/);
    assert.match(view, /id="quiz-student-list"/);
    assert.match(view, /id="quiz-deploy-picked-list"/);
    assert.match(view, /id="quiz-deploy-count"/);
    assert.match(view, /id="btn-quiz-clear-picked"/);
    // 반은 학생을 담는 지름길로만 남는다.
    assert.match(view, /id="quiz-deploy-classes"/);
    assert.doesNotMatch(view, /id="quiz-class-list"/);
    assert.doesNotMatch(view, /선택한 수업/);
});

test('반을 누르면 그 반 학생이 선택에 담긴다', () => {
    assert.match(admin, /function renderDeployClasses\(\)/);
    assert.match(admin, /function addClassStudents\(classId\)/);
    assert.match(admin, /\/students\?class_id=' \+ encodeURIComponent\(classId\)/);
    assert.match(admin, /items\.forEach\(function \(item\) \{ pickStudent\(item\.row_id, true\); \}\);/);
    assert.match(admin, /반은 학생을 고르는 방법 중 하나/);
});

test('반이 많아도 한 줄만 쓰고 접을 수 있다', () => {
    assert.match(template, /id="btn-quiz-toggle-classes"/);
    assert.match(template, /id="quiz-deploy-class-count"/);
    assert.match(admin, /function toggleDeployClasses\(\)/);
    assert.match(admin, /state\.classesCollapsed = !state\.classesCollapsed;/);
    assert.match(admin, /picker\.classList\.toggle\('is-collapsed', !!state\.classesCollapsed\)/);
    assert.match(css, /\.quiz-deploy-classes \{ display: flex; gap: \.35rem; flex-wrap: nowrap; overflow-x: auto;/);
    assert.match(css, /\.quiz-class-chip \{ display: flex; flex: 0 0 auto;/);
    assert.match(css, /\.quiz-class-picker\.is-collapsed \.quiz-deploy-classes \{ display: none; \}/);
});

test('검색어로 반 목록도 좁혀진다', () => {
    assert.match(admin, /var shown = state\.classes\.filter\(function \(item\) \{\n            if \(!query\) return true;/);
    assert.match(admin, /if \(count\) count\.textContent = shown\.length \+ '개';/);
    assert.match(template, /placeholder="학생 이름 · 학년 · 반으로 찾기"/);
});

test('학생 목록은 이름·학년·반으로 찾고 고른 학생을 보여 준다', () => {
    assert.match(admin, /function searchDeployStudents\(query\)/);
    assert.match(admin, /\/api\/user\/quizzes\/' \+ state\.setId \+ '\/students'\)/);
    assert.match(admin, /function renderDeployStudents\(\)/);
    assert.match(admin, /function renderPickedStudents\(\)/);
    assert.match(admin, /class_names/);
    assert.match(admin, /quiz-picked-chip/);
    assert.match(css, /\.quiz-student-item\.on \{/);
    assert.match(css, /\.quiz-picked-chip \{/);
});

test('배포 요청은 고른 학생 번호를 보낸다', () => {
    const start = admin.indexOf('function startDeploy()');
    const block = admin.slice(start, start + 600);
    assert.match(block, /var ids = pickedIds\(\);/);
    assert.match(block, /JSON\.stringify\(\{ student_ids: ids, minutes: minutes,\s*\n\s+survey_id: deploySurveyId\(\), banner_id: deployBannerId\(\) \}\)/);
    assert.doesNotMatch(block, /class_id:/);
    assert.match(admin, /function pickedIds\(\)/);
});

test('학생을 고르지 않으면 시작할 수 없다', () => {
    assert.match(admin, /if \(start\) start\.disabled = !picked\.length;/);
    assert.match(admin, /if \(!ids\.length\) \{ notify\('문제지를 낼 학생을 골라 주세요\.'\); return; \}/);
});

test('학생 선택 배포도 결과 이력에서 구분해 보여 준다', () => {
    assert.match(admin, /item\.mode === 'students' \? \(item\.class_name \|\| '학생 선택'\)/);
    assert.match(admin, /deployment\.mode === 'students'/);
});
