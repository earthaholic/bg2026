// 실행: node --test tests/test_quiz_option_fields_ui.js
// 문제지·설문 편집기의 선택지를 구글 폼처럼 칸 단위로 적는지 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const quizAdminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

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

test('객관식 정답은 보기 칸의 동그라미로 고른다', () => {
    assert.match(admin, /kind: 'answer'/);
    assert.match(admin, /classList\.contains\('quiz-option-radio'\)/);
    assert.match(admin, /payload\.answer = \[String\(list\.answer\)\];/);
    assert.match(quizAdminCss, /\.quiz-option-radio \{/);
});

test('Enter로 다음 칸을 만들고, 빈 칸에서 Backspace로 지운다', () => {
    assert.match(admin, /event\.key === 'Enter'/);
    assert.match(admin, /var created = addRow\(null, row\);/);
    assert.match(admin, /event\.key === 'Backspace' && position >= 0 && list\.length > settings\.min && rowIsEmpty\(row\)/);
    assert.match(admin, /function rowIsEmpty\(row\) \{/);
});

test('여러 줄을 붙여넣으면 줄마다 칸으로 나눈다', () => {
    assert.match(admin, /rows\.addEventListener\('paste', function \(event\) \{/);
    assert.match(admin, /text\.indexOf\('\\n'\) === -1/);
    assert.match(admin, /var anchor = target\.closest\('\.quiz-option-row'\);/);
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
