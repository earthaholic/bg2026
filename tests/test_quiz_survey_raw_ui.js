// 실행: node --test tests/test_quiz_survey_raw_ui.js
// 설문 원본 응답 CSV는 한 줄이 응답 하나이고, 문항이 열로 붙는지 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');

function slice(startMarker, endMarker) {
    const start = admin.indexOf(startMarker);
    const end = admin.indexOf(endMarker, start);
    assert.ok(start >= 0, startMarker + ' 이(가) 있어야 합니다.');
    assert.ok(end > start, endMarker + ' 이(가) 있어야 합니다.');
    return admin.slice(start, end);
}

const source = [
    slice('function csvCell(', 'function csvAnswerText('),
    slice('function surveyRawColumns(', '/* 설문 CSV: 행이 문항')
].join('\n');
const context = vm.createContext({});
vm.runInContext(source, context);

function csvRows(text) {
    return text.split('\r\n');
}

test('원본 응답 CSV는 한 줄이 응답 하나이고 문항이 열이다', () => {
    const csv = context.buildSurveyRawCsv({
        versions: [{
            version_id: 5, version_no: 1,
            questions: [
                { id: 11, order_no: 1, prompt: '이 책을 읽고 싶나요?' },
                { id: 12, order_no: 2, prompt: '궁금한 점' }
            ]
        }],
        responses: [{
            id: 1, version_id: 5, version_no: 1, deployment_id: 3,
            deployment_name: '소나무반', name: '가 학생', anonymous: false,
            exam_date: '2026-12-20', submitted_at: '2026-12-20T10:00:00',
            duration_sec: 7, answers: { '11': '아주 좋아요', '12': '' }
        }]
    });
    const rows = csvRows(csv);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0], '"응답번호","설문버전","링크번호","링크","이름","익명","시험일자","제출시각","풀기시간(초)","1. 이 책을 읽고 싶나요?","2. 궁금한 점"');
    assert.strictEqual(rows[1], '"1","1차","3","소나무반","가 학생","아니요","2026-12-20","2026-12-20T10:00:00","7","아주 좋아요",""');
});

test('익명 응답과 따옴표·줄바꿈 답도 그대로 CSV가 된다', () => {
    const csv = context.buildSurveyRawCsv({
        versions: [{
            version_id: 5, version_no: 1,
            questions: [{ id: 11, order_no: 1, prompt: '한 줄 쓰기' }]
        }],
        responses: [{
            id: 2, version_id: 5, version_no: 1, deployment_id: 4,
            deployment_name: '익명 응답', name: '봄이', anonymous: true,
            exam_date: '2026-12-21', submitted_at: '2026-12-21T09:30:00',
            duration_sec: 0, answers: { '11': '제목이 "궁금"해요\n다음 줄' }
        }]
    });
    const rows = csvRows(csv);
    assert.match(rows[1], /"예"/);
    assert.match(rows[1], /"제목이 ""궁금""해요\n다음 줄"$/);
});

test('원본 응답 CSV는 지금 고른 버전의 응답만 담는다', () => {
    const data = {
        title: '읽기 전 마음',
        versions: [
            { version_id: 5, version_no: 1, questions: [{ id: 11, order_no: 1, prompt: '읽고 싶은 마음' }] },
            { version_id: 9, version_no: 2, questions: [
                { id: 11, order_no: 1, prompt: '읽고 싶은 마음' },
                { id: 15, order_no: 2, prompt: '추가 질문' }
            ] }
        ],
        responses: [
            { id: 1, version_id: 5, version_no: 1, deployment_id: 3, deployment_name: 'A',
              name: '가 학생', anonymous: false, exam_date: '', submitted_at: '', duration_sec: 0,
              answers: { '11': '아주 좋아요' } },
            { id: 2, version_id: 9, version_no: 2, deployment_id: 4, deployment_name: 'B',
              name: '나 학생', anonymous: false, exam_date: '', submitted_at: '', duration_sec: 0,
              answers: { '11': '그냥 그래요', '15': '네' } }
        ]
    };
    const first = context.surveyVersionData(data, 5);
    assert.strictEqual(first.versions.length, 1);
    assert.strictEqual(first.versions[0].version_id, 5);
    assert.deepStrictEqual(first.responses.map(response => response.id), [1]);
    const fallback = context.surveyVersionData(data, 999);
    assert.strictEqual(fallback.versions[0].version_id, 9);
    assert.deepStrictEqual(fallback.responses.map(response => response.id), [2]);
});

test('문항이 바뀐 버전이 여럿이면 문항 열을 버전별로 나눈다', () => {
    const csv = context.buildSurveyRawCsv({
        versions: [
            { version_id: 5, version_no: 1, questions: [{ id: 11, order_no: 1, prompt: '읽고 싶은 마음' }] },
            { version_id: 9, version_no: 2, questions: [
                { id: 11, order_no: 1, prompt: '읽고 싶은 마음' },
                { id: 15, order_no: 2, prompt: '추가 질문' }
            ] }
        ],
        responses: [
            { id: 1, version_id: 5, version_no: 1, deployment_id: 3, deployment_name: 'A',
              name: '가 학생', anonymous: false, exam_date: '', submitted_at: '', duration_sec: 0,
              answers: { '11': '아주 좋아요' } },
            { id: 2, version_id: 9, version_no: 2, deployment_id: 4, deployment_name: 'B',
              name: '나 학생', anonymous: false, exam_date: '', submitted_at: '', duration_sec: 0,
              answers: { '11': '그냥 그래요', '15': '네' } }
        ]
    });
    const rows = csvRows(csv);
    assert.match(rows[0], /"1차 1\. 읽고 싶은 마음","2차 1\. 읽고 싶은 마음","2차 2\. 추가 질문"$/);
    assert.match(rows[1], /"아주 좋아요","",""$/);
    assert.match(rows[2], /"","그냥 그래요","네"$/);
});
