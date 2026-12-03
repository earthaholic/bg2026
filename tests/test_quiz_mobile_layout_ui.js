// 실행: node --test tests/test_quiz_mobile_layout_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '../templates/quiz_solve.html'), 'utf8');

function rule(selector) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]+)\\}`));
    assert.ok(match, `${selector} 규칙이 있어야 합니다.`);
    return match[1];
}

test('학생 화면은 화면 높이에 맞춰지고 본문만 스크롤한다', () => {
    const app = rule('.quiz-app');
    assert.match(app, /height:\s*100dvh/);
    assert.match(app, /height:\s*100vh/);
    assert.match(app, /overflow:\s*hidden/);
    assert.match(app, /flex-direction:\s*column/);

    const main = rule('.quiz-main');
    assert.match(main, /overflow-y:\s*auto/);
    assert.match(main, /min-height:\s*0/);
});

test('이전·다음 버튼 줄은 스크롤과 무관하게 아래에 붙어 있다', () => {
    const foot = rule('.quiz-foot');
    assert.match(foot, /flex:\s*none/);
    assert.match(foot, /safe-area-inset-bottom/);
    assert.match(foot, /box-shadow/);
    assert.doesNotMatch(foot, /position:\s*absolute/);
});

test('완료 화면도 길어지면 스스로 스크롤된다', () => {
    const done = rule('.q-done');
    assert.match(done, /overflow-y:\s*auto/);
    assert.match(done, /justify-content:\s*flex-start/);
});

test('문항을 넘길 때 스크롤을 맨 위로 되돌린다', () => {
    assert.match(js, /function scrollTop\(\)/);
    assert.match(js, /main\.scrollTop = 0;/);
    assert.equal((js.match(/scrollTop\(\);/g) || []).length >= 2, true);
});

test('세이프 에어리어를 쓰도록 뷰포트를 잡는다', () => {
    assert.match(page, /viewport-fit=cover/);
});
