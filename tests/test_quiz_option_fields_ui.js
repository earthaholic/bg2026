// 실행: node --test tests/test_quiz_option_fields_ui.js
// 문제지·설문 편집기의 선택지를 칸 단위로 적는지, 칸 안에서 줄을 바꿀 수 있는지 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const quizAdminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');

test('보기는 한 칸에 하나씩 적고, 줄바꿈 입력 상자를 쓰지 않는다', () => {
    assert.match(admin, /function optionList\(host, config\) \{/);
    assert.match(admin, /id: 'quiz-choice-options'/);
    assert.match(admin, /id: 'quiz-order-items'/);
    assert.match(admin, /id: 'quiz-blank-words'/);
    assert.doesNotMatch(admin, /한 줄에 하나/);
    assert.doesNotMatch(admin, /options\.rows = 4;/);
    assert.match(quizAdminCss, /\.quiz-option-row \{/);
    assert.match(quizAdminCss, /\.quiz-option-add \{/);
});

test('칸 안에서 Enter는 줄바꿈, Alt+Enter나 버튼은 다음 칸', () => {
    assert.match(admin, /var text = make\('textarea', 'form-control quiz-option-input'\);/);
    assert.match(admin, /var rightField = make\('textarea', 'form-control quiz-option-right'\);/);
    assert.match(admin, /function autosize\(node\) \{/);
    assert.match(admin, /event\.key === 'Enter' && \(event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey\)/);
    // Enter 하나로는 칸을 만들지 않는다(줄바꿈만).
    assert.doesNotMatch(admin, /if \(event\.key === 'Enter'\) \{\n\s+event\.preventDefault\(\);/);
    assert.match(admin, /Enter는 칸 안에서 줄바꿈, Alt\+Enter나 ＋ 버튼은 다음 칸입니다\./);
    assert.match(quizAdminCss, /\.quiz-option-row \.form-control \{[^}]*resize: none/);
});

test('마지막 칸에 쓰면 다음에 적을 칸이 따라 생긴다', () => {
    assert.match(admin, /function ensureSpareRow\(\) \{/);
    assert.match(admin, /if \(target\.closest\('\.quiz-option-row'\) === list\[list\.length - 1\]/);
    assert.match(admin, /autosizeAll\(\);\n\s+ensureSpareRow\(\);/);
});

test('빈 칸에서 Backspace는 그 칸 지우기', () => {
    assert.match(admin, /event\.key === 'Backspace' && position >= 0 && rowIsEmpty\(row\) && list\.length > 1/);
    assert.match(admin, /function rowIsEmpty\(row\) \{/);
    assert.match(admin, /if \(!rowIsEmpty\(row\) && filledCount\(\) <= settings\.min\) return;/);
});

test('빈 칸에 여러 줄을 붙여넣으면 줄마다 칸으로 나눈다', () => {
    assert.match(admin, /rows\.addEventListener\('paste', function \(event\) \{/);
    assert.match(admin, /if \(String\(target\.value \|\| ''\)\.trim\(\)\) return;/);
    assert.match(admin, /var anchor = target\.closest\('\.quiz-option-row'\);/);
});

test('객관식 정답은 보기 칸의 동그라미로 고른다', () => {
    assert.match(admin, /kind: 'answer'/);
    assert.match(admin, /classList\.contains\('quiz-option-radio'\)/);
    assert.match(admin, /payload\.answer = \[String\(list\.answer\)\];/);
    assert.match(quizAdminCss, /\.quiz-option-radio \{/);
});

test('짝 연결은 왼쪽·오른쪽 두 칸을 쓴다', () => {
    assert.match(admin, /kind: 'pair'/);
    assert.match(admin, /id: 'quiz-match-pairs'/);
    assert.match(admin, /quiz-option-right/);
    assert.match(admin, /번째 짝의/);
});

test('빈칸 정답 칸은 문제의 ___ 수만큼 만든다', () => {
    assert.match(admin, /function renderBlankAnswers\(host, prompt, answers\) \{/);
    assert.match(admin, /String\(prompt \|\| ''\)\.split\('___'\)\.length - 1/);
    assert.match(admin, /function syncBlankAnswers\(\) \{/);
    assert.match(admin, /answerHost\.id = 'quiz-blank-answer';/);
    assert.match(quizAdminCss, /\.quiz-blank-answer-row \{/);
});

test('순서 배열 항목은 위·아래 버튼으로 옮긴다', () => {
    assert.match(admin, /kind: 'order'/);
    assert.match(admin, /quiz-option-up/);
    assert.match(admin, /quiz-option-down/);
    assert.match(admin, /rows\.insertBefore\(row, row\.previousElementSibling\)/);
});

test('설문 선택지도 칸 단위로 적는다', () => {
    assert.match(admin, /id: 'quiz-survey-choice-options'/);
    assert.match(admin, /readOptionList\('quiz-survey-choice-options'\)/);
    assert.match(admin, /function currentSurveyDraft\(\) \{/);
    assert.doesNotMatch(admin, /splitLines\(/);
});

test('학생 화면·미리보기도 보기의 줄바꿈을 그대로 보여 준다', () => {
    assert.match(quizCss, /\.q-option \{[^}]*white-space: pre-line/);
    assert.match(quizCss, /\.q-match-item \{[^}]*white-space: pre-line/);
    assert.match(quizAdminCss, /\.quiz-phone-option \{[^}]*white-space: pre-line/);
    // 답안 상세는 이미 줄바꿈을 살려 쓴다.
    assert.match(quizAdminCss, /\.quiz-attempt-answer \{[^}]*white-space: pre-wrap/);
});
