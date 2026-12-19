/* 학생용 문제 풀이 화면.
   한 화면에 한 문항만 보여 주고, 이전 문항으로 돌아가 답을 고칠 수 있다.
   이어풀기는 지원하지 않는다. 새로고침·이탈하면 답이 사라지고 1번부터 다시 시작한다. */
(function () {
    'use strict';

    var root = document.getElementById('quiz-root');
    var token = window.__QUIZ_TOKEN__ || (root ? root.dataset.token : '') || '';

    var state = {
        quiz: null,
        step: 'name',
        index: 0,
        answers: {},
        studentId: null,
        studentName: '',
        anonymous: false,
        examDate: '',
        startedAt: 0,
        pickWord: null,
        pickMatchLeft: null,
        submitting: false,
        result: null,
        preview: false,
        deadline: 0,
        timerId: null,
        timedOut: false,
        surveyIndex: 0,
        surveyAnswers: {},
        surveyStartedAt: 0,
        surveySaving: false
    };

    var startButton = null;
    var surveyNextButton = null;

    /* 설문을 하는 동안에는 적어 둔 이름을 기억한다. 새로고침해도 이름을 다시 묻지 않는다.
       문제가 시작되거나 나가면 지워서, 다음 사람이 앞사람 이름을 물려받지 않는다. */
    var ENTRY_KEY = 'quiz-entry:' + token;

    function saveEntry() {
        try {
            sessionStorage.setItem(ENTRY_KEY, JSON.stringify({
                studentId: state.studentId || null,
                studentName: state.studentName || '',
                anonymous: isAnonymousEntry(),
                examDate: state.examDate || ''
            }));
        } catch (error) { /* 저장을 못 해도 그냥 다시 묻는다. */ }
    }

    function restoreEntry() {
        try {
            var raw = sessionStorage.getItem(ENTRY_KEY);
            if (!raw) return false;
            var saved = JSON.parse(raw);
            if (!saved) return false;
            state.studentId = saved.studentId || null;
            state.studentName = saved.studentName || '';
            state.anonymous = !!saved.anonymous;
            state.examDate = saved.examDate || (state.quiz && state.quiz.today) || '';
            return canStart();
        } catch (error) { return false; }
    }

    function clearEntry() {
        try { sessionStorage.removeItem(ENTRY_KEY); } catch (error) { /* 무시 */ }
    }

    function make(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function clear() {
        while (root.firstChild) root.removeChild(root.firstChild);
    }

    function questions() {
        return (state.quiz && state.quiz.questions) || [];
    }

    function currentQuestion() {
        return questions()[state.index] || null;
    }

    function answerOf(question) {
        return state.answers[String(question.id)];
    }

    function setAnswer(question, value) {
        state.answers[String(question.id)] = value;
    }

    function blankParts(prompt) {
        return String(prompt || '').split('___');
    }

    function isAnswered(question) {
        var value = answerOf(question);
        if (!question) return false;
        switch (question.type) {
            case 'choice':
                return typeof value === 'number' && value >= 0;
            case 'match':
                return value && Object.keys(value).length === (question.options || []).length;
            case 'blank':
                var blankTotal = Math.max(0, blankParts(question.prompt).length - 1);
                return Array.isArray(value) && value.length === blankTotal
                    && value.slice(0, blankTotal).every(function (item) { return !!item; });
            case 'order':
                return Array.isArray(value) && value.length === (question.choices || []).length;
            default:
                return false;
        }
    }

    function scrollTop() {
        var main = root.querySelector('.quiz-main');
        if (main) main.scrollTop = 0;
        window.scrollTo(0, 0);
    }

    function showError(message) {
        state.step = 'error';
        clear();
        var box = make('div', 'q-alert');
        box.appendChild(make('h2', null, '문제지를 열 수 없어요'));
        box.appendChild(make('p', null, message || '선생님께 다시 확인해 주세요.'));
        root.appendChild(box);
    }

    function load() {
        fetch('/api/quiz/' + encodeURIComponent(token), { headers: { 'Accept': 'application/json' } })
            .then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                    if (!res.ok) {
                        throw new Error(body.detail || '문제지를 불러오지 못했습니다.');
                    }
                    return body;
                });
            })
            .then(function (data) {
                state.quiz = data;
                // 익명 응시의 시험 일자는 오늘로 남긴다. 화면에서는 묻지 않는다.
                state.examDate = data.today || '';
                if (!data.questions || !data.questions.length) {
                    showError('아직 문항이 없는 문제지입니다.');
                    return;
                }
                if (data.preview) {
                    state.preview = true;
                    state.index = 0;
                    state.answers = {};
                    state.startedAt = Date.now();
                    // 테스트 풀기는 설문도 학생 화면 그대로 보여 주되 저장하지 않는다.
                    if (data.survey && (data.survey.questions || []).length) {
                        startSurvey();
                        return;
                    }
                    state.step = 'question';
                }
                // 설문이 있는 링크는 설문을 내기 전까지 적어 둔 이름으로 바로 이어 간다.
                if (data.survey && (data.survey.questions || []).length && restoreEntry()) {
                    startQuiz();
                    return;
                }
                render();
            })
            .catch(function (error) { showError(error.message); });
    }

    function render() {
        if (state.step === 'name') return renderName();
        if (state.step === 'ready') return renderReady();
        if (state.step === 'survey') return renderSurvey();
        if (state.step === 'question') return renderQuestion();
        if (state.step === 'done') return renderDone();
        return showError('알 수 없는 상태입니다.');
    }
    /* ------------------------------------------------ 입장 · 이름 */

    /* 익명 응시는 이름 한 칸만 받는다. 결과는 지워지지 않고 남는다. */
    function isAnonymousEntry() {
        return !!(state.quiz && (state.quiz.open || state.anonymous));
    }

    function canStart() {
        if (state.preview) return true;
        if (isAnonymousEntry()) return String(state.studentName || '').trim().length > 0;
        return !!state.studentId;
    }

    function syncStart() {
        if (startButton) startButton.disabled = !canStart();
    }

    /* 낼 때 고른 배너를 받은 자리에 건다. */
    function appendBanner(target, extraClass) {
        var banner = state.quiz && state.quiz.banner;
        if (!banner || !banner.url || !target) return;
        var band = make('div', 'quiz-banner' + (extraClass ? ' ' + extraClass : ''));
        var image = document.createElement('img');
        image.src = banner.url;
        image.alt = '';
        band.appendChild(image);
        target.appendChild(band);
    }

    /* 이름 한 칸과 그 안의 시작 버튼. 이름을 적으면 버튼이 켜진다. */
    function namePiece() {
        var piece = make('div', 'q-name-piece' + (canStart() ? '' : ' idle'));
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'q-name-input';
        input.maxLength = 40;
        input.autocomplete = 'off';
        input.placeholder = '예) 김봄결';
        input.value = state.studentName || '';
        input.addEventListener('input', function () {
            state.studentName = input.value;
            if (isAnonymousEntry()) state.examDate = (state.quiz && state.quiz.today) || '';
            piece.classList.toggle('idle', !canStart());
            syncStart();
        });
        piece.appendChild(input);
        startButton = make('button', 'q-name-go', '시작하기');
        startButton.type = 'button';
        startButton.disabled = !canStart();
        startButton.addEventListener('click', startQuiz);
        piece.appendChild(startButton);
        return piece;
    }

    function renderName() {
        clear();
        if (isAnonymousEntry()) return renderOneName();
        appendBanner(root);
        renderRoster();
    }

    /* 익명 링크는 이름 한 칸만 묻는다. 시험 일자는 오늘로 남긴다. */
    function renderOneName() {
        var quiz = state.quiz;
        // 배너와 이름 칸을 한 덩어리로 묶어 화면 가운데에 놓는다.
        var main = make('div', 'quiz-main quiz-enter');
        appendBanner(main, 'piece');
        main.appendChild(make('div', 'q-ask-one', '이름을 적어 주세요'));
        main.appendChild(namePiece());
        if (!quiz.open) {
            // 반 링크에서 명단에 없는 학생이 고른 길이다. 명단으로 돌아갈 수 있게 둔다.
            var back = make('button', 'q-anon', '명단에서 고르기');
            back.type = 'button';
            back.addEventListener('click', function () {
                state.anonymous = false;
                state.studentName = '';
                state.examDate = '';
                renderName();
            });
            main.appendChild(back);
        }
        root.appendChild(main);
    }

    /* 명단이 있는 링크는 이름을 고른다. */
    function renderRoster() {
        var quiz = state.quiz;
        var hero = make('div', 'q-hero');
        if (quiz.level_label) hero.appendChild(make('span', 'level', quiz.level_label + (quiz.book_title ? ' · ' + quiz.book_title : '')));
        hero.appendChild(make('div', 'title', quiz.title || '문제지'));
        hero.appendChild(make('div', 'cls', quiz.class_name || ''));
        root.appendChild(hero);

        var main = make('div', 'quiz-main');
        main.appendChild(make('div', 'q-ask', '누구세요?'));
        main.appendChild(make('p', 'q-sub', '목록에서 내 이름을 골라 주세요'));

        var roster = make('div', 'q-roster');
        (quiz.students || []).forEach(function (student) {
            var button = make('button', 'q-name');
            button.type = 'button';
            button.textContent = student.name;
            if (student.submitted) {
                button.disabled = true;
                button.appendChild(make('small', null, '제출함'));
            } else if (state.studentId === student.id) {
                button.classList.add('on');
                button.appendChild(make('span', 'radio'));
            }
            if (!student.submitted) {
                button.addEventListener('click', function () {
                    state.studentId = student.id;
                    state.studentName = student.name;
                    state.anonymous = false;
                    state.examDate = quiz.today || '';
                    renderName();
                });
            }
            roster.appendChild(button);
        });
        main.appendChild(roster);

        var anon = make('button', 'q-anon', '목록에 없어요 · 이름 적고 응시');
        anon.type = 'button';
        anon.addEventListener('click', function () {
            state.anonymous = true;
            state.studentId = null;
            state.studentName = '';
            state.examDate = quiz.today || '';
            renderName();
        });
        main.appendChild(anon);
        root.appendChild(main);

        var foot = make('div', 'quiz-foot');
        startButton = make('button', 'quiz-btn', '시작하기');
        startButton.type = 'button';
        startButton.disabled = !canStart();
        startButton.addEventListener('click', startQuiz);
        foot.appendChild(startButton);
        root.appendChild(foot);
    }

    /* ------------------------------------------------ 풀기 전 설문 */

    /* 설문은 문제를 풀기 전에 한다. 설문을 낸 뒤에 풀이 시간을 걸어 설문이 시간을 먹지 않는다. */
    function surveyQuestions() {
        return (state.quiz && state.quiz.survey && state.quiz.survey.questions) || [];
    }

    function currentSurveyQuestion() {
        return surveyQuestions()[state.surveyIndex] || null;
    }

    function surveyAnswerOf(question) {
        return state.surveyAnswers[String(question.id)];
    }

    function setSurveyAnswer(question, value) {
        state.surveyAnswers[String(question.id)] = value;
    }

    function isSurveyAnswered(question) {
        if (!question) return false;
        var value = surveyAnswerOf(question);
        switch (question.type) {
            case 'choice': return typeof value === 'number' && value >= 0;
            case 'multi': return Array.isArray(value) && value.length > 0;
            case 'scale': return typeof value === 'number' && value > 0;
            case 'text': return String(value === undefined || value === null ? '' : value).trim().length > 0;
            default: return false;
        }
    }

    /* 답하지 않아도 넘어갈 수 있는 문항은 다음 버튼을 막지 않는다. */
    function canAdvanceSurvey(question) {
        if (!question) return false;
        if (!question.is_required) return true;
        return isSurveyAnswered(question);
    }

    function syncSurveyNext() {
        if (surveyNextButton) surveyNextButton.disabled = !canAdvanceSurvey(currentSurveyQuestion());
    }

    function startSurvey() {
        state.step = 'survey';
        state.surveyIndex = 0;
        state.surveyAnswers = {};
        state.surveyStartedAt = Date.now();
        render();
    }

    function surveyHintOf(question) {
        var hint;
        if (question.type === 'choice') hint = '하나만 고를 수 있어요';
        else if (question.type === 'multi') hint = '여러 개를 고를 수 있어요';
        else if (question.type === 'scale') hint = '마음에 가까운 숫자를 눌러 주세요';
        else hint = '짧게 적어 주세요 (300자까지)';
        if (!question.is_required) hint += ' · 답하지 않아도 넘어갈 수 있어요';
        return hint;
    }

    function scaleButton(question, number) {
        var picked = surveyAnswerOf(question) === number;
        var button = make('button', 'q-scale-item' + (picked ? ' on' : ''), String(number));
        button.type = 'button';
        button.setAttribute('aria-pressed', picked ? 'true' : 'false');
        button.addEventListener('click', function () {
            setSurveyAnswer(question, number);
            renderSurvey();
        });
        return button;
    }

    function renderSurveyInput(question) {
        if (question.type === 'scale') {
            var scale = question.scale || { min: 1, max: 5, min_label: '', max_label: '' };
            var wrap = make('div', 'q-scale-wrap');
            var row = make('div', 'q-scale');
            for (var number = scale.min; number <= scale.max; number += 1) {
                row.appendChild(scaleButton(question, number));
            }
            wrap.appendChild(row);
            var labels = make('div', 'q-scale-labels');
            labels.appendChild(make('span', null, scale.min_label || ''));
            labels.appendChild(make('span', null, scale.max_label || ''));
            wrap.appendChild(labels);
            return wrap;
        }
        if (question.type === 'text') {
            var field = make('div', 'q-text-wrap');
            var input = document.createElement('input');
            input.type = 'text';
            input.className = 'q-input';
            input.maxLength = 300;
            input.autocomplete = 'off';
            input.placeholder = '여기에 적어 주세요';
            input.value = surveyAnswerOf(question) || '';
            input.addEventListener('input', function () {
                setSurveyAnswer(question, input.value);
                syncSurveyNext();
            });
            field.appendChild(input);
            return field;
        }
        var options = make('div', 'q-options');
        var multiple = question.type === 'multi';
        (question.options || []).forEach(function (option, index) {
            var picked = multiple
                ? (surveyAnswerOf(question) || []).indexOf(index) !== -1
                : surveyAnswerOf(question) === index;
            var button = make('button', 'q-option' + (picked ? ' on' : ''));
            button.type = 'button';
            button.textContent = option;
            button.appendChild(make('span', 'mark'));
            button.addEventListener('click', function () {
                if (!multiple) {
                    setSurveyAnswer(question, index);
                } else {
                    var pickedList = (surveyAnswerOf(question) || []).slice();
                    var at = pickedList.indexOf(index);
                    if (at === -1) pickedList.push(index);
                    else pickedList.splice(at, 1);
                    setSurveyAnswer(question, pickedList);
                }
                renderSurvey();
            });
            options.appendChild(button);
        });
        return options;
    }

    function renderSurvey() {
        clear();
        surveyNextButton = null;
        var survey = state.quiz.survey || {};
        var list = surveyQuestions();
        var question = currentSurveyQuestion();
        if (!question) {
            beginQuiz();
            return;
        }
        var total = list.length;

        var top = make('div', 'quiz-top');
        var exit = make('button', 'quiz-exit', '×');
        exit.type = 'button';
        exit.setAttribute('aria-label', '그만 하기');
        exit.addEventListener('click', confirmExit);
        top.appendChild(exit);
        var track = make('div', 'quiz-track survey');
        var fill = make('i');
        fill.style.width = Math.round(((state.surveyIndex + 1) / total) * 100) + '%';
        track.appendChild(fill);
        top.appendChild(track);
        top.appendChild(make('span', 'quiz-count', '설문 ' + (state.surveyIndex + 1) + '/' + total));
        root.appendChild(top);

        var main = make('div', 'quiz-main');
        main.appendChild(make('div', 'quiz-kicker survey',
            (state.preview ? '테스트 모드 · ' : '') + '풀기 전 설문 · ' + (question.type_label || '')));
        main.appendChild(make('div', 'quiz-question', question.prompt));
        main.appendChild(make('p', 'quiz-hint', surveyHintOf(question)));
        main.appendChild(renderSurveyInput(question));
        root.appendChild(main);

        var foot = make('div', 'quiz-foot');
        var prev = make('button', 'quiz-btn prev', '이전');
        prev.type = 'button';
        prev.disabled = state.surveyIndex === 0;
        prev.addEventListener('click', function () {
            if (state.surveyIndex === 0) return;
            state.surveyIndex -= 1;
            renderSurvey();
        });
        foot.appendChild(prev);

        var isLast = state.surveyIndex === total - 1;
        var next = make('button', 'quiz-btn', isLast ? '설문 내고 문제 풀기' : '다음');
        next.type = 'button';
        next.disabled = !canAdvanceSurvey(question);
        next.addEventListener('click', function () {
            if (!canAdvanceSurvey(question)) return;
            if (isLast) {
                submitSurvey();
                return;
            }
            state.surveyIndex += 1;
            renderSurvey();
        });
        foot.appendChild(next);
        surveyNextButton = next;
        root.appendChild(foot);
        scrollTop();
    }

    /* 설문은 낸 순간 저장한다. 문제를 안 풀고 나가도 설문 답은 남는다. */
    function submitSurvey() {
        if (state.surveySaving) return;
        if (state.preview) {
            showReady();
            return;
        }
        state.surveySaving = true;
        var payload = identityPayload();
        payload.duration_sec = Math.round((Date.now() - (state.surveyStartedAt || Date.now())) / 1000);
        payload.answers = state.surveyAnswers;
        fetch('/api/quiz/' + encodeURIComponent(token) + '/survey', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
            .then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                    // 이미 낸 사람은 그대로 문제로 넘어간다.
                    if (res.status === 409) return body;
                    if (!res.ok) throw new Error(body.detail || '설문을 내지 못했습니다.');
                    return body;
                });
            })
            .then(function () {
                state.surveySaving = false;
                showReady();
            })
            .catch(function (error) {
                state.surveySaving = false;
                dialog('설문을 내지 못했어요', error.message + ' 선생님께 알려 주세요.',
                    '확인', '닫기', function () {});
            });
    }

    /* 설문을 낸 뒤 문제로 넘어가기 전에 한 번 더 짚어 주는 화면.
       여기서 시작하기를 눌러야 풀이 시간이 걸린다. */
    function showReady() {
        state.step = 'ready';
        render();
    }

    /* 안내 화면 문구를 구 단위로 끊어 한 줄씩 쌓는다. */
    function readyLines(className, lines) {
        var box = make('div', className);
        (lines || []).forEach(function (line) {
            box.appendChild(make('div', null, line));
        });
        return box;
    }

    function renderReady() {
        clear();
        var main = make('div', 'quiz-main quiz-enter q-ready');
        // 문장을 구 단위로 끊어 큰 글씨로 한 줄씩 보여 준다.
        main.appendChild(readyLines('q-ready-lead', ['수업관련 설문조사가', '끝났습니다.']));
        main.appendChild(readyLines('q-ready-lead', ['이제 문해력 레벨테스트를', '진행합니다.']));
        main.appendChild(readyLines('q-ready-note',
            ['꼭 수업에 참여하는 학생이', '테스트를 직접 할 수', '있도록 해주세요.']));
        root.appendChild(main);

        var foot = make('div', 'quiz-foot q-ready-foot');
        foot.appendChild(readyLines('q-ready-hint', ['준비가 되면', '시작하기 버튼을 눌러주세요']));
        var go = make('button', 'quiz-btn', '시작하기');
        go.type = 'button';
        go.addEventListener('click', beginQuiz);
        foot.appendChild(go);
        root.appendChild(foot);
    }

    /* ------------------------------------------------ 입장 · 시작 */

    function identityPayload() {
        var anonymous = isAnonymousEntry();
        return {
            student_id: anonymous ? null : state.studentId,
            anonymous: anonymous,
            student_name: anonymous ? String(state.studentName || '').trim() : state.studentName,
            exam_date: anonymous ? (state.examDate || '') : ''
        };
    }

    /* 설문이 있으면 설문을 먼저 하고, 이미 낸 사람은 문제로 바로 간다. */
    function startQuiz() {
        if (!canStart()) return;
        var survey = state.quiz && state.quiz.survey;
        if (state.preview || !survey || !(survey.questions || []).length) {
            beginQuiz();
            return;
        }
        if (startButton) startButton.disabled = true;
        fetch('/api/quiz/' + encodeURIComponent(token) + '/enter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(identityPayload())
        })
            .then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                    if (!res.ok) throw new Error(body.detail || '문제지를 시작하지 못했습니다.');
                    return body;
                });
            })
            .then(function (body) {
                saveEntry();
                if (body.survey_required && !body.survey_answered) {
                    startSurvey();
                    return;
                }
                if (body.survey_required) {
                    // 설문을 이미 낸 사람은 문제로 바로 가지 않고 준비 화면을 한 번 더 본다.
                    showReady();
                    return;
                }
                beginQuiz();
            })
            .catch(function (error) {
                if (startButton) startButton.disabled = false;
                dialog('시작하지 못했어요', error.message + ' 선생님께 알려 주세요.',
                    '확인', '닫기', function () {});
            });
    }

    function beginQuiz() {
        if (!canStart()) return;
        var payload = identityPayload();
        if (startButton) startButton.disabled = true;
        fetch('/api/quiz/' + encodeURIComponent(token) + '/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
            .then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                    if (!res.ok) throw new Error(body.detail || '문제지를 시작하지 못했습니다.');
                    return body;
                });
            })
            .then(function (body) {
                if (body.expired) {
                    if (startButton) startButton.disabled = false;
                    dialog('풀이 시간이 끝났어요',
                        '이미 풀이 시간이 지나 다시 시작할 수 없어요. 선생님께 알려 주세요.',
                        '확인', '닫기', function () {});
                    return;
                }
                state.studentName = String(state.studentName || '').trim();
                state.timedOut = false;
                state.step = 'question';
                state.index = 0;
                state.answers = {};
                state.startedAt = Date.now();
                state.deadline = body.remaining_sec ? Date.now() + body.remaining_sec * 1000 : 0;
                startTimer();
                render();
            })
            .catch(function (error) {
                if (startButton) startButton.disabled = false;
                dialog('시작하지 못했어요', error.message + ' 선생님께 알려 주세요.',
                    '확인', '닫기', function () {});
            });
    }

    /* 모든 문항에 하나의 제한 시간. 남은 시간이 0이 되면 지금까지 푼 답만 내고 끝난다. */
    function startTimer() {
        stopTimer();
        if (!state.deadline) return;
        state.timerId = setInterval(function () {
            if (!state.deadline) return;
            var left = Math.max(0, Math.round((state.deadline - Date.now()) / 1000));
            paintTimer(left);
            if (left <= 0) {
                stopTimer();
                if (state.step === 'question' && !state.submitting) {
                    state.timedOut = true;
                    submit();
                }
            }
        }, 500);
        paintTimer(Math.max(0, Math.round((state.deadline - Date.now()) / 1000)));
    }

    function stopTimer() {
        if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
    }

    function paintTimer(seconds) {
        var node = document.getElementById('quiz-timer');
        if (!node) return;
        var minutes = Math.floor(seconds / 60);
        var rest = seconds % 60;
        // 긴 제한 시간은 1:30:00처럼 시간까지 보여 준다.
        if (minutes >= 60) {
            var hour = Math.floor(minutes / 60);
            node.textContent = hour + ':' + (minutes % 60 < 10 ? '0' + (minutes % 60) : minutes % 60)
                + ':' + (rest < 10 ? '0' + rest : rest);
        } else {
            node.textContent = (minutes < 10 ? '0' + minutes : minutes) + ':' + (rest < 10 ? '0' + rest : rest);
        }
        node.classList.toggle('low', seconds <= 60);
    }

    /* ------------------------------------------------ 문항 */

    function renderQuestion() {
        clear();
        var quiz = state.quiz;
        var question = currentQuestion();
        var total = questions().length;

        var top = make('div', 'quiz-top');
        var exit = make('button', 'quiz-exit', '×');
        exit.type = 'button';
        exit.setAttribute('aria-label', '그만 풀기');
        exit.addEventListener('click', confirmExit);
        top.appendChild(exit);
        var track = make('div', 'quiz-track');
        var fill = make('i');
        fill.style.width = Math.round(((state.index + 1) / total) * 100) + '%';
        track.appendChild(fill);
        top.appendChild(track);
        if (state.deadline) {
            var timer = make('span', 'quiz-timer', '00:00');
            timer.id = 'quiz-timer';
            timer.setAttribute('aria-label', '남은 풀이 시간');
            top.appendChild(timer);
        }
        top.appendChild(make('span', 'quiz-count', (state.index + 1) + '/' + total));
        root.appendChild(top);
        if (state.deadline) paintTimer(Math.max(0, Math.round((state.deadline - Date.now()) / 1000)));

        var main = make('div', 'quiz-main');
        main.appendChild(make('div', 'quiz-kicker',
            (state.preview ? '테스트 모드 · ' : '') + question.type_label));
        // 빈칸 문항은 아래 문장 카드가 문제 자체이므로 위에 같은 문장을 또 두지 않는다.
        if (question.type !== 'blank') {
            main.appendChild(make('div', 'quiz-question', question.prompt));
        }
        main.appendChild(make('p', 'quiz-hint', hintOf(question)));

        if (question.type === 'choice') main.appendChild(renderChoice(question));
        else if (question.type === 'match') main.appendChild(renderMatch(question));
        else if (question.type === 'blank') main.appendChild(renderBlank(question));
        else if (question.type === 'order') main.appendChild(renderOrder(question));
        root.appendChild(main);

        var foot = make('div', 'quiz-foot');
        var prev = make('button', 'quiz-btn prev', '이전');
        prev.type = 'button';
        prev.disabled = state.index === 0;
        prev.addEventListener('click', function () {
            if (state.index === 0) return;
            state.index -= 1;
            state.pickWord = null;
            state.pickMatchLeft = null;
            render();
        });
        foot.appendChild(prev);

        var isLast = state.index === total - 1;
        var next = make('button', 'quiz-btn', isLast ? '제출하기' : '다음');
        next.type = 'button';
        next.disabled = !isAnswered(question);
        next.addEventListener('click', function () {
            if (!isAnswered(question)) return;
            if (isLast) {
                confirmSubmit();
            } else {
                state.index += 1;
                state.pickWord = null;
                state.pickMatchLeft = null;
                render();
                scrollTop();
            }
        });
        foot.appendChild(next);
        root.appendChild(foot);
        scrollTop();
    }

    function hintOf(question) {
        switch (question.type) {
            case 'choice': return '하나만 고를 수 있어요';
            case 'match': return '왼쪽에서 하나, 오른쪽에서 하나씩 눌러요';
            case 'blank': return '낱말을 누른 다음 빈칸을 누르면 들어가요';
            case 'order': return '항목을 눌러 순서대로 놓아 보세요';
            default: return '';
        }
    }

    function renderChoice(question) {
        var wrap = make('div', 'q-options');
        (question.options || []).forEach(function (option, index) {
            var button = make('button', 'q-option');
            button.type = 'button';
            button.textContent = option;
            if (answerOf(question) === index) button.classList.add('on');
            button.appendChild(make('span', 'mark'));
            button.addEventListener('click', function () {
                setAnswer(question, index);
                renderQuestion();
            });
            wrap.appendChild(button);
        });
        return wrap;
    }

    function renderMatch(question) {
        var left = question.options || [];
        var right = question.choices || [];
        var value = answerOf(question) || {};
        var wrap = make('div', 'q-match');
        var leftCol = make('div', 'q-match-col');
        var rightCol = make('div', 'q-match-col');

        left.forEach(function (item, index) {
            var done = value[index] !== undefined;
            var button = make('button', 'q-match-item' + (done ? ' done' : (state.pickMatchLeft === index ? ' on' : '')));
            button.type = 'button';
            button.appendChild(make('span', 'no', done ? String(rightIndexOf(right, value[index]) + 1) : String(index + 1)));
            button.appendChild(make('span', null, item));
            button.addEventListener('click', function () {
                if (value[index] !== undefined) {
                    delete value[index];
                    setAnswer(question, value);
                    state.pickMatchLeft = null;
                    renderQuestion();
                    return;
                }
                state.pickMatchLeft = index;
                renderQuestion();
            });
            leftCol.appendChild(button);
        });

        right.forEach(function (item) {
            var usedBy = Object.keys(value).find(function (key) { return value[key] === item; });
            var button = make('button', 'q-match-item' + (usedBy !== undefined ? ' done' : ''));
            button.type = 'button';
            if (usedBy !== undefined) button.appendChild(make('span', 'no', String(rightIndexOf(right, item) + 1)));
            button.appendChild(make('span', null, item));
            button.addEventListener('click', function () {
                if (usedBy !== undefined) {
                    delete value[usedBy];
                    setAnswer(question, value);
                    state.pickMatchLeft = null;
                    renderQuestion();
                    return;
                }
                if (state.pickMatchLeft === null) return;
                value[state.pickMatchLeft] = item;
                setAnswer(question, value);
                state.pickMatchLeft = null;
                renderQuestion();
            });
            rightCol.appendChild(button);
        });

        wrap.appendChild(leftCol);
        wrap.appendChild(rightCol);
        return wrap;
    }

    function rightIndexOf(list, value) {
        return list.indexOf(value);
    }

    function renderBlank(question) {
        var wrap = make('div');
        var parts = blankParts(question.prompt);
        var total = Math.max(0, parts.length - 1);
        var value = Array.isArray(answerOf(question)) ? answerOf(question).slice() : [];
        while (value.length < total) value.push('');

        var words = make('div', 'q-words');
        (question.options || []).forEach(function (word) {
            var used = value.indexOf(word) !== -1;
            var button = make('button', 'q-word' + (used ? ' used' : '') + (state.pickWord === word ? ' on' : ''));
            button.type = 'button';
            button.textContent = word;
            button.addEventListener('click', function () {
                if (used) return;
                state.pickWord = state.pickWord === word ? null : word;
                renderQuestion();
            });
            words.appendChild(button);
        });
        wrap.appendChild(words);

        var sentence = make('div', 'q-sentence');
        parts.forEach(function (part, index) {
            sentence.appendChild(make('span', null, part));
            if (index < total) {
                var filled = value[index] || '';
                var slot = make('button', 'q-blank' + (filled ? ' on' : ' empty'), filled || '빈칸');
                slot.type = 'button';
                slot.addEventListener('click', function () {
                    if (filled) {
                        value[index] = '';
                    } else if (state.pickWord) {
                        value[index] = state.pickWord;
                        state.pickWord = null;
                    }
                    setAnswer(question, value.slice());
                    renderQuestion();
                });
                sentence.appendChild(slot);
            }
        });
        wrap.appendChild(sentence);

        var left = value.filter(function (item) { return item; }).length;
        wrap.appendChild(make('div', 'q-progress-note', '빈칸 ' + (total - left) + '개가 남았어요'));
        return wrap;
    }

    function trimBlanks(value) {
        var output = value.slice();
        while (output.length && !output[output.length - 1]) output.pop();
        return output;
    }

    function renderOrder(question) {
        var items = question.choices || [];
        var value = Array.isArray(answerOf(question)) ? answerOf(question).slice() : [];
        var wrap = make('div');

        var slots = make('div', 'q-order-slots');
        if (!value.length) slots.appendChild(make('div', 'q-order-empty', '아래 항목을 눌러 순서대로 놓아 보세요'));
        value.forEach(function (item, index) {
            var button = make('button', 'q-order-item');
            button.type = 'button';
            button.appendChild(make('span', 'no', String(index + 1)));
            button.appendChild(make('span', null, item));
            button.addEventListener('click', function () {
                value.splice(index, 1);
                setAnswer(question, value.slice());
                renderQuestion();
            });
            slots.appendChild(button);
        });
        wrap.appendChild(slots);

        var pool = make('div', 'q-order-pool');
        items.forEach(function (item) {
            if (value.indexOf(item) !== -1) return;
            var button = make('button', 'q-order-item');
            button.type = 'button';
            button.appendChild(make('span', null, item));
            button.addEventListener('click', function () {
                value.push(item);
                setAnswer(question, value.slice());
                renderQuestion();
            });
            pool.appendChild(button);
        });
        wrap.appendChild(pool);
        return wrap;
    }

    /* ------------------------------------------------ 제출·완료 */

    function dialog(title, message, confirmLabel, cancelLabel, onConfirm) {
        var overlay = make('div', 'q-overlay');
        var box = make('div', 'q-dialog');
        box.appendChild(make('h2', null, title));
        box.appendChild(make('p', null, message));
        var confirm = make('button', 'primary', confirmLabel);
        confirm.type = 'button';
        confirm.addEventListener('click', function () {
            document.body.removeChild(overlay);
            onConfirm();
        });
        var cancel = make('button', 'ghost', cancelLabel);
        cancel.type = 'button';
        cancel.addEventListener('click', function () { document.body.removeChild(overlay); });
        box.appendChild(confirm);
        box.appendChild(cancel);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        cancel.focus();
    }

    function confirmSubmit() {
        dialog('제출할까요?', '제출하면 답을 고칠 수 없어요.', '제출하기', '계속 풀기', submit);
    }

    function submit() {
        if (state.submitting) return;
        state.submitting = true;
        var anonymous = !state.preview && isAnonymousEntry();
        var payload = {
            student_id: anonymous ? null : state.studentId,
            anonymous: anonymous,
            student_name: anonymous ? String(state.studentName || '').trim() : state.studentName,
            exam_date: anonymous ? (state.examDate || '') : '',
            duration_sec: Math.round((Date.now() - state.startedAt) / 1000),
            timed_out: !!state.timedOut,
            answers: state.answers
        };
        fetch('/api/quiz/' + encodeURIComponent(token) + '/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
            .then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (body) {
                    if (!res.ok) throw new Error(body.detail || '제출하지 못했습니다.');
                    return body;
                });
            })
            .then(function (body) {
                stopTimer();
                state.result = body;
                state.step = 'done';
                clearEntry();
                render();
            })
            .catch(function (error) {
                state.submitting = false;
                dialog('제출하지 못했어요', error.message + ' 선생님께 알려 주세요.', '확인', '닫기', function () {});
            });
    }

    function formatGiven(item) {
        var given = item && item.given;
        if (given === undefined || given === null || given === '') return '응답 없음';
        if (item.type === 'choice' && item.options && item.options.length) {
            var index = typeof given === 'number' ? given : Number(given);
            if (item.options[index] !== undefined) return item.options[index];
        }
        if (Array.isArray(given)) return given.join(' · ');
        if (typeof given === 'object') {
            return Object.keys(given)
                .sort(function (a, b) { return Number(a) - Number(b); })
                .map(function (key) { return given[key]; }).join(' · ');
        }
        return String(given);
    }

    function formatExpected(item) {
        var expected = (item && item.expected) || [];
        if (!expected.length) return '정답 없음';
        if (item.type === 'choice' && item.options && item.options.length) {
            var index = Number(expected[0]);
            if (item.options[index] !== undefined) return item.options[index];
        }
        return expected.join(' · ');
    }

    function renderDone() {
        clear();
        var preview = state.preview;
        var result = state.result || {};
        var wrap = make('div', 'q-done');
        var mark = make('div', 'mark');
        mark.appendChild(make('i'));
        wrap.appendChild(mark);
        wrap.appendChild(make('h1', null, preview ? '테스트 완료!'
            : (state.timedOut ? '시간이 끝났어요' : '다 풀었어요!')));
        wrap.appendChild(make('p', null, preview
            ? '채점 결과를 바로 보여 드려요. 이 응답은 저장되지 않습니다.'
            : (state.timedOut
                ? '시간이 끝나 지금까지 푼 답만 냈어요. 나머지 문제는 응답 없음으로 기록됩니다.'
                : '선생님이 확인하고 알려 드릴게요.')));

        if (preview) {
            var scoreBox = make('div', 'q-preview-score');
            scoreBox.appendChild(make('b', null, (result.score || 0) + ' / ' + (result.max_score || 0) + '점'));
            scoreBox.appendChild(make('span', null, '자동 채점 결과'));
            wrap.appendChild(scoreBox);

            var list = make('div', 'q-preview-items');
            (result.items || []).forEach(function (item, index) {
                var row = make('div', 'q-preview-item ' + (item.correct ? 'ok' : 'no'));
                var head = make('div', 'q-preview-head');
                head.appendChild(make('b', null, (index + 1) + '. ' + item.prompt));
                head.appendChild(make('span', 'q-preview-mark', item.correct ? '정답' : '오답'));
                row.appendChild(head);
                row.appendChild(make('div', 'q-preview-line', '내 답: ' + formatGiven(item)));
                row.appendChild(make('div', 'q-preview-line expected', '정답: ' + formatExpected(item)));
                list.appendChild(row);
            });
            wrap.appendChild(list);
        }

        var summary = make('div', 'q-summary');
        summary.appendChild(row('문제지', state.quiz.title || ''));
        if (preview) {
            summary.appendChild(row('모드', '테스트 (기록 안 됨)'));
        } else {
            summary.appendChild(row('푼 사람', state.studentName || '이름 없음'));
            if (isAnonymousEntry()) {
                summary.appendChild(row('시험 일자', result.exam_date || state.examDate || ''));
            }
        }
        summary.appendChild(make('div', 'div'));
        var submittedAt = result.submitted_at ? new Date(result.submitted_at) : new Date();
        summary.appendChild(row('제출 시각', formatTime(submittedAt)));
        summary.appendChild(row('푼 시간', formatDuration(Math.round((Date.now() - state.startedAt) / 1000))));
        wrap.appendChild(summary);
        wrap.appendChild(make('p', 'note', preview
            ? '학생에게 낼 때는 문제지 화면의 배포로 수업을 골라 주세요.'
            : '정답은 수업 시간에 함께 확인해요. 창을 닫아도 제출한 답은 지워지지 않아요.'));
        root.appendChild(wrap);

        var foot = make('div', 'quiz-foot');
        if (preview) {
            var again = make('button', 'quiz-btn', '다시 풀기');
            again.type = 'button';
            again.addEventListener('click', function () {
                state.step = 'question';
                state.index = 0;
                state.answers = {};
                state.result = null;
                state.startedAt = Date.now();
                state.pickWord = null;
                state.pickMatchLeft = null;
                render();
            });
            foot.appendChild(again);
        }
        var close = make('button', 'quiz-btn prev', '닫기');
        close.type = 'button';
        close.addEventListener('click', function () { window.close(); });
        foot.appendChild(close);
        root.appendChild(foot);
    }

    function row(label, value) {
        var div = make('div', 'row');
        div.appendChild(make('span', null, label));
        div.appendChild(make('b', null, value));
        return div;
    }

    function formatTime(date) {
        var month = date.getMonth() + 1;
        var day = date.getDate();
        var hour = date.getHours();
        var minute = date.getMinutes();
        var ampm = hour < 12 ? '오전' : '오후';
        var displayHour = hour % 12 || 12;
        return month + '월 ' + day + '일 ' + ampm + ' ' + displayHour + ':' + (minute < 10 ? '0' + minute : minute);
    }

    function formatDuration(seconds) {
        var minutes = Math.floor(seconds / 60);
        var rest = seconds % 60;
        if (!minutes) return rest + '초';
        return minutes + '분 ' + rest + '초';
    }

    function confirmExit() {
        dialog('그만 풀까요?', '지금 나가면 푼 답이 모두 사라져요. 같은 링크로 다시 들어와도 1번 문제부터 새로 풀어야 합니다.',
            '계속 풀기', '나가기', function () { resetToStart(); });
    }

    function resetToStart() {
        stopTimer();
        clearEntry();
        state.step = 'name';
        state.index = 0;
        state.answers = {};
        state.surveyIndex = 0;
        state.surveyAnswers = {};
        state.surveyStartedAt = 0;
        state.studentId = null;
        state.studentName = '';
        state.anonymous = false;
        state.examDate = '';
        state.startedAt = 0;
        state.deadline = 0;
        state.timedOut = false;
        state.pickWord = null;
        state.pickMatchLeft = null;
        render();
    }

    window.addEventListener('beforeunload', function (event) {
        if ((state.step === 'question' || state.step === 'survey') && !state.submitting) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    load();
})();
