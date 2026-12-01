// 실행: node --test tests/test_payroll_lesson_type_change_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../static/js/app.js'), 'utf8');

function createNode(id) {
    return {
        id, innerHTML: '', textContent: '', value: '', disabled: false, focused: false,
        classList: {
            values: new Set(),
            add(name) { this.values.add(name); },
            remove(name) { this.values.delete(name); },
            contains(name) { return this.values.has(name); },
            toggle(name, force) { force === undefined ? (this.values.has(name) ? this.values.delete(name) : this.values.add(name)) : (force ? this.values.add(name) : this.values.delete(name)); },
        },
        focus() { this.focused = true; },
    };
}

function buildContext() {
    const nodes = new Map();
    const requests = [];
    const feedback = [];
    const context = vm.createContext({
        document: { getElementById: id => { if (!nodes.has(id)) nodes.set(id, createNode(id)); return nodes.get(id); } },
        escapeHtml: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
        userName: value => `이름:${value}`,
        payrollRecordRows: new Map(),
        payrollTeacherOptions: [],
        payrollSelectedSessions: new Map(),
        payrollTransferCheckbox: () => '',
        createActionFeedback: () => ({ show: message => feedback.push(message) }),
        apiFetch: async (url, options) => { requests.push({ url, options }); return { message: '학습 기록 1건의 수업 구분을 특강으로 바꾸고 정산 금액을 다시 계산했습니다.' }; },
        loadTeacherPayroll: async () => {},
    });
    const start = source.indexOf('    function payrollRecordDeleteButton(');
    const end = source.indexOf('    function renderPayrollMaterials(', start);
    assert.ok(start > 0 && end > start);
    vm.runInContext(source.slice(start, end), context);
    return { context, nodes, requests, feedback };
}

function line(overrides = {}) {
    return {
        StudyLogId: 41, StudyLogIds: [41], TeacherUsername: 'teacher_a', StudentRowId: 7,
        StudentName: '우가은', GradeSnapshot: '초6', ClassId: 5, ClassName: '특강반',
        StudiedDay: '2026-11-17', IsSpecial: 0, UnitAmount: 12000, Amount: 12000,
        LessonContent: '김구 선생의 일대기', RecordBooks: [{ StudyLogId: 41, BookTitle: '권한 검증 도서' }],
        CanDelete: true, CanChangeLessonType: true, LessonTypeBlockedReason: '',
        PayrollBasisLabel: '수업별 기준 보존', CategoryName: '독서', DayOfWeek: '화', StartTime: '20:00',
        ...overrides,
    };
}

test('차시 셀 버튼은 서버가 허용한 경우에만 현재 구분을 보여 준다', () => {
    const { context } = buildContext();
    const general = context.payrollLessonTypeToggle('우가은', '2026-11-17', [line()]);
    assert.match(general, /class="payroll-type-toggle is-regular"/);
    assert.match(general, /data-log-ids="41"/);
    assert.match(general, /data-current="regular"/);
    assert.match(general, />일반</);
    assert.match(general, /aria-label="우가은 2026-11-17 현재 일반 · 눌러서 특강으로 정정"/);

    const special = context.payrollLessonTypeToggle('우가은', '2026-11-17', [line({ IsSpecial: 1 })]);
    assert.match(special, /class="payroll-type-toggle is-special"/);
    assert.match(special, /data-current="special"/);
    assert.match(special, />특강</);
});

test('권한이 없거나 한 차시에 구분이 섞여 있으면 버튼을 만들지 않는다', () => {
    const { context } = buildContext();
    assert.equal(context.payrollLessonTypeToggle('우가은', '2026-11-17', [line({ CanChangeLessonType: false })]), '');
    assert.equal(context.payrollLessonTypeToggle('우가은', '2026-11-17', [line({ IsSpecial: 0 }), line({ IsSpecial: 1, StudyLogId: 42 })]), '');
    assert.equal(context.payrollLessonTypeToggle('우가은', '2026-11-17', []), '');
});

test('정산 표의 출석 칸에 수업 구분 정정 버튼이 함께 나온다', () => {
    const { context, nodes } = buildContext();
    context.renderPayrollTeamCards([line()], false, []);
    const html = nodes.get('payroll-team-cards').innerHTML;
    assert.match(html, /payroll-type-toggle is-regular/);
    assert.match(html, /class="payroll-lesson-type is-regular"/);
    assert.match(html, /1회/);
    context.renderPayrollTeamCards([line({ CanChangeLessonType: false })], false, []);
    assert.doesNotMatch(nodes.get('payroll-team-cards').innerHTML, /payroll-type-toggle/);
});

test('확인 창은 학생·날짜·변경할 구분과 기록 목록을 채운다', () => {
    const { context, nodes } = buildContext();
    context.payrollRecordRows.set(41, { ...line(), BookTitle: '권한 검증 도서' });
    context.openPayrollLessonTypeModal({ dataset: { logIds: '41', current: 'regular' } });
    assert.equal(nodes.get('payroll-lesson-type-summary').textContent, '우가은 · 2026-11-17 · 특강반');
    assert.equal(nodes.get('payroll-lesson-type-target').textContent, '특강');
    assert.match(nodes.get('payroll-lesson-type-note').textContent, /특강 학생수당 단가/);
    assert.match(nodes.get('payroll-lesson-type-list').innerHTML, /#41/);
    assert.match(nodes.get('payroll-lesson-type-list').innerHTML, /권한 검증 도서/);
    assert.equal(nodes.get('modal-payroll-lesson-type').classList.contains('hidden'), false);
    assert.equal(nodes.get('btn-submit-payroll-lesson-type').disabled, false);
});

test('확인 창의 저장은 정확한 요청을 보내고 정산을 다시 조회한다', async () => {
    const { context, nodes, requests } = buildContext();
    context.payrollRecordRows.set(41, { ...line(), BookTitle: '권한 검증 도서' });
    context.document.getElementById('payroll-month').value = '2026-11';
    context.openPayrollLessonTypeModal({ dataset: { logIds: '41', current: 'regular' } });
    await context.submitPayrollLessonType();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/user/payroll/lesson-type');
    const body = JSON.parse(requests[0].options.body);
    assert.deepEqual(body, { PayrollMonth: '2026-11', TeacherUsername: 'teacher_a', LogIds: [41], IsSpecial: true, Confirmation: '수업 구분 변경' });
    assert.equal(nodes.get('modal-payroll-lesson-type').classList.contains('hidden'), true);
});

test('이미 조회하지 않은 기록이면 저장하지 않고 다시 조회를 안내한다', () => {
    const { context, nodes, requests, feedback } = buildContext();
    context.openPayrollLessonTypeModal({ dataset: { logIds: '999', current: 'regular' } });
    assert.equal(feedback.length, 1);
    assert.match(feedback[0], /다시 조회/);
    assert.equal(requests.length, 0);
    assert.equal(context.document.getElementById('payroll-lesson-type-target').textContent, '');
});
