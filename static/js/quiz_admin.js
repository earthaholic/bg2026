/* 문제지 화면(목록·편집·배포·교실·결과).
   문제지는 미리 만들어 두고 수업 하나에 링크 하나로 배포한다. */
(function () {
    'use strict';

    var state = {
        role: '',
        list: [],
        setId: null,
        set: null,
        questionId: null,
        draft: null,
        classes: [],
        classId: null,
        deployment: null,
        pollTimer: null,
        tickTimer: null,
        results: null
    };

    function el(id) { return document.getElementById(id); }

    function make(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function isStaff() {
        return ['admin', 'subadmin', 'manager'].indexOf(state.role) !== -1;
    }

    function api(path, options) {
        var opts = Object.assign({}, options || {});
        opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
        var token = localStorage.getItem('token');
        if (token) opts.headers.Authorization = 'Bearer ' + token;
        return fetch(path, opts).then(function (res) {
            return res.text().then(function (text) {
                var body = {};
                if (text) {
                    try { body = JSON.parse(text); } catch (error) { body = {}; }
                }
                if (!res.ok) {
                    var message = body.detail || '요청을 처리하지 못했습니다.';
                    if (typeof message !== 'string') message = '요청을 처리하지 못했습니다.';
                    throw new Error(message);
                }
                return body;
            });
        });
    }

    function go(view, patch) {
        if (patch) Object.keys(patch).forEach(function (key) { state[key] = patch[key]; });
        if (globalThis.switchView) globalThis.switchView(view);
        else open(view);
    }

    function stopTimers() {
        if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
        if (state.tickTimer) { clearInterval(state.tickTimer); state.tickTimer = null; }
    }

    function notify(message) {
        if (globalThis.showToast) { globalThis.showToast(message); return; }
        var box = document.createElement('div');
        box.className = 'quiz-toast';
        box.textContent = message;
        document.body.appendChild(box);
        setTimeout(function () { box.remove(); }, 2200);
    }

    /* ------------------------------------------------------------ 목록 */

    function renderList() {
        var body = el('quiz-list-body');
        if (!body) return;
        var query = (el('quiz-search-q') || {}).value || '';
        var level = (el('quiz-search-level') || {}).value || '';
        body.innerHTML = '<tr><td colspan="7" class="quiz-empty">문제지를 불러오는 중입니다…</td></tr>';
        var url = '/api/user/quizzes?q=' + encodeURIComponent(query.trim()) + '&level=' + encodeURIComponent(level);
        api(url).then(function (data) {
            state.list = data.items || [];
            fillLevels(state.list);
            if (!state.list.length) {
                body.innerHTML = '<tr><td colspan="7" class="quiz-empty">아직 문제지가 없습니다.'
                    + (isStaff() ? ' <b>새 문제지</b>로 만들어 주세요.' : '') + '</td></tr>';
            } else {
                body.innerHTML = '';
                state.list.forEach(function (item) { body.appendChild(listRow(item)); });
            }
            var count = el('quiz-total-count');
            if (count) count.textContent = '총 ' + state.list.length + '개';
        }).catch(function (error) {
            body.innerHTML = '<tr><td colspan="7" class="quiz-empty">' + error.message + '</td></tr>';
        });
    }

    function fillLevels(items) {
        var select = el('quiz-search-level');
        if (!select || select.dataset.filled === '1') return;
        var levels = [];
        items.forEach(function (item) {
            if (item.level_label && levels.indexOf(item.level_label) === -1) levels.push(item.level_label);
        });
        levels.sort();
        levels.forEach(function (level) {
            var option = make('option', null, level);
            option.value = level;
            select.appendChild(option);
        });
        select.dataset.filled = '1';
    }

    function listRow(item) {
        var tr = make('tr');
        tr.dataset.id = item.id;
        tr.appendChild(make('td', 'quiz-name-cell', item.title));
        tr.appendChild(make('td', null, item.book_title || '-'));
        tr.appendChild(make('td', null, item.level_label || '-'));
        tr.appendChild(make('td', null, String(item.question_count || 0)));
        tr.appendChild(make('td', null, (item.use_count || 0) + '회'));
        var lastCell = make('td', 'quiz-last-use', item.last_used_at ? item.last_used_at.slice(0, 10) : '-');
        if (item.last_class_name) lastCell.title = item.last_class_name;
        tr.appendChild(lastCell);
        var actions = make('td', 'quiz-row-actions');
        var use = make('button', 'btn btn-sm btn-primary', '사용하기');
        use.type = 'button';
        use.addEventListener('click', function () { go('quiz-deploy', { setId: item.id, classId: null }); });
        actions.appendChild(use);
        if (item.use_count) {
            var resultButton = make('button', 'btn btn-sm btn-outline', '결과');
            resultButton.type = 'button';
            resultButton.addEventListener('click', function () {
                api('/api/user/quizzes/' + item.id).then(function (data) {
                    var last = (data.usages || [])[0];
                    if (!last) { notify('아직 결과가 없습니다.'); return; }
                    state.set = data;
                    state.deployment = { id: last.id, class_name: last.class_name };
                    go('quiz-results');
                }).catch(function (problem) { notify(problem.message); });
            });
            actions.appendChild(resultButton);
        }
        if (isStaff()) {
            var edit = make('button', 'btn btn-sm btn-outline', '편집');
            edit.type = 'button';
            edit.addEventListener('click', function () { go('quiz-editor', { setId: item.id, questionId: null }); });
            actions.appendChild(edit);
        }
        tr.appendChild(actions);
        return tr;
    }

    function createQuiz() {
        api('/api/user/quizzes', {
            method: 'POST',
            body: JSON.stringify({ title: '새 문제지', level_label: '', sections: ['어휘 복습하기', '이야기의 흐름 파악하기', '갈래별 글쓰기'] })
        }).then(function (created) {
            notify('문제지를 만들었습니다. 이름을 고쳐 주세요.');
            go('quiz-editor', { setId: created.id, questionId: null });
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 편집 */

    function loadEditor() {
        if (!state.setId) { go('quiz-list'); return; }
        api('/api/user/quizzes/' + state.setId).then(function (data) {
            state.set = data;
            el('quiz-editor-title').value = data.title || '';
            el('quiz-editor-book').value = data.book_title || '';
            el('quiz-editor-level').value = data.level_label || '';
            el('quiz-tree-count').textContent = '문항 ' + (data.questions || []).length + '개';
            renderTree();
            fillSectionSelect();
            if (state.questionId) {
                selectQuestion(state.questionId);
            } else if ((data.questions || []).length) {
                selectQuestion(data.questions[0].id);
            } else {
                showEmptyForm();
            }
        }).catch(function (error) {
            notify(error.message);
            go('quiz-list');
        });
    }

    function renderTree() {
        var tree = el('quiz-tree');
        tree.innerHTML = '';
        var sections = (state.set && state.set.sections) || [];
        var questions = (state.set && state.set.questions) || [];
        sections.forEach(function (name, index) {
            var head = make('div', 'quiz-tree-section');
            head.appendChild(make('span', null, name || '섹션 ' + (index + 1)));
            head.appendChild(make('em', null, String(questions.filter(function (q) { return q.section_index === index; }).length)));
            tree.appendChild(head);
            questions.filter(function (q) { return q.section_index === index; }).forEach(function (question) {
                tree.appendChild(treeItem(question));
            });
        });
        var orphans = questions.filter(function (q) { return q.section_index >= sections.length; });
        if (orphans.length) {
            var extra = make('div', 'quiz-tree-section');
            extra.appendChild(make('span', null, '기타'));
            tree.appendChild(extra);
            orphans.forEach(function (question) { tree.appendChild(treeItem(question)); });
        }
    }

    function treeItem(question) {
        var button = make('button', 'quiz-tree-item' + (question.id === state.questionId ? ' active' : ''));
        button.type = 'button';
        button.appendChild(make('span', 'quiz-tree-no', String(question.order_no)));
        var text = make('span', 'quiz-tree-text');
        text.appendChild(make('b', null, question.prompt || '(문제 없음)'));
        text.appendChild(make('i', null, question.type_label + ' · ' + (question.type === 'essay' ? '배점 없음' : question.points + '점')));
        button.appendChild(text);
        button.addEventListener('click', function () { selectQuestion(question.id); });
        return button;
    }

    function fillSectionSelect() {
        var select = el('quiz-field-section');
        select.innerHTML = '';
        ((state.set && state.set.sections) || []).forEach(function (name, index) {
            var option = make('option', null, name || '섹션 ' + (index + 1));
            option.value = String(index);
            select.appendChild(option);
        });
    }

    function showEmptyForm() {
        el('quiz-form-empty').classList.remove('hidden');
        el('quiz-form-fields').classList.add('hidden');
    }

    function selectQuestion(id) {
        var question = ((state.set && state.set.questions) || []).filter(function (item) { return item.id === id; })[0];
        if (!question) { showEmptyForm(); return; }
        state.questionId = id;
        el('quiz-form-empty').classList.add('hidden');
        el('quiz-form-fields').classList.remove('hidden');
        el('quiz-field-section').value = String(question.section_index);
        el('quiz-field-type').value = question.type;
        el('quiz-field-points').value = String(question.points);
        el('quiz-field-prompt').value = question.prompt || '';
        el('quiz-field-sample').value = question.sample_answer || '';
        el('quiz-field-explain').value = question.explanation || '';
        renderTypeFields(question);
        renderPreview(question);
        document.querySelectorAll('.quiz-tree-item').forEach(function (node) { node.classList.remove('active'); });
        renderTree();
    }

    function emptyQuestion() {
        return {
            id: null,
            section_index: Number(el('quiz-field-section').value || 0),
            type: 'choice',
            prompt: '',
            options: [],
            answer: [],
            points: 1,
            sample_answer: '',
            explanation: ''
        };
    }

    function startNewQuestion() {
        state.questionId = null;
        state.draft = emptyQuestion();
        el('quiz-form-empty').classList.add('hidden');
        el('quiz-form-fields').classList.remove('hidden');
        el('quiz-field-type').value = 'choice';
        el('quiz-field-points').value = '1';
        el('quiz-field-prompt').value = '';
        el('quiz-field-sample').value = '';
        el('quiz-field-explain').value = '';
        renderTypeFields(state.draft);
        renderPreview(state.draft);
    }

    function renderTypeFields(question) {
        var box = el('quiz-type-fields');
        box.innerHTML = '';
        var type = el('quiz-field-type').value;
        el('quiz-field-points').disabled = type === 'essay';

        function addField(label, node, hint) {
            var wrap = make('div', 'quiz-type-field');
            var labelNode = make('label', 'quiz-label', label);
            wrap.appendChild(labelNode);
            wrap.appendChild(node);
            if (hint) wrap.appendChild(make('p', 'quiz-foot-note', hint));
            box.appendChild(wrap);
            return node;
        }

        if (type === 'choice') {
            var options = addField('보기 (한 줄에 하나)', make('textarea', 'form-control'), '정답은 아래에서 고릅니다.');
            options.rows = 4;
            options.value = (question.options || []).join('\n');
            options.id = 'quiz-choice-options';
            var select = make('select', 'form-control');
            select.id = 'quiz-choice-answer';
            var current = Number((question.answer || [])[0] || 0);
            (question.options || ['1', '2', '3', '4']).forEach(function (item, index) {
                var option = make('option', null, (index + 1) + '. ' + item);
                option.value = String(index);
                if (index === current) option.selected = true;
                select.appendChild(option);
            });
            addField('정답', select);
        } else if (type === 'match') {
            var pairs = addField('짝 (왼쪽 | 오른쪽, 한 줄에 하나)', make('textarea', 'form-control'),
                '왼쪽 항목 순서대로 오른쪽 정답을 적습니다.');
            pairs.rows = 4;
            pairs.id = 'quiz-match-pairs';
            var left = question.options || [];
            var right = question.answer || [];
            pairs.value = left.map(function (item, index) { return item + ' | ' + (right[index] || ''); }).join('\n');
        } else if (type === 'blank') {
            var words = addField('보기 낱말 (한 줄에 하나)', make('textarea', 'form-control'));
            words.rows = 3;
            words.id = 'quiz-blank-words';
            words.value = (question.options || []).join('\n');
            var answer = addField('정답 (빈칸 순서대로, 한 줄에 하나)', make('textarea', 'form-control'));
            answer.rows = 3;
            answer.id = 'quiz-blank-answer';
            answer.value = (question.answer || []).join('\n');
        } else if (type === 'order') {
            var items = addField('항목 (정답 순서대로, 한 줄에 하나)', make('textarea', 'form-control'),
                '학생 화면에는 순서를 섞어서 보여 줍니다.');
            items.rows = 4;
            items.id = 'quiz-order-items';
            items.value = (question.options || []).join('\n');
        } else if (type === 'short') {
            var short = addField('정답 (여러 개면 쉼표로 구분)', make('input', 'form-control'));
            short.type = 'text';
            short.id = 'quiz-short-answer';
            short.value = (question.answer || []).join(', ');
        } else if (type === 'essay') {
            var note = make('p', 'quiz-foot-note', '서술형은 점수를 매기지 않습니다. 학생 답안은 교사 화면에서 읽기만 합니다.');
            box.appendChild(note);
        }
    }

    function collectQuestion() {
        var type = el('quiz-field-type').value;
        var prompt = el('quiz-field-prompt').value.trim();
        var payload = {
            section_index: Number(el('quiz-field-section').value || 0),
            type: type,
            prompt: prompt,
            options: [],
            answer: [],
            points: type === 'essay' ? 0 : Number(el('quiz-field-points').value || 1),
            sample_answer: el('quiz-field-sample').value.trim(),
            explanation: el('quiz-field-explain').value.trim()
        };
        if (type === 'blank') {
            var parts = prompt.split('___');
            if (parts.length < 2) {
                throw new Error("빈칸 문항은 문제에 '___'를 넣어 빈칸 위치를 표시해 주세요.");
            }
            var words = splitLines('quiz-blank-words');
            var answers = splitLines('quiz-blank-answer');
            if (answers.length !== parts.length - 1) {
                throw new Error('빈칸은 ' + (parts.length - 1) + '개인데 정답이 ' + answers.length + '개입니다.');
            }
            payload.options = words;
            payload.answer = answers;
        } else if (type === 'choice') {
            payload.options = splitLines('quiz-choice-options');
            payload.answer = [String(Number((el('quiz-choice-answer') || {}).value || 0))];
        } else if (type === 'match') {
            var lines = splitLines('quiz-match-pairs');
            payload.options = [];
            payload.answer = [];
            lines.forEach(function (line) {
                var pieces = line.split('|');
                payload.options.push((pieces[0] || '').trim());
                payload.answer.push((pieces[1] || '').trim());
            });
        } else if (type === 'order') {
            payload.options = splitLines('quiz-order-items');
        } else if (type === 'short') {
            payload.answer = (el('quiz-short-answer').value || '').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
        }
        return payload;
    }

    function splitLines(id) {
        var node = el(id);
        if (!node) return [];
        return String(node.value || '').split('\n').map(function (line) { return line.trim(); }).filter(Boolean);
    }

    function saveQuestion() {
        var error = el('quiz-form-error');
        error.classList.add('hidden');
        var payload;
        try {
            payload = collectQuestion();
        } catch (problem) {
            error.textContent = problem.message;
            error.classList.remove('hidden');
            return;
        }
        var request = state.questionId
            ? api('/api/user/quizzes/' + state.setId + '/questions/' + state.questionId, { method: 'PUT', body: JSON.stringify(payload) })
            : api('/api/user/quizzes/' + state.setId + '/questions', { method: 'POST', body: JSON.stringify(payload) });
        request.then(function (saved) {
            notify('문항을 저장했습니다.');
            state.questionId = saved.id;
            return reloadSet();
        }).then(function () {
            if (state.questionId) selectQuestion(state.questionId);
        }).catch(function (problem) {
            error.textContent = problem.message;
            error.classList.remove('hidden');
        });
    }

    function reloadSet() {
        return api('/api/user/quizzes/' + state.setId).then(function (data) {
            state.set = data;
            el('quiz-tree-count').textContent = '문항 ' + (data.questions || []).length + '개';
            fillSectionSelect();
            renderTree();
            return data;
        });
    }

    function deleteQuestion() {
        if (!state.questionId) { showEmptyForm(); return; }
        if (!window.confirm('이 문항을 삭제할까요? 배포한 기록은 그대로 남습니다.')) return;
        api('/api/user/quizzes/' + state.setId + '/questions/' + state.questionId, { method: 'DELETE' })
            .then(function () {
                state.questionId = null;
                notify('문항을 삭제했습니다.');
                return reloadSet();
            })
            .then(function () { showEmptyForm(); })
            .catch(function (problem) { notify(problem.message); });
    }

    function moveQuestion(direction) {
        if (!state.questionId) return;
        api('/api/user/quizzes/' + state.setId + '/questions/' + state.questionId + '/move', {
            method: 'POST',
            body: JSON.stringify({ direction: direction })
        }).then(function () { return reloadSet(); })
            .then(function () { if (state.questionId) selectQuestion(state.questionId); })
            .catch(function (problem) { notify(problem.message); });
    }

    function saveMeta() {
        api('/api/user/quizzes/' + state.setId, {
            method: 'PUT',
            body: JSON.stringify({
                title: el('quiz-editor-title').value.trim() || '새 문제지',
                book_title: el('quiz-editor-book').value.trim(),
                level_label: el('quiz-editor-level').value.trim(),
                sections: ((state.set && state.set.sections) || [])
            })
        }).then(function (saved) {
            state.set = Object.assign({}, state.set, saved);
            notify('저장했습니다.');
            el('quiz-editor-status').textContent = '저장됨';
        }).catch(function (problem) { notify(problem.message); });
    }

    function deleteSet() {
        if (!window.confirm('이 문제지를 삭제할까요? 배포한 적이 있으면 삭제할 수 없습니다.')) return;
        api('/api/user/quizzes/' + state.setId, { method: 'DELETE' })
            .then(function () {
                notify('문제지를 삭제했습니다.');
                go('quiz-list');
            })
            .catch(function (problem) { notify(problem.message); });
    }

    function duplicateSet() {
        api('/api/user/quizzes/' + state.setId + '/duplicate', { method: 'POST' })
            .then(function (created) {
                notify('복제했습니다. 새 문제지를 엽니다.');
                go('quiz-editor', { setId: created.id, questionId: null });
            }).catch(function (problem) { notify(problem.message); });
    }

    /* ------------------------------------------------------------ 미리보기 */

    function renderPreview(question) {
        var type = question.type;
        var prompt = question.prompt || '문제를 입력하면 여기에 보입니다.';
        if (type === 'blank') prompt = prompt.replace(/___/g, ' 빈칸 ');
        el('quiz-preview-kicker').textContent = (question.type_label || '') + ' · 미리보기';
        el('quiz-preview-prompt').textContent = prompt;
        var box = el('quiz-preview-options');
        box.innerHTML = '';
        if (type === 'choice') {
            (question.options || []).forEach(function (option) {
                box.appendChild(make('div', 'quiz-phone-option', option));
            });
        } else if (type === 'match') {
            var grid = make('div', 'quiz-phone-match');
            var left = make('div'), right = make('div');
            (question.options || []).slice(0, 3).forEach(function (item) { left.appendChild(make('div', 'quiz-phone-option', item)); });
            (question.answer || []).slice(0, 3).forEach(function (item) { right.appendChild(make('div', 'quiz-phone-option', item)); });
            grid.appendChild(left);
            grid.appendChild(right);
            box.appendChild(grid);
        } else if (type === 'order') {
            (question.options || []).slice(0, 4).forEach(function (item) { box.appendChild(make('div', 'quiz-phone-option', item)); });
        } else if (type === 'essay') {
            box.appendChild(make('div', 'quiz-phone-textarea', '생각한 대로 써 보세요'));
        } else if (type === 'short') {
            box.appendChild(make('div', 'quiz-phone-textarea', '낱말을 적어 주세요'));
        } else {
            (question.options || []).slice(0, 4).forEach(function (item) { box.appendChild(make('div', 'quiz-phone-option', item)); });
        }
        el('quiz-preview-count').textContent = '1/1';
        el('quiz-preview-progress').style.width = '100%';
    }

    /* ------------------------------------------------------------ 배포 */

    function loadDeploy() {
        if (!state.setId) { go('quiz-list'); return; }
        Promise.all([
            api('/api/user/quizzes/' + state.setId),
            api('/api/user/quizzes/' + state.setId + '/classes')
        ]).then(function (result) {
            state.set = result[0];
            state.classes = result[1].items || [];
            el('quiz-deploy-set-title').textContent = state.set.title;
            var summary = el('quiz-deploy-summary');
            summary.textContent = (state.set.level_label ? state.set.level_label + ' · ' : '')
                + '문항 ' + (state.set.questions || []).length + '개 · 만점 ' + (state.set.max_score || 0) + '점';
            if (!state.classId) {
                var today = state.classes.filter(function (item) { return item.is_today; })[0];
                state.classId = (today || state.classes[0] || {}).id || null;
            }
            renderClassList();
        }).catch(function (error) { notify(error.message); });
    }

    function renderClassList() {
        var list = el('quiz-class-list');
        var query = ((el('quiz-class-search') || {}).value || '').trim();
        list.innerHTML = '';
        var filtered = state.classes.filter(function (item) {
            return !query || item.name.indexOf(query) !== -1 || (item.teacher || '').indexOf(query) !== -1;
        });
        if (!filtered.length) {
            list.appendChild(make('div', 'quiz-empty', '낼 수 있는 수업이 없습니다.'));
            return;
        }
        filtered.forEach(function (item) {
            var row = make('button', 'quiz-class-item' + (item.id === state.classId ? ' active' : ''));
            row.type = 'button';
            row.appendChild(make('span', 'quiz-radio'));
            var text = make('span', 'quiz-class-text');
            text.appendChild(make('b', null, item.name));
            text.appendChild(make('i', null, (item.teacher || '') + ' · ' + (item.day_name || '') + ' ' + (item.start_time || '') + ' · ' + item.student_count + '명'));
            row.appendChild(text);
            var meta = make('span', 'quiz-class-meta');
            if (item.is_today) meta.appendChild(make('em', null, '오늘'));
            meta.appendChild(make('small', null, item.use_count ? '이 문제지 ' + item.use_count + '번째' : '처음'));
            row.appendChild(meta);
            row.addEventListener('click', function () {
                state.classId = item.id;
                renderClassList();
                renderDeployClass();
            });
            list.appendChild(row);
        });
        renderDeployClass();
    }

    function renderDeployClass() {
        var picked = state.classes.filter(function (item) { return item.id === state.classId; })[0];
        var box = el('quiz-deploy-class');
        if (!picked) {
            box.textContent = '수업을 골라 주세요';
            return;
        }
        box.textContent = picked.name + ' · ' + picked.student_count + '명 · '
            + (picked.day_name || '') + ' ' + (picked.start_time || '');
        box.classList.add('active');
    }

    function startDeploy() {
        if (!state.classId) { notify('수업을 골라 주세요.'); return; }
        var minutes = Number((el('quiz-deploy-minutes') || {}).value || 20);
        api('/api/user/quizzes/' + state.setId + '/deploy', {
            method: 'POST',
            body: JSON.stringify({ class_id: state.classId, minutes: minutes })
        }).then(function (deployment) {
            state.deployment = deployment;
            go('quiz-live');
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 교실 진행 */

    function loadLive() {
        if (!state.deployment) { go('quiz-list'); return; }
        stopTimers();
        var deployment = state.deployment;
        el('quiz-live-title').textContent = (deployment.class_name || '') + ' · 수업 마무리';
        el('quiz-live-sub').textContent = (state.set ? state.set.title : '') || '';
        el('quiz-live-url').textContent = deployment.url.replace(/^https?:\/\//, '');
        var qr = el('quiz-qr');
        qr.innerHTML = '';
        if (globalThis.QRCode) {
            new QRCode(qr, { text: deployment.url, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M });
        } else {
            qr.textContent = deployment.url;
        }
        refreshLive();
        state.pollTimer = setInterval(refreshLive, 5000);
        state.tickTimer = setInterval(updateTimer, 1000);
    }

    function refreshLive() {
        if (!state.deployment) return;
        api('/api/user/quiz-deployments/' + state.deployment.id).then(function (data) {
            el('quiz-live-count').textContent = String(data.submitted);
            el('quiz-live-total').textContent = '/ ' + data.student_count;
            var percent = data.student_count ? Math.round((data.submitted / data.student_count) * 100) : 0;
            el('quiz-live-progress').style.width = percent + '%';
            var roster = el('quiz-live-roster');
            roster.innerHTML = '';
            (data.roster || []).forEach(function (student) {
                var item = make('span', 'quiz-live-student' + (student.submitted ? ' done' : ''), student.name);
                roster.appendChild(item);
            });
            state.deployment.remaining = data.remaining_sec;
            state.deployment.syncedAt = Date.now();
            if (data.status !== 'active') {
                el('quiz-live-timer').textContent = data.status === 'closed' ? '닫힘' : '시간 종료';
                stopTimers();
            }
            updateTimer();
        }).catch(function (error) {
            el('quiz-live-info').textContent = error.message;
        });
    }

    function updateTimer() {
        var remaining = state.deployment ? state.deployment.remaining : 0;
        if (remaining === undefined) return;
        var left = Math.max(0, remaining - Math.floor((Date.now() - (state.deployment.syncedAt || Date.now())) / 1000));
        var minutes = Math.floor(left / 60);
        var seconds = left % 60;
        el('quiz-live-timer').textContent = '남은 시간 ' + (minutes < 10 ? '0' + minutes : minutes) + ':' + (seconds < 10 ? '0' + seconds : seconds);
    }

    function closeLive() {
        if (!state.deployment) return;
        api('/api/user/quiz-deployments/' + state.deployment.id + '/close', { method: 'POST' })
            .then(function () {
                notify('문제지를 닫았습니다.');
                stopTimers();
                el('quiz-live-timer').textContent = '닫힘';
            }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 결과 */

    function loadResults() {
        if (!state.deployment) { go('quiz-list'); return; }
        stopTimers();
        api('/api/user/quiz-deployments/' + state.deployment.id + '/results').then(function (data) {
            state.results = data;
            el('quiz-results-title').textContent = data.set_title || '문제지 결과';
            el('quiz-results-sub').textContent = (data.class_name || '') + ' · '
                + (data.created_at || '').slice(0, 16).replace('T', ' ') + ' · 만점 ' + data.max_score + '점';
            el('quiz-stat-submitted').textContent = data.submitted + ' / ' + data.student_count;
            el('quiz-stat-average').textContent = data.average + ' / ' + data.max_score;
            var essayCount = (data.questions || []).filter(function (item) { return item.type === 'essay'; })[0];
            el('quiz-stat-essay').textContent = essayCount ? data.submitted + '명' : '없음';
            var hardest = (data.questions || []).filter(function (item) { return item.correct !== null; })
                .sort(function (a, b) { return (a.correct / (a.total || 1)) - (b.correct / (b.total || 1)); })[0];
            el('quiz-stat-hard').textContent = hardest
                ? (data.questions.indexOf(hardest) + 1) + '번 ' + Math.round((hardest.correct / (hardest.total || 1)) * 100) + '%'
                : '-';

            var body = el('quiz-results-body');
            body.innerHTML = '';
            (data.students || []).forEach(function (student) {
                var tr = make('tr');
                tr.appendChild(make('td', 'quiz-name-cell', student.name));
                tr.appendChild(make('td', null, student.submitted_at ? student.submitted_at.slice(11, 16) : '-'));
                tr.appendChild(make('td', null, student.submitted ? (student.score + ' / ' + student.max_score) : '-'));
                tr.appendChild(make('td', null, student.submitted ? '답안 있음' : '-'));
                var statusCell = make('td');
                statusCell.appendChild(make('span', 'quiz-status ' + (student.submitted ? 'done' : 'none'),
                    student.submitted ? '제출' : '미제출'));
                tr.appendChild(statusCell);
                var actionCell = make('td', 'quiz-row-actions');
                if (student.submitted) {
                    var button = make('button', 'btn btn-sm btn-outline', '응답 보기');
                    button.type = 'button';
                    button.addEventListener('click', function () { openAttempt(student.student_id, student.name); });
                    actionCell.appendChild(button);
                }
                tr.appendChild(actionCell);
                body.appendChild(tr);
            });

            var stats = el('quiz-question-stats');
            stats.innerHTML = '';
            (data.questions || []).forEach(function (question, index) {
                var row = make('div', 'quiz-qstat');
                row.appendChild(make('span', 'quiz-qstat-label', (index + 1) + '. ' + question.type_label));
                var track = make('span', 'quiz-qstat-track');
                var fill = make('i');
                if (question.correct === null) {
                    fill.className = 'none';
                    fill.style.width = '100%';
                } else {
                    var rate = question.total ? Math.round((question.correct / question.total) * 100) : 0;
                    fill.style.width = rate + '%';
                    if (rate < 70) fill.className = 'low';
                }
                track.appendChild(fill);
                row.appendChild(track);
                row.appendChild(make('span', 'quiz-qstat-value', question.correct === null ? '확인' :
                    (question.total ? Math.round((question.correct / question.total) * 100) + '%' : '0%')));
                stats.appendChild(row);
            });
        }).catch(function (error) { notify(error.message); });
    }

    function openAttempt(studentId, name) {
        api('/api/user/quiz-deployments/' + state.deployment.id + '/attempts/' + studentId).then(function (data) {
            el('quiz-attempt-title').textContent = (data.student_name || name) + ' 응답';
            el('quiz-attempt-sub').textContent = '제출 ' + (data.submitted_at || '').replace('T', ' ').slice(0, 16)
                + ' · 자동 채점 ' + data.score + '/' + data.max_score;
            var body = el('quiz-attempt-body');
            body.innerHTML = '';
            (data.questions || []).forEach(function (question, index) {
                var item = make('div', 'quiz-attempt-item');
                var head = make('div', 'quiz-attempt-head-row');
                head.appendChild(make('b', null, (index + 1) + '. ' + question.prompt));
                if (question.correct === true) head.appendChild(make('span', 'quiz-status done', '정답'));
                else if (question.correct === false) head.appendChild(make('span', 'quiz-status none', '오답'));
                else head.appendChild(make('span', 'quiz-status essay', question.type === 'essay' ? '서술형' : '점수 없음'));
                item.appendChild(head);
                var answer = make('div', 'quiz-attempt-answer');
                var given = question.given;
                if (given && typeof given === 'object' && !Array.isArray(given)) {
                    answer.textContent = Object.keys(given)
                        .sort(function (a, b) { return Number(a) - Number(b); })
                        .map(function (key) { return given[key]; }).join(' · ');
                } else if (Array.isArray(given)) answer.textContent = given.join(' · ');
                else if (given === undefined || given === null || given === '') answer.textContent = '응답 없음';
                else answer.textContent = String(given);
                item.appendChild(answer);
                if (question.type === 'choice' && question.options && question.options.length) {
                    var expected = question.options[Number((question.answer || [])[0] || 0)];
                    item.appendChild(make('div', 'quiz-attempt-expected', '정답: ' + (expected || '')));
                } else if (question.answer && question.answer.length && question.correct === false) {
                    item.appendChild(make('div', 'quiz-attempt-expected', '정답: ' + question.answer.join(' · ')));
                }
                body.appendChild(item);
            });
            var dialog = el('quiz-attempt-dialog');
            if (dialog && dialog.showModal) dialog.showModal();
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ CSV */

    function saveCsv() {
        if (!state.results) return;
        var rows = [['학생', '제출시각', '점수', '만점']];
        (state.results.students || []).forEach(function (student) {
            rows.push([student.name, student.submitted_at || '', student.score === null ? '' : student.score, student.max_score]);
        });
        var csv = rows.map(function (row) {
            return row.map(function (cell) { return '"' + String(cell).replace(/"/g, '""') + '"'; }).join(',');
        }).join('\r\n');
        var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = (state.results.set_title || 'quiz') + '_결과.csv';
        link.click();
        URL.revokeObjectURL(link.href);
    }

    /* ------------------------------------------------------------ 연결 */

    function bind() {
        var newButton = el('btn-quiz-new');
        if (newButton) newButton.addEventListener('click', createQuiz);
        var search = el('btn-quiz-search');
        if (search) search.addEventListener('click', renderList);
        var reset = el('btn-quiz-reset');
        if (reset) reset.addEventListener('click', function () {
            el('quiz-search-q').value = '';
            el('quiz-search-level').value = '';
            renderList();
        });
        var searchInput = el('quiz-search-q');
        if (searchInput) searchInput.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') { event.preventDefault(); renderList(); }
        });

        el('quiz-editor-back').addEventListener('click', function () { go('quiz-list'); });
        el('btn-quiz-save-meta').addEventListener('click', saveMeta);
        el('btn-quiz-duplicate').addEventListener('click', duplicateSet);
        var deleteButton = el('btn-quiz-delete');
        if (deleteButton) deleteButton.addEventListener('click', deleteSet);
        el('btn-quiz-deploy').addEventListener('click', function () {
            saveMeta();
            go('quiz-deploy', { classId: null });
        });
        el('btn-quiz-add-question').addEventListener('click', startNewQuestion);
        el('quiz-field-type').addEventListener('change', function () {
            var draft = state.draft || { options: [], answer: [] };
            draft.type = el('quiz-field-type').value;
            renderTypeFields(draft);
        });
        el('quiz-field-prompt').addEventListener('input', function () {
            renderPreview({
                type: el('quiz-field-type').value,
                type_label: el('quiz-field-type').selectedOptions[0].textContent,
                prompt: el('quiz-field-prompt').value,
                options: splitLines('quiz-choice-options').length ? splitLines('quiz-choice-options') : splitLines('quiz-order-items'),
                answer: []
            });
        });
        el('btn-quiz-save-question').addEventListener('click', saveQuestion);
        el('btn-quiz-delete-question').addEventListener('click', deleteQuestion);
        el('btn-quiz-move-up').addEventListener('click', function () { moveQuestion('up'); });
        el('btn-quiz-move-down').addEventListener('click', function () { moveQuestion('down'); });

        el('quiz-deploy-back').addEventListener('click', function () { go('quiz-list'); });
        el('quiz-class-search').addEventListener('input', renderClassList);
        el('btn-quiz-start-deploy').addEventListener('click', startDeploy);

        el('btn-quiz-close-live').addEventListener('click', closeLive);
        el('btn-quiz-live-results').addEventListener('click', function () { go('quiz-results'); });
        el('btn-quiz-copy-url').addEventListener('click', function () {
            if (!state.deployment) return;
            navigator.clipboard.writeText(state.deployment.url).then(function () { notify('링크를 복사했습니다.'); });
        });

        el('quiz-results-back').addEventListener('click', function () { go('quiz-list'); });
        el('btn-quiz-results-csv').addEventListener('click', saveCsv);
        var closeAttempt = el('quiz-attempt-close');
        if (closeAttempt) closeAttempt.addEventListener('click', function () {
            var dialog = el('quiz-attempt-dialog');
            if (dialog) dialog.close();
        });
    }

    function open(view) {
        if (!el('view-' + view)) return;
        if (view !== 'quiz-live') stopTimers();
        if (!state.role) {
            api('/api/auth/me').then(function (me) {
                state.role = me.role || '';
                document.querySelectorAll('#view-quiz-list .staff-only').forEach(function (node) {
                    node.classList.toggle('hidden', !isStaff());
                });
            }).catch(function () {});
        }
        if (view === 'quiz-list') renderList();
        else if (view === 'quiz-editor') loadEditor();
        else if (view === 'quiz-deploy') loadDeploy();
        else if (view === 'quiz-live') loadLive();
        else if (view === 'quiz-results') loadResults();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }

    globalThis.QuizAdmin = { open: open };
})();
