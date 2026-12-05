// 실행: node --test tests/test_quiz_time_limit_ui.js
// 문제지 풀이 제한 시간(기본 5분)과 시간 종료 자동 제출을 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const adminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('편집기에서 풀이 시간을 고른다 (기본 5분)', () => {
    assert.match(template, /id="quiz-editor-time-limit"/);
    assert.match(template, /<option value="5" selected>풀이 5분<\/option>/);
    assert.match(template, /<option value="3">풀이 3분<\/option>/);
    assert.match(admin, /time_limit_minutes: Number\(\(el\('quiz-editor-time-limit'\) \|\| \{\}\)\.value \|\| 5\)/);
    assert.match(admin, /timeLimit\.value = wanted;/);
    assert.match(adminCss, /#view-quiz-editor \.quiz-editor-title \.quiz-time-select \{ width: 116px;/);
});

test('배포 요약에 풀이 시간이 보인다', () => {
    assert.match(admin, /\+ ' · 풀이 ' \+ \(state\.set\.time_limit_minutes \|\| 5\) \+ '분';/);
});

test('학생은 시작할 때 서버에 시작 시각을 남긴다', () => {
    assert.match(player, /fetch\('\/api\/quiz\/' \+ encodeURIComponent\(token\) \+ '\/start'/);
    assert.match(player, /state\.deadline = body\.remaining_sec \? Date\.now\(\) \+ body\.remaining_sec \* 1000 : 0;/);
    assert.match(player, /if \(body\.expired\) \{/);
    assert.match(player, /이미 풀이 시간이 지나 다시 시작할 수 없어요/);
});

test('상단바에 남은 시간이 보이고 1분 이하면 색이 바뀐다', () => {
    assert.match(player, /var timer = make\('span', 'quiz-timer', '00:00'\);/);
    assert.match(player, /timer\.id = 'quiz-timer';/);
    assert.match(player, /node\.classList\.toggle\('low', seconds <= 60\);/);
    assert.match(quizCss, /\.quiz-timer\.low \{/);
});

test('시간이 끝나면 지금까지 푼 답으로 자동 제출한다', () => {
    assert.match(player, /if \(left <= 0\) \{/);
    assert.match(player, /state\.timedOut = true;\n                    submit\(\);/);
    assert.match(player, /timed_out: !!state\.timedOut,/);
    assert.match(player, /시간이 끝나 지금까지 푼 답만 냈어요/);
    assert.match(player, /'시간이 끝났어요'/);
});

test('다시 시작하면 타이머와 시간 상태를 정리한다', () => {
    assert.match(player, /function resetToStart\(\) \{\n        stopTimer\(\);/);
    assert.match(player, /state\.deadline = 0;\n        state\.timedOut = false;/);
    assert.match(player, /function stopTimer\(\) \{\n        if \(state\.timerId\)/);
});
