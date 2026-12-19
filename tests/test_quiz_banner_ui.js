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

test('낼 때 고른 배너를 학생 첫 화면에 건다', () => {
    assert.match(player, /function appendBanner\(target, extraClass\)/);
    assert.match(player, /var banner = state\.quiz && state\.quiz\.banner;/);
    assert.match(player, /image\.src = banner\.url;/);
    assert.match(quizCss, /\.quiz-banner \{/);
    // 세로로 긴 배너도 잘리지 않게 비율을 지켜 보여 준다.
    assert.match(quizCss, /\.quiz-banner img \{[^}]*max-height: 40vh;/);
    assert.match(quizCss, /\.quiz-banner img \{[^}]*object-fit: contain;/);
});

test('배너와 이름 칸은 한 덩어리로 가운데에 놓고 문제지 이름은 두지 않는다', () => {
    // 익명 첫 화면은 배너를 이름 칸과 같은 덩어리 안에 넣는다.
    assert.match(player, /appendBanner\(main, 'piece'\)/);
    // 명단 화면은 지금처럼 맨 위에 건다.
    assert.match(player, /appendBanner\(root\);/);
    assert.doesNotMatch(player, /q-set-name/);
    assert.doesNotMatch(quizCss, /\.q-set-name \{/);
    assert.match(quizCss, /\.quiz-banner\.piece \{/);
});
