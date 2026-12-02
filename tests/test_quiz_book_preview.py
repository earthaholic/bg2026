# -*- coding: utf-8 -*-
"""문제지의 도서 연결과 테스트 풀기(응답 미기록)를 확인한다."""
import sqlite3
import unittest
import uuid
from unittest.mock import patch

from starlette.requests import Request

import quiz
from auth import get_current_staff

STAFF = {'username': 'admin', 'role': 'admin'}


def request_stub() -> Request:
    return Request({
        'type': 'http', 'http_version': '1.1', 'method': 'POST', 'scheme': 'http',
        'path': '/api/user/quizzes/1/preview', 'raw_path': b'/api/user/quizzes/1/preview',
        'query_string': b'', 'root_path': '', 'headers': [],
        'client': ('test', 1), 'server': ('testserver', 80),
    })


class QuizBookPreviewTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_book_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        connection_patch = patch.object(quiz, 'get_db_connection', side_effect=self.connect)
        connection_patch.start()
        self.addCleanup(connection_patch.stop)
        audit_patch = patch.object(quiz, 'write_audit_log')
        audit_patch.start()
        self.addCleanup(audit_patch.stop)

        self.conn.executescript('''
            CREATE TABLE Books (Id INTEGER UNIQUE, Title TEXT, Author TEXT, Publisher TEXT);
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Books(rowid, Id, Title, Author, Publisher)
                VALUES (1, 1001, '팥죽 할머니와 호랑이', '조대인', '보림');
            INSERT INTO Books(rowid, Id, Title, Author, Publisher)
                VALUES (2, 1002, '간식을 먹으러 온 호랑이', '김작가', '봄결출판');
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '가 반', 'admin', 'MON', '16:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1);
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def seed_quiz(self, **meta):
        payload = {'title': '시험 문제지', 'book_title': '', 'questions': [
            {'type': 'choice', 'prompt': '무엇?', 'options': ['가', '나'], 'answer': ['0']},
            {'type': 'blank', 'prompt': '빈칸 ___ 을 채우세요.', 'options': ['가', '나'],
             'answer': ['가'], 'points': 2},
        ]}
        payload.update(meta)
        return quiz.import_quiz(quiz.ImportPayload(**payload), current_user=STAFF)

    # ---------------------------------------------------------------- 도서 연결

    def test_create_with_book_id_links_book(self):
        created = quiz.create_quiz(quiz.SetCreate(title='연결 문제지', book_id=1001),
                                   current_user=STAFF)
        self.assertEqual(created['book_id'], 1001)
        self.assertTrue(created['book_linked'])
        self.assertEqual(created['book_title'], '팥죽 할머니와 호랑이')

    def test_update_links_and_clears_book(self):
        created = quiz.create_quiz(quiz.SetCreate(title='연결 문제지'), current_user=STAFF)
        self.assertFalse(created['book_linked'])

        linked = quiz.update_quiz(created['id'], quiz.SetUpdate(book_id=2), current_user=STAFF)
        self.assertEqual(linked['book_id'], 1002)
        self.assertEqual(linked['book_title'], '간식을 먹으러 온 호랑이')

        cleared = quiz.update_quiz(created['id'], quiz.SetUpdate(clear_book=True), current_user=STAFF)
        self.assertIsNone(cleared['book_id'])
        self.assertFalse(cleared['book_linked'])

    def test_unknown_book_id_is_rejected(self):
        created = quiz.create_quiz(quiz.SetCreate(title='연결 문제지'), current_user=STAFF)
        with self.assertRaises(quiz.HTTPException) as caught:
            quiz.update_quiz(created['id'], quiz.SetUpdate(book_id=9999), current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 404)

    def test_import_matches_book_by_exact_title(self):
        created = self.seed_quiz(book_title='팥죽 할머니와 호랑이')
        self.assertEqual(created['book_id'], 1001)
        self.assertEqual(created['book_title'], '팥죽 할머니와 호랑이')

    def test_import_leaves_unknown_title_unlinked(self):
        created = self.seed_quiz(book_title='목록에 없는 책')
        self.assertIsNone(created['book_id'])
        self.assertEqual(created['book_title'], '목록에 없는 책')

    # ---------------------------------------------------------------- 테스트 풀기

    def test_preview_route_requires_staff(self):
        found = None
        for route in quiz.router.routes:
            if route.path == '/api/user/quizzes/{set_id}/preview':
                found = route
        self.assertIsNotNone(found)
        dependencies = [dep.call for dep in found.dependant.dependencies]
        self.assertIn(get_current_staff, dependencies)

    def test_preview_link_runs_without_class(self):
        created = self.seed_quiz()
        preview = quiz.start_preview(created['id'], request=request_stub(), minutes=60,
                                     current_user=STAFF)
        self.assertTrue(preview['preview'])
        self.assertIn('/q/', preview['url'])

        public = quiz.public_quiz(preview['token'])
        self.assertTrue(public['preview'])
        self.assertEqual(public['students'], [])
        self.assertEqual(len(public['questions']), 2)

    def test_preview_submit_is_not_recorded(self):
        created = self.seed_quiz()
        preview = quiz.start_preview(created['id'], request=request_stub(), current_user=STAFF)
        public = quiz.public_quiz(preview['token'])
        answers = {}
        for item in public['questions']:
            answers[str(item['id'])] = 0 if item['type'] == 'choice' else ['가']

        result = quiz.public_submit(preview['token'], quiz.PublicSubmit(
            anonymous=True, duration_sec=45, answers=answers))
        self.assertTrue(result['preview'])
        self.assertEqual(result['score'], 3)
        self.assertEqual(result['max_score'], 3)
        self.assertEqual(len(result['items']), 2)
        self.assertTrue(result['items'][0]['correct'])
        self.assertEqual(result['items'][0]['expected'], ['0'])
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizAttempts').fetchone()[0], 0)

    def test_preview_is_not_counted_as_deployment(self):
        created = self.seed_quiz()
        quiz.start_preview(created['id'], request=request_stub(), current_user=STAFF)
        items = quiz.list_quizzes(current_user=STAFF)['items']
        self.assertEqual(items[0]['use_count'], 0)

    def test_preview_answer_can_be_wrong(self):
        created = self.seed_quiz()
        preview = quiz.start_preview(created['id'], request=request_stub(), current_user=STAFF)
        public = quiz.public_quiz(preview['token'])
        answers = {}
        for item in public['questions']:
            answers[str(item['id'])] = 1 if item['type'] == 'choice' else ['나']
        result = quiz.public_submit(preview['token'], quiz.PublicSubmit(
            anonymous=True, answers=answers))
        self.assertEqual(result['score'], 0)
        self.assertFalse(result['items'][0]['correct'])
        self.assertEqual(result['items'][0]['expected'], ['0'])


if __name__ == '__main__':
    unittest.main()
