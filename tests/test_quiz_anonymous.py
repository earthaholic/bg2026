"""익명 응시 등록과 학생 연결을 확인한다.

익명의 사람은 이름과 시험 일자만으로 등록되고, 결과는 지워지지 않고 남는다.
새 학생을 등록할 때 그 기록을 골라 연결한다.
"""
import sqlite3
import unittest
import uuid
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

import main
import quiz
from auth import get_current_staff

STAFF = {'username': 'admin', 'role': 'admin'}
TEACHER = {'username': 'kim', 'role': 'teacher'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizAnonymousTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_anonymous_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Students(rowid, Id, Name) VALUES (2, 102, '나 학생');
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='체험 문제지',
            questions=[quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                           options=['저물다', '가로등'], answer=['0'])],
        ), current_user=STAFF)['id']
        self.question_id = self.conn.execute(
            'SELECT id FROM QuizQuestions WHERE SetId = ?', (self.set_id,)).fetchone()['id']
        self.opened = quiz.deploy_open_quiz(self.set_id, quiz.DeployRequest(class_id=0, minutes=60),
                                            REQUEST, current_user=STAFF)

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def submit(self, name='체험 학생', exam_date='2026-11-30', token=None):
        return quiz.public_submit(token or self.opened['token'], quiz.PublicSubmit(
            anonymous=True, student_name=name, exam_date=exam_date,
            answers={str(self.question_id): 0}))

    def attempt_id(self):
        return self.conn.execute('SELECT id FROM QuizAttempts ORDER BY id DESC').fetchone()[0]

    def test_anonymous_screen_requires_staff(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/user/quiz-anonymous', paths)
        self.assertIn('/api/user/quiz-anonymous/link', paths)
        self.assertIn('/api/user/quiz-anonymous/unlink', paths)
        for path in ('/api/user/quiz-anonymous', '/api/user/quiz-anonymous/link',
                     '/api/user/quiz-anonymous/unlink'):
            methods = [method for method in paths[path] if method != 'parameters']
            self.assertTrue(methods)
        with self.assertRaises(HTTPException) as caught:
            get_current_staff(current_user=TEACHER)
        self.assertEqual(caught.exception.status_code, 403)

    def test_open_link_starts_with_name_and_exam_date(self):
        public = quiz.public_quiz(self.opened['token'])
        self.assertTrue(public['open'])
        self.assertEqual(public['students'], [])
        self.assertEqual(public['today'], date.today().isoformat())

        result = self.submit()
        self.assertEqual(result['student_name'], '체험 학생')
        self.assertEqual(result['exam_date'], '2026-11-30')
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertEqual(attempt['ExamDate'], '2026-11-30')
        self.assertEqual(attempt['IsAnonymous'], 1)
        self.assertEqual(attempt['VersionId'], self.opened['version_no'] and attempt['VersionId'])
        self.assertTrue(attempt['VersionId'])

    def test_anonymous_record_needs_only_a_name(self):
        with self.assertRaises(HTTPException) as caught:
            self.submit(name='')
        self.assertEqual(caught.exception.status_code, 400)
        # 시험 일자를 보내지 않으면 오늘로 남긴다.
        result = self.submit(name='오늘 학생', exam_date='')
        self.assertEqual(result['exam_date'], date.today().isoformat())
        # 오늘 이후 날짜는 그대로 막는다.
        with self.assertRaises(HTTPException) as caught:
            self.submit(name='미래 학생', exam_date='2999-01-01')
        self.assertEqual(caught.exception.status_code, 400)

    def test_same_name_and_date_is_not_submitted_twice(self):
        self.submit()
        with self.assertRaises(HTTPException) as caught:
            self.submit()
        self.assertEqual(caught.exception.status_code, 409)
        # 시험 일자가 다르면 다른 시험 기록이다.
        self.submit(exam_date='2026-11-29')
        self.assertEqual(quiz.list_anonymous_attempts(current_user=STAFF)['total'], 2)

    def test_records_are_kept_and_filterable(self):
        self.submit(name='체험 학생')
        self.submit(name='다른 학생', exam_date='2026-11-01')
        records = quiz.list_anonymous_attempts(current_user=STAFF)
        self.assertEqual(records['total'], 2)
        self.assertEqual([item['name'] for item in records['items']], ['체험 학생', '다른 학생'])

        found = quiz.list_anonymous_attempts(q='다른', current_user=STAFF)
        self.assertEqual(found['total'], 1)
        dated = quiz.list_anonymous_attempts(date_from='2026-11-15', current_user=STAFF)
        self.assertEqual([item['name'] for item in dated['items']], ['체험 학생'])
        by_set = quiz.list_anonymous_attempts(set_id=self.set_id, current_user=STAFF)
        self.assertEqual(by_set['total'], 2)
        self.assertEqual(quiz.list_anonymous_attempts(set_id=self.set_id + 1,
                                                     current_user=STAFF)['total'], 0)

    def test_link_record_to_new_student(self):
        self.submit()
        attempt_id = self.attempt_id()
        linked = quiz.link_anonymous_attempts(
            quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[attempt_id]),
            current_user=STAFF)
        self.assertEqual(linked['linked'], 1)
        self.assertEqual(linked['student_name'], '나 학생')

        item = quiz.list_anonymous_attempts(current_user=STAFF)['items'][0]
        self.assertEqual(item['linked_student_row_id'], 2)
        self.assertEqual(item['linked_student_name'], '나 학생')
        # 원본 응답과 적은 이름은 그대로 남는다.
        self.assertEqual(item['name'], '체험 학생')

        only_student = quiz.list_anonymous_attempts(student_row_id=2, current_user=STAFF)
        self.assertEqual(only_student['total'], 1)
        self.assertEqual(quiz.list_anonymous_attempts(student_row_id=1,
                                                     current_user=STAFF)['total'], 0)
        self.assertEqual(quiz.list_anonymous_attempts(linked='yes', current_user=STAFF)['total'], 1)
        self.assertEqual(quiz.list_anonymous_attempts(linked='no', current_user=STAFF)['total'], 0)

    def test_student_detail_attempt_shows_linked_name(self):
        self.submit()
        attempt_id = self.attempt_id()
        quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[attempt_id]),
                                     current_user=STAFF)
        detail = quiz.attempt_detail(self.opened['id'], attempt_id, current_user=STAFF)
        self.assertEqual(detail['linked_student_name'], '나 학생')
        self.assertEqual(detail['exam_date'], '2026-11-30')

    def test_unlink_keeps_record(self):
        self.submit()
        attempt_id = self.attempt_id()
        quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[attempt_id]),
                                     current_user=STAFF)
        result = quiz.unlink_anonymous_attempts(
            quiz.AnonymousLinkRequest(attempt_ids=[attempt_id]), current_user=STAFF)
        self.assertEqual(result['unlinked'], 1)
        item = quiz.list_anonymous_attempts(current_user=STAFF)['items'][0]
        self.assertIsNone(item['linked_student_row_id'])
        self.assertEqual(quiz.list_anonymous_attempts(current_user=STAFF)['total'], 1)

    def test_link_validation(self):
        self.submit(name='첫째', exam_date='2026-11-01')
        first_id = self.attempt_id()
        self.submit(name='둘째', exam_date='2026-11-02')
        second_id = self.attempt_id()

        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=99, attempt_ids=[first_id]),
                                         current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 404)

        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[]),
                                         current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 400)

        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(
                quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[first_id, first_id]),
                current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 400)

        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(
                quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=list(range(1, 60))),
                current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 400)

        quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=1, attempt_ids=[first_id]),
                                     current_user=STAFF)
        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(
                quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[first_id, second_id]),
                current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 409)
        # 하나라도 어긋나면 전부 취소한다.
        record = self.conn.execute('SELECT LinkedStudentRowId FROM QuizAttempts WHERE id = ?',
                                   (second_id,)).fetchone()
        self.assertIsNone(record['LinkedStudentRowId'])

    def test_non_anonymous_attempt_cannot_be_linked(self):
        self.conn.execute(
            '''INSERT INTO QuizAttempts (DeploymentId, StudentRowId, StudentName, IsAnonymous,
                   SubmittedAt, DurationSec, AutoScore, MaxScore, AnswersJson, DetailJson)
               VALUES (?, 1, '가 학생', 0, '2026-11-30T10:00:00', 60, 1, 1, '{}', '{}')''',
            (self.opened['id'],),
        )
        self.conn.commit()
        row_id = self.conn.execute('SELECT id FROM QuizAttempts').fetchone()[0]
        with self.assertRaises(HTTPException) as caught:
            quiz.link_anonymous_attempts(quiz.AnonymousLinkRequest(student_row_id=2, attempt_ids=[row_id]),
                                         current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 400)

    def test_class_deployment_still_records_exam_date(self):
        self.conn.executescript('''
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '내 반', 'admin', 'MON', '16:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1);
        ''')
        self.conn.commit()
        deployment = quiz.deploy_quiz(self.set_id, quiz.DeployRequest(class_id=7, minutes=20),
                                      REQUEST, current_user=STAFF)
        quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, answers={str(self.question_id): 0}))
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertEqual(attempt['ExamDate'], date.today().isoformat())
        self.assertEqual(attempt['IsAnonymous'], 0)
        self.assertEqual(quiz.list_anonymous_attempts(current_user=STAFF)['total'], 0)


if __name__ == '__main__':
    unittest.main()
