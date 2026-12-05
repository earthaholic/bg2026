// 실행: node --test tests/test_quiz_csv_ui.js
// CSV 저장이 행=문항, 열=학생인 답안표인지 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');

function csvBlock() {
    const start = admin.indexOf('function csvCell(');
    assert.ok(start > 0, 'CSV 도우미가 있어야 합니다.');
    const end = admin.indexOf('/* ------------------------------------------------------------ 연결 */', start);
    assert.ok(end > start);
    return admin.slice(start, end);
}

test('CSV 저장은 행이 문항, 열이 학생이다', () => {
    const block = csvBlock();
    assert.match(block, /var rows = \[\['번호', '문제', '정답'\]\.concat\(students\.map/);
    assert.match(block, /questions\.forEach\(function \(question, index\) \{/);
    assert.match(block, /line\.push\(csvAnswerText\(question, \(student\.answers \|\| \{\}\)\[String\(question\.id\)\]\)\);/);
    assert.match(block, /line\.push\(question\.total \? Math\.round\(\(question\.correct \/ question\.total\) \* 100\) \+ '%' : ''\);/);
    // 예전 학생별 한 줄 형식은 쓰지 않는다.
    assert.doesNotMatch(block, /\[\['학생', '구분', '제출시각', '풀기초', '점수', '만점'\]\]/);
});

test('학생별 점수·제출 정보는 문항 아래 별도 행으로 붙는다', () => {
    const block = csvBlock();
    assert.match(block, /rows\.push\(\['', '점수', ''\]\.concat/);
    assert.match(block, /rows\.push\(\['', '제출 시각', ''\]\.concat/);
    assert.match(block, /rows\.push\(\['', '풀기 시간\(초\)', ''\]\.concat/);
});

test('답안은 학생이 고른 보기를 글자로 풀어 쓴다', () => {
    const block = csvBlock();
    assert.match(block, /if \(question\.type === 'choice' && \(question\.options \|\| \[\]\)\.length\) \{/);
    assert.match(block, /return question\.options\[index\];/);
    assert.match(block, /if \(Array\.isArray\(given\)\) return given\.join\(' · '\);/);
    assert.match(block, /\.map\(function \(key\) \{ return given\[key\]; \}\)\.join\(' · '\);/);
});

test('내려받는 파일 이름은 답안표로 구분한다', () => {
    const block = csvBlock();
    assert.match(block, /link\.download = \(results\.set_title \|\| 'quiz'\) \+ '_답안표\.csv';/);
});

test('결과 화면이 CSV 구성을 안내한다', () => {
    assert.match(template, /<b>문항별 답안표<\/b>는 한 문항에 여러 학생 답을 나란히 보여 주고, CSV 저장도 같은 모양의 답안표 파일입니다/);
    assert.match(template, /id="btn-quiz-results-csv"/);
});
