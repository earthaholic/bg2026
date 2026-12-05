// 실행: node --test tests/test_quiz_versions_ui.js
// 문제 버전 보기와 결과 화면의 버전 안내를 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('편집기 헤더에 버전 버튼이 있다', () => {
    assert.match(template, /id="btn-quiz-versions"/);
    assert.match(template, /id="quiz-version-badge"/);
    assert.match(template, /id="quiz-versions-dialog"/);
    assert.match(template, /id="quiz-versions-list"/);
});

test('버전 목록은 낼 때 남은 버전을 최근 순으로 보여 준다', () => {
    assert.match(admin, /\/api\/user\/quizzes\/' \+ state\.setId \+ '\/versions'/);
    assert.match(admin, /function openVersions\(\)/);
    assert.match(admin, /item\.version_no \+ '차 버전'/);
    assert.match(admin, /data\.changed_since_latest/);
    assert.match(admin, /var versionButton = el\('btn-quiz-versions'\);\n        if \(versionButton\) versionButton\.addEventListener\('click', openVersions\);/);
    assert.match(css, /\.quiz-version-item \{/);
});

test('결과 화면은 낼 때의 버전과 지금 문항 차이를 알려 준다', () => {
    assert.match(template, /id="quiz-results-version-note"/);
    assert.match(admin, /function renderResultsVersionNote\(data\)/);
    assert.match(admin, /'차 버전 ' \+ data\.question_count \+ '문항'/);
    assert.match(admin, /data\.current_question_count !== data\.question_count/);
    assert.match(admin, /바뀐 문제로 내려면 사용하기로 새 링크를 만들어 주세요/);
    assert.match(admin, /'이 링크로 낸 응답은 낼 때의 '/);
});

test('응답 상세는 시험 일자와 버전, 지금 문제지에 없는 문항을 표시한다', () => {
    assert.match(template, /id="quiz-attempt-meta"/);
    assert.match(admin, /metaParts\.push\('시험 일자 ' \+ data\.exam_date\)/);
    assert.match(admin, /metaParts\.push\(data\.version_no \+ '차 버전 기준'\)/);
    assert.match(admin, /'지금 문제지에 없음'/);
});

test('배포 이력은 익명 응시와 버전·문항 수를 함께 표시한다', () => {
    assert.match(admin, /item\.mode === 'open' \? '익명 응시'/);
    assert.match(admin, /\+ \(item\.question_count \? ' ' \+ item\.question_count \+ '문항' : ''\)/);
});
