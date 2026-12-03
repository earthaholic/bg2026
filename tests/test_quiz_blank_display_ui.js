// 실행: node --test tests/test_quiz_blank_display_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const adminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('문제 문장의 ___를 빈칸이라는 글자로 바꾸지 않는다', () => {
    assert.doesNotMatch(player, /replace\(\/___\/g, ' 빈칸 '\)/);
    assert.doesNotMatch(admin, /replace\(\/___\/g, ' 빈칸 '\)/);
    assert.doesNotMatch(admin, /' 빈칸 '/);
});

test('빈칸 문항은 문장 카드를 문제로 쓰고 위에 같은 문장을 또 두지 않는다', () => {
    assert.match(player, /if \(question\.type !== 'blank'\) \{/);
    assert.match(player, /main\.appendChild\(make\('div', 'quiz-question', question\.prompt\)\);/);
    const rule = quizCss.match(/(?:^|\n)\.q-sentence\s*\{([^}]+)\}/);
    assert.ok(rule);
    assert.match(rule[1], /font-size:\s*17px/);
});

test('빈칸 자리는 점선 네모로 보이고 채우면 글자가 보인다', () => {
    assert.match(player, /'q-blank' \+ \(filled \? ' on' : ' empty'\)/);
    const rule = quizCss.match(/(?:^|\n)\.q-blank\s*\{([^}]+)\}/);
    assert.ok(rule);
    assert.match(rule[1], /border:\s*1\.5px dashed/);
    assert.match(quizCss, /\.q-blank\.empty\s*\{\s*color:\s*transparent;/);
});

test('관리 화면 미리보기는 ___ 자리를 빈 줄로 그린다', () => {
    assert.match(admin, /split\('___'\)/);
    assert.match(admin, /make\('span', 'quiz-phone-blank'\)/);
    assert.match(adminCss, /\.quiz-phone-blank\s*\{[^}]*border-bottom:\s*2px solid/);
});
