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
        classesCollapsed: false,
        students: [],
        picked: [],
        deployment: null,
        pollTimer: null,
        tickTimer: null,
        results: null,
        usages: [],
        resultsDeploymentId: null,
        resultsView: 'students',
        source: [],
        books: [],
        versions: [],
        surveys: [],
        banners: [],
        surveyId: null,
        survey: null,
        surveyQuestionId: null,
        surveyDraft: null,
        surveyResults: null,
        surveyVersionId: 0,
        anonymous: { items: [], total: 0, page: 1, limit: 30, selected: [] }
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

    function formatDuration(seconds) {
        var total = Math.max(0, Math.round(Number(seconds) || 0));
        if (!total) return '-';
        var minutes = Math.floor(total / 60);
        var rest = total % 60;
        if (!minutes) return total + '초';
        return minutes + '분 ' + (rest < 10 ? '0' + rest : rest) + '초';
    }

    function formatDateTime(value) {
        if (!value) return '-';
        return String(value).slice(0, 16).replace('T', ' ');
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
        use.addEventListener('click', function () {
            go('quiz-deploy', { setId: item.id, classId: null, picked: [] });
        });
        actions.appendChild(use);
        if (item.use_count || item.deployment_count) {
            var resultButton = make('button', 'btn btn-sm btn-outline', '결과');
            resultButton.type = 'button';
            resultButton.addEventListener('click', function () {
                go('quiz-results', {
                    setId: item.id, set: null, deployment: null, results: null,
                    usages: [], resultsDeploymentId: null
                });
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
            body: JSON.stringify({ title: '새 문제지', level_label: '' })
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
            renderBookBadge(data);
            el('quiz-editor-level').value = data.level_label || '';
            var timeLimit = el('quiz-editor-time-limit');
            if (timeLimit) {
                // 0은 시간 제한 없음이다.
                var left = data.time_limit_minutes;
                var wanted = String(left === undefined || left === null ? 5 : left);
                if (!Array.prototype.some.call(timeLimit.options, function (option) {
                    return option.value === wanted;
                })) {
                    var extra = make('option', null, wanted === '0' ? '시간 제한 없음' : '풀이 ' + wanted + '분');
                    extra.value = wanted;
                    timeLimit.appendChild(extra);
                }
                timeLimit.value = wanted;
            }
            el('quiz-tree-count').textContent = '문항 ' + (data.questions || []).length + '개';
            renderVersionBadge(data);
            renderTree();
            renderSource();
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
        var questions = (state.set && state.set.questions) || [];
        if (!questions.length) {
            tree.appendChild(make('div', 'quiz-empty', '아직 문항이 없습니다.'));
            return;
        }
        questions.forEach(function (question) { tree.appendChild(treeItem(question)); });
    }

    function treeItem(question) {
        var button = make('button', 'quiz-tree-item' + (question.id === state.questionId ? ' active' : ''));
        button.type = 'button';
        button.appendChild(make('span', 'quiz-tree-no', String(question.order_no)));
        var text = make('span', 'quiz-tree-text');
        text.appendChild(make('b', null, question.prompt || '(문제 없음)'));
        text.appendChild(make('i', null, question.type_label));
        button.appendChild(text);
        button.addEventListener('click', function () { selectQuestion(question.id); });
        return button;
    }

    /* ------------------------------------------------ 근거 자료(봄결드라이브) */

    function renderSource() {
        var label = el('quiz-source-current');
        if (!label) return;
        var set = state.set || {};
        label.innerHTML = '';
        if (set.source_file_name) {
            if (set.source_url) {
                var link = make('a', null, set.source_file_name);
                link.href = set.source_url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                label.appendChild(link);
            } else {
                label.appendChild(make('span', null, set.source_file_name));
            }
            label.title = '문제를 낼 때 근거로 삼은 봄결드라이브 자료입니다.';
        } else {
            label.textContent = '아직 연결한 자료가 없습니다.';
        }
    }

    function toggleSourcePanel() {
        var panel = el('quiz-source-panel');
        if (!panel) return;
        var willShow = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !willShow);
        if (!willShow) return;
        if (!el('quiz-source-query').value) {
            el('quiz-source-query').value = el('quiz-editor-book').value.trim();
        }
        el('quiz-source-query').focus();
        searchSource();
    }

    function searchSource() {
        var query = (el('quiz-source-query').value || '').trim();
        var list = el('quiz-source-list');
        if (!query) {
            list.innerHTML = '<div class="quiz-empty">도서명이나 자료 이름을 입력해 주세요.</div>';
            return;
        }
        list.innerHTML = '<div class="quiz-empty">자료를 찾는 중입니다…</div>';
        api('/api/user/quizzes/drive/files?q=' + encodeURIComponent(query)).then(function (data) {
            state.source = data.items || [];
            if (!data.configured) {
                list.innerHTML = '<div class="quiz-empty">봄결드라이브 연결이 설정되지 않았습니다. '
                    + '관리자에게 서비스 계정 키를 요청해 주세요.</div>';
                return;
            }
            renderSourceList();
        }).catch(function (error) {
            list.innerHTML = '<div class="quiz-empty">' + error.message + '</div>';
        });
    }

    function renderSourceList() {
        var list = el('quiz-source-list');
        list.innerHTML = '';
        if (!state.source.length) {
            list.appendChild(make('div', 'quiz-empty', '이 이름으로 된 자료가 없습니다.'));
            return;
        }
        state.source.forEach(function (file) {
            var row = make('div', 'quiz-source-row');
            var info = make('div', 'quiz-source-info');
            info.appendChild(make('b', null, file.name));
            info.appendChild(make('i', null, (file.modified_at || '').slice(0, 10)));
            row.appendChild(info);
            var actions = make('span', 'quiz-source-actions');
            if (file.readable) {
                var read = make('button', 'btn btn-sm btn-outline', '본문 보기');
                read.type = 'button';
                read.addEventListener('click', function () { readSourceText(file); });
                actions.appendChild(read);
            }
            var pick = make('button', 'btn btn-sm btn-primary', '이 자료로 연결');
            pick.type = 'button';
            pick.addEventListener('click', function () { pickSource(file); });
            actions.appendChild(pick);
            row.appendChild(actions);
            list.appendChild(row);
        });
    }

    function pickSource(file) {
        if (!state.set) return;
        state.set.source_file_id = file.id;
        state.set.source_file_name = file.name;
        state.set.source_url = file.url || '';
        renderSource();
        saveMeta();
        notify('문제지에 자료를 연결했습니다.');
    }

    function readSourceText(file) {
        var box = el('quiz-source-text');
        box.classList.remove('hidden');
        box.textContent = '자료를 읽는 중입니다…';
        api('/api/user/quizzes/drive/files/' + encodeURIComponent(file.id) + '/text').then(function (data) {
            box.textContent = data.text || '(본문이 비어 있습니다.)';
            if (data.truncated) box.textContent += '\n\n… (앞부분만 보여 줍니다)';
        }).catch(function (error) {
            box.textContent = error.message;
        });
    }

    /* ------------------------------------------------ 문제 가져오기 */

    function openImport() {
        var dialog = el('quiz-import-dialog');
        if (!dialog) return;
        el('quiz-import-error').classList.add('hidden');
        el('quiz-import-title-input').value = (state.set && state.set.title) || '';
        el('quiz-import-book-input').value = (state.set && state.set.book_title) || '';
        if (dialog.showModal) dialog.showModal();
    }

    function runImport() {
        var error = el('quiz-import-error');
        error.classList.add('hidden');
        var raw = el('quiz-import-json').value.trim();
        if (!raw) {
            error.textContent = '문제 초안을 붙여 넣어 주세요.';
            error.classList.remove('hidden');
            return;
        }
        var body = {
            set_id: state.setId,
            title: el('quiz-import-title-input').value.trim(),
            book_title: el('quiz-import-book-input').value.trim()
        };
        if (raw.charAt(0) === '[' || raw.charAt(0) === '{') {
            var parsed;
            try {
                parsed = JSON.parse(raw);
            } catch (problem) {
                error.textContent = 'JSON 형식이 맞지 않습니다: ' + problem.message;
                error.classList.remove('hidden');
                return;
            }
            var questions = Array.isArray(parsed) ? parsed : (parsed.questions || []);
            if (!questions.length) {
                error.textContent = '문항 목록이 비어 있습니다.';
                error.classList.remove('hidden');
                return;
            }
            body.questions = questions;
        } else {
            body.text = raw;
        }
        api('/api/user/quizzes/import', {
            method: 'POST',
            body: JSON.stringify(body)
        }).then(function (saved) {
            var dialog = el('quiz-import-dialog');
            if (dialog && dialog.close) dialog.close();
            el('quiz-import-json').value = '';
            notify(saved.imported + '개 문항을 가져왔습니다.'
                + (saved.draft_survey
                    ? ' 설문 ' + saved.draft_survey.question_count + '문항도 만들었습니다. 낼 때 배포 화면에서 고르세요.' : ''));
            return reloadSet();
        }).then(function (data) {
            var questions = (data && data.questions) || [];
            if (questions.length) selectQuestion(questions[questions.length - 1].id);
        }).catch(function (problem) {
            error.textContent = problem.message;
            error.classList.remove('hidden');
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
        el('quiz-field-type').value = question.type;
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
            type: 'choice',
            prompt: '',
            options: [],
            answer: [],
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
        el('quiz-field-prompt').value = '';
        el('quiz-field-sample').value = '';
        el('quiz-field-explain').value = '';
        renderTypeFields(state.draft);
        renderPreview(state.draft);
    }

    /* ----------------------------------------- 선택지 칸 (한 칸에 보기 하나)
       보기를 구글 폼처럼 칸으로 나눠 적는다. Enter는 다음 칸, 비어 있는 칸에서
       Backspace는 그 칸 지우기, 여러 줄 붙여넣기는 줄마다 칸으로 나눠 담는다. */

    var optionListSeq = 0;

    function optionList(host, config) {
        var settings = Object.assign({
            kind: 'single',
            items: [],
            answerIndex: 0,
            min: 1,
            startRows: 1,
            max: 20,
            addLabel: '선택지 추가',
            placeholder: '보기',
            rightPlaceholder: '오른쪽',
            onChange: null
        }, config || {});
        var radioName = 'quiz-option-answer-' + (++optionListSeq);
        var rows = make('div', 'quiz-option-rows');
        var addButton = make('button', 'btn btn-sm btn-outline quiz-option-add', '+ ' + settings.addLabel);
        addButton.type = 'button';
        host.classList.add('quiz-option-list');
        host.setAttribute('data-kind', settings.kind);
        host.appendChild(rows);
        host.appendChild(addButton);

        function nodes() {
            return Array.prototype.slice.call(rows.querySelectorAll('.quiz-option-row'));
        }

        function field(row, part) {
            if (!row) return null;
            return row.querySelector(part === 'right' ? '.quiz-option-right' : '.quiz-option-input');
        }

        function renumber() {
            var list = nodes();
            list.forEach(function (row, index) {
                var no = row.querySelector('.quiz-option-no');
                if (no) no.textContent = String(index + 1);
                var removeButton = row.querySelector('.quiz-option-remove');
                // 빈 칸은 언제든 지우고, 채운 칸은 최소 개수 밑으로 지우지 않는다.
                if (removeButton) removeButton.disabled = rowIsEmpty(row) ? list.length <= 1 : filledCount() <= settings.min;
                var up = row.querySelector('.quiz-option-up');
                if (up) up.disabled = index === 0;
                var down = row.querySelector('.quiz-option-down');
                if (down) down.disabled = index === list.length - 1;
            });
            addButton.disabled = list.length >= settings.max;
        }

        function read() {
            var filled = [];
            var answer = 0;
            nodes().forEach(function (row) {
                var text = String((field(row) || {}).value || '').trim();
                var right = String((field(row, 'right') || {}).value || '').trim();
                if (!text && !right) return;
                var radio = row.querySelector('.quiz-option-radio');
                if (radio && radio.checked) answer = filled.length;
                filled.push({ text: text, right: right });
            });
            return { rows: filled, answer: answer };
        }

        function changed() {
            renumber();
            if (settings.onChange) settings.onChange(read());
        }

        function filledCount() {
            return nodes().filter(function (row) { return !rowIsEmpty(row); }).length;
        }

        /* 적은 줄 수만큼 칸 높이를 늘린다. */
        function autosize(node) {
            if (!node || node.tagName !== 'TEXTAREA') return;
            node.style.height = 'auto';
            node.style.height = Math.max(32, node.scrollHeight) + 'px';
        }

        function autosizeAll() {
            nodes().forEach(function (row) {
                autosize(field(row));
                autosize(field(row, 'right'));
            });
        }

        /* 마지막 칸에 글이 있으면 다음에 적을 빈 칸을 하나 붙여 둔다. */
        function ensureSpareRow() {
            var list = nodes();
            if (!list.length || list.length >= settings.max) return;
            if (rowIsEmpty(list[list.length - 1])) return;
            var created = addRow(null, null);
            if (created) renumber();
        }

        function buildRow(item) {
            var number = nodes().length + 1;
            var row = make('div', 'quiz-option-row');
            row.setAttribute('data-kind', settings.kind);
            if (settings.kind === 'order') row.appendChild(make('span', 'quiz-option-no', ''));
            if (settings.kind === 'answer') {
                var radio = make('input', 'quiz-option-radio');
                radio.type = 'radio';
                radio.name = radioName;
                radio.setAttribute('aria-label', number + '번 보기를 정답으로');
                row.appendChild(radio);
            }
            var text = make('textarea', 'form-control quiz-option-input');
            text.rows = 1;
            text.maxLength = 200;
            text.value = (item && item.text) || '';
            text.placeholder = settings.kind === 'pair' ? '왼쪽' : settings.placeholder;
            text.setAttribute('aria-label', (settings.kind === 'pair' ? '왼쪽' : settings.placeholder) + ' ' + number);
            row.appendChild(text);
            if (settings.kind === 'pair') {
                row.appendChild(make('span', 'quiz-option-arrow', '→'));
                var rightField = make('textarea', 'form-control quiz-option-right');
                rightField.rows = 1;
                rightField.maxLength = 200;
                rightField.value = (item && item.right) || '';
                rightField.placeholder = settings.rightPlaceholder;
                rightField.setAttribute('aria-label', '오른쪽 ' + number);
                row.appendChild(rightField);
            }
            if (settings.kind === 'order') {
                var up = make('button', 'btn btn-sm btn-outline quiz-option-move quiz-option-up', '↑');
                up.type = 'button';
                up.setAttribute('aria-label', number + '번 항목 위로 옮기기');
                row.appendChild(up);
                var down = make('button', 'btn btn-sm btn-outline quiz-option-move quiz-option-down', '↓');
                down.type = 'button';
                down.setAttribute('aria-label', number + '번 항목 아래로 옮기기');
                row.appendChild(down);
            }
            var removeButton = make('button', 'btn btn-sm btn-outline quiz-option-remove', '✕');
            removeButton.type = 'button';
            removeButton.setAttribute('aria-label', number + '번 칸 지우기');
            row.appendChild(removeButton);
            return row;
        }

        function addRow(item, afterRow) {
            if (nodes().length >= settings.max) return null;
            var row = buildRow(item || {});
            if (afterRow && afterRow.parentNode === rows) rows.insertBefore(row, afterRow.nextSibling);
            else rows.appendChild(row);
            return row;
        }

        function removeRow(row) {
            var list = nodes();
            if (!row || list.length <= 1) return;
            if (!rowIsEmpty(row) && filledCount() <= settings.min) return;
            var index = list.indexOf(row);
            var neighbor = list[index - 1] || list[index + 1] || null;
            row.remove();
            changed();
            var target = neighbor ? (field(neighbor) || field(neighbor, 'right')) : null;
            if (target) target.focus();
        }

        function rowIsEmpty(row) {
            return !String((field(row) || {}).value || '').trim()
                && !String((field(row, 'right') || {}).value || '').trim();
        }

        addButton.addEventListener('click', function () {
            var created = addRow(null, null);
            if (!created) return;
            changed();
            var target = field(created) || field(created, 'right');
            if (target) target.focus();
        });

        rows.addEventListener('click', function (event) {
            var target = event.target;
            if (!target.classList) return;
            if (target.classList.contains('quiz-option-remove')) {
                removeRow(target.closest('.quiz-option-row'));
            } else if (target.classList.contains('quiz-option-up') || target.classList.contains('quiz-option-down')) {
                var row = target.closest('.quiz-option-row');
                if (!row) return;
                if (target.classList.contains('quiz-option-up')) {
                    if (row.previousElementSibling) rows.insertBefore(row, row.previousElementSibling);
                } else if (row.nextElementSibling) {
                    rows.insertBefore(row.nextElementSibling, row);
                }
                changed();
                var moved = field(row) || field(row, 'right');
                if (moved) moved.focus();
            }
        });

        rows.addEventListener('input', function (event) {
            var target = event.target;
            if (!target.classList || !target.classList.contains('form-control')) return;
            autosize(target);
            var list = nodes();
            // 마지막 칸에 쓰기 시작하면 다음에 적을 칸을 미리 만들어 둔다.
            if (target.closest('.quiz-option-row') === list[list.length - 1]
                && !rowIsEmpty(target.closest('.quiz-option-row'))) {
                ensureSpareRow();
            }
            if (settings.onChange) settings.onChange(read());
        });

        rows.addEventListener('change', function (event) {
            if (event.target.classList && event.target.classList.contains('quiz-option-radio')) changed();
        });

        rows.addEventListener('keydown', function (event) {
            var target = event.target;
            if (!target.classList || !target.classList.contains('form-control')) return;
            var row = target.closest('.quiz-option-row');
            var list = nodes();
            var position = list.indexOf(row);
            if (event.key === 'Enter' && (event.altKey || event.ctrlKey || event.metaKey)) {
                // Alt+Enter는 지금 칸에 줄을 붙이지 않고 다음 칸을 만든다.
                event.preventDefault();
                var created = addRow(null, row);
                if (created) {
                    changed();
                    var next = field(created) || field(created, 'right');
                    if (next) { next.focus(); autosize(next); }
                }
            } else if (event.key === 'Backspace' && position >= 0 && rowIsEmpty(row) && list.length > 1) {
                event.preventDefault();
                removeRow(row);
            }
        });

        rows.addEventListener('paste', function (event) {
            var data = event.clipboardData || window.clipboardData;
            if (!data || typeof data.getData !== 'function') return;
            var text = data.getData('text') || '';
            if (text.indexOf('\n') === -1) return;
            var target = event.target;
            if (!target.classList || !target.classList.contains('form-control')) return;
            // 빈 칸에 여러 줄을 붙여넣으면 보기 목록으로 보고 칸을 나눈다.
            // 이미 적어 둔 칸에서는 줄바꿈을 그대로 넣는다.
            if (String(target.value || '').trim()) return;
            event.preventDefault();
            var lines = text.replace(/\r\n?/g, '\n').split('\n')
                .map(function (line) { return line.replace(/^[\s>*•·\-0-9.()①-⑳]+/, '').trim(); })
                .filter(Boolean);
            if (!lines.length) return;
            var anchor = target.closest('.quiz-option-row');
            var first = true;
            lines.forEach(function (line) {
                var pieces = settings.kind === 'pair' ? line.split(/\s*(?:\||=>|=|→)\s*/) : [line];
                var item = settings.kind === 'pair'
                    ? { text: (pieces[0] || '').trim(), right: (pieces[1] || '').trim() }
                    : { text: line };
                if (first && anchor && rowIsEmpty(anchor)) {
                    field(anchor).value = item.text;
                    if (settings.kind === 'pair' && field(anchor, 'right')) {
                        field(anchor, 'right').value = item.right;
                    }
                } else {
                    var created = addRow(item, anchor);
                    if (created) anchor = created;
                }
                first = false;
            });
            changed();
        });

        var initial = (settings.items || []).map(function (item) {
            if (typeof item === 'string') return { text: item, right: '' };
            return { text: (item && item.text) || '', right: (item && item.right) || '' };
        });
        var wanted = Math.max(settings.min, Math.min(settings.max, settings.startRows || settings.min));
        while (initial.length < wanted) initial.push({ text: '', right: '' });
        initial.forEach(function (item) { addRow(item, null); });
        if (settings.kind === 'answer') {
            var radios = rows.querySelectorAll('.quiz-option-radio');
            var pick = Math.min(Math.max(0, Number(settings.answerIndex) || 0), Math.max(0, radios.length - 1));
            if (radios[pick]) radios[pick].checked = true;
        }
        autosizeAll();
        ensureSpareRow();
        renumber();

        host.quizOptionList = { read: read, nodes: nodes };
        return host.quizOptionList;
    }

    function readOptionList(hostId) {
        var host = el(hostId);
        if (host && host.quizOptionList) return host.quizOptionList.read();
        return { rows: [], answer: 0 };
    }

    function optionField(parent, label, hint, config) {
        var wrap = make('div', 'quiz-type-field');
        wrap.appendChild(make('label', 'quiz-label', label));
        var host = make('div');
        if (config && config.id) host.id = config.id;
        wrap.appendChild(host);
        if (hint) wrap.appendChild(make('p', 'quiz-foot-note', hint));
        wrap.appendChild(make('p', 'quiz-foot-note',
            'Enter는 칸 안에서 줄바꿈, Alt+Enter나 ＋ 버튼은 다음 칸입니다.'));
        parent.appendChild(wrap);
        optionList(host, config);
        return host;
    }

    /* 빈칸 채우기: 문제의 ___ 수만큼 정답 칸을 만든다. */
    function renderBlankAnswers(host, prompt, answers) {
        var count = Math.max(0, String(prompt || '').split('___').length - 1);
        var values = answers || [];
        host.innerHTML = '';
        host.classList.add('quiz-blank-answers');
        if (!count) {
            host.appendChild(make('p', 'quiz-foot-note', '문제에 ___ 를 넣으면 빈칸마다 정답 칸이 생깁니다.'));
            return;
        }
        for (var index = 0; index < count; index += 1) {
            var row = make('div', 'quiz-blank-answer-row');
            row.appendChild(make('span', 'quiz-blank-answer-label', (index + 1) + '번 빈칸'));
            var input = make('input', 'form-control quiz-blank-answer-input');
            input.type = 'text';
            input.maxLength = 200;
            input.value = values[index] || '';
            input.placeholder = '정답';
            input.setAttribute('aria-label', (index + 1) + '번 빈칸 정답');
            row.appendChild(input);
            host.appendChild(row);
        }
    }

    function blankAnswerValues() {
        var host = el('quiz-blank-answer');
        if (!host) return [];
        return Array.prototype.map.call(host.querySelectorAll('.quiz-blank-answer-input'), function (node) {
            return String(node.value || '').trim();
        });
    }

    /* 문제를 고칠 때 빈칸 수가 달라지면 정답 칸을 다시 맞춘다. 적은 값은 그대로 둔다. */
    function syncBlankAnswers() {
        var host = el('quiz-blank-answer');
        if (!host) return;
        renderBlankAnswers(host, el('quiz-field-prompt').value, blankAnswerValues());
    }

    function renderTypeFields(question) {
        var box = el('quiz-type-fields');
        box.innerHTML = '';
        var type = el('quiz-field-type').value;
        var options = (question && question.options) || [];
        var answer = (question && question.answer) || [];
        var refresh = function () { renderPreview(currentQuestionDraft()); };

        if (type === 'choice') {
            optionField(box, '보기', '정답은 보기 왼쪽의 동그라미로 고릅니다.', {
                id: 'quiz-choice-options',
                kind: 'answer',
                items: options,
                answerIndex: Number(answer[0] || 0),
                min: 2,
                startRows: 4,
                addLabel: '보기 추가',
                placeholder: '보기',
                onChange: refresh
            });
        } else if (type === 'match') {
            optionField(box, '짝', '왼쪽에 낱말, 오른쪽에 이어질 답을 적습니다. 적은 차례가 그대로 정답입니다.', {
                id: 'quiz-match-pairs',
                kind: 'pair',
                items: options.map(function (item, index) {
                    return { text: item, right: answer[index] || '' };
                }),
                min: 2,
                startRows: 2,
                addLabel: '짝 추가',
                placeholder: '왼쪽',
                rightPlaceholder: '오른쪽',
                onChange: refresh
            });
        } else if (type === 'blank') {
            optionField(box, '보기 낱말', '학생이 눌러서 빈칸을 채우는 낱말입니다.', {
                id: 'quiz-blank-words',
                kind: 'single',
                items: options,
                min: 1,
                startRows: 2,
                addLabel: '낱말 추가',
                placeholder: '낱말'
            });
            var answerWrap = make('div', 'quiz-type-field');
            answerWrap.appendChild(make('label', 'quiz-label', '정답 (빈칸 순서대로)'));
            var answerHost = make('div');
            answerHost.id = 'quiz-blank-answer';
            answerWrap.appendChild(answerHost);
            answerWrap.appendChild(make('p', 'quiz-foot-note', '문제의 ___ 하나에 정답 칸 하나가 생깁니다.'));
            box.appendChild(answerWrap);
            renderBlankAnswers(answerHost, el('quiz-field-prompt').value, answer);
        } else if (type === 'order') {
            optionField(box, '항목', '위에서부터 정답 순서입니다. 학생 화면에는 순서를 섞어서 보여 줍니다.', {
                id: 'quiz-order-items',
                kind: 'order',
                items: options,
                min: 2,
                startRows: 3,
                addLabel: '항목 추가',
                placeholder: '항목'
            });
        }
    }

    function currentQuestionDraft() {
        var type = el('quiz-field-type').value;
        var hostId = type === 'choice' ? 'quiz-choice-options'
            : type === 'match' ? 'quiz-match-pairs'
                : type === 'blank' ? 'quiz-blank-words' : 'quiz-order-items';
        var list = readOptionList(hostId);
        var options = [];
        var answer = [];
        if (type === 'match') {
            list.rows.forEach(function (row) {
                options.push(row.text);
                answer.push(row.right);
            });
        } else if (type === 'choice') {
            options = list.rows.map(function (row) { return row.text; }).filter(Boolean);
            answer = [String(list.answer)];
        } else {
            options = list.rows.map(function (row) { return row.text; }).filter(Boolean);
        }
        return {
            type: type,
            type_label: el('quiz-field-type').selectedOptions[0].textContent,
            prompt: el('quiz-field-prompt').value,
            options: options,
            answer: answer
        };
    }

    function collectQuestion() {
        var type = el('quiz-field-type').value;
        var prompt = el('quiz-field-prompt').value.trim();
        var payload = {
            type: type,
            prompt: prompt,
            options: [],
            answer: [],
            sample_answer: el('quiz-field-sample').value.trim(),
            explanation: el('quiz-field-explain').value.trim()
        };
        var list;
        if (type === 'blank') {
            var parts = prompt.split('___');
            if (parts.length < 2) {
                throw new Error("빈칸 문항은 문제에 '___'를 넣어 빈칸 위치를 표시해 주세요.");
            }
            list = readOptionList('quiz-blank-words');
            var answers = blankAnswerValues();
            if (answers.length !== parts.length - 1) {
                throw new Error('빈칸은 ' + (parts.length - 1) + '개인데 정답이 ' + answers.length + '개입니다.');
            }
            answers.forEach(function (value, index) {
                if (!value) throw new Error((index + 1) + '번 빈칸의 정답을 적어 주세요.');
            });
            payload.options = list.rows.map(function (row) { return row.text; });
            if (!payload.options.length) throw new Error('보기 낱말을 하나 이상 적어 주세요.');
            payload.answer = answers;
        } else if (type === 'choice') {
            list = readOptionList('quiz-choice-options');
            payload.options = list.rows.map(function (row) { return row.text; });
            if (payload.options.length < 2) throw new Error('보기를 두 개 이상 적어 주세요.');
            payload.answer = [String(list.answer)];
        } else if (type === 'match') {
            list = readOptionList('quiz-match-pairs');
            list.rows.forEach(function (row, index) {
                if (!row.text || !row.right) {
                    throw new Error((index + 1) + '번째 짝의 ' + (row.text ? '오른쪽 답' : '왼쪽 낱말') + '을 적어 주세요.');
                }
                payload.options.push(row.text);
                payload.answer.push(row.right);
            });
            if (payload.options.length < 2) throw new Error('짝을 두 개 이상 적어 주세요.');
        } else if (type === 'order') {
            list = readOptionList('quiz-order-items');
            payload.options = list.rows.map(function (row) { return row.text; });
            if (payload.options.length < 2) throw new Error('항목을 두 개 이상 적어 주세요.');
        }
        return payload;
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
            renderVersionBadge(data);
            renderTree();
            renderSource();
            renderBookBadge(data);
            return data;
        });
    }

    function deleteQuestion() {
        if (!state.questionId) { showEmptyForm(); return; }
        if (!window.confirm('이 문항을 삭제할까요? 이미 낸 수업의 응답은 그대로 남습니다.')) return;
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
        var body = {
            title: el('quiz-editor-title').value.trim() || '새 문제지',
            book_title: el('quiz-editor-book').value.trim(),
            level_label: el('quiz-editor-level').value.trim(),
            time_limit_minutes: Number((el('quiz-editor-time-limit') || {}).value || 5)
        };
        if (state.set) {
            body.book_id = state.set.book_id || null;
            body.clear_book = !state.set.book_id;
            body.source_file_id = state.set.source_file_id || '';
            body.source_file_name = state.set.source_file_name || '';
            body.source_url = state.set.source_url || '';
        }
        return api('/api/user/quizzes/' + state.setId, {
            method: 'PUT',
            body: JSON.stringify(body)
        }).then(function (saved) {
            state.set = Object.assign({}, state.set, saved);
            notify('저장했습니다.');
            el('quiz-editor-status').textContent = '저장됨';
            renderSource();
        }).catch(function (problem) { notify(problem.message); });
    }

    function deleteSet() {
        api('/api/user/quizzes/' + state.setId).then(function (data) {
            var usages = data.usages || [];
            var attempts = usages.reduce(function (sum, item) { return sum + (item.attempts || 0); }, 0);
            var message = '이 문제지를 삭제할까요?';
            if (usages.length) {
                message = '이 문제지는 수업에 ' + usages.length + '번 냈고, 학생 응답이 ' + attempts + '건 있습니다.\n\n'
                    + '문제지를 지우면 그 응답과 결과'
                    + (state.set && state.set.survey ? ', 이 문제지로 받은 설문 응답' : '')
                    + '도 함께 사라집니다. 결과를 남기려면 취소를 눌러 주세요.';
            }
            if (!window.confirm(message)) return;
            return api('/api/user/quizzes/' + state.setId + (usages.length ? '?force=true' : ''),
                { method: 'DELETE' }).then(function () {
                    notify('문제지를 삭제했습니다.');
                    go('quiz-list');
                });
        }).catch(function (problem) { notify(problem.message); });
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
        el('quiz-preview-kicker').textContent = (question.type_label || '') + ' · 미리보기';
        var promptBox = el('quiz-preview-prompt');
        promptBox.innerHTML = '';
        if (type === 'blank') {
            // 적은 ___ 자리는 빈 줄로 보여 준다. 글자로 바꾸지 않는다.
            String(prompt).split('___').forEach(function (part, index, parts) {
                promptBox.appendChild(make('span', null, part));
                if (index < parts.length - 1) promptBox.appendChild(make('span', 'quiz-phone-blank'));
            });
        } else {
            promptBox.textContent = prompt;
        }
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
            api('/api/user/quizzes/' + state.setId + '/classes'),
            api('/api/user/quizzes/' + state.setId + '/students'),
            // 배너 목록을 못 불러와도 학생을 고르는 일은 그대로 한다.
            api('/api/user/quiz-banners').catch(function () { return { items: [] }; })
        ]).then(function (result) {
            state.set = result[0];
            state.classes = result[1].items || [];
            state.students = result[2].items || [];
            state.banners = result[3].items || [];
            if (!Array.isArray(state.picked)) state.picked = [];
            el('quiz-deploy-set-title').textContent = state.set.title;
            renderDeploySurvey();
            renderDeployBanner();
            renderDeployCloseHint();
            // 수업 상세에서 들어오면 그 반 학생을 미리 담아 둔다.
            var preset = state.classId;
            state.classId = null;
            renderDeployClasses();
            renderDeployStudents();
            renderPickedStudents();
            if (preset) addClassStudents(preset);
        }).catch(function (error) { notify(error.message); });
    }

    /* 배포 대상은 학생이다. 반은 학생을 고르는 방법 중 하나로, 반을 누르면 그 반 학생이 모두 담긴다. */
    function renderDeployClasses() {
        var box = el('quiz-deploy-classes');
        if (!box) return;
        var picker = box.closest ? box.closest('.quiz-class-picker') : null;
        var count = el('quiz-deploy-class-count');
        var toggle = el('btn-quiz-toggle-classes');
        var query = ((el('quiz-student-search') || {}).value || '').trim();
        box.innerHTML = '';
        if (!state.classes.length) {
            box.appendChild(make('span', 'quiz-deploy-classes-empty', '배정된 반이 없습니다. 학생을 직접 찾아 골라 주세요.'));
            if (count) count.textContent = '0개';
            if (toggle) toggle.classList.add('hidden');
            return;
        }
        var shown = state.classes.filter(function (item) {
            if (!query) return true;
            return (item.name || '').indexOf(query) !== -1 || (item.teacher || '').indexOf(query) !== -1;
        });
        if (count) count.textContent = shown.length + '개';
        if (toggle) {
            toggle.classList.toggle('hidden', !shown.length);
            toggle.textContent = state.classesCollapsed ? '펼치기' : '접기';
            toggle.setAttribute('aria-expanded', state.classesCollapsed ? 'false' : 'true');
        }
        if (picker) picker.classList.toggle('is-collapsed', !!state.classesCollapsed);
        if (!shown.length) {
            box.appendChild(make('span', 'quiz-deploy-classes-empty', '찾는 반이 없습니다.'));
            return;
        }
        shown.forEach(function (item) {
            var button = make('button', 'quiz-class-chip' + (item.is_today ? ' today' : ''));
            button.type = 'button';
            button.title = (item.teacher || '') + ' · 이 반 학생 모두 담기';
            button.appendChild(make('b', null, item.name));
            button.appendChild(make('i', null, (item.day_name ? item.day_name + ' ' : '')
                + (item.start_time || '') + ' · ' + item.student_count + '명'));
            button.addEventListener('click', function () {
                button.disabled = true;
                addClassStudents(item.id).then(function () { button.disabled = false; });
            });
            box.appendChild(button);
        });
    }

    function toggleDeployClasses() {
        state.classesCollapsed = !state.classesCollapsed;
        renderDeployClasses();
    }

    function addClassStudents(classId) {
        return api('/api/user/quizzes/' + state.setId + '/students?class_id=' + encodeURIComponent(classId))
            .then(function (data) {
                var items = data.items || [];
                mergeStudents(items);
                items.forEach(function (item) { pickStudent(item.row_id, true); });
                renderDeployStudents();
                renderPickedStudents();
                notify(items.length ? items.length + '명을 담았습니다.' : '이 반에 담을 학생이 없습니다.');
            }).catch(function (error) { notify(error.message); });
    }

    function mergeStudents(items) {
        var byId = {};
        (state.students || []).forEach(function (item) { byId[item.row_id] = item; });
        items.forEach(function (item) { byId[item.row_id] = item; });
        state.students = Object.keys(byId).map(function (key) { return byId[key]; });
        state.students.sort(function (left, right) {
            return String(left.name || '').localeCompare(String(right.name || ''), 'ko');
        });
    }

    function pickedIds() {
        return (state.picked || []).map(function (item) { return item.row_id; });
    }

    function pickStudent(rowId, on) {
        var picked = (state.picked || []).filter(function (item) { return item.row_id !== rowId; });
        if (on) {
            var found = (state.students || []).filter(function (item) { return item.row_id === rowId; })[0];
            if (found) picked.push(found);
        }
        state.picked = picked;
    }

    function renderDeployStudents() {
        var list = el('quiz-student-list');
        if (!list) return;
        var query = ((el('quiz-student-search') || {}).value || '').trim();
        var picked = pickedIds();
        var items = (state.students || []).filter(function (item) {
            if (!query) return true;
            var classes = (item.class_names || []).join(' ');
            return (item.name || '').indexOf(query) !== -1 || (item.grade || '').indexOf(query) !== -1
                || classes.indexOf(query) !== -1;
        });
        list.innerHTML = '';
        if (!items.length) {
            list.appendChild(make('div', 'quiz-empty', query ? '찾는 학생이 없습니다.' : '학생이 없습니다.'));
            return;
        }
        items.forEach(function (item) {
            var row = make('button', 'quiz-student-item' + (picked.indexOf(item.row_id) !== -1 ? ' on' : ''));
            row.type = 'button';
            row.setAttribute('aria-pressed', picked.indexOf(item.row_id) !== -1 ? 'true' : 'false');
            row.appendChild(make('span', 'quiz-student-check'));
            var text = make('span', 'quiz-student-text');
            text.appendChild(make('b', null, item.name || '이름 없음'));
            text.appendChild(make('i', null,
                [item.grade, (item.class_names || []).join('·')].filter(Boolean).join(' · ') || '반 없음'));
            row.appendChild(text);
            if (item.is_class_ended) row.appendChild(make('em', 'quiz-student-badge', '수업 종료'));
            else if (item.is_paused) row.appendChild(make('em', 'quiz-student-badge paused', '휴강'));
            row.addEventListener('click', function () {
                pickStudent(item.row_id, picked.indexOf(item.row_id) === -1);
                renderDeployStudents();
                renderPickedStudents();
            });
            list.appendChild(row);
        });
    }

    function renderPickedStudents() {
        var picked = state.picked || [];
        var count = el('quiz-deploy-count');
        if (count) count.textContent = picked.length + '명';
        var list = el('quiz-deploy-picked-list');
        if (list) {
            list.innerHTML = '';
            picked.forEach(function (item) {
                var chip = make('span', 'quiz-picked-chip');
                chip.appendChild(make('b', null, item.name || '이름 없음'));
                var remove = make('button', 'quiz-picked-remove', '×');
                remove.type = 'button';
                remove.setAttribute('aria-label', (item.name || '학생') + ' 빼기');
                remove.addEventListener('click', function () {
                    pickStudent(item.row_id, false);
                    renderDeployStudents();
                    renderPickedStudents();
                });
                chip.appendChild(remove);
                list.appendChild(chip);
            });
        }
        var box = el('quiz-deploy-picked');
        if (box) {
            box.textContent = picked.length
                ? (picked.length === 1 ? picked[0].name : picked.length + '명의 학생')
                : '학생을 골라 주세요';
            box.classList.toggle('active', !!picked.length);
        }
        var start = el('btn-quiz-start-deploy');
        if (start) start.disabled = !picked.length;
    }

    function searchDeployStudents(query) {
        var url = '/api/user/quizzes/' + state.setId + '/students';
        if (query && query.trim()) url += '?q=' + encodeURIComponent(query.trim());
        api(url).then(function (data) {
            mergeStudents(data.items || []);
            renderDeployStudents();
        }).catch(function (error) { notify(error.message); });
    }

    /* 링크를 몇 분 열어 둘지. 닫는 때 선택값을 그대로 쓴다. */
    function deployCloseMinutes() {
        return Number((el('quiz-deploy-minutes') || {}).value || 10080);
    }

    /* 닫힐 시각을 '오늘 오후 8:20'처럼 적는다. */
    function closeTimeText(minutes) {
        var at = new Date(Date.now() + minutes * 60000);
        var now = new Date();
        var sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth()
            && at.getDate() === now.getDate();
        var hour = at.getHours() % 12;
        if (!hour) hour = 12;
        var minute = at.getMinutes();
        return (sameDay ? '오늘 ' : (at.getMonth() + 1) + '/' + at.getDate() + ' ')
            + (at.getHours() < 12 ? '오전 ' : '오후 ') + hour + ':'
            + (minute < 10 ? '0' + minute : minute);
    }

    /* 풀이 시간 표시. 0이면 제한 없음이다. */
    function timeLimitLabel(minutes) {
        var value = minutes === undefined || minutes === null ? 5 : Number(minutes);
        return value > 0 ? value + '분' : '제한 없음';
    }

    /* 닫는 때가 언제인지, 풀이 시간보다 짧지 않은지 알려 준다. */
    function renderDeployCloseHint() {
        var hint = el('quiz-deploy-close-hint');
        if (!hint) return;
        var minutes = deployCloseMinutes();
        var raw = (state.set || {}).time_limit_minutes;
        var limit = raw === undefined || raw === null ? 5 : Number(raw);
        if (!(limit > 0)) {
            hint.textContent = '링크는 ' + closeTimeText(minutes) + '에 닫힙니다. 풀이 시간은 제한이 없습니다.';
            hint.classList.remove('is-warn');
            return;
        }
        var tooShort = minutes < limit;
        hint.textContent = '링크는 ' + closeTimeText(minutes) + '에 닫힙니다. '
            + (tooShort
                ? '풀이 ' + limit + '분보다 짧아 학생이 끝까지 못 풀 수 있습니다.'
                : '익명으로 받는 링크도 같은 때 닫힙니다.');
        hint.classList.toggle('is-warn', tooShort);
    }

    /* 이번에 낼 때 붙일 설문. 문제지와 상관없이 배포할 때마다 고른다. */
    function renderDeploySurvey() {
        var select = el('quiz-deploy-survey');
        if (!select) return;
        var set = state.set || {};
        var previous = select.dataset.filled === '1' ? Number(select.value) : 0;
        select.innerHTML = '';
        var none = make('option', null, '설문 없음');
        none.value = '0';
        select.appendChild(none);
        ((set.survey_options) || []).forEach(function (item) {
            var option = make('option', null, item.title + ' (' + item.question_count + '문항)');
            option.value = String(item.id);
            select.appendChild(option);
        });
        var wanted = Array.prototype.some.call(select.options, function (option) {
            return Number(option.value) === previous;
        }) ? previous : 0;
        select.value = String(wanted);
        select.dataset.filled = '1';
        renderDeploySummary();
    }

    /* 배포 요약: 문항·풀이 시간과 이번에 붙일 설문을 함께 보여 준다. */
    function renderDeploySummary() {
        var summary = el('quiz-deploy-summary');
        if (!summary || !state.set) return;
        var select = el('quiz-deploy-survey');
        var surveyId = select ? Number(select.value) || 0 : 0;
        var surveyLabel = '';
        if (surveyId && select) {
            surveyLabel = Array.prototype.filter.call(select.options, function (option) {
                return Number(option.value) === surveyId;
            }).map(function (option) {
                return option.textContent;
            })[0] || '';
            surveyLabel = ' · 설문 ' + surveyLabel.replace(/\s*\(\d+문항\)$/, '') + ' 먼저';
        }
        summary.textContent = (state.set.level_label ? state.set.level_label + ' · ' : '')
            + '문항 ' + (state.set.questions || []).length + '개'
            + ' · 풀이 ' + timeLimitLabel(state.set.time_limit_minutes)
            + (surveyId ? surveyLabel : ' · 설문 없음');
    }

    function deploySurveyId() {
        var select = el('quiz-deploy-survey');
        return select ? (Number(select.value) || 0) : 0;
    }

    /* 낼 때 고르는 상단 배너. 배너는 이미지로 올려 두고 링크를 낼 때마다 고른다. */
    function renderDeployBanner() {
        var select = el('quiz-deploy-banner');
        if (!select) return;
        var previous = select.dataset.filled === '1' ? Number(select.value) : 0;
        select.innerHTML = '';
        var none = make('option', null, '배너 없음');
        none.value = '0';
        select.appendChild(none);
        (state.banners || []).forEach(function (item) {
            var option = make('option', null, item.title || ('배너 #' + item.id));
            option.value = String(item.id);
            select.appendChild(option);
        });
        var wanted = Array.prototype.some.call(select.options, function (option) {
            return Number(option.value) === previous;
        }) ? previous : 0;
        select.value = String(wanted);
        select.dataset.filled = '1';
        renderDeployBannerPreview();
    }

    function deployBannerId() {
        var select = el('quiz-deploy-banner');
        return select ? (Number(select.value) || 0) : 0;
    }

    function renderDeployBannerPreview() {
        var box = el('quiz-deploy-banner-preview');
        if (!box) return;
        var picked = (state.banners || []).filter(function (item) {
            return item.id === deployBannerId();
        })[0];
        var img = box.querySelector('img');
        if (!picked || !picked.url) {
            box.classList.add('hidden');
            if (img) img.removeAttribute('src');
            return;
        }
        if (img) img.src = picked.url;
        box.classList.remove('hidden');
    }

    /* 올린 배너 파일은 목록 맨 위에 붙고, 그 배너가 바로 선택된다. */
    function uploadBanner(file) {
        if (!file) return;
        var form = new FormData();
        form.append('file', file);
        var headers = {};
        var token = localStorage.getItem('token');
        if (token) headers.Authorization = 'Bearer ' + token;
        notify('배너를 올리는 중입니다.');
        fetch('/api/user/quiz-banners', { method: 'POST', headers: headers, body: form })
            .then(function (res) {
                return res.text().then(function (text) {
                    var body = {};
                    if (text) { try { body = JSON.parse(text); } catch (error) { body = {}; } }
                    if (!res.ok) throw new Error(body.detail || '배너를 올리지 못했습니다.');
                    return body;
                });
            })
            .then(function (item) {
                state.banners = [item].concat(state.banners || []);
                renderDeployBanner();
                var select = el('quiz-deploy-banner');
                if (select) select.value = String(item.id);
                renderDeployBannerPreview();
                notify('배너를 올렸습니다.');
            })
            .catch(function (error) { notify(error.message); });
    }

    function startDeploy() {
        var ids = pickedIds();
        if (!ids.length) { notify('문제지를 낼 학생을 골라 주세요.'); return; }
        var minutes = deployCloseMinutes();
        api('/api/user/quizzes/' + state.setId + '/deploy', {
            method: 'POST',
            body: JSON.stringify({ student_ids: ids, minutes: minutes,
                survey_id: deploySurveyId(), banner_id: deployBannerId() })
        }).then(function (deployment) {
            state.deployment = deployment;
            go('quiz-live');
        }).catch(function (error) { notify(error.message); });
    }

    /* 수업에 내지 않고 이름·시험 일자만 적고 풀 수 있는 링크를 만든다.
       명단에 없는 사람(새 학생·체험 응시)의 결과는 익명 시험 기록에 남긴다. */
    function startOpenDeploy() {
        if (!state.setId) { go('quiz-list'); return; }
        api('/api/user/quizzes/' + state.setId + '/open', {
            method: 'POST',
            body: JSON.stringify({ class_id: 0, minutes: deployCloseMinutes(),
                survey_id: deploySurveyId(), banner_id: deployBannerId() })
        }).then(function (deployment) {
            state.deployment = Object.assign({}, deployment, { mode: 'open' });
            go('quiz-live');
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 교실 진행 */

    function loadLive() {
        if (!state.deployment) { go('quiz-list'); return; }
        stopTimers();
        var deployment = state.deployment;
        var isOpen = deployment.mode === 'open';
        el('quiz-live-title').textContent = isOpen
            ? '익명 응시 링크'
            : deployment.mode === 'students'
                ? (deployment.class_name || '고른 학생') + ' · 응시 링크'
                : (deployment.class_name || '') + ' · 수업 마무리';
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
            var total = data.total_count || data.student_count || 0;
            el('quiz-live-count').textContent = String(data.submitted);
            el('quiz-live-total').textContent = data.mode === 'open' ? '명' : '/ ' + total;
            var percent = total ? Math.round((data.submitted / total) * 100) : 0;
            el('quiz-live-progress').style.width = percent + '%';
            var roster = el('quiz-live-roster');
            roster.innerHTML = '';
            (data.roster || []).forEach(function (student) {
                var item = make('span', 'quiz-live-student' + (student.submitted ? ' done' : '') + (student.anonymous ? ' anon' : ''), student.name);
                roster.appendChild(item);
            });
            state.deployment.remaining = data.remaining_sec;
            state.deployment.syncedAt = Date.now();
            // 설문을 낸 사람이 몇 명인지도 함께 보여 준다.
            if (data.survey) {
                el('quiz-live-sub').textContent = (state.set ? state.set.title : '')
                    + ' · 설문 ' + data.survey.question_count + '문항 · 설문 낸 사람 '
                    + data.survey.response_count + '명';
            }
            if (data.status !== 'active') {
                el('quiz-live-timer').textContent = data.status === 'closed' ? '닫힘' : '시간 종료';
                stopTimers();
            }
            updateTimer();
        }).catch(function (error) {
            el('quiz-live-info').textContent = error.message;
        });
    }

    /* 남은 시간을 1시간·하루 단위까지 보여 준다. */
    function liveRemainingText(left) {
        var minutes = Math.floor(left / 60);
        var seconds = left % 60;
        if (minutes >= 1440) {
            return Math.floor(minutes / 1440) + '일 '
                + Math.floor((minutes % 1440) / 60) + '시간';
        }
        if (minutes >= 60) {
            return Math.floor(minutes / 60) + '시간 ' + (minutes % 60) + '분';
        }
        return (minutes < 10 ? '0' + minutes : minutes) + ':'
            + (seconds < 10 ? '0' + seconds : seconds);
    }

    function updateTimer() {
        var remaining = state.deployment ? state.deployment.remaining : 0;
        if (remaining === undefined) return;
        var left = Math.max(0, remaining - Math.floor((Date.now() - (state.deployment.syncedAt || Date.now())) / 1000));
        el('quiz-live-timer').textContent = '남은 시간 ' + liveRemainingText(left);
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
        stopTimers();
        var setId = state.setId || (state.set && state.set.id)
            || (state.results && state.results.set_id) || null;
        if (!setId) { go('quiz-list'); return; }
        state.setId = setId;
        var wantedId = state.resultsDeploymentId || (state.deployment && state.deployment.id) || null;
        api('/api/user/quizzes/' + setId + '/deployments').then(function (data) {
            var items = data.items || [];
            if (!items.length) {
                notify('아직 배포한 결과가 없습니다.');
                go('quiz-list');
                return;
            }
            state.usages = items;
            var chosen = pickDeployment(items, wantedId);
            renderDeploymentPicker(items, chosen.id);
            showDeployment(chosen);
        }).catch(function (error) {
            notify(error.message);
            go('quiz-list');
        });
    }

    /* 지난 배포 중 처음 보여 줄 것을 고른다.
       응답이 있는 가장 최근 배포 → 가장 최근 수업 배포 → 가장 최근 배포 순서다. */
    function pickDeployment(items, wantedId) {
        var found = null;
        if (wantedId) {
            items.forEach(function (item) { if (item.id === wantedId) found = item; });
        }
        if (found) return found;
        var answered = items.filter(function (item) { return item.attempts > 0; });
        if (answered.length) return answered[0];
        var classItems = items.filter(function (item) { return item.class_id > 0; });
        return classItems.length ? classItems[0] : items[0];
    }

    function deploymentTeacher(item) {
        return item ? (item.teacher_name || item.teacher_username || '') : '';
    }

    /* 선택 상자에서는 연도를 빼고 월-일 시:분만 보여 준다. */
    function shortDateTime(value) {
        if (!value) return '-';
        return String(value).slice(5, 16).replace('T', ' ');
    }

    function deploymentLabel(item) {
        var where = item.mode === 'open' ? '익명 응시'
            : item.mode === 'students' ? (item.class_name || '학생 선택')
            : item.mode === 'preview' ? '테스트 풀기'
            : (item.class_name || '수업');
        var who = isStaff() ? deploymentTeacher(item) : '';
        var version = item.version_no
            ? ' · ' + item.version_no + '차 버전' + (item.question_count ? ' ' + item.question_count + '문항' : '')
            : '';
        return shortDateTime(item.created_at) + (who ? ' · ' + who : '') + ' · ' + where + version
            + ' · 제출 ' + (item.attempts || 0) + '건';
    }

    function renderDeploymentPicker(items, selectedId) {
        var wrap = el('quiz-results-pick-wrap');
        var select = el('quiz-results-deployment');
        if (!wrap || !select) return;
        select.innerHTML = '';
        items.forEach(function (item) {
            var option = make('option', null, deploymentLabel(item));
            option.value = String(item.id);
            select.appendChild(option);
        });
        select.value = String(selectedId);
        wrap.classList.toggle('hidden', items.length < 2);
    }

    function showDeployment(item) {
        if (!item || !item.id) return;
        state.resultsDeploymentId = item.id;
        state.deployment = { id: item.id, class_name: item.class_name || '' };
        loadDeploymentResults(item.id);
    }

    function loadDeploymentResults(deploymentId) {
        api('/api/user/quiz-deployments/' + deploymentId + '/results').then(function (data) {
            state.results = data;
            el('quiz-results-title').textContent = data.set_title || '문제지 결과';
            var owner = isStaff()
                ? deploymentTeacher((state.usages || []).filter(function (item) {
                    return item.id === data.id;
                })[0])
                : '';
            el('quiz-results-sub').textContent = (data.class_name || '') + (owner ? ' · ' + owner : '')
                + ' · ' + formatDateTime(data.created_at)
                + (data.version_no ? ' · ' + data.version_no + '차 버전 ' + data.question_count + '문항' : '');
            renderResultsVersionNote(data);
            renderResultsMatrix(data);
            renderResultsSurvey(data);
            applyResultsView();
            var total = (data.student_count || 0) + (data.anonymous_count || 0);
            el('quiz-stat-submitted').textContent = data.submitted + ' / ' + total;
            el('quiz-stat-average').textContent = data.average + ' / ' + data.max_score;
            el('quiz-stat-duration').textContent = formatDuration(data.average_duration_sec);
            var hardest = (data.questions || []).filter(function (item) { return item.total > 0; })
                .slice()
                .sort(function (a, b) { return (a.correct / (a.total || 1)) - (b.correct / (b.total || 1)); })[0];
            el('quiz-stat-hard').textContent = hardest
                ? (data.questions.indexOf(hardest) + 1) + '번 ' + Math.round((hardest.correct / (hardest.total || 1)) * 100) + '%'
                : '-';

            var body = el('quiz-results-body');
            body.innerHTML = '';
            (data.students || []).forEach(function (student) {
                var tr = make('tr');
                var nameCell = make('td', 'quiz-name-cell');
                nameCell.appendChild(make('span', null, student.name));
                if (student.anonymous) nameCell.appendChild(make('span', 'quiz-status anon', '익명'));
                if (student.anonymous && student.exam_date) {
                    nameCell.appendChild(make('small', 'quiz-anon-meta', ' · ' + student.exam_date));
                }
                tr.appendChild(nameCell);
                tr.appendChild(make('td', null, student.submitted_at ? formatDateTime(student.submitted_at) : '-'));
                tr.appendChild(make('td', null, student.submitted ? formatDuration(student.duration_sec) : '-'));
                tr.appendChild(make('td', null, student.submitted ? (student.score + ' / ' + student.max_score) : '-'));
                var statusCell = make('td');
                statusCell.appendChild(make('span', 'quiz-status ' + (student.submitted ? 'done' : 'none'),
                    student.submitted ? '제출' : '미제출'));
                tr.appendChild(statusCell);
                var actionCell = make('td', 'quiz-row-actions');
                if (student.submitted && student.attempt_id) {
                    var button = make('button', 'btn btn-sm btn-outline', '응답 보기');
                    button.type = 'button';
                    button.addEventListener('click', function () {
                        openAttempt(student.attempt_id, student.name);
                    });
                    actionCell.appendChild(button);
                }
                tr.appendChild(actionCell);
                body.appendChild(tr);
            });
            if (!(data.students || []).length) {
                body.innerHTML = '<tr><td colspan="6" class="quiz-empty">이 배포에는 응답 기록이 없습니다.'
                    + (state.usages.length > 1 ? ' 위의 <b>배포 이력</b>에서 다른 때를 골라 보세요.' : '')
                    + '</td></tr>';
            }

            var stats = el('quiz-question-stats');
            stats.innerHTML = '';
            (data.questions || []).forEach(function (question, index) {
                var row = make('div', 'quiz-qstat');
                row.appendChild(make('span', 'quiz-qstat-label', (index + 1) + '. ' + question.type_label));
                var track = make('span', 'quiz-qstat-track');
                var fill = make('i');
                var rate = question.total ? Math.round((question.correct / question.total) * 100) : 0;
                fill.style.width = rate + '%';
                if (rate < 70) fill.className = 'low';
                track.appendChild(fill);
                row.appendChild(track);
                row.appendChild(make('span', 'quiz-qstat-value', question.total ? rate + '%' : '0%'));
                stats.appendChild(row);
            });
        }).catch(function (error) { notify(error.message); });
    }

    /* 결과를 남긴 뒤에 문제를 늘리거나 줄였으면, 이 링크가 그때 문항 기준임을 분명히 알린다. */
    /* 결과 보기 방식: 학생 한 명씩(기본), 문항별 답안표, 풀기 전 설문. */
    function setResultsView(view) {
        if (view === 'questions' || view === 'survey') state.resultsView = view;
        else state.resultsView = 'students';
        applyResultsView();
    }

    function applyResultsView() {
        var view = state.resultsView;
        var studentsView = el('quiz-results-students-view');
        var matrixView = el('quiz-results-matrix-view');
        var surveyView = el('quiz-results-survey-view');
        if (studentsView) studentsView.classList.toggle('hidden', view !== 'students');
        if (matrixView) matrixView.classList.toggle('hidden', view !== 'questions');
        if (surveyView) surveyView.classList.toggle('hidden', view !== 'survey');
        document.querySelectorAll('#view-quiz-results .quiz-view-btn').forEach(function (button) {
            var active = button.getAttribute('data-quiz-view') === view;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    }

    /* 문항별 답안표: 행이 문항, 열이 학생. CSV와 같은 모양을 화면에서 본다. */
    function renderResultsMatrix(data) {
        var head = el('quiz-matrix-head');
        var body = el('quiz-matrix-body');
        if (!head || !body) return;
        var students = data.students || [];
        var questions = data.questions || [];
        if (!questions.length) {
            head.innerHTML = '<th>문제</th>';
            body.innerHTML = '<tr><td class="quiz-empty">이 배포에는 문항 정보가 없습니다.</td></tr>';
            return;
        }
        head.innerHTML = '';
        ['번호', '문제', '정답'].forEach(function (label) {
            var th = make('th', label === '문제' ? 'quiz-matrix-question' : (label === '번호' ? 'quiz-matrix-no' : null), label);
            head.appendChild(th);
        });
        students.forEach(function (student) {
            var th = make('th', 'quiz-matrix-student');
            th.appendChild(make('span', null, student.name || '이름 없음'));
            if (student.anonymous) th.appendChild(make('small', 'quiz-anon-meta', ' 익명'));
            if (!student.submitted) th.appendChild(make('small', 'quiz-anon-meta', ' 미제출'));
            head.appendChild(th);
        });
        head.appendChild(make('th', 'quiz-matrix-rate', '정답률'));

        body.innerHTML = '';
        questions.forEach(function (question, index) {
            var tr = make('tr');
            tr.appendChild(make('td', 'quiz-matrix-no', String(index + 1)));
            var promptCell = make('td', 'quiz-matrix-question', question.prompt);
            promptCell.title = question.prompt;
            tr.appendChild(promptCell);
            tr.appendChild(make('td', 'quiz-matrix-answer', expectedText(question)));
            students.forEach(function (student) {
                var detail = (student.detail || {})[String(question.id)];
                var given = (student.answers || {})[String(question.id)];
                var text = answerText(question, given);
                var cell = make('td', 'quiz-answer-cell');
                if (!student.submitted) {
                    cell.classList.add('is-empty');
                    cell.textContent = '';
                } else if (!text) {
                    cell.classList.add('is-empty');
                    cell.textContent = '응답 없음';
                } else {
                    var correct = detail ? detail.correct : null;
                    if (correct === true) {
                        cell.classList.add('is-correct');
                        cell.appendChild(make('span', 'quiz-answer-mark', '○'));
                    } else if (correct === false) {
                        cell.classList.add('is-wrong');
                        cell.appendChild(make('span', 'quiz-answer-mark', '×'));
                    }
                    cell.appendChild(make('span', null, text));
                }
                tr.appendChild(cell);
            });
            tr.appendChild(make('td', 'quiz-matrix-rate',
                question.total ? Math.round((question.correct / question.total) * 100) + '%' : ''));
            body.appendChild(tr);
        });

        // 맨 아래에는 학생별 점수를 붙여 한눈에 비교한다.
        var scoreRow = make('tr', 'quiz-matrix-total');
        scoreRow.appendChild(make('td', 'quiz-matrix-no', ''));
        scoreRow.appendChild(make('td', 'quiz-matrix-question', '점수'));
        scoreRow.appendChild(make('td', 'quiz-matrix-answer', ''));
        students.forEach(function (student) {
            scoreRow.appendChild(make('td', 'quiz-matrix-student-score',
                student.submitted ? (student.score + ' / ' + student.max_score) : ''));
        });
        scoreRow.appendChild(make('td', 'quiz-matrix-rate', ''));
        body.appendChild(scoreRow);
    }

    function renderResultsVersionNote(data) {
        var note = el('quiz-results-version-note');
        if (!note) return;
        var parts = [];
        if (data.version_no) {
            parts.push('이 링크로 낸 응답은 낼 때의 ' + data.version_no + '차 버전(' + data.question_count + '문항) 기준입니다.');
        }
        if (data.questions_changed || (data.version_no && data.current_question_count !== data.question_count)) {
            parts.push('지금 문제지는 ' + data.current_question_count + '문항'
                + (data.current_version_no ? ' · ' + data.current_version_no + '차 버전' : '')
                + '이라, 바뀐 문제로 내려면 사용하기로 새 링크를 만들어 주세요.');
        }
        note.textContent = parts.join(' ');
        note.classList.toggle('hidden', !parts.length);
    }

    function openAttempt(attemptId, name) {
        api('/api/user/quiz-deployments/' + state.deployment.id + '/attempts/' + attemptId).then(function (data) {
            el('quiz-attempt-title').textContent = (data.student_name || name) + ' 응답';
            el('quiz-attempt-sub').textContent = '제출 ' + formatDateTime(data.submitted_at)
                + ' · 풀기 시간 ' + formatDuration(data.duration_sec)
                + ' · 점수 ' + data.score + '/' + data.max_score;
            var meta = el('quiz-attempt-meta');
            if (meta) {
                var metaParts = [];
                if (data.exam_date) metaParts.push('시험 일자 ' + data.exam_date);
                if (data.version_no) metaParts.push(data.version_no + '차 버전 기준');
                if (data.linked_student_name) metaParts.push('연결된 학생 ' + data.linked_student_name);
                meta.textContent = metaParts.join(' · ');
            }
            var body = el('quiz-attempt-body');
            body.innerHTML = '';
            (data.questions || []).forEach(function (question, index) {
                var item = make('div', 'quiz-attempt-item');
                var head = make('div', 'quiz-attempt-head-row');
                head.appendChild(make('b', null, (index + 1) + '. ' + question.prompt));
                if (question.in_current_set === false) {
                    head.appendChild(make('span', 'quiz-status none', '지금 문제지에 없음'));
                }
                if (question.correct === true) head.appendChild(make('span', 'quiz-status done', '정답'));
                else if (question.correct === false) head.appendChild(make('span', 'quiz-status none', '오답'));
                else head.appendChild(make('span', 'quiz-status none', '오답'));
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

    function csvCell(value) {
        return '"' + String(value === undefined || value === null ? '' : value).replace(/"/g, '""') + '"';
    }

    function csvAnswerText(question, given) {
        return answerText(question, given);
    }

    /* 답을 화면·CSV에 쓸 문구로 푼다. */
    function answerText(question, given) {
        if (given === undefined || given === null || given === '') return '';
        if (question.type === 'choice' && (question.options || []).length) {
            var index = typeof given === 'number' ? given : Number(given);
            if (question.options[index] !== undefined) return question.options[index];
        }
        if (Array.isArray(given)) return given.join(' · ');
        if (typeof given === 'object') {
            return Object.keys(given)
                .sort(function (left, right) { return Number(left) - Number(right); })
                .map(function (key) { return given[key]; }).join(' · ');
        }
        return String(given);
    }

    /* 정답을 보여 줄 문구 (순서 문항은 옳은 순서) */
    function expectedText(question) {
        if (question.type === 'order') return (question.options || []).join(' → ');
        return answerText(question, question.answer);
    }

    function csvExpectedText(question) {
        return expectedText(question);
    }

    /* CSV는 행이 문항, 열이 학생인 답안표로 저장한다. */
    function saveCsv() {
        if (!state.results) return;
        var results = state.results;
        var students = results.students || [];
        var questions = results.questions || [];
        var rows = [['번호', '문제', '정답'].concat(students.map(function (student) {
            return (student.name || '이름 없음') + (student.anonymous ? ' (익명)' : '');
        })).concat(['정답률'])];

        questions.forEach(function (question, index) {
            var line = [index + 1, question.prompt, csvExpectedText(question)];
            students.forEach(function (student) {
                line.push(csvAnswerText(question, (student.answers || {})[String(question.id)]));
            });
            line.push(question.total ? Math.round((question.correct / question.total) * 100) + '%' : '');
            rows.push(line);
        });

        rows.push(['', '점수', ''].concat(students.map(function (student) {
            return student.submitted ? (student.score + ' / ' + student.max_score) : '';
        })).concat(['']));
        rows.push(['', '제출 시각', ''].concat(students.map(function (student) {
            return student.submitted_at || '';
        })).concat(['']));
        rows.push(['', '풀기 시간(초)', ''].concat(students.map(function (student) {
            return student.submitted ? (student.duration_sec || 0) : '';
        })).concat(['']));

        var csv = rows.map(function (row) {
            return row.map(csvCell).join(',');
        }).join('\r\n');
        var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = (results.set_title || 'quiz') + '_답안표.csv';
        link.click();
        URL.revokeObjectURL(link.href);
    }

    /* ------------------------------------------------------------ 연결 */

    /* ------------------------------------------------------------ AI에게 맡기기 */

    function buildAiRequest() {
        var book = (el('quiz-ai-book').value || '').trim();
        var className = (el('quiz-ai-class').value || '').trim();
        var count = Number(el('quiz-ai-count').value || 8);
        var lines = ['꿈꾸는봄결 문제지를 만들어 주세요.', '도서: ' + (book || '(도서명을 적어 주세요)')];
        if (className) lines.push('수업: ' + className);
        lines.push('문항: ' + count + '개 (객관식·짝 연결·빈칸 채우기·순서 배열)');
        lines.push('짧은 답·서술형은 쓰지 말아 주세요.');
        if (el('quiz-ai-survey') && el('quiz-ai-survey').checked) {
            lines.push('설문: 문제를 풀기 전에 낼 설문 3문항을 초안 맨 끝에 붙여 주세요.');
            lines.push('설문 문항은 하나 고르기·여러 개 고르기·1~5 단계·한 줄 쓰기 네 가지로 쓰고, 정답은 쓰지 마세요.');
        }
        lines.push('초안 규칙: ' + window.location.origin + '/quiz-guide');
        if (className) lines.push('만든 뒤에 그 수업에 배포해서 학생 링크까지 주세요.');
        return lines.join('\n');
    }

    function refreshAiRequest() {
        el('quiz-ai-request').value = buildAiRequest();
    }

    function openAiRequest() {
        var dialog = el('quiz-ai-dialog');
        if (!dialog) return;
        if (!el('quiz-ai-book').value) {
            el('quiz-ai-book').value = (el('quiz-search-q') || {}).value || '';
        }
        refreshAiRequest();
        if (dialog.showModal) dialog.showModal();
    }

    function copyAiRequest() {
        var text = el('quiz-ai-request').value;
        if (!text) return;
        var done = function () { notify('요청 문구를 복사했습니다. 어사이드에게 붙여 넣으세요.'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(function () {
                el('quiz-ai-request').select();
                notify('요청 문구를 선택했습니다. 직접 복사해 주세요.');
            });
        } else {
            el('quiz-ai-request').select();
            notify('요청 문구를 선택했습니다. 직접 복사해 주세요.');
        }
    }

    /* ------------------------------------------------------------ 도서 연결 */

    function renderBookBadge(set) {
        var badge = el('quiz-book-badge');
        var input = el('quiz-editor-book');
        if (!badge || !input) return;
        var linked = !!(set && set.book_linked);
        input.value = (set && set.book_title) || '';
        badge.dataset.linked = linked ? '1' : '0';
        badge.textContent = linked ? '도서 연결됨' : '미연결';
        badge.title = linked
            ? '도서 목록의 도서와 연결되어 있습니다. 나중에 도서별로 문제지를 찾을 수 있습니다.'
            : '도서 목록에서 도서를 고르면 연결됩니다.';
    }

    function openBookPicker() {
        var dialog = el('quiz-book-dialog');
        if (!dialog) return;
        el('quiz-book-search').value = (state.set && state.set.book_title) || '';
        searchBooks();
        if (dialog.showModal) dialog.showModal();
    }

    function searchBooks() {
        var query = (el('quiz-book-search').value || '').trim();
        var box = el('quiz-book-results');
        box.innerHTML = '<div class="quiz-empty">도서를 찾는 중입니다…</div>';
        api('/api/user/picker/books?q=' + encodeURIComponent(query)).then(function (data) {
            var books = (data.books || []).concat(data.recent_books || []);
            var seen = {};
            state.books = books.filter(function (book) {
                var key = String(book.row_id || book.Id);
                if (seen[key]) return false;
                seen[key] = true;
                return true;
            });
            renderBookResults();
        }).catch(function (error) {
            box.innerHTML = '<div class="quiz-empty">' + error.message + '</div>';
        });
    }

    function renderBookResults() {
        var box = el('quiz-book-results');
        box.innerHTML = '';
        if (!state.books || !state.books.length) {
            box.appendChild(make('div', 'quiz-empty', '찾는 도서가 없습니다.'));
            return;
        }
        var current = state.set && state.set.book_id;
        state.books.forEach(function (book) {
            var bookId = book.Id || book.row_id;
            var row = make('button', 'quiz-book-row' + (String(bookId) === String(current) ? ' active' : ''));
            row.type = 'button';
            row.appendChild(make('b', null, book.Title || '(제목 없음)'));
            var meta = [book.Author, book.Publisher].filter(Boolean).join(' · ');
            if (meta) row.appendChild(make('span', null, meta));
            row.addEventListener('click', function () { pickBook(book); });
            box.appendChild(row);
        });
    }

    function pickBook(book) {
        if (!state.set) return;
        state.set.book_id = book.Id || book.row_id;
        state.set.book_title = book.Title || '';
        state.set.book_linked = true;
        renderBookBadge(state.set);
        var dialog = el('quiz-book-dialog');
        if (dialog && dialog.close) dialog.close();
        saveMeta();
        notify('도서를 연결했습니다.');
    }

    function clearBook() {
        if (!state.set) return;
        state.set.book_id = null;
        state.set.book_title = '';
        state.set.book_linked = false;
        renderBookBadge(state.set);
        var dialog = el('quiz-book-dialog');
        if (dialog && dialog.close) dialog.close();
        saveMeta();
        notify('도서 연결을 해제했습니다.');
    }

    /* ------------------------------------------------------------ 테스트로 풀기 */

    function startPreview() {
        if (!state.setId) return;
        api('/api/user/quizzes/' + state.setId + '/preview', { method: 'POST' }).then(function (data) {
            notify('테스트 링크를 열었습니다. 응답은 기록되지 않습니다.');
            window.open(data.url, '_blank', 'noopener');
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 문제 버전 */

    function renderVersionBadge(data) {
        var badge = el('quiz-version-badge');
        if (badge) badge.textContent = String(data.version_no || 0);
        var button = el('btn-quiz-versions');
        if (!button) return;
        if (!data.version_no) button.title = '아직 낸 적이 없어 버전이 없습니다.';
        else if (data.has_unversioned_changes) {
            button.title = '문항을 고쳤습니다. 다시 내면 ' + (data.version_no + 1) + '차 버전이 됩니다.';
        } else {
            button.title = '마지막으로 낸 ' + data.version_no + '차 버전과 문항이 같습니다.';
        }
    }

    function openVersions() {
        if (!state.setId) { go('quiz-list'); return; }
        var dialog = el('quiz-versions-dialog');
        var list = el('quiz-versions-list');
        var note = el('quiz-versions-note');
        list.textContent = '불러오는 중…';
        if (note) note.textContent = '';
        api('/api/user/quizzes/' + state.setId + '/versions').then(function (data) {
            state.versions = data.items || [];
            list.innerHTML = '';
            var latest = state.versions[0];
            if (note) {
                if (data.changed_since_latest) {
                    note.textContent = '지금 문제지는 ' + data.question_count + '문항입니다. 마지막 버전과 문항이 달라, 다시 내면 '
                        + ((latest ? latest.version_no : 0) + 1) + '차 버전으로 남습니다.';
                } else if (!latest) {
                    note.textContent = '아직 낸 적이 없어 버전이 없습니다. 배포하면 그때의 문항이 1차 버전으로 남습니다.';
                }
            }
            if (!state.versions.length) {
                list.appendChild(make('div', 'quiz-empty', '버전이 없습니다.'));
            }
            state.versions.forEach(function (item) {
                var row = make('div', 'quiz-version-item');
                var head = make('div', 'quiz-version-head');
                head.appendChild(make('b', null, item.version_no + '차 버전'));
                if (item.is_latest) head.appendChild(make('span', 'quiz-status done', '최근'));
                row.appendChild(head);
                row.appendChild(make('div', 'quiz-version-meta',
                    '문항 ' + item.question_count + '개 · '
                    + formatDateTime(item.created_at) + ' · 배포 ' + item.deployment_count + '회'));
                list.appendChild(row);
            });
            if (dialog && dialog.showModal && !dialog.open) dialog.showModal();
        }).catch(function (error) { notify(error.message); });
    }

    /* ------------------------------------------------------------ 익명 시험 기록 */

    function anonymousFilters() {
        return {
            q: (el('quiz-anon-q') || {}).value || '',
            date_from: (el('quiz-anon-from') || {}).value || '',
            date_to: (el('quiz-anon-to') || {}).value || '',
            set_id: (el('quiz-anon-set') || {}).value || '',
            linked: (el('quiz-anon-linked') || {}).value || ''
        };
    }

    function fillAnonymousSets() {
        var select = el('quiz-anon-set');
        if (!select || select.dataset.filled === '1') return;
        api('/api/user/quizzes').then(function (data) {
            (data.items || []).forEach(function (item) {
                var option = make('option', null, item.title);
                option.value = String(item.id);
                select.appendChild(option);
            });
            select.dataset.filled = '1';
        }).catch(function () {});
    }

    function loadAnonymous(page) {
        stopTimers();
        fillAnonymousSets();
        if (page) state.anonymous.page = page;
        if (!state.anonymous.page) state.anonymous.page = 1;
        state.anonymous.selected = [];
        var filters = anonymousFilters();
        var query = '?page=' + state.anonymous.page + '&limit=' + state.anonymous.limit
            + '&q=' + encodeURIComponent(filters.q.trim())
            + '&date_from=' + encodeURIComponent(filters.date_from)
            + '&date_to=' + encodeURIComponent(filters.date_to)
            + '&linked=' + encodeURIComponent(filters.linked)
            + (filters.set_id ? '&set_id=' + encodeURIComponent(filters.set_id) : '');
        var body = el('quiz-anon-body');
        if (body) body.innerHTML = '<tr><td colspan="8" class="quiz-empty">불러오는 중입니다…</td></tr>';
        api('/api/user/quiz-anonymous' + query).then(function (data) {
            state.anonymous.items = data.items || [];
            state.anonymous.total = data.total || 0;
            renderAnonymous();
        }).catch(function (error) {
            if (body) {
                body.innerHTML = '<tr><td colspan="8" class="quiz-empty">' + error.message + '</td></tr>';
            }
        });
    }

    function syncAnonymousSelection() {
        var button = el('btn-quiz-anon-link');
        if (button) {
            var count = state.anonymous.selected.length;
            button.disabled = !count;
            button.textContent = count ? '선택한 ' + count + '건 학생에 연결' : '선택한 기록 연결';
        }
        var all = el('quiz-anon-check-all');
        if (all) {
            var linkable = (state.anonymous.items || []).filter(function (item) {
                return !item.linked_student_row_id;
            }).length;
            all.checked = !!linkable && state.anonymous.selected.length === linkable;
        }
    }

    function toggleAnonymousItem(attemptId, checked) {
        var selected = state.anonymous.selected.filter(function (id) { return id !== attemptId; });
        if (checked) selected.push(attemptId);
        state.anonymous.selected = selected;
        syncAnonymousSelection();
    }

    function renderAnonymous() {
        var body = el('quiz-anon-body');
        if (!body) return;
        var items = state.anonymous.items || [];
        body.innerHTML = '';
        if (!items.length) {
            body.innerHTML = '<tr><td colspan="8" class="quiz-empty">조건에 맞는 익명 시험 기록이 없습니다.</td></tr>';
        }
        items.forEach(function (item) {
            var tr = make('tr');
            var selectCell = make('td', 'quiz-col-select');
            if (!item.linked_student_row_id) {
                var checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.className = 'quiz-anon-check';
                checkbox.setAttribute('aria-label', item.name + ' 익명 시험 기록 선택');
                checkbox.addEventListener('change', function () {
                    toggleAnonymousItem(item.attempt_id, checkbox.checked);
                });
                selectCell.appendChild(checkbox);
            }
            tr.appendChild(selectCell);
            tr.appendChild(make('td', 'quiz-name-cell', item.name));
            tr.appendChild(make('td', null, item.exam_date || '-'));
            var setCell = make('td');
            setCell.appendChild(make('span', null, item.set_title || ''));
            if (item.book_title) setCell.appendChild(make('small', 'quiz-anon-meta', ' · ' + item.book_title));
            tr.appendChild(setCell);
            tr.appendChild(make('td', null, (item.score || 0) + ' / ' + (item.max_score || 0)));
            var submitted = make('td', null, formatDateTime(item.submitted_at));
            if (item.version_no) submitted.title = item.version_no + '차 버전 기준';
            tr.appendChild(submitted);
            var linked = make('td');
            if (item.linked_student_row_id) {
                linked.appendChild(make('span', 'badge badge-success', item.linked_student_name || '학생'));
            } else {
                linked.appendChild(make('span', 'text-muted', '연결 안 됨'));
            }
            tr.appendChild(linked);
            var actions = make('td', 'quiz-row-actions');
            var view = make('button', 'btn btn-sm btn-outline', '응답 보기');
            view.type = 'button';
            view.addEventListener('click', function () {
                state.deployment = { id: item.deployment_id, class_name: item.class_name || '' };
                openAttempt(item.attempt_id, item.name);
            });
            actions.appendChild(view);
            if (item.linked_student_row_id) {
                var unlink = make('button', 'btn btn-sm btn-outline', '연결 해제');
                unlink.type = 'button';
                unlink.addEventListener('click', function () { unlinkAttempt(item); });
                actions.appendChild(unlink);
            } else {
                var link = make('button', 'btn btn-sm btn-primary', '학생 연결');
                link.type = 'button';
                link.addEventListener('click', function () {
                    openStudentPicker('익명 시험 기록 연결', item.name + ' · ' + (item.exam_date || '')
                        + ' · ' + (item.set_title || ''), function (student) {
                            linkAttempts([item.attempt_id], student);
                        });
                });
                actions.appendChild(link);
            }
            tr.appendChild(actions);
            body.appendChild(tr);
        });
        var count = el('quiz-anon-count');
        if (count) count.textContent = '총 ' + state.anonymous.total + '건';
        var pages = Math.max(1, Math.ceil(state.anonymous.total / state.anonymous.limit));
        var pageLabel = el('quiz-anon-page');
        if (pageLabel) pageLabel.textContent = state.anonymous.page + ' / ' + pages;
        var prev = el('btn-quiz-anon-prev');
        var next = el('btn-quiz-anon-next');
        if (prev) prev.disabled = state.anonymous.page <= 1;
        if (next) next.disabled = state.anonymous.page >= pages;
        syncAnonymousSelection();
    }

    function linkAttempts(attemptIds, student) {
        if (!attemptIds || !attemptIds.length) { notify('연결할 기록을 골라 주세요.'); return; }
        api('/api/user/quiz-anonymous/link', {
            method: 'POST',
            body: JSON.stringify({ student_row_id: student.row_id, attempt_ids: attemptIds })
        }).then(function (data) {
            notify((data.student_name || student.name || '학생') + '에 익명 시험 기록 '
                + (data.linked || 0) + '건을 연결했습니다.');
            loadAnonymous();
        }).catch(function (error) { notify(error.message); });
    }

    function unlinkAttempt(item) {
        api('/api/user/quiz-anonymous/unlink', {
            method: 'POST',
            body: JSON.stringify({ attempt_ids: [item.attempt_id] })
        }).then(function () {
            notify('연결을 해제했습니다. 익명 시험 기록은 그대로 남아 있습니다.');
            loadAnonymous();
        }).catch(function (error) { notify(error.message); });
    }

    /* 학생을 이름으로 찾아 고르는 작은 창. 익명 기록 화면과 학생 등록이 같이 쓴다. */
    function openStudentPicker(title, description, onPick) {
        var dialog = document.createElement('dialog');
        dialog.className = 'quiz-student-picker';
        var head = make('div', 'quiz-attempt-head');
        var titleBox = make('div');
        titleBox.appendChild(make('h3', null, title));
        titleBox.appendChild(make('p', 'text-muted', description || ''));
        head.appendChild(titleBox);
        var close = make('button', 'btn btn-outline', '닫기');
        close.type = 'button';
        close.addEventListener('click', function () { dialog.close(); });
        head.appendChild(close);
        dialog.appendChild(head);

        var body = make('div', 'quiz-import-body');
        var searchRow = make('div', 'quiz-source-search');
        var search = document.createElement('input');
        search.type = 'search';
        search.className = 'form-control';
        search.placeholder = '학생 이름으로 찾기';
        searchRow.appendChild(search);
        var searchButton = make('button', 'btn btn-sm btn-primary', '찾기');
        searchButton.type = 'button';
        searchButton.addEventListener('click', runSearch);
        searchRow.appendChild(searchButton);
        body.appendChild(searchRow);
        var results = make('div', 'quiz-link-results');
        results.textContent = '학생 이름을 입력해 주세요.';
        body.appendChild(results);
        dialog.appendChild(body);
        document.body.appendChild(dialog);
        dialog.addEventListener('close', function () { dialog.remove(); });

        function runSearch() {
            var query = search.value.trim();
            if (!query) { results.textContent = '학생 이름을 입력해 주세요.'; return; }
            results.textContent = '찾는 중…';
            api('/api/user/students/search?q=' + encodeURIComponent(query)
                + '&include_ended=true&limit=20').then(function (data) {
                var students = data.students || [];
                results.innerHTML = '';
                if (!students.length) {
                    results.textContent = '찾는 학생이 없습니다. 먼저 학생을 등록해 주세요.';
                    return;
                }
                students.forEach(function (student) {
                    var button = make('button', 'quiz-link-result');
                    button.type = 'button';
                    button.appendChild(make('b', null, student.Name || '이름 없음'));
                    button.appendChild(make('span', null, [student.Grade, student.School,
                        Number(student.IsClassEnded) ? '수업 종료' : ''].filter(Boolean).join(' · ')));
                    button.addEventListener('click', function () {
                        dialog.close();
                        onPick({ row_id: student.row_id, name: student.Name || '' });
                    });
                    results.appendChild(button);
                });
            }).catch(function (error) { results.textContent = error.message; });
        }

        search.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') { event.preventDefault(); runSearch(); }
        });
        if (dialog.showModal) dialog.showModal();
        search.focus();
    }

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
            syncBlankAnswers();
            renderPreview(currentQuestionDraft());
        });
        el('btn-quiz-save-question').addEventListener('click', saveQuestion);
        el('btn-quiz-delete-question').addEventListener('click', deleteQuestion);
        el('btn-quiz-move-up').addEventListener('click', function () { moveQuestion('up'); });
        el('btn-quiz-move-down').addEventListener('click', function () { moveQuestion('down'); });

        var sourceOpen = el('btn-quiz-source-open');
        if (sourceOpen) sourceOpen.addEventListener('click', toggleSourcePanel);
        var sourceSearch = el('btn-quiz-source-search');
        if (sourceSearch) sourceSearch.addEventListener('click', searchSource);
        var sourceQuery = el('quiz-source-query');
        if (sourceQuery) sourceQuery.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') { event.preventDefault(); searchSource(); }
        });
        var importButton = el('btn-quiz-import');
        if (importButton) importButton.addEventListener('click', openImport);
        var importRun = el('btn-quiz-import-run');
        if (importRun) importRun.addEventListener('click', runImport);
        var importClose = el('quiz-import-close');
        if (importClose) importClose.addEventListener('click', function () {
            var dialog = el('quiz-import-dialog');
            if (dialog) dialog.close();
        });

        var aiButton = el('btn-quiz-ai');
        if (aiButton) aiButton.addEventListener('click', openAiRequest);
        ['quiz-ai-book', 'quiz-ai-class', 'quiz-ai-count'].forEach(function (id) {
            var node = el(id);
            if (node) node.addEventListener('input', refreshAiRequest);
        });
        var aiSurvey = el('quiz-ai-survey');
        if (aiSurvey) aiSurvey.addEventListener('change', refreshAiRequest);
        var aiCopy = el('btn-quiz-ai-copy');
        if (aiCopy) aiCopy.addEventListener('click', copyAiRequest);
        var aiClose = el('quiz-ai-close');
        if (aiClose) aiClose.addEventListener('click', function () {
            var dialog = el('quiz-ai-dialog');
            if (dialog) dialog.close();
        });

        var bookButton = el('btn-quiz-book');
        if (bookButton) bookButton.addEventListener('click', openBookPicker);
        var bookSearch = el('btn-quiz-book-search');
        if (bookSearch) bookSearch.addEventListener('click', searchBooks);
        var bookInput = el('quiz-book-search');
        if (bookInput) bookInput.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') { event.preventDefault(); searchBooks(); }
        });
        var bookClose = el('quiz-book-close');
        if (bookClose) bookClose.addEventListener('click', function () {
            var dialog = el('quiz-book-dialog');
            if (dialog) dialog.close();
        });
        var bookClear = el('btn-quiz-book-clear');
        if (bookClear) bookClear.addEventListener('click', clearBook);
        var previewButton = el('btn-quiz-preview');
        if (previewButton) previewButton.addEventListener('click', startPreview);

        el('quiz-deploy-back').addEventListener('click', function () { go('quiz-list'); });
        var studentSearch = el('quiz-student-search');
        if (studentSearch) {
            var studentSearchTimer = null;
            studentSearch.addEventListener('input', function () {
                if (studentSearchTimer) clearTimeout(studentSearchTimer);
                var query = studentSearch.value;
                renderDeployClasses();
                renderDeployStudents();
                studentSearchTimer = setTimeout(function () { searchDeployStudents(query); }, 350);
            });
        }
        var clearPicked = el('btn-quiz-clear-picked');
        var classToggle = el('btn-quiz-toggle-classes');
        if (classToggle) classToggle.addEventListener('click', toggleDeployClasses);        if (clearPicked) clearPicked.addEventListener('click', function () {
            state.picked = [];
            renderDeployStudents();
            renderPickedStudents();
        });
        var surveySelect = el('quiz-deploy-survey');
        if (surveySelect) surveySelect.addEventListener('change', renderDeploySummary);
        var bannerSelect = el('quiz-deploy-banner');
        if (bannerSelect) bannerSelect.addEventListener('change', renderDeployBannerPreview);
        var bannerUpload = el('btn-quiz-banner-upload');
        var bannerFile = el('quiz-banner-file');
        if (bannerUpload && bannerFile) {
            bannerUpload.addEventListener('click', function () { bannerFile.click(); });
            bannerFile.addEventListener('change', function () {
                uploadBanner(bannerFile.files && bannerFile.files[0]);
                bannerFile.value = '';
            });
        }
        el('btn-quiz-start-deploy').addEventListener('click', startDeploy);
        var closeSelect = el('quiz-deploy-minutes');
        if (closeSelect) {
            closeSelect.addEventListener('change', function () {
                renderDeployCloseHint();
            });
        }
        var openButton = el('btn-quiz-start-open');
        if (openButton) openButton.addEventListener('click', startOpenDeploy);

        el('btn-quiz-close-live').addEventListener('click', closeLive);
        el('btn-quiz-live-results').addEventListener('click', function () { go('quiz-results'); });
        el('btn-quiz-copy-url').addEventListener('click', function () {
            if (!state.deployment) return;
            navigator.clipboard.writeText(state.deployment.url).then(function () { notify('링크를 복사했습니다.'); });
        });

        el('quiz-results-back').addEventListener('click', function () { go('quiz-list'); });
        el('btn-quiz-results-csv').addEventListener('click', saveCsv);
        var resultsDeployment = el('quiz-results-deployment');
        if (resultsDeployment) resultsDeployment.addEventListener('change', function () {
            var chosenId = Number(resultsDeployment.value);
            if (!chosenId) return;
            var picked = (state.usages || []).filter(function (item) { return item.id === chosenId; })[0];
            showDeployment(picked || { id: chosenId, class_name: '' });
        });
        document.querySelectorAll('#view-quiz-results .quiz-view-btn').forEach(function (button) {
            button.addEventListener('click', function () {
                setResultsView(button.getAttribute('data-quiz-view'));
            });
        });
        var closeAttempt = el('quiz-attempt-close');
        if (closeAttempt) closeAttempt.addEventListener('click', function () {
            var dialog = el('quiz-attempt-dialog');
            if (dialog) dialog.close();
        });
        var surveyCsv = el('btn-quiz-results-survey-csv');
        if (surveyCsv) surveyCsv.addEventListener('click', saveSurveyCsv);
        var surveyRawCsv = el('btn-quiz-results-survey-raw-csv');
        if (surveyRawCsv) surveyRawCsv.addEventListener('click', saveDeploymentSurveyRawCsv);

        /* 풀기 전 설문 */
        var surveyNew = el('btn-quiz-survey-new');
        if (surveyNew) surveyNew.addEventListener('click', createSurvey);
        var surveySearch = el('btn-quiz-survey-search');
        if (surveySearch) surveySearch.addEventListener('click', loadSurveys);
        var surveyQuery = el('quiz-survey-search-q');
        if (surveyQuery) surveyQuery.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') { event.preventDefault(); loadSurveys(); }
        });
        var surveyBack = el('quiz-survey-back');
        if (surveyBack) surveyBack.addEventListener('click', function () { go('quiz-survey'); });
        var surveySave = el('btn-quiz-survey-save');
        if (surveySave) surveySave.addEventListener('click', saveSurveyMeta);
        var surveyDuplicate = el('btn-quiz-survey-duplicate');
        if (surveyDuplicate) surveyDuplicate.addEventListener('click', duplicateSurvey);
        var surveyDelete = el('btn-quiz-survey-delete');
        if (surveyDelete) surveyDelete.addEventListener('click', deleteSurvey);
        var surveyQuestionResults = el('btn-quiz-survey-question-results');
        if (surveyQuestionResults) surveyQuestionResults.addEventListener('click', function () {
            go('quiz-survey-results', { surveyResults: null });
        });
        var surveyResultsRawCsv = el('btn-quiz-survey-raw-csv');
        if (surveyResultsRawCsv) surveyResultsRawCsv.addEventListener('click', saveSurveyRawCsv);
        var surveyAdd = el('btn-quiz-survey-add');
        if (surveyAdd) surveyAdd.addEventListener('click', startNewSurveyQuestion);
        var surveyType = el('quiz-survey-field-type');
        if (surveyType) surveyType.addEventListener('change', function () {
            // 선택형끼리 옮겨 다녀도 적어 둔 선택지를 잃지 않는다.
            var keptOptions = readOptionList('quiz-survey-choice-options').rows.map(function (row) { return row.text; });
            renderSurveyTypeFields({ type: surveyType.value, options: keptOptions });
            renderSurveyPreview(currentSurveyDraft());
        });
        var surveyPrompt = el('quiz-survey-field-prompt');
        if (surveyPrompt) surveyPrompt.addEventListener('input', function () {
            renderSurveyPreview(currentSurveyDraft());
        });
        var surveySaveQuestion = el('btn-quiz-survey-save-question');
        if (surveySaveQuestion) surveySaveQuestion.addEventListener('click', saveSurveyQuestion);
        var surveyDeleteQuestion = el('btn-quiz-survey-delete-question');
        if (surveyDeleteQuestion) surveyDeleteQuestion.addEventListener('click', deleteSurveyQuestion);
        var surveyUp = el('btn-quiz-survey-move-up');
        if (surveyUp) surveyUp.addEventListener('click', function () { moveSurveyQuestion('up'); });
        var surveyDown = el('btn-quiz-survey-move-down');
        if (surveyDown) surveyDown.addEventListener('click', function () { moveSurveyQuestion('down'); });
        var surveyResultsBack = el('quiz-survey-results-back');
        if (surveyResultsBack) surveyResultsBack.addEventListener('click', function () {
            go('quiz-survey-editor', { surveyQuestionId: null });
        });
        var surveyCompare = el('btn-quiz-survey-compare');
        if (surveyCompare) surveyCompare.addEventListener('click', function () {
            loadSurveyComparison(Number((el('quiz-survey-compare-before') || {}).value) || 0,
                Number((el('quiz-survey-compare-after') || {}).value) || 0);
        });

        var versionButton = el('btn-quiz-versions');
        if (versionButton) versionButton.addEventListener('click', openVersions);
        var versionClose = el('quiz-versions-close');
        if (versionClose) versionClose.addEventListener('click', function () {
            var dialog = el('quiz-versions-dialog');
            if (dialog) dialog.close();
        });

        var anonFilter = el('quiz-anon-filter');
        if (anonFilter) anonFilter.addEventListener('submit', function (event) {
            event.preventDefault();
            loadAnonymous(1);
        });
        var anonPrev = el('btn-quiz-anon-prev');
        if (anonPrev) anonPrev.addEventListener('click', function () {
            if (state.anonymous.page > 1) loadAnonymous(state.anonymous.page - 1);
        });
        var anonNext = el('btn-quiz-anon-next');
        if (anonNext) anonNext.addEventListener('click', function () {
            loadAnonymous(state.anonymous.page + 1);
        });
        var anonCheckAll = el('quiz-anon-check-all');
        if (anonCheckAll) anonCheckAll.addEventListener('change', function () {
            state.anonymous.selected = anonCheckAll.checked
                ? (state.anonymous.items || []).filter(function (item) { return !item.linked_student_row_id; })
                    .map(function (item) { return item.attempt_id; })
                : [];
            var boxes = document.querySelectorAll('#quiz-anon-body .quiz-anon-check');
            Array.prototype.forEach.call(boxes, function (box) { box.checked = anonCheckAll.checked; });
            syncAnonymousSelection();
        });
        var anonLink = el('btn-quiz-anon-link');
        if (anonLink) anonLink.addEventListener('click', function () {
            var ids = (state.anonymous.selected || []).slice();
            if (!ids.length) { notify('연결할 기록을 골라 주세요.'); return; }
            openStudentPicker('익명 시험 기록 연결', '선택한 ' + ids.length + '건을 연결할 학생을 찾아 주세요.',
                function (student) { linkAttempts(ids, student); });
        });
    }

    /* ------------------------------------------------------------ 풀기 전 설문 */

    function loadSurveys() {
        var body = el('quiz-survey-list-body');
        if (!body) return;
        var query = (el('quiz-survey-search-q') || {}).value || '';
        body.innerHTML = '<tr><td colspan="5" class="quiz-empty">설문을 불러오는 중입니다…</td></tr>';
        api('/api/user/surveys?q=' + encodeURIComponent(query.trim())).then(function (data) {
            state.surveys = data.items || [];
            if (!state.surveys.length) {
                body.innerHTML = '<tr><td colspan="5" class="quiz-empty">아직 설문이 없습니다.'
                    + (isStaff() ? ' <b>새 설문</b>으로 만들어 주세요.' : '') + '</td></tr>';
            } else {
                body.innerHTML = '';
                state.surveys.forEach(function (item) { body.appendChild(surveyRow(item)); });
            }
            var count = el('quiz-survey-total-count');
            if (count) count.textContent = '총 ' + state.surveys.length + '개';
        }).catch(function (error) {
            body.innerHTML = '<tr><td colspan="5" class="quiz-empty">' + error.message + '</td></tr>';
        });
    }

    function surveyRow(item) {
        var tr = make('tr');
        tr.appendChild(make('td', 'quiz-name-cell', item.title));
        tr.appendChild(make('td', null, String(item.question_count || 0)));
        tr.appendChild(make('td', null, (item.deployment_count || 0) + '개'));
        tr.appendChild(make('td', null, (item.response_count || 0) + '건'));
        var actions = make('td', 'quiz-row-actions');
        if (item.response_count) {
            var result = make('button', 'btn btn-sm btn-outline', '결과');
            result.type = 'button';
            result.addEventListener('click', function () {
                go('quiz-survey-results', { surveyId: item.id, survey: null, surveyResults: null });
            });
            actions.appendChild(result);
        }
        if (isStaff()) {
            var edit = make('button', 'btn btn-sm btn-outline', '편집');
            edit.type = 'button';
            edit.addEventListener('click', function () {
                go('quiz-survey-editor', { surveyId: item.id, surveyQuestionId: null });
            });
            actions.appendChild(edit);
        }
        tr.appendChild(actions);
        return tr;
    }

    function createSurvey() {
        api('/api/user/surveys', {
            method: 'POST',
            body: JSON.stringify({ title: '새 설문', intro: '' })
        }).then(function (created) {
            notify('설문을 만들었습니다. 이름을 고쳐 주세요.');
            go('quiz-survey-editor', { surveyId: created.id, surveyQuestionId: null });
        }).catch(function (error) { notify(error.message); });
    }

    function loadSurveyEditor() {
        if (!state.surveyId) { go('quiz-survey'); return; }
        api('/api/user/surveys/' + state.surveyId).then(function (data) {
            state.survey = data;
            el('quiz-survey-title').value = data.title || '';
            el('quiz-survey-intro').value = data.intro || '';
            el('quiz-survey-tree-count').textContent = '문항 ' + (data.questions || []).length + '개';
            renderSurveyTree();
            if (state.surveyQuestionId) {
                selectSurveyQuestion(state.surveyQuestionId);
            } else if ((data.questions || []).length) {
                selectSurveyQuestion(data.questions[0].id);
            } else {
                showSurveyEmptyForm();
            }
        }).catch(function (error) {
            notify(error.message);
            go('quiz-survey');
        });
    }

    function reloadSurvey() {
        return api('/api/user/surveys/' + state.surveyId).then(function (data) {
            state.survey = data;
            el('quiz-survey-tree-count').textContent = '문항 ' + (data.questions || []).length + '개';
            renderSurveyTree();
            return data;
        });
    }

    function renderSurveyTree() {
        var tree = el('quiz-survey-tree');
        if (!tree) return;
        tree.innerHTML = '';
        var questions = (state.survey && state.survey.questions) || [];
        if (!questions.length) {
            tree.appendChild(make('div', 'quiz-empty', '아직 설문 문항이 없습니다.'));
            return;
        }
        questions.forEach(function (question) { tree.appendChild(surveyTreeItem(question)); });
    }

    function surveyTreeItem(question) {
        var button = make('button', 'quiz-tree-item' + (question.id === state.surveyQuestionId ? ' active' : ''));
        button.type = 'button';
        button.dataset.qid = String(question.id);
        button.appendChild(make('span', 'quiz-tree-no', String(question.order_no)));
        var text = make('span', 'quiz-tree-text');
        text.appendChild(make('b', null, question.prompt || '(질문 없음)'));
        text.appendChild(make('i', null, question.type_label + (question.is_required ? ' · 필수' : '')));
        button.appendChild(text);
        button.addEventListener('click', function () { selectSurveyQuestion(question.id); });
        return button;
    }

    function showSurveyEmptyForm() {
        state.surveyQuestionId = null;
        el('quiz-survey-form-empty').classList.remove('hidden');
        el('quiz-survey-form-fields').classList.add('hidden');
        el('quiz-survey-preview-kicker').textContent = '';
        el('quiz-survey-preview-prompt').textContent = '질문을 입력하면 여기에 보입니다.';
        el('quiz-survey-preview-options').innerHTML = '';
    }

    function startNewSurveyQuestion() {
        state.surveyQuestionId = null;
        el('quiz-survey-form-empty').classList.add('hidden');
        el('quiz-survey-form-fields').classList.remove('hidden');
        el('quiz-survey-field-type').value = 'choice';
        el('quiz-survey-field-prompt').value = '';
        el('quiz-survey-field-required').checked = true;
        el('quiz-survey-form-error').classList.add('hidden');
        renderSurveyTypeFields({ type: 'choice', options: [] });
        renderSurveyPreview({ type: 'choice', type_label: '하나 고르기', prompt: '', options: [] });
        el('quiz-survey-field-prompt').focus();
    }

    function selectSurveyQuestion(id) {
        var questions = (state.survey && state.survey.questions) || [];
        var question = null;
        questions.forEach(function (item) { if (item.id === id) question = item; });
        if (!question) return;
        state.surveyQuestionId = id;
        var tree = el('quiz-survey-tree');
        if (tree) {
            Array.prototype.forEach.call(tree.children, function (node) {
                node.classList.toggle('active', Number(node.dataset.qid) === id);
            });
        }
        el('quiz-survey-form-empty').classList.add('hidden');
        el('quiz-survey-form-fields').classList.remove('hidden');
        el('quiz-survey-field-type').value = question.type;
        el('quiz-survey-field-prompt').value = question.prompt || '';
        el('quiz-survey-field-required').checked = !!question.is_required;
        el('quiz-survey-form-error').classList.add('hidden');
        renderSurveyTypeFields(question);
        renderSurveyPreview(question);
    }

    function renderSurveyTypeFields(question) {
        var box = el('quiz-survey-type-fields');
        if (!box) return;
        box.innerHTML = '';
        var type = el('quiz-survey-field-type').value;

        function addField(label, node, hint) {
            var wrap = make('div', 'quiz-type-field');
            wrap.appendChild(make('label', 'quiz-label', label));
            wrap.appendChild(node);
            if (hint) wrap.appendChild(make('p', 'quiz-foot-note', hint));
            box.appendChild(wrap);
            return node;
        }

        if (type === 'choice' || type === 'multi') {
            optionField(box, '선택지', '학생에게 보여 줄 선택지입니다. 두 개 이상 적어 주세요.', {
                id: 'quiz-survey-choice-options',
                kind: 'single',
                items: (question && question.options) || [],
                min: 2,
                startRows: 3,
                addLabel: '선택지 추가',
                placeholder: '선택지',
                onChange: function () { renderSurveyPreview(currentSurveyDraft()); }
            });
        } else if (type === 'scale') {
            var minLabel = addField('1 옆에 쓸 말', make('input', 'form-control'));
            minLabel.id = 'quiz-survey-scale-min';
            minLabel.maxLength = 40;
            minLabel.placeholder = '전혀 아니다';
            minLabel.value = (question && question.scale_min_label) || '';
            var maxLabel = addField('5 옆에 쓸 말', make('input', 'form-control'));
            maxLabel.id = 'quiz-survey-scale-max';
            maxLabel.maxLength = 40;
            maxLabel.placeholder = '매우 그렇다';
            maxLabel.value = (question && question.scale_max_label) || '';
        } else {
            box.appendChild(make('p', 'quiz-foot-note', '학생이 한 줄로 적습니다. 정답이나 점수는 두지 않습니다.'));
        }
    }

    function collectSurveyQuestion() {
        var type = el('quiz-survey-field-type').value;
        var payload = {
            type: type,
            prompt: el('quiz-survey-field-prompt').value.trim(),
            options: [],
            scale_min_label: '',
            scale_max_label: '',
            is_required: !!el('quiz-survey-field-required').checked
        };
        if (type === 'choice' || type === 'multi') {
            payload.options = readOptionList('quiz-survey-choice-options').rows.map(function (row) { return row.text; });
        } else if (type === 'scale') {
            payload.scale_min_label = (el('quiz-survey-scale-min') || {}).value || '';
            payload.scale_max_label = (el('quiz-survey-scale-max') || {}).value || '';
        }
        return payload;
    }

    function currentSurveyDraft() {
        return {
            type: el('quiz-survey-field-type').value,
            type_label: el('quiz-survey-field-type').selectedOptions[0].textContent,
            prompt: el('quiz-survey-field-prompt').value,
            options: readOptionList('quiz-survey-choice-options').rows.map(function (row) { return row.text; }),
            scale_min_label: (el('quiz-survey-scale-min') || {}).value,
            scale_max_label: (el('quiz-survey-scale-max') || {}).value
        };
    }

    function saveSurveyQuestion() {
        var error = el('quiz-survey-form-error');
        error.classList.add('hidden');
        var payload;
        try {
            payload = collectSurveyQuestion();
            if (!payload.prompt) throw new Error('질문을 적어 주세요.');
            if ((payload.type === 'choice' || payload.type === 'multi') && payload.options.length < 2) {
                throw new Error('보기를 두 개 이상 적어 주세요.');
            }
        } catch (problem) {
            error.textContent = problem.message;
            error.classList.remove('hidden');
            return;
        }
        var creating = !state.surveyQuestionId;
        var url = '/api/user/surveys/' + state.surveyId + '/questions'
            + (creating ? '' : '/' + state.surveyQuestionId);
        api(url, {
            method: creating ? 'POST' : 'PUT',
            body: JSON.stringify(payload)
        }).then(function (saved) {
            state.surveyQuestionId = saved.id;
            notify('설문 문항을 저장했습니다.');
            el('quiz-survey-status').textContent = '저장됨';
            return reloadSurvey();
        }).then(function () {
            if (state.surveyQuestionId) selectSurveyQuestion(state.surveyQuestionId);
        }).catch(function (problem) {
            error.textContent = problem.message;
            error.classList.remove('hidden');
        });
    }

    function deleteSurveyQuestion() {
        if (!state.surveyQuestionId) { showSurveyEmptyForm(); return; }
        if (!window.confirm('이 설문 문항을 지울까요? 이미 낸 응답의 분포는 남습니다.')) return;
        api('/api/user/surveys/' + state.surveyId + '/questions/' + state.surveyQuestionId,
            { method: 'DELETE' })
            .then(function () {
                state.surveyQuestionId = null;
                notify('설문 문항을 지웠습니다.');
                return reloadSurvey();
            }).then(function (data) {
                if ((data.questions || []).length) selectSurveyQuestion(data.questions[0].id);
                else showSurveyEmptyForm();
            }).catch(function (error) { notify(error.message); });
    }

    function moveSurveyQuestion(direction) {
        if (!state.surveyQuestionId) return;
        api('/api/user/surveys/' + state.surveyId + '/questions/' + state.surveyQuestionId + '/move', {
            method: 'POST',
            body: JSON.stringify({ direction: direction })
        }).then(function () { return reloadSurvey(); })
            .then(function () {
                if (state.surveyQuestionId) selectSurveyQuestion(state.surveyQuestionId);
            })
            .catch(function (problem) { notify(problem.message); });
    }

    function saveSurveyMeta() {
        var body = {
            title: el('quiz-survey-title').value.trim() || '새 설문',
            intro: el('quiz-survey-intro').value.trim()
        };
        return api('/api/user/surveys/' + state.surveyId, {
            method: 'PUT',
            body: JSON.stringify(body)
        }).then(function (saved) {
            state.survey = Object.assign({}, state.survey, saved);
            notify('저장했습니다.');
            el('quiz-survey-status').textContent = '저장됨';
        }).catch(function (problem) { notify(problem.message); });
    }

    function deleteSurvey() {
        api('/api/user/surveys/' + state.surveyId).then(function (data) {
            var message = '이 설문을 삭제할까요?';
            if (data.deployment_count || data.response_count) {
                message = '이 설문은 ' + data.deployment_count + '개 링크에 냈고 응답이 '
                    + data.response_count + '건 있습니다.\n\n삭제하면 응답도 함께 사라지고, '
                    + '그 링크들은 설문 없이 열립니다.';
            }
            if (!window.confirm(message)) return;
            var force = (data.deployment_count || data.response_count) ? '?force=true' : '';
            return api('/api/user/surveys/' + state.surveyId + force, { method: 'DELETE' })
                .then(function () {
                    notify('설문을 삭제했습니다.');
                    go('quiz-survey');
                });
        }).catch(function (problem) { notify(problem.message); });
    }

    function duplicateSurvey() {
        api('/api/user/surveys/' + state.surveyId + '/duplicate', { method: 'POST' })
            .then(function (created) {
                notify('복제했습니다. 새 설문을 엽니다.');
                go('quiz-survey-editor', { surveyId: created.id, surveyQuestionId: null });
            }).catch(function (problem) { notify(problem.message); });
    }

    function renderSurveyPreview(question) {
        if (!question) return;
        el('quiz-survey-preview-kicker').textContent = (question.type_label || '') + ' · 설문';
        el('quiz-survey-preview-prompt').textContent = question.prompt || '질문을 입력하면 여기에 보입니다.';
        var box = el('quiz-survey-preview-options');
        box.innerHTML = '';
        if (question.type === 'scale') {
            var row = make('div', 'quiz-phone-scale');
            for (var number = 1; number <= 5; number += 1) row.appendChild(make('span', null, String(number)));
            box.appendChild(row);
            box.appendChild(make('p', 'quiz-survey-scale-note',
                (question.scale_min_label || '전혀 아니다') + ' ↔ '
                + (question.scale_max_label || '매우 그렇다')));
        } else if (question.type === 'text') {
            box.appendChild(make('div', 'quiz-phone-textarea', '여기에 적어 주세요'));
        } else {
            (question.options || []).forEach(function (option) {
                box.appendChild(make('div', 'quiz-phone-option', option));
            });
        }
        var list = (state.survey && state.survey.questions) || [];
        var total = list.length || 1;
        var position = 1;
        list.forEach(function (item, index) {
            if (item.id === question.id) position = index + 1;
        });
        el('quiz-survey-preview-count').textContent = position + '/' + total;
        el('quiz-survey-preview-progress').style.width = Math.round((position / total) * 100) + '%';
    }

    /* 문항별 응답 분포. 선택형은 보기별 막대, 한 줄 쓰기는 적은 답 목록. */
    function surveyDistributionNode(questions, responseCount) {
        var wrap = make('div', 'quiz-survey-dist-list');
        if (!(questions || []).length) {
            wrap.appendChild(make('div', 'quiz-empty', '문항 정보가 없습니다.'));
            return wrap;
        }
        questions.forEach(function (question, index) {
            var item = make('div', 'quiz-survey-dist');
            var head = make('div', 'quiz-survey-dist-head');
            head.appendChild(make('b', null, (index + 1) + '. ' + question.prompt));
            head.appendChild(make('span', 'text-muted', question.type_label + ' · 답한 사람 '
                + (question.answered || 0) + '/' + (question.total || 0)));
            item.appendChild(head);
            if (question.texts) {
                var list = make('div', 'quiz-survey-texts');
                if (!question.texts.length) list.appendChild(make('div', 'quiz-empty', '적은 답이 없습니다.'));
                question.texts.forEach(function (entry) {
                    var row = make('div', 'quiz-survey-text');
                    row.appendChild(make('span', 'quiz-survey-text-name', entry.name));
                    row.appendChild(make('span', null, entry.value));
                    list.appendChild(row);
                });
                item.appendChild(list);
                wrap.appendChild(item);
                return;
            }
            if (question.scale) {
                item.appendChild(make('p', 'quiz-survey-scale-note',
                    question.scale.min + ' ' + (question.scale.min_label || '') + ' ↔ '
                    + question.scale.max + ' ' + (question.scale.max_label || '')));
            }
            var bars = make('div', 'quiz-survey-bars');
            (question.options || []).forEach(function (option) {
                var row = make('div', 'quiz-survey-bar-row');
                row.appendChild(make('span', 'quiz-survey-bar-label', option.label));
                var track = make('span', 'quiz-survey-bar-track');
                var fill = make('i');
                fill.style.width = (option.percent || 0) + '%';
                track.appendChild(fill);
                row.appendChild(track);
                row.appendChild(make('span', 'quiz-survey-bar-value',
                    option.count + '명 · ' + (option.percent || 0) + '%'));
                bars.appendChild(row);
            });
            item.appendChild(bars);
            wrap.appendChild(item);
        });
        if (responseCount === 0) {
            wrap.appendChild(make('p', 'quiz-foot-note', '아직 응답이 없습니다.'));
        }
        return wrap;
    }

    /* 배포 결과의 설문 탭: 분포와 문항 × 학생 표. */
    function renderResultsSurvey(data) {
        var body = el('quiz-results-survey-body');
        if (!body) return;
        body.innerHTML = '';
        var survey = data && data.survey;
        var meta = el('quiz-results-survey-meta');
        var csvButton = el('btn-quiz-results-survey-csv');
        var rawCsvButton = el('btn-quiz-results-survey-raw-csv');
        if (!survey) {
            if (meta) meta.textContent = '';
            if (csvButton) csvButton.classList.add('hidden');
            if (rawCsvButton) rawCsvButton.classList.add('hidden');
            body.appendChild(make('div', 'quiz-empty',
                '이 문제지에는 풀기 전 설문이 없습니다. 문제지를 낸 뒤에는 붙일 수 없으니, 편집에서 설문을 붙이고 새로 내 주세요.'));
            return;
        }
        if (meta) {
            var everyone = (data.student_count || 0) + (data.anonymous_count || 0);
            meta.textContent = '· ' + survey.title + ' · 응답 ' + survey.response_count
                + (everyone ? '/' + everyone : '') + ' · ' + survey.question_count + '문항'
                + (survey.version_no ? ' (' + survey.version_no + '차 버전 기준)' : '');
        }
        if (csvButton) csvButton.classList.remove('hidden');
        if (rawCsvButton) rawCsvButton.classList.toggle('hidden', !(survey.response_count > 0));
        body.appendChild(surveyDistributionNode(survey.questions, survey.response_count));

        var tableCard = make('div', 'card table-card quiz-survey-matrix');
        var scroll = make('div', 'table-responsive quiz-matrix-scroll');
        var table = make('table', 'modern-table quiz-answer-matrix');
        var thead = make('thead');
        var headRow = make('tr');
        // 설문 표는 문항·응답자 순서를 그대로 보는 표라 머리글을 누르는 정렬을 두지 않는다.
        var noHead = make('th', 'quiz-matrix-no', '번호');
        noHead.dataset.sortable = 'false';
        var promptHead = make('th', 'quiz-matrix-question', '질문');
        promptHead.dataset.sortable = 'false';
        headRow.appendChild(noHead);
        headRow.appendChild(promptHead);
        (survey.responses || []).forEach(function (response) {
            var th = make('th', 'quiz-matrix-student');
            th.dataset.sortable = 'false';
            th.appendChild(make('span', null, response.name));
            if (response.anonymous) th.appendChild(make('small', 'quiz-anon-meta', ' 익명'));
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        table.appendChild(thead);
        var tbody = make('tbody');
        (survey.questions || []).forEach(function (question, index) {
            var tr = make('tr');
            tr.appendChild(make('td', 'quiz-matrix-no', String(index + 1)));
            tr.appendChild(make('td', 'quiz-matrix-question', question.prompt));
            (survey.responses || []).forEach(function (response) {
                var text = (response.answer_texts || {})[String(question.id)] || '';
                var cell = make('td', 'quiz-answer-cell' + (text ? '' : ' is-empty'), text || '응답 없음');
                tr.appendChild(cell);
            });
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        scroll.appendChild(table);
        tableCard.appendChild(scroll);
        body.appendChild(tableCard);
    }

    /* 같은 설문을 두 번 받았을 때(읽기 전·후) 무엇이 달라졌는지 본다. */
    function fillCompareSelect(select, options, chosenId) {
        if (!select) return;
        select.innerHTML = '';
        options.forEach(function (item) {
            var option = make('option', null, shortDateTime(item.created_at) + ' · '
                + (item.class_name || '링크') + ' #' + item.deployment_id
                + ' · ' + item.response_count + '명');
            option.value = String(item.deployment_id);
            if (item.deployment_id === chosenId) option.selected = true;
            select.appendChild(option);
        });
    }

    function loadSurveyComparison(beforeId, afterId) {
        if (!state.surveyId) return;
        var query = '/api/user/surveys/' + state.surveyId + '/comparison';
        var params = [];
        if (beforeId) params.push('before_deployment_id=' + beforeId);
        if (afterId) params.push('after_deployment_id=' + afterId);
        if (params.length) query += '?' + params.join('&');
        api(query).then(function (data) {
            state.surveyCompare = data;
            renderSurveyComparison(data);
        }).catch(function (error) {
            notify(error.message);
        });
    }

    function renderSurveyComparison(data) {
        var card = el('quiz-survey-compare-card');
        var body = el('quiz-survey-compare-body');
        var note = el('quiz-survey-compare-note');
        if (!card || !body) return;
        var options = (data && data.deployments) || [];
        if (options.length < 2) {
            card.classList.add('hidden');
            return;
        }
        card.classList.remove('hidden');
        fillCompareSelect(el('quiz-survey-compare-before'), options,
            data.before ? data.before.deployment_id : 0);
        fillCompareSelect(el('quiz-survey-compare-after'), options,
            data.after ? data.after.deployment_id : 0);
        if (note) {
            note.textContent = (data.before && data.after)
                ? '같이 응답한 학생 ' + data.matched_count + '명'
                    + (data.same_version ? '' : ' · 두 링크의 설문 문항이 달라 학생별 변화는 세지 않습니다')
                : '';
        }
        body.innerHTML = '';
        if (!data.before || !data.after) {
            body.appendChild(make('div', 'quiz-empty', '비교할 두 링크를 골라 주세요.'));
            return;
        }
        if (!data.same_version) {
            body.appendChild(make('p', 'quiz-foot-note',
                '두 링크의 설문 문항이 달라 지금은 응답 분포만 보여 줍니다. 같은 문항으로 비교하려면 두 번 모두 같은 설문을 고치지 않은 상태로 내야 합니다.'));
        }

        (data.questions || []).forEach(function (question, index) {
            var block = make('div', 'quiz-survey-compare-q');
            var head = make('div', 'quiz-survey-dist-head');
            head.appendChild(make('b', null, (index + 1) + '. ' + question.prompt));
            head.appendChild(make('span', 'text-muted', question.type_label
                + (question.changed ? ' · 답이 바뀐 학생 ' + question.changed + '명' : ' · 바뀐 답 없음')));
            block.appendChild(head);
            if (question.texts) {
                var texts = make('div', 'quiz-survey-texts');
                if (!question.texts.length) {
                    texts.appendChild(make('div', 'quiz-empty', '같이 응답한 학생이 없습니다.'));
                }
                question.texts.forEach(function (entry) {
                    var row = make('div', 'quiz-survey-text');
                    row.appendChild(make('span', 'quiz-survey-text-name', entry.name));
                    row.appendChild(make('span', null, entry.before || '응답 없음'));
                    row.appendChild(make('span', 'quiz-survey-compare-arrow', '→'));
                    row.appendChild(make('span', 'quiz-survey-compare-after-text', entry.after || '응답 없음'));
                    texts.appendChild(row);
                });
                block.appendChild(texts);
                body.appendChild(block);
                return;
            }
            var table = make('table', 'quiz-survey-compare-table');
            var thead = make('thead');
            var headRow = make('tr');
            ['보기', '읽기 전', '읽기 후', '변화'].forEach(function (label) {
                headRow.appendChild(make('th', null, label));
            });
            thead.appendChild(headRow);
            table.appendChild(thead);
            var tbody = make('tbody');
            (question.options || []).forEach(function (option) {
                var delta = (option.after || 0) - (option.before || 0);
                var row = make('tr');
                row.appendChild(make('td', 'quiz-survey-compare-label', option.label));
                row.appendChild(make('td', null, option.before + '명 · ' + (option.before_percent || 0) + '%'));
                row.appendChild(make('td', null, option.after + '명 · ' + (option.after_percent || 0) + '%'));
                var deltaCell = make('td', 'quiz-survey-compare-delta',
                    delta > 0 ? '+' + delta : String(delta));
                deltaCell.classList.add(delta > 0 ? 'up' : (delta < 0 ? 'down' : 'same'));
                row.appendChild(deltaCell);
                tbody.appendChild(row);
            });
            table.appendChild(tbody);
            block.appendChild(table);
            body.appendChild(block);
        });

        if ((data.students || []).length) {
            var wrap = make('div', 'quiz-survey-compare-students');
            wrap.appendChild(make('div', 'quiz-label-line', '학생별 답 (읽기 전 → 읽기 후)'));
            var studentTable = make('table', 'quiz-survey-compare-table');
            var sHead = make('thead');
            var sHeadRow = make('tr');
            var nameHead = make('th', null, '학생');
            nameHead.dataset.sortable = 'false';
            sHeadRow.appendChild(nameHead);
            (data.questions || []).forEach(function (question, index) {
                var th = make('th', null, String(index + 1));
                th.title = question.prompt;
                th.dataset.sortable = 'false';
                sHeadRow.appendChild(th);
            });
            sHead.appendChild(sHeadRow);
            studentTable.appendChild(sHead);
            var sBody = make('tbody');
            data.students.forEach(function (student) {
                var row = make('tr');
                row.appendChild(make('td', 'quiz-survey-compare-label', student.name));
                (data.questions || []).forEach(function (question) {
                    var key = String(question.id);
                    var before = (student.before || {})[key] || '응답 없음';
                    var after = (student.after || {})[key] || '응답 없음';
                    var cell = make('td', 'quiz-survey-compare-cell');
                    if (before === after) {
                        cell.textContent = after;
                    } else {
                        cell.classList.add('is-changed');
                        cell.appendChild(make('span', null, before));
                        cell.appendChild(make('span', 'quiz-survey-compare-arrow', '→'));
                        cell.appendChild(make('strong', null, after));
                    }
                    row.appendChild(cell);
                });
                sBody.appendChild(row);
            });
            studentTable.appendChild(sBody);
            wrap.appendChild(studentTable);
            body.appendChild(wrap);
        }
        var notes = [];
        if ((data.only_before || []).length) {
            notes.push('읽기 전에만 응답한 학생: ' + data.only_before.join(', '));
        }
        if ((data.only_after || []).length) {
            notes.push('읽기 후에만 응답한 학생: ' + data.only_after.join(', '));
        }
        if (notes.length) body.appendChild(make('p', 'quiz-foot-note', notes.join(' / ')));
    }

    /* 설문 원본 응답 CSV: 한 줄이 응답 하나, 문항이 열이다.
       문항이 바뀐 버전이 여럿이면 문항 열을 버전별로 나눈다. */
    function surveyRawColumns(versions) {
        var columns = [];
        var manyVersions = (versions || []).length > 1;
        (versions || []).forEach(function (version) {
            (version.questions || []).forEach(function (question, index) {
                columns.push({
                    versionId: version.version_id,
                    id: question.id,
                    label: (manyVersions && version.version_no ? version.version_no + '차 ' : '')
                        + (question.order_no || (index + 1)) + '. ' + (question.prompt || '')
                });
            });
        });
        return columns;
    }

    function buildSurveyRawCsv(data) {
        var columns = surveyRawColumns(data.versions);
        var rows = [['응답번호', '설문버전', '링크번호', '링크', '이름', '익명',
            '시험일자', '제출시각', '풀기시간(초)'].concat(columns.map(function (column) {
                return column.label;
            }))];
        (data.responses || []).forEach(function (response) {
            var line = [response.id, response.version_no ? response.version_no + '차' : '',
                response.deployment_id, response.deployment_name || '', response.name || '',
                response.anonymous ? '예' : '아니요', response.exam_date || '',
                response.submitted_at || '', response.duration_sec || 0];
            columns.forEach(function (column) {
                var text = '';
                if (column.versionId === response.version_id) {
                    text = (response.answers || {})[String(column.id)] || '';
                }
                line.push(text);
            });
            rows.push(line);
        });
        return rows.map(function (row) {
            return row.map(csvCell).join(',');
        }).join('\r\n');
    }

    function downloadCsvText(csv, filename) {
        var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.click();
        URL.revokeObjectURL(link.href);
    }

    /* 지금 보고 있는 버전의 응답만 원본 CSV로 묶는다. */
    function surveyVersionData(data, versionId) {
        var versions = data.versions || [];
        var chosen = null;
        versions.forEach(function (version) {
            if (version.version_id === versionId) chosen = version;
        });
        if (!chosen) chosen = versions[versions.length - 1] || null;
        if (!chosen) return { title: data.title, versions: [], responses: [] };
        return {
            title: data.title,
            versions: [chosen],
            responses: (data.responses || []).filter(function (response) {
                return response.version_id === chosen.version_id;
            })
        };
    }

    /* 설문 하나의 누적 결과: 지금 보는 버전의 원본 응답을 내려받는다. */
    function saveSurveyRawCsv() {
        if (!state.surveyId) return;
        api('/api/user/surveys/' + state.surveyId + '/responses').then(function (data) {
            var chosen = chooseSurveyVersion(data.versions || []);
            var scoped = surveyVersionData(data, chosen ? chosen.version_id : 0);
            if (!scoped.responses.length) { notify('내려받을 응답이 없습니다.'); return; }
            var suffix = ((data.versions || []).length > 1 && chosen.version_no)
                ? '_' + chosen.version_no + '차' : '';
            downloadCsvText(buildSurveyRawCsv(scoped), (data.title || 'survey') + suffix + '_원본응답.csv');
            notify('원본 응답 ' + scoped.responses.length + '건을 CSV로 저장했습니다.');
        }).catch(function (error) { notify(error.message); });
    }

    /* 문제지 결과의 설문 탭: 이 링크의 원본 응답만 내려받는다. */
    function saveDeploymentSurveyRawCsv() {
        var results = state.results;
        var survey = results && results.survey;
        if (!survey) { notify('저장할 설문 결과가 없습니다.'); return; }
        var data = {
            versions: [{ version_id: survey.version_id, version_no: survey.version_no,
                questions: survey.questions || [] }],
            responses: (survey.responses || []).map(function (response) {
                return {
                    id: response.id, version_id: survey.version_id,
                    version_no: survey.version_no, deployment_id: results.id,
                    deployment_name: results.class_name || '', name: response.name,
                    anonymous: response.anonymous, exam_date: response.exam_date,
                    submitted_at: response.submitted_at, duration_sec: response.duration_sec,
                    answers: response.answer_texts || {}
                };
            })
        };
        if (!data.responses.length) { notify('내려받을 응답이 없습니다.'); return; }
        downloadCsvText(buildSurveyRawCsv(data), (survey.title || 'survey') + '_원본응답.csv');
        notify('원본 응답 ' + data.responses.length + '건을 CSV로 저장했습니다.');
    }

    /* 설문 CSV: 행이 문항, 열이 응답자. 마지막 열에 응답 요약을 붙인다. */
    function saveSurveyCsv() {
        var survey = state.results && state.results.survey;
        if (!survey) { notify('저장할 설문 결과가 없습니다.'); return; }
        var responses = survey.responses || [];
        var rows = [['번호', '질문'].concat(responses.map(function (response) {
            return response.name + (response.anonymous ? ' (익명)' : '');
        })).concat(['응답 요약'])];
        (survey.questions || []).forEach(function (question, index) {
            var line = [index + 1, question.prompt];
            responses.forEach(function (response) {
                line.push((response.answer_texts || {})[String(question.id)] || '');
            });
            if (question.texts) {
                line.push('답한 사람 ' + (question.answered || 0) + '/' + (question.total || 0));
            } else {
                line.push((question.options || []).filter(function (option) {
                    return option.count > 0;
                }).map(function (option) {
                    return option.label + ' ' + option.count;
                }).join(' · '));
            }
            rows.push(line);
        });
        rows.push(['', '제출 시각'].concat(responses.map(function (response) {
            return response.submitted_at || '';
        })).concat(['']));
        var csv = rows.map(function (row) {
            return row.map(csvCell).join(',');
        }).join('\r\n');
        var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = (survey.title || 'survey') + '_설문응답.csv';
        link.click();
        URL.revokeObjectURL(link.href);
    }

    function loadSurveyResults() {
        if (!state.surveyId) { go('quiz-survey'); return; }
        api('/api/user/surveys/' + state.surveyId + '/results').then(function (data) {
            state.surveyResults = data;
            state.surveyVersionId = 0;
            el('quiz-survey-results-title').textContent = data.title || '설문 결과';
            el('quiz-survey-results-sub').textContent = '응답 ' + (data.response_count || 0) + '건 · 문항 '
                + (data.question_count || 0) + '개'
                + ((data.versions || []).length > 1 ? ' · 문항이 바뀐 버전은 나눠서 셉니다' : '');
            el('quiz-survey-stat-responses').textContent = String(data.response_count || 0);
            el('quiz-survey-stat-deployments').textContent = String(data.deployment_count || 0);
            el('quiz-survey-stat-questions').textContent = String(data.question_count || 0);
            var versionBar = el('quiz-survey-version-bar');
            if (versionBar) versionBar.classList.toggle('hidden', !(data.response_count || 0));
            renderSurveyVersionBlock();
            loadSurveyComparison();
        }).catch(function (error) { notify(error.message); });
    }

    /* 문항이 바뀐 버전이 여럿이어도 길게 쌓지 않고, 버전 탭으로 골라 한 버전씩 본다. */
    function chooseSurveyVersion(versions) {
        var chosen = null;
        (versions || []).forEach(function (version) {
            if (version.version_id === state.surveyVersionId) chosen = version;
        });
        if (chosen) return chosen;
        chosen = (versions || [])[versions.length - 1] || null;
        state.surveyVersionId = chosen ? chosen.version_id : 0;
        return chosen;
    }

    function renderSurveyVersionTabs(versions, chosen) {
        var tabs = el('quiz-survey-version-tabs');
        if (!tabs) return;
        tabs.innerHTML = '';
        tabs.classList.toggle('hidden', (versions || []).length < 2);
        (versions || []).forEach(function (version) {
            if ((versions || []).length < 2) return;
            var button = make('button', 'quiz-view-btn',
                (version.version_no ? version.version_no + '차 버전' : '문항 정보 없음')
                + ' · 응답 ' + version.response_count + '건');
            button.type = 'button';
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-selected', version.version_id === chosen.version_id ? 'true' : 'false');
            button.classList.toggle('active', version.version_id === chosen.version_id);
            button.addEventListener('click', function () {
                if (state.surveyVersionId === version.version_id) return;
                state.surveyVersionId = version.version_id;
                renderSurveyVersionBlock();
            });
            tabs.appendChild(button);
        });
    }

    function renderSurveyVersionBlock() {
        var data = state.surveyResults;
        var box = el('quiz-survey-results-body');
        if (!data || !box) return;
        box.innerHTML = '';
        var versions = data.versions || [];
        if (!versions.length) {
            box.appendChild(make('div', 'quiz-empty',
                '아직 낸 응답이 없습니다. 문제지에 이 설문을 붙여 내면 학생이 설문을 먼저 하고 문제를 풉니다.'));
            return;
        }
        var chosen = chooseSurveyVersion(versions);
        renderSurveyVersionTabs(versions, chosen);
        var block = make('div', 'quiz-survey-version');
        var head = make('div', 'quiz-survey-version-head');
        head.appendChild(make('b', null, chosen.version_no ? chosen.version_no + '차 버전' : '문항 정보 없음'));
        head.appendChild(make('span', 'text-muted', '응답 ' + chosen.response_count + '건'
            + (chosen.created_at ? ' · ' + formatDateTime(chosen.created_at) : '')));
        block.appendChild(head);
        block.appendChild(surveyDistributionNode(chosen.questions, chosen.response_count));
        box.appendChild(block);
    }

    /* 역할을 먼저 확인해야 편집·삭제 버튼을 올바르게 그린다.
       역할 응답이 늦으면 목록이 버튼 없이 그려지므로 뷰를 그리기 전에 기다린다. */
    function loadRole() {
        if (state.role) return Promise.resolve();
        return api('/api/auth/me').then(function (me) {
            state.role = me.role || '';
            document.querySelectorAll('[id^="view-quiz"] .staff-only').forEach(function (node) {
                node.classList.toggle('hidden', !isStaff());
            });
        }).catch(function () {});
    }

    function drawView(view) {
        if (view === 'quiz-list') renderList();
        else if (view === 'quiz-editor') loadEditor();
        else if (view === 'quiz-deploy') loadDeploy();
        else if (view === 'quiz-live') loadLive();
        else if (view === 'quiz-results') loadResults();
        else if (view === 'quiz-survey') loadSurveys();
        else if (view === 'quiz-survey-editor') loadSurveyEditor();
        else if (view === 'quiz-survey-results') loadSurveyResults();
        else if (view === 'quiz-anonymous') loadAnonymous(1);
    }

    function open(view) {
        if (!el('view-' + view)) return;
        if (view !== 'quiz-live') stopTimers();
        loadRole().then(function () { drawView(view); });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }

    globalThis.QuizAdmin = { open: open };
})();
