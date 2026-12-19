// 실행: node --test tests/test_quiz_open_window_ui.js
// 링크를 열어 두는 시간(닫는 때) 선택 폭과 안내 문구를 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');

test('닫는 때를 10분부터 일주일까지 고른다', () => {
    assert.match(template, /<select id="quiz-deploy-minutes" class="form-control">/);
    assert.match(template, /<option value="20" selected>20분 뒤<\/option>/);
    assert.match(template, /<option value="60">1시간 뒤<\/option>/);
    assert.match(template, /<option value="1440">하루 뒤<\/option>/);
    assert.match(template, /<option value="10080">일주일 뒤<\/option>/);
    assert.match(template, /id="quiz-deploy-close-hint"/);
});

test('익명 링크도 고른 닫는 때를 쓴다', () => {
    assert.match(admin, /function deployCloseMinutes\(\) \{\n        return Number\(\(el\('quiz-deploy-minutes'\) \|\| \{\}\)\.value \|\| 20\);\n    \}/);
    assert.match(admin, /body: JSON\.stringify\(\{ student_ids: ids, minutes: minutes,\s*\n\s+survey_id: deploySurveyId\(\), banner_id: deployBannerId\(\) \}\)/);
    assert.match(admin, /body: JSON\.stringify\(\{ class_id: 0, minutes: deployCloseMinutes\(\),\s*\n\s+survey_id: deploySurveyId\(\), banner_id: deployBannerId\(\) \}\)/);
    assert.doesNotMatch(admin, /class_id: 0, minutes: 120/);
});

test('닫힐 시각과 풀이 시간보다 짧다는 안내를 보여 준다', () => {
    assert.match(admin, /function closeTimeText\(minutes\) \{/);
    assert.match(admin, /function renderDeployCloseHint\(\) \{/);
    assert.match(admin, /풀이 ' \+ limit \+ '분보다 짧아 학생이 끝까지 못 풀 수 있습니다\./);
    assert.match(admin, /hint\.classList\.toggle\('is-warn', tooShort\);/);
    assert.match(admin, /closeSelect\.addEventListener\('change', function \(\) \{\n                renderDeployCloseHint\(\);\n            \}\);/);
});

test('교실 화면은 긴 링크 시간을 시간·일 단위로 보여 준다', () => {
    assert.match(admin, /if \(minutes >= 1440\) \{/);
    assert.match(admin, /return Math\.floor\(minutes \/ 1440\) \+ '일 '/);
    assert.match(admin, /return Math\.floor\(minutes \/ 60\) \+ '시간 ' \+ \(minutes % 60\) \+ '분';/);
    assert.match(admin, /el\('quiz-live-timer'\)\.textContent = '남은 시간 ' \+ liveRemainingText\(left\);/);
});

test('풀이 시간 선택 폭이 1분부터 120분까지 넓어졌다', () => {
    assert.match(template, /<option value="1">풀이 1분<\/option>/);
    assert.match(template, /<option value="40">풀이 40분<\/option>/);
    assert.match(template, /<option value="45">풀이 45분<\/option>/);
    assert.match(template, /<option value="60">풀이 60분<\/option>/);
    assert.match(template, /<option value="90">풀이 90분<\/option>/);
    assert.match(template, /<option value="120">풀이 120분<\/option>/);
});

test('60분 이상 제한은 시간까지 보여 준다', () => {
    assert.match(player, /if \(minutes >= 60\) \{\n            var hour = Math\.floor\(minutes \/ 60\);/);
    assert.match(player, /node\.textContent = hour \+ ':' \+ \(minutes % 60 < 10 \? '0' \+ \(minutes % 60\) : minutes % 60\)/);
});
