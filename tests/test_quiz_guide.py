# -*- coding: utf-8 -*-
"""문제지 초안 규칙 공개 페이지와 텍스트 판을 확인한다."""
import io
import os
import unittest

from fastapi.testclient import TestClient

import main
import quiz_guide


class QuizGuidePageTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app, raise_server_exceptions=False)

    def test_routes_are_public(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/quiz-guide', paths)
        self.assertIn('/quiz-guide.txt', paths)
        for route in main.app.routes:
            if getattr(route, 'path', '') in ('/quiz-guide', '/quiz-guide.txt'):
                self.assertFalse(route.dependant.dependencies, route.path)

    def test_page_opens_without_login(self):
        response = self.client.get('/quiz-guide')
        self.assertEqual(response.status_code, 200)
        html = response.text
        for phrase in ('문제지 초안 규칙', '객관식', '짝 연결', '빈칸', '순서 배열',
                       '짧은 답', '문제 초안 넣기', '/quiz-guide.txt', 'AI에게 이 주소를 주세요'):
            self.assertIn(phrase, html)
        self.assertNotIn('```', html)

    def test_text_version_is_plain_and_complete(self):
        response = self.client.get('/quiz-guide.txt')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers['content-type'].startswith('text/plain'))
        body = response.text
        for phrase in ('1. 무엇을 만드나', '정답:', '①', '빈칸은 문제 안에', '짧은 답, 서술형'):
            self.assertIn(phrase, body)

    def test_spec_renders_headings_lists_and_code(self):
        html = quiz_guide.spec_html()
        self.assertIn('<h1>', html)
        self.assertIn('<h2>', html)
        self.assertIn('<ul>', html)
        self.assertIn('<pre><code>', html)
        self.assertIn('문제지: 팥죽 할머니와 호랑이', html)

    def test_sample_draft_is_extracted(self):
        sample = quiz_guide.sample_draft()
        self.assertIn('1. [객관식]', sample)
        self.assertIn('[순서]', sample)


    def test_guide_is_linked_from_manual_and_login(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        manual = io.open(os.path.join(root, 'templates', 'teacher_manual.html'), encoding='utf-8').read()
        self.assertIn('href="/quiz-guide"', manual)
        self.assertIn('AI로 문제지 초안을 만들어요', manual)

        page = io.open(os.path.join(root, 'templates', 'index.html'), encoding='utf-8').read()
        self.assertIn('id="btn-quiz-guide" href="/quiz-guide"', page)
        self.assertIn('login-guide-link', page)
        self.assertIn('문제지 초안 규칙', page)


if __name__ == '__main__':
    unittest.main()
