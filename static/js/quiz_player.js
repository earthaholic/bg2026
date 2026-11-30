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
        startedAt: 0,
        pickWord: null,
        pickMatchLeft: null,
        submitting: false,
        result: null
    };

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
            case 'short':
                return typeof value === 'string' && value.trim().length > 0;
            case 'essay':
                return true;
            default:
                return false;
        }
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
                if (!data.questions || !data.questions.length) {
                    showError('아직 문항이 없는 문제지입니다.');
                    return;
                }
                render();
            })
            .catch(function (error) { showError(error.message); });
    }

    function render() {
        if (state.step === 'name') return renderName();
        if (state.step === 'question') return renderQuestion();
        if (state.step === 'done') return renderDone();
        return showError('알 수 없는 상태입니다.');
    }

    /* ------------------------------------------------ 입장 · 이름 선택 */

    function renderName() {
        clear();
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
            } else if (!state.anonymous && state.studentId === student.id) {
                button.classList.add('on');
                button.appendChild(make('span', 'radio'));
            }
            if (!student.submitted) {
                button.addEventListener('click', function () {
                    state.studentId = student.id;
                    state.studentName = student.name;
                    state.anonymous = false;
                    renderName();
                });
            }
            roster.appendChild(button);
        });
        main.appendChild(roster);

        var anon = make('button', 'q-anon', '이름이 없어요 · 익명으로 풀기');
        anon.type = 'button';
        anon.addEventListener('click', function () {
            state.anonymous = true;
            state.studentId = null;
            state.studentName = '익명';
            renderName();
        });
        main.appendChild(anon);
        root.appendChild(main);

        var foot = make('div', 'quiz-foot');
        var start = make('button', 'quiz-btn', '시작하기');
        start.type = 'button';
        if (!state.studentId && !state.anonymous) start.disabled = true;
        start.addEventListener('click', startQuiz);
        foot.appendChild(start);
        root.appendChild(foot);
    }

    function startQuiz() {
        state.step = 'question';
        state.index = 0;
        state.answers = {};
        state.startedAt = Date.now();
        render();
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
        top.appendChild(make('span', 'quiz-count', (state.index + 1) + '/' + total));
        root.appendChild(top);

        var main = make('div', 'quiz-main');
        var sectionName = (quiz.sections || [])[question.section_index] || '';
        main.appendChild(make('div', 'quiz-kicker', sectionName + ' · ' + question.type_label));
        var promptText = question.type === 'blank'
            ? String(question.prompt || '').replace(/___/g, ' 빈칸 ')
            : question.prompt;
        main.appendChild(make('div', 'quiz-question', promptText));
        main.appendChild(make('p', 'quiz-hint', hintOf(question)));

        if (question.type === 'choice') main.appendChild(renderChoice(question));
        else if (question.type === 'match') main.appendChild(renderMatch(question));
        else if (question.type === 'blank') main.appendChild(renderBlank(question));
        else if (question.type === 'order') main.appendChild(renderOrder(question));
        else if (question.type === 'short') main.appendChild(renderShort(question));
        else if (question.type === 'essay') main.appendChild(renderEssay(question));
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
                window.scrollTo(0, 0);
            }
        });
        foot.appendChild(next);
        root.appendChild(foot);
        window.scrollTo(0, 0);
    }

    function hintOf(question) {
        switch (question.type) {
            case 'choice': return '하나만 고를 수 있어요';
            case 'match': return '왼쪽에서 하나, 오른쪽에서 하나씩 눌러요';
            case 'blank': return '낱말을 누른 다음 빈칸을 누르면 들어가요';
            case 'order': return '항목을 눌러 순서대로 놓아 보세요';
            case 'short': return '낱말만 적어 주세요';
            case 'essay': return '문장이 짧아도 괜찮아요';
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

    function renderShort(question) {
        var wrap = make('div');
        var input = make('input', 'q-input');
        input.type = 'text';
        input.placeholder = '낱말을 적어 주세요';
        input.value = answerOf(question) || '';
        input.autocomplete = 'off';
        input.addEventListener('input', function () {
            setAnswer(question, input.value);
            var button = root.querySelector('.quiz-foot .quiz-btn:not(.prev)');
            if (button) button.disabled = !isAnswered(question);
        });
        wrap.appendChild(input);
        wrap.appendChild(make('div', 'q-meta', '띄어쓰기는 채점에 영향이 없어요'));
        return wrap;
    }

    function renderEssay(question) {
        var wrap = make('div');
        var textarea = make('textarea', 'q-textarea');
        textarea.placeholder = '생각한 대로 써 보세요';
        textarea.value = answerOf(question) || '';
        textarea.addEventListener('input', function () {
            setAnswer(question, textarea.value);
            counter.textContent = textarea.value.length + '자';
        });
        wrap.appendChild(textarea);
        var counter = make('span', null, (textarea.value.length) + '자');
        var meta = make('div', 'q-meta');
        meta.appendChild(make('span', null, '정답은 수업 시간에 함께 확인해요'));
        meta.appendChild(counter);
        wrap.appendChild(meta);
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
        var payload = {
            student_id: state.anonymous ? null : state.studentId,
            anonymous: state.anonymous,
            student_name: state.anonymous ? '익명' : state.studentName,
            duration_sec: Math.round((Date.now() - state.startedAt) / 1000),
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
                state.result = body;
                state.step = 'done';
                render();
            })
            .catch(function (error) {
                state.submitting = false;
                dialog('제출하지 못했어요', error.message + ' 선생님께 알려 주세요.', '확인', '닫기', function () {});
            });
    }

    function renderDone() {
        clear();
        var wrap = make('div', 'q-done');
        var mark = make('div', 'mark');
        mark.appendChild(make('i'));
        wrap.appendChild(mark);
        wrap.appendChild(make('h1', null, '다 풀었어요!'));
        wrap.appendChild(make('p', null, '선생님이 확인하고 알려 드릴게요.'));

        var summary = make('div', 'q-summary');
        summary.appendChild(row('문제지', state.quiz.title || ''));
        summary.appendChild(row('푼 사람', state.studentName || '익명'));
        summary.appendChild(make('div', 'div'));
        var submittedAt = state.result && state.result.submitted_at ? new Date(state.result.submitted_at) : new Date();
        summary.appendChild(row('제출 시각', formatTime(submittedAt)));
        summary.appendChild(row('푼 시간', formatDuration(Math.round((Date.now() - state.startedAt) / 1000))));
        wrap.appendChild(summary);
        wrap.appendChild(make('p', 'note', '정답은 수업 시간에 함께 확인해요. 창을 닫아도 제출한 답은 지워지지 않아요.'));
        root.appendChild(wrap);

        var foot = make('div', 'quiz-foot');
        var close = make('button', 'quiz-btn prev', '닫기');
        close.type = 'button';
        close.style.width = '100%';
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
        state.step = 'name';
        state.index = 0;
        state.answers = {};
        state.studentId = null;
        state.studentName = '';
        state.anonymous = false;
        state.startedAt = 0;
        state.pickWord = null;
        state.pickMatchLeft = null;
        render();
    }

    window.addEventListener('beforeunload', function (event) {
        if (state.step === 'question' && !state.submitting) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    load();
})();
