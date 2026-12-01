// 실행: node --test tests/test_studylog_reg_menu_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'templates/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'static/js/app.js'), 'utf8');

const ITEM = 'data-view="studylog-reg"';
const commonStart = index.indexOf('menu-workspace-common');
const operationsStart = index.indexOf('menu-workspace-operations');

test('새 학습 기록 등록 메뉴는 운영 관리 그룹의 staff-only 항목이다', () => {
    const itemAt = index.indexOf(ITEM);
    assert.ok(itemAt > operationsStart, '운영 관리 그룹 안에 있어야 한다');
    const tagStart = index.lastIndexOf('<div class="menu-nav-item', itemAt);
    const startTag = index.slice(tagStart, itemAt);
    assert.match(startTag, /staff-only/);
    assert.match(startTag, /hidden/);
});

test('공통 업무 그룹에는 개별 등록 메뉴가 남아 있지 않다', () => {
    assert.ok(commonStart > 0 && operationsStart > commonStart);
    const common = index.slice(commonStart, operationsStart);
    assert.doesNotMatch(common, /data-view="studylog-reg"/);
    assert.match(common, /data-view="class-studylog-reg"/);
});

test('화면 가드가 일반 선생님의 개별 등록 화면 접근을 막는다', () => {
    assert.match(app, /STAFF_ONLY_VIEWS = \[[^\n]*'studylog-reg'/);
});
