// 실행: node --test tests/test_class_teacher_manage_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'templates/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'static/js/app.js'), 'utf8');

const ITEM = 'data-view="class-reg"';
const commonStart = index.indexOf('menu-workspace-common');
const operationsStart = index.indexOf('menu-workspace-operations');

test('새 수업 등록 메뉴는 공통 업무 그룹에서 모든 역할에게 보인다', () => {
    const itemAt = index.indexOf(ITEM);
    assert.ok(itemAt > commonStart && itemAt < operationsStart, '공통 업무 그룹 안에 있어야 한다');
    const tagStart = index.lastIndexOf('<div class="menu-nav-item', itemAt);
    const startTag = index.slice(tagStart, itemAt);
    assert.doesNotMatch(startTag, /staff-only/);
});

test('일반 선생님도 수업 등록 화면에 들어갈 수 있다', () => {
    assert.doesNotMatch(app, /STAFF_ONLY_VIEWS = \[[^\n]*'class-reg'/);
});

test('일반 선생님 등록 폼은 담당 선생님을 본인으로 고정한다', () => {
    assert.match(app, /teacherSelect\.innerHTML = `<option value="\$\{escapeHtml\(currentUser\.username\)\}" selected>/);
    assert.match(app, /내 수업으로 등록됩니다/);
});

test('수업 상세는 담당 선생님 본인에게도 수정·삭제 버튼을 보여 준다', () => {
    assert.match(app, /const canManageClass = isStaff\(\) \|\| \(cls\.TeacherUsername \|\| ''\) === currentUser\.username;/);
    assert.match(app, /btn-modal-edit-class/);
    assert.match(app, /btn-modal-delete-class/);
});

test('종강 처리 버튼은 관리 역할에게만 보인다', () => {
    assert.match(app, /const endedButton = isStaff\(\)/);
});

test('수업 수정 폼의 담당 선생님 선택도 일반 선생님은 본인만 고를 수 있다', () => {
    assert.match(app, /const teacherOpts = isStaff\(\)\s*\?/);
    assert.match(app, /`<option value="\$\{escapeHtml\(currentUser\.username\)\}" selected>\$\{escapeHtml\(userName\(currentUser\.username\)\)\}<\/option>`/);
});
