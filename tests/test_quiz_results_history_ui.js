// 실행: node --test tests/test_quiz_results_history_ui.js
// 결과 화면이 지난 배포를 골라 볼 수 있는지 마크업·스크립트에서 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('결과 화면에 배포 이력 선택 상자가 있다', () => {
    assert.match(template, /id="quiz-results-pick-wrap"/);
    assert.match(template, /id="quiz-results-deployment"/);
    const view = template.slice(template.indexOf('<section id="view-quiz-results"'),
        template.indexOf('<!-- Login Modal -->'));
    assert.match(view, /id="quiz-results-deployment"/);
});

test('목록의 결과 버튼은 문제지 번호만 넘기고 최신 배포를 따로 고르지 않는다', () => {
    const start = admin.indexOf("var resultButton = make('button', 'btn btn-sm btn-outline', '결과');");
    const block = admin.slice(start, start + 400);
    assert.match(block, /go\('quiz-results', \{/);
    assert.match(block, /resultsDeploymentId: null/);
    assert.doesNotMatch(block, /api\('\/api\/user\/quizzes\//);
});

test('결과 화면은 배포 이력을 불러와 응답이 있는 배포를 먼저 보여 준다', () => {
    assert.match(admin, /\/api\/user\/quizzes\/' \+ setId \+ '\/deployments'/);
    assert.match(admin, /function pickDeployment\(items, wantedId\)/);
    assert.match(admin, /return answered\[0\];/);
    assert.match(admin, /function renderDeploymentPicker\(items, selectedId\)/);
    assert.match(admin, /wrap\.classList\.toggle\('hidden', items\.length < 2\)/);
});

test('배포를 바꾸면 그 배포의 결과를 다시 불러온다', () => {
    assert.match(admin, /getElementById\(id\)/);
    assert.match(admin, /if \(resultsDeployment\) resultsDeployment\.addEventListener\('change'/);
    assert.match(admin, /function loadDeploymentResults\(deploymentId\)/);
});

test('관리 선생님 이상은 배포 이력에서 담당 선생님까지 본다', () => {
    assert.match(admin, /function deploymentTeacher\(item\) \{/);
    assert.match(admin, /function shortDateTime\(value\)/);
    assert.match(admin, /var who = isStaff\(\) \? deploymentTeacher\(item\) : '';/);
    assert.match(admin, /var owner = isStaff\(\)/);
    assert.match(admin, /\+ \(owner \? ' · ' \+ owner : ''\)/);
});

test('목록의 편집 버튼은 staff(관리자·부관리자·관리 선생님)에게 보인다', () => {
    assert.match(admin, /return \['admin', 'subadmin', 'manager'\]\.indexOf\(state\.role\) !== -1;/);
    const start = admin.indexOf("var edit = make('button', 'btn btn-sm btn-outline', '편집');");
    const block = admin.slice(start - 200, start + 400);
    assert.match(block, /if \(isStaff\(\)\) \{/);
});

test('역할 정보를 기다린 뒤 목록을 그린다', () => {
    assert.match(admin, /function loadRole\(\) \{/);
    assert.match(admin, /loadRole\(\)\.then\(function \(\) \{ drawView\(view\); \}\);/);
});

test('응답이 없는 배포는 안내 문구를 보여 준다', () => {
    assert.match(admin, /이 배포에는 응답 기록이 없습니다\./);
    assert.match(css, /\.quiz-results-pick\s*\{[^}]*display:\s*flex/);
});
