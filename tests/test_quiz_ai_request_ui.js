// 실행: node --test tests/test_quiz_ai_request_ui.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');

test('문제지 목록에 AI에게 맡기기 단추와 요청 창이 있다', () => {
    assert.match(template, /id="btn-quiz-ai"/);
    assert.match(template, /id="quiz-ai-dialog"/);
    assert.match(template, /id="quiz-ai-book"/);
    assert.match(template, /id="quiz-ai-class"/);
    assert.match(template, /id="quiz-ai-count"/);
    assert.match(template, /id="quiz-ai-request"/);
    assert.match(template, /id="btn-quiz-ai-copy"/);
    const listView = template.slice(template.indexOf('<section id="view-quiz-list"'),
        template.indexOf('<section id="view-quiz-editor"'));
    assert.match(listView, /btn-quiz-ai[^>]*staff-only/);
});

test('요청 문구는 도서·수업·문항 수와 네 가지 유형만 담는다', () => {
    assert.match(js, /function buildAiRequest\(/);
    assert.match(js, /'도서: '/);
    assert.match(js, /'수업: '/);
    assert.match(js, /객관식·짝 연결·빈칸 채우기·순서 배열/);
    assert.match(js, /짧은 답·서술형은 쓰지 말아 주세요/);
    assert.match(js, /배포해서 학생 링크까지 주세요/);
    assert.match(js, /navigator\.clipboard\.writeText/);
});

test('가져오기 창은 줄글 초안과 JSON을 모두 받는다', () => {
    assert.match(js, /body\.text = raw;/);
    assert.match(js, /body\.questions = questions;/);
    assert.match(template, /문제 초안/);
});

test('편집 화면에서 도서를 고르고 테스트로 풀 수 있다', () => {
    assert.match(template, /id="btn-quiz-book"/);
    assert.match(template, /id="quiz-book-dialog"/);
    assert.match(template, /id="quiz-book-results"/);
    assert.match(template, /id="btn-quiz-book-clear"/);
    assert.match(template, /id="btn-quiz-preview"/);
    assert.match(template, /id="quiz-editor-book"[^>]*readonly/);
    assert.match(js, /function openBookPicker\(/);
    assert.match(js, /\/api\/user\/picker\/books\?q=/);
    assert.match(js, /body\.book_id = state\.set\.book_id \|\| null;/);
    assert.match(js, /body\.clear_book = !state\.set\.book_id;/);
    assert.match(js, /function startPreview\(/);
    assert.match(js, /\/preview', \{ method: 'POST' \}/);
});
