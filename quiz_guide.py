# -*- coding: utf-8 -*-
"""문제지 초안 규칙을 공개 페이지로 보여 주고, AI가 읽을 텍스트로도 내려 준다.

규칙 원본은 docs/문제지_초안_규칙.md 하나뿐이다. 화면과 텍스트가 같은 파일을 읽으므로
설명이 서로 어긋나지 않는다. 로그인 없이 열린다.
"""
import html
import io
import os
import re
from typing import Dict

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SPEC_PATH = os.path.join(BASE_DIR, 'docs', '문제지_초안_규칙.md')
SPEC_TITLE = '문제지 초안 규칙'


def spec_text() -> str:
    """규칙 원본(마크다운)을 그대로 돌려준다."""
    with io.open(SPEC_PATH, encoding='utf-8') as handle:
        return handle.read()


def _inline(text: str) -> str:
    escaped = html.escape(text, quote=False)
    escaped = re.sub(r'`([^`]+)`', r'<code>\1</code>', escaped)
    escaped = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', escaped)
    return escaped


def spec_html(text: str = None) -> str:
    """규칙 문서를 읽기 좋은 HTML로 바꾼다(제목·문단·목록·예시 상자만 지원)."""
    source = spec_text() if text is None else text
    blocks = []
    paragraph = []
    items = []
    item_tag = 'ul'
    in_code = False
    code_lines = []

    def flush_paragraph():
        if paragraph:
            blocks.append('<p>%s</p>' % _inline(' '.join(paragraph)))
            del paragraph[:]

    def flush_list():
        nonlocal item_tag
        if items:
            blocks.append('<%s>%s</%s>' % (item_tag, ''.join(items), item_tag))
            del items[:]
        item_tag = 'ul'

    for raw in source.split('\n'):
        line = raw.rstrip()
        stripped = line.strip()

        if stripped.startswith('```'):
            if in_code:
                blocks.append('<pre><code>%s</code></pre>' % html.escape('\n'.join(code_lines), quote=False))
                code_lines = []
                in_code = False
            else:
                flush_paragraph()
                flush_list()
                in_code = True
            continue
        if in_code:
            code_lines.append(raw)
            continue

        if not stripped:
            flush_paragraph()
            flush_list()
            continue

        heading = re.match(r'^(#{1,3})\s+(.*)$', stripped)
        if heading:
            flush_paragraph()
            flush_list()
            level = len(heading.group(1))
            blocks.append('<h%d>%s</h%d>' % (level, _inline(heading.group(2)), level))
            continue

        bullet = re.match(r'^[-*]\s+(.*)$', stripped)
        if bullet:
            flush_paragraph()
            if items and item_tag != 'ul':
                flush_list()
            item_tag = 'ul'
            items.append('<li>%s</li>' % _inline(bullet.group(1)))
            continue

        numbered = re.match(r'^\d+[.)]\s+(.*)$', stripped)
        if numbered:
            flush_paragraph()
            if items and item_tag != 'ol':
                flush_list()
            item_tag = 'ol'
            items.append('<li>%s</li>' % _inline(numbered.group(1)))
            continue

        paragraph.append(stripped)

    flush_paragraph()
    flush_list()
    return '\n'.join(blocks)


def sample_draft(text: str = None) -> str:
    """문서 안의 첫 예시 초안을 그대로 꺼낸다(복사 단추용)."""
    source = spec_text() if text is None else text
    match = re.search(r'```\n(.*?)```', source, re.S)
    return match.group(1).rstrip() if match else ''


def guide(request_base: str = '') -> Dict[str, str]:
    """화면에 필요한 값들을 한 번에 만든다."""
    base = (request_base or '').rstrip('/')
    text = spec_text()
    return {
        'html': spec_html(text),
        'sample': sample_draft(text),
        'url': base + '/quiz-guide',
        'text_url': base + '/quiz-guide.txt',
    }
