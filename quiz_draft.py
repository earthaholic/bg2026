# -*- coding: utf-8 -*-
"""AI가 쓴 문제지 초안(줄글)을 문항 데이터로 바꾼다.

JSON을 정확히 맞추지 못해도, 사람이 읽는 순서대로 적은 초안을 그대로 받아
객관식·짝 연결·빈칸 채우기·순서 배열 네 가지 문항으로 해석한다.

초안 형식(가장 편한 모양):

    문제지: 팥죽 할머니와 호랑이 · 1차
    도서: 팥죽 할머니와 호랑이
    레벨: 초2

    1. [객관식] (1점) 밭에서 높아진 데를 무엇이라고 할까요?
    ① 이랑
    ② 고랑
    정답: ①

    2. [짝 연결] (2점) 낱말과 뜻을 이어 보세요
    이랑 = 높아서 물에 잠기지 않는 곳
    고랑 = 낮아서 물이 잠기는 곳

    3. [빈칸] 할머니는 ___ 을 해 주겠다고 했어요.
    보기: 팥죽, 솜편, 수제비
    정답: 팥죽

    4. [순서] 일어난 일을 차례대로 놓아 보세요
    ① 호랑이가 왔어요
    ② 팥죽을 쑤었어요
"""
import json
import re
from typing import Any, Dict, List, Optional, Tuple

CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩'
TYPE_ALIASES = [
    ('choice', ('객관식', '선택형', '선택', 'choice', 'multiple')),
    ('match', ('짝연결', '짝 연결', '짝', '연결', 'match', 'matching')),
    ('blank', ('빈칸채우기', '빈칸 채우기', '빈칸', '채우기', 'blank', 'cloze', 'fill')),
    ('order', ('순서배열', '순서 배열', '순서', '배열', 'order', 'sequence')),
]
TYPE_LABEL_TO_KEY = {}
for key, words in TYPE_ALIASES:
    for word in words:
        TYPE_LABEL_TO_KEY[word.replace(' ', '')] = key

# 설문 문항 유형(문제지 뒤에 붙는 `설문:` 절).
SURVEY_TYPE_ALIASES = [
    ('choice', ('하나고르기', '단일선택', '객관식', '선택')),
    ('multi', ('여러개고르기', '복수선택', '다중선택', '복수')),
    ('scale', ('1~5단계', '1~5', '5단계', '단계', '척도', '리커트')),
    ('text', ('한줄쓰기', '한줄', '주관식', '의견', 'text')),
]
SURVEY_TYPE_LOOKUP: Dict[str, str] = {}
for _key, _words in SURVEY_TYPE_ALIASES:
    for _word in _words:
        SURVEY_TYPE_LOOKUP[_word.replace(' ', '').lower()] = _key
SURVEY_LABELS = {'choice': '하나 고르기', 'multi': '여러 개 고르기',
                 'scale': '1~5 단계', 'text': '한 줄 쓰기'}
SURVEY_META_RE = re.compile(r'^(설문|설문지|survey)\s*[:：]\s*(.*)$', re.IGNORECASE)
SURVEY_INTRO_RE = re.compile(r'^(설문\s*안내|안내|intro)\s*[:：]\s*(.*)$', re.IGNORECASE)
SCALE_ENDS_RE = re.compile(r'^(양끝|양\s*끝|척도|scale)\s*[:：]\s*(.*)$', re.IGNORECASE)
SURVEY_OPTIONAL_RE = re.compile(r'[\(\[]\s*(선택|필수\s*아님|optional)\s*[\)\]]', re.IGNORECASE)

TYPE_HINT_RE = re.compile(r'[\[\(（]\s*([^\]\)）]{1,12})\s*[\]\)）]')
QUESTION_RE = re.compile(r'^(?:#+\s*)?(?:Q\s*)?(\d{1,2})\s*[.)．]\s*(.*)$')
OPTION_MARK_RE = re.compile(r'^[-*•·]\s+(.+)$')
POINT_RE = re.compile(r'(\d{1,2})\s*점')
ANSWER_PREFIX_RE = re.compile(r'^(정답|답|answer)\s*[:：]?\s*(.*)$', re.IGNORECASE)
POINTS_PREFIX_RE = re.compile(r'^(배점|점수|points?)\s*[:：]?\s*(\d{1,2})', re.IGNORECASE)
OPTIONS_PREFIX_RE = re.compile(r'^(보기|선택지|낱말|options?)\s*[:：]\s*(.*)$', re.IGNORECASE)
PAIR_SPLIT_RE = re.compile(r'\s*(?:=|=>|→|↔|\|)\s*')
RETIRED_HINTS = ('짧은답', '단답', '서술형', '서술', 'essay', 'short')
META_RE = re.compile(r'^(문제지|제목|도서|책|레벨|학년|level|title|book)\s*[:：]\s*(.*)$', re.IGNORECASE)
LIST_SPLIT_RE = re.compile(r'\s*[,、·/]\s*')


class DraftError(ValueError):
    """초안을 해석할 수 없을 때 줄 번호와 함께 알린다."""

    def __init__(self, line_no: int, message: str):
        self.line_no = line_no
        self.message = message
        super().__init__('%d번째 줄: %s' % (line_no, message))


def _type_from_text(text: str) -> Optional[str]:
    for match in TYPE_HINT_RE.finditer(text or ''):
        key = match.group(1).replace(' ', '').lower()
        if key in TYPE_LABEL_TO_KEY:
            return TYPE_LABEL_TO_KEY[key]
    return None


def _strip_type_hint(text: str) -> str:
    return TYPE_HINT_RE.sub(' ', text or '').strip()


def _survey_type_from_text(text: str) -> Optional[str]:
    for match in TYPE_HINT_RE.finditer(text or ''):
        key = match.group(1).replace(' ', '').lower()
        if key in SURVEY_TYPE_LOOKUP:
            return SURVEY_TYPE_LOOKUP[key]
    return None


def _strip_survey_optional(text: str) -> Tuple[str, bool]:
    """`(선택)` 표시를 떼고, 필수인지 아닌지를 돌려준다."""
    source = text or ''
    return SURVEY_OPTIONAL_RE.sub(' ', source).strip(), bool(SURVEY_OPTIONAL_RE.search(source))


def _circled_index(value: str) -> Optional[int]:
    text = (value or '').strip()
    if text and text[0] in CIRCLED:
        return CIRCLED.index(text[0])
    return None


def _tokens(value: str) -> List[str]:
    cleaned = (value or '').strip()
    if not cleaned:
        return []
    parts = LIST_SPLIT_RE.split(cleaned)
    return [item.strip() for item in parts if item.strip()]


def _resolve_choice_answer(tokens: List[str], options: List[str]) -> List[str]:
    """정답 표기를 보기 순번(0부터)으로 바꾼다. ①·1번·보기 글자 모두 받는다."""
    if not tokens:
        raise DraftError(0, '객관식 정답이 없습니다. `정답: ①` 처럼 적어 주세요.')
    first = tokens[0]
    circled = _circled_index(first)
    if circled is not None:
        return [str(circled)]
    number = re.match(r'^(\d{1,2})\s*(?:번)?$', first)
    if number:
        value = int(number.group(1))
        index = value if value == 0 else value - 1
        if 0 <= index < len(options):
            return [str(index)]
        raise DraftError(0, '객관식 정답 번호가 보기 범위를 벗어났습니다: %s' % first)
    for index, option in enumerate(options):
        if option.strip() == first.strip():
            return [str(index)]
    raise DraftError(0, '객관식 정답 `%s` 를 보기에서 찾지 못했습니다.' % first)


def _resolve_order(items: List[str], tokens: List[str]) -> List[str]:
    """순서 문항의 정답 표기를 항목 순서로 바꾼다. 없으면 적힌 순서를 쓴다."""
    if not tokens:
        return list(items)
    resolved: List[str] = []
    for token in tokens:
        circled = _circled_index(token)
        if circled is not None and circled < len(items):
            resolved.append(items[circled])
            continue
        number = re.match(r'^(\d{1,2})\s*(?:번)?$', token)
        if number and 1 <= int(number.group(1)) <= len(items):
            resolved.append(items[int(number.group(1)) - 1])
            continue
        if token in items:
            resolved.append(token)
            continue
        raise DraftError(0, '순서 문항의 정답 `%s` 를 항목에서 찾지 못했습니다.' % token)
    if sorted(resolved) != sorted(items):
        raise DraftError(0, '순서 문항은 모든 항목을 한 번씩 정답에 넣어야 합니다.')
    return resolved


def _finalize(block: Dict[str, Any]) -> Dict[str, Any]:
    """해석한 초안 한 덩어리를 서버가 받는 문항 모양으로 마무리한다."""
    line_no = block['line']
    declared = block['type']
    prompt = ' '.join(block['prompt']).strip()
    points = block['points'] or 1
    if not prompt:
        raise DraftError(line_no, '문제 문장이 없습니다.')

    inferred = declared
    if not inferred:
        if block['pairs']:
            inferred = 'match'
        elif '___' in prompt:
            inferred = 'blank'
        elif len(block['options']) >= 2:
            inferred = 'choice'
        else:
            raise DraftError(line_no, '[객관식]처럼 문항 유형을 적어 주세요.')

    if inferred == 'choice':
        if len(block['options']) < 2:
            raise DraftError(line_no, '객관식은 보기가 2개 이상 필요합니다.')
        try:
            answer = _resolve_choice_answer(block['answer'], block['options'])
        except DraftError as error:
            raise DraftError(line_no, error.message)
        options = block['options']
    elif inferred == 'match':
        if len(block['pairs']) < 2:
            raise DraftError(line_no, '짝 연결은 `왼쪽 = 오른쪽` 줄이 2개 이상 필요합니다.')
        options = [pair[0] for pair in block['pairs']]
        answer = [pair[1] for pair in block['pairs']]
    elif inferred == 'blank':
        slots = prompt.count('___')
        if not slots:
            raise DraftError(line_no, '빈칸 문항은 문제에 ___ 로 빈칸 자리를 표시해 주세요.')
        if len(block['options']) < 1:
            raise DraftError(line_no, '빈칸 문항은 `보기:` 낱말이 필요합니다.')
        answer = block['answer'] or []
        if len(answer) != slots:
            raise DraftError(line_no, '빈칸은 %d개인데 정답이 %d개입니다.' % (slots, len(answer)))
        options = block['options']
    else:  # order
        if len(block['options']) < 2:
            raise DraftError(line_no, '순서 문항은 항목이 2개 이상 필요합니다.')
        try:
            options = _resolve_order(block['options'], block['answer'])
        except DraftError as error:
            raise DraftError(line_no, error.message)
        answer = []

    return {
        'type': inferred,
        'prompt': prompt,
        'options': options,
        'answer': answer,
        'points': max(0, min(20, int(points))),
        'sample_answer': '',
        'explanation': '',
    }


def _finalize_survey(block: Dict[str, Any]) -> Dict[str, Any]:
    """설문 블록을 저장할 문항 모양으로 다듬는다. 정답·점수는 두지 않는다."""
    prompt = ' '.join(part for part in block['prompt'] if part).strip()
    prompt = SURVEY_OPTIONAL_RE.sub(' ', prompt).strip()
    if not prompt:
        raise DraftError(block['line'], '설문 질문을 적어 주세요.')
    options = [item for item in block['options'] if item]
    question_type = block['type']
    if question_type is None:
        # 유형 표기가 없으면 모양으로 짐작한다: 보기가 있으면 고르기, 없으면 한 줄 쓰기.
        question_type = 'choice' if len(options) >= 2 else 'text'
    if question_type in ('choice', 'multi') and len(options) < 2:
        raise DraftError(block['line'], '설문 보기를 두 개 이상 적어 주세요.')
    if question_type in ('scale', 'text'):
        options = []
    return {
        'type': question_type,
        'prompt': prompt,
        'options': options,
        'scale_min_label': block.get('scale_min_label', ''),
        'scale_max_label': block.get('scale_max_label', ''),
        'is_required': not block.get('optional', False),
    }


def normalize_survey_question(raw: Dict[str, Any]) -> Dict[str, Any]:
    """JSON으로 받은 설문 문항도 한글 유형 이름을 알아듣게 다듬는다."""
    data = dict(raw or {})
    declared = str(data.get('type') or '').strip()
    key = SURVEY_TYPE_LOOKUP.get(declared.replace(' ', '').lower())
    if key:
        data['type'] = key
    data['prompt'] = str(data.get('prompt') or '').strip()
    data['options'] = [str(item).strip() for item in (data.get('options') or []) if str(item).strip()]
    data['is_required'] = bool(data.get('is_required', True))
    return data


def parse_draft(text: str) -> Dict[str, Any]:
    """초안 전체를 제목·도서 정보와 문항 목록으로 바꾼다."""
    if not (text or '').strip():
        raise DraftError(0, '초안이 비어 있습니다.')
    lines = (text or '').replace('\r\n', '\n').replace('\r', '\n').split('\n')

    meta: Dict[str, str] = {}
    blocks: List[Dict[str, Any]] = []
    survey_blocks: List[Dict[str, Any]] = []
    current: Optional[Dict[str, Any]] = None
    expected_no = 1
    in_survey = False

    def start_survey_block(line_no: int, header: str) -> Dict[str, Any]:
        cleaned, optional = _strip_survey_optional(header)
        declared = _survey_type_from_text(cleaned)
        hint = TYPE_HINT_RE.search(cleaned)
        if hint and declared is None:
            raise DraftError(
                line_no,
                "설문 문항 유형은 [하나 고르기]·[여러 개 고르기]·[1~5 단계]·[한 줄 쓰기] 중에서 골라 주세요. ([%s] 는 알 수 없습니다)"
                % hint.group(1).strip())
        rest = _strip_type_hint(cleaned).strip()
        return {
            'line': line_no,
            'type': declared,
            'optional': optional,
            'prompt': [rest] if rest else [],
            'options': [],
            'scale_min_label': '',
            'scale_max_label': '',
        }

    def start_block(line_no: int, header: str) -> Dict[str, Any]:
        declared = _type_from_text(header)
        hint = TYPE_HINT_RE.search(header)
        if hint and declared is None:
            label = hint.group(1).strip()
            if label.replace(' ', '').lower() in RETIRED_HINTS:
                raise DraftError(line_no, "'%s' 문항은 없앴습니다. 객관식·짝 연결·빈칸 채우기·순서 배열 중에서 골라 주세요." % label)
            raise DraftError(line_no, '알 수 없는 문항 유형입니다: [%s]' % label)
        points = None
        point_match = POINT_RE.search(header)
        if point_match:
            points = int(point_match.group(1))
        rest = _strip_type_hint(header)
        rest = POINT_RE.sub(' ', rest)
        rest = re.sub(r'\s*[\(\[]\s*\d{1,2}\s*점\s*[\)\]]\s*', ' ', rest).strip()
        return {
            'line': line_no,
            'type': declared,
            'points': points,
            'prompt': [rest] if rest else [],
            'options': [],
            'answer': [],
            'pairs': [],
        }

    for index, raw in enumerate(lines, start=1):
        line = raw.strip().lstrip('\ufeff')
        if not line:
            continue
        if line.startswith('#'):
            line = line.lstrip('#').strip()
            if not line:
                continue

        meta_match = META_RE.match(line) if current is None and not blocks and not in_survey else None
        if meta_match:
            key = meta_match.group(1).lower()
            value = meta_match.group(2).strip()
            if key in ('문제지', '제목', 'title'):
                meta['title'] = value
            elif key in ('도서', '책', 'book'):
                meta['book_title'] = value
            else:
                meta['level_label'] = value
            continue

        survey_match = SURVEY_META_RE.match(line)
        if survey_match:
            meta['survey_title'] = survey_match.group(2).strip()
            in_survey = True
            current = None
            expected_no = 1
            continue
        if in_survey and current is None and not survey_blocks:
            intro_match = SURVEY_INTRO_RE.match(line)
            if intro_match:
                meta['survey_intro'] = intro_match.group(2).strip()
                continue

        question_match = QUESTION_RE.match(line)
        if question_match:
            number = int(question_match.group(1))
            header = question_match.group(2).strip()
            if in_survey:
                if (current is None or TYPE_HINT_RE.search(header) is not None
                        or number == expected_no):
                    current = start_survey_block(index, header)
                    survey_blocks.append(current)
                    expected_no = number + 1
                    continue
            new_question = False
            if current is None:
                new_question = True
            elif TYPE_HINT_RE.search(header) is not None or line.upper().startswith('Q'):
                new_question = True
            elif number == expected_no and (current['answer'] or current['pairs']):
                new_question = True
            if new_question:
                current = start_block(index, header)
                blocks.append(current)
                expected_no = number + 1
                continue

        if current is None:
            raise DraftError(index, '`1. [객관식] ...` 처럼 문항 번호로 시작해 주세요.')

        if in_survey:
            ends_match = SCALE_ENDS_RE.match(line)
            if ends_match:
                pieces = [piece.strip() for piece in ends_match.group(2).split('/') if piece.strip()]
                if len(pieces) == 2:
                    current['scale_min_label'], current['scale_max_label'] = pieces
                    continue
            options_match = OPTIONS_PREFIX_RE.match(line)
            if options_match:
                current['options'].extend(_tokens(options_match.group(2)))
                continue
            circled = _circled_index(line)
            if circled is not None:
                current['options'].append(line[len(CIRCLED[circled]):].strip(' .)').strip())
                continue
            option_match = OPTION_MARK_RE.match(line)
            if option_match:
                current['options'].append(option_match.group(1).strip())
                continue
            if re.match(r'^\d{1,2}\s*[.)]\s', line):
                raise DraftError(index, '설문 보기는 `- ` 로 적어 주세요. 숫자로 시작하는 줄은 새 질문 번호로 읽힙니다.')
            current['prompt'].append(line)
            continue

        answer_match = ANSWER_PREFIX_RE.match(line)
        if answer_match:
            current['answer'] = _tokens(answer_match.group(2))
            continue
        points_match = POINTS_PREFIX_RE.match(line)
        if points_match:
            current['points'] = int(points_match.group(2))
            continue
        options_match = OPTIONS_PREFIX_RE.match(line)
        if options_match:
            current['options'].extend(_tokens(options_match.group(2)))
            continue
        circled = _circled_index(line)
        if circled is not None:
            current['options'].append(line[len(CIRCLED[circled]):].strip(' .)').strip())
            continue
        option_match = OPTION_MARK_RE.match(line)
        if option_match:
            current['options'].append(option_match.group(1).strip())
            continue
        if PAIR_SPLIT_RE.search(line):
            pieces = PAIR_SPLIT_RE.split(line, maxsplit=1)
            if len(pieces) == 2 and pieces[0].strip() and pieces[1].strip():
                current['pairs'].append((pieces[0].strip(), pieces[1].strip()))
                continue
        if re.match(r'^\d{1,2}\s*[.)]\s', line):
            raise DraftError(index, '보기는 `①` 또는 `- ` 로 적어 주세요. 숫자로 시작하는 줄은 새 문제 번호로 읽힙니다.')
        current['prompt'].append(line)

    if not blocks:
        raise DraftError(0, '문항을 찾지 못했습니다. `1. [객관식] 문제` 형식으로 적어 주세요.')

    questions = [_finalize(block) for block in blocks]
    survey_questions = [_finalize_survey(block) for block in survey_blocks]
    return {
        'title': meta.get('title', ''),
        'book_title': meta.get('book_title', ''),
        'level_label': meta.get('level_label', ''),
        'questions': questions,
        'survey_title': meta.get('survey_title', ''),
        'survey_intro': meta.get('survey_intro', ''),
        'survey_questions': survey_questions,
    }


def normalize_question(raw: Dict[str, Any]) -> Dict[str, Any]:
    """JSON으로 받은 문항도 조금 너그럽게 다듬는다.

    - 유형 이름을 한글로 적어도 알아듣는다(`객관식` → `choice`).
    - 객관식 정답을 보기 글자나 ①로 적어도 순번으로 바꾼다.
    """
    data = dict(raw or {})
    declared = str(data.get('type') or '').strip()
    key = TYPE_LABEL_TO_KEY.get(declared.replace(' ', '').lower())
    if key:
        data['type'] = key
    options = [str(item).strip() for item in (data.get('options') or []) if str(item).strip()]
    answer = [str(item).strip() for item in (data.get('answer') or []) if str(item).strip()]
    if data.get('type') == 'choice' and options:
        try:
            answer = _resolve_choice_answer(answer, options)
        except DraftError:
            pass
    data['options'] = options
    data['answer'] = answer
    return data


def parse_json(text: str) -> Dict[str, Any]:
    """JSON 초안([...] 또는 {"questions": [...]})도 같은 모양으로 맞춘다."""
    try:
        parsed = json.loads(text)
    except ValueError as error:
        raise DraftError(0, 'JSON 형식이 맞지 않습니다: %s' % error)
    if isinstance(parsed, dict):
        questions = parsed.get('questions') or []
        meta = parsed
    else:
        questions = parsed
        meta = {}
    if not isinstance(questions, list) or not questions:
        raise DraftError(0, '문항 목록이 비어 있습니다.')
    survey = meta.get('survey') if isinstance(meta, dict) else None
    survey = survey if isinstance(survey, dict) else {}
    survey_questions = survey.get('questions') or []
    if not isinstance(survey_questions, list):
        survey_questions = []
    return {
        'title': str(meta.get('title') or ''),
        'book_title': str(meta.get('book_title') or ''),
        'level_label': str(meta.get('level_label') or ''),
        'questions': [normalize_question(item) for item in questions if isinstance(item, dict)],
        'survey_title': str(survey.get('title') or ''),
        'survey_intro': str(survey.get('intro') or ''),
        'survey_questions': [normalize_survey_question(item)
                             for item in survey_questions if isinstance(item, dict)],
    }


def parse_any(text: str) -> Dict[str, Any]:
    """붙여 넣은 내용이 JSON인지 줄글 초안인지 알아서 해석한다."""
    stripped = (text or '').strip()
    if stripped[:1] in ('[', '{'):
        return parse_json(stripped)
    return parse_draft(stripped)


def format_summary(parsed: Dict[str, Any]) -> str:
    """해석 결과를 사람이 확인하기 좋게 짧게 보여 준다."""
    label = {'choice': '객관식', 'match': '짝 연결', 'blank': '빈칸', 'order': '순서'}
    questions = parsed['questions']
    rows = ['%d문항' % len(questions)]
    for index, item in enumerate(questions, start=1):
        rows.append('%d. [%s] %s' % (index, label.get(item['type'], item['type']),
                                    item['prompt'][:40]))
    survey_questions = parsed.get('survey_questions') or []
    if survey_questions:
        title = parsed.get('survey_title') or '(이름 없음)'
        rows.append('설문 %d문항 · %s' % (len(survey_questions), title))
        for index, item in enumerate(survey_questions, start=1):
            rows.append('S%d. [%s] %s%s' % (index, SURVEY_LABELS.get(item['type'], item['type']),
                                           item['prompt'][:40],
                                           '' if item.get('is_required', True) else ' (선택)'))
    return '\n'.join(rows)
