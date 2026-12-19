// 실행: node --test tests/test_quiz_answer_matrix_ui.js
// 결과 화면의 문항별 답안표(행=문항, 열=학생)를 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('결과 화면에 학생별·문항별 보기 전환이 있다', () => {
    const view = template.slice(template.indexOf('<section id="view-quiz-results"'),
        template.indexOf('<!-- View: 익명 시험 기록 -->'));
    assert.match(view, /class="quiz-view-switch"/);
    assert.match(view, /data-quiz-view="students"/);
    assert.match(view, /data-quiz-view="questions"/);
    assert.match(view, /id="quiz-results-students-view"/);
    assert.match(view, /id="quiz-results-matrix-view"/);
    assert.match(view, /id="quiz-matrix-head"/);
    assert.match(view, /id="quiz-matrix-body"/);
});

test('보기 전환은 화면을 숨기고 버튼 상태를 맞춘다', () => {
    assert.match(admin, /function setResultsView\(view\)/);
    assert.match(admin, /if \(view === 'questions' \|\| view === 'survey'\) state\.resultsView = view;/);
    assert.match(admin, /studentsView\.classList\.toggle\('hidden', view !== 'students'\)/);
    assert.match(admin, /matrixView\.classList\.toggle\('hidden', view !== 'questions'\)/);
    assert.match(admin, /button\.setAttribute\('aria-selected', active \? 'true' : 'false'\)/);
    assert.match(admin, /setResultsView\(button\.getAttribute\('data-quiz-view'\)\)/);
});

test('답안표는 행이 문항, 열이 학생이다', () => {
    assert.match(admin, /function renderResultsMatrix\(data\)/);
    assert.match(admin, /\['번호', '문제', '정답'\]\.forEach/);
    assert.match(admin, /students\.forEach\(function \(student\) \{\n            var th = make\('th', 'quiz-matrix-student'\);/);
    assert.match(admin, /questions\.forEach\(function \(question, index\) \{/);
    assert.match(admin, /var detail = \(student\.detail \|\| \{\}\)\[String\(question\.id\)\];/);
    assert.match(admin, /var given = \(student\.answers \|\| \{\}\)\[String\(question\.id\)\];/);
});

test('정답·오답·미응답을 구분해 보여 준다', () => {
    assert.match(admin, /cell\.classList\.add\('is-correct'\);\n                        cell\.appendChild\(make\('span', 'quiz-answer-mark', '○'\)\);/);
    assert.match(admin, /cell\.classList\.add\('is-wrong'\);\n                        cell\.appendChild\(make\('span', 'quiz-answer-mark', '×'\)\);/);
    assert.match(admin, /cell\.textContent = '응답 없음';/);
    assert.match(admin, /if \(!student\.submitted\) \{/);
    assert.match(admin, /'quiz-matrix-total'/);
    assert.match(css, /\.quiz-answer-matrix \.quiz-answer-cell\.is-correct \{/);
    assert.match(css, /\.quiz-answer-matrix \.quiz-answer-cell\.is-wrong \{/);
});

test('답안표는 문제·번호 열을 고정하고 가로로 스크롤한다', () => {
    assert.match(css, /\.quiz-matrix-scroll \{ max-height: 62vh; overflow: auto; \}/);
    assert.match(css, /\.quiz-answer-matrix \.quiz-matrix-question \{ position: sticky; left: 52px;/);
    assert.match(css, /\.quiz-answer-matrix thead th \{ position: sticky; top: 0;/);
});

test('순서 문항의 정답은 옳은 순서로 보여 준다', () => {
    assert.match(admin, /if \(question\.type === 'order'\) return \(question\.options \|\| \[\]\)\.join\(' → '\);/);
});
