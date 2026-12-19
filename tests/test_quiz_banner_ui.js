// 실행: node --test tests/test_quiz_banner_ui.js
// 낼 때 고르는 상단 배너(업로드·미리보기)와 학생 화면의 배너 자리를 확인한다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const template = fs.readFileSync(path.join(__dirname, '../templates/index.html'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../static/js/quiz_admin.js'), 'utf8');
const player = fs.readFileSync(path.join(__dirname, '../static/js/quiz_player.js'), 'utf8');
const quizCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz.css'), 'utf8');
const adminCss = fs.readFileSync(path.join(__dirname, '../static/css/quiz_admin.css'), 'utf8');

test('배포 화면에서 배너를 고르고 이미지를 올린다', () => {
    assert.match(template, /<label class="quiz-label" for="quiz-deploy-banner">상단 배너<\/label>/);
    assert.match(template, /id="quiz-deploy-banner" class="form-control"/);
    assert.match(template, /id="btn-quiz-banner-upload"/);
    assert.match(template, /id="quiz-banner-file" accept="image\/png,image\/jpeg,image\/webp,image\/gif" hidden/);
    assert.match(template, /id="quiz-deploy-banner-preview"/);
    assert.match(adminCss, /\.quiz-banner-row \{/);
    assert.match(adminCss, /\.quiz-banner-preview img \{/);
});

test('배너는 이미지로 올려 두고 낼 때마다 고른다', () => {
    assert.match(admin, /function renderDeployBanner\(\)/);
    assert.match(admin, /function deployBannerId\(\)/);
    assert.match(admin, /function uploadBanner\(file\)/);
    assert.match(admin, /fetch\('\/api\/user\/quiz-banners', \{ method: 'POST', headers: headers, body: form \}\)/);
    assert.match(admin, /api\('\/api\/user\/quiz-banners'\)/);
    // 낼 때 보내는 요청에 고른 배너가 들어간다.
    assert.match(admin, /survey_id: deploySurveyId\(\), banner_id: deployBannerId\(\)/);
    assert.match(admin, /var bannerSelect = el\('quiz-deploy-banner'\);/);
    assert.match(admin, /bannerUpload\.addEventListener\('click', function \(\) \{ bannerFile\.click\(\); \}\);/);
});

test('학생 첫 화면 위에 배너를 건다', () => {
    assert.match(player, /function appendBanner\(\)/);
    assert.match(player, /var banner = state\.quiz && state\.quiz\.banner;/);
    assert.match(player, /image\.src = banner\.url;/);
    assert.match(player, /clear\(\);\n\s+appendBanner\(\);/);
    assert.match(quizCss, /\.quiz-banner \{/);
    // 세로로 긴 배너도 잘리지 않게 비율을 지켜 보여 준다.\n    assert.match(quizCss, /\.quiz-banner img \{[^}]*max-height: 40vh;/);\n    assert.match(quizCss, /\.quiz-banner img \{[^}]*object-fit: contain;/);
});

test('배너가 없어도 문제지 이름은 맨 위에 둔다', () => {
    // 배너가 있을 때와 없을 때 이름 칸의 자리만 달라지고, 문제지 이름은 늘 상단에 붙어 있다.
    assert.match(player, /var head = make\('div', 'quiz-set-head'\);/);
    assert.match(player, /root\.appendChild\(head\);\n\s+var main = make\('div', 'quiz-main quiz-enter'\);/);
    assert.match(quizCss, /\.quiz-set-head \{ flex: none;/);
});
