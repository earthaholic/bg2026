"""문제지 라우터와 자동 채점 규칙을 확인한다."""
import sqlite3
import unittest
import uuid
from datetime import timedelta
from unittest.mock import patch

from fastapi import HTTPException

import quiz

STAFF = {'username': 'admin', 'role': 'admin'}


def question(qid, qtype, points=1, options=None, answer=None, prompt='문제'):
    return {
        'id': qid,
        'type': qtype,
        'prompt': prompt,
        'options': options or [],
        'answer': answer or [],
        'points': points,
        'sample_answer': '',
        'explanation': '',
        'is_required': True,
        'type_label': quiz.TYPE_LABELS[qtype],
    }


class QuizTypeTests(unittest.TestCase):
    def test_only_four_question_types_remain(self):
        self.assertEqual(set(quiz.QUESTION_TYPES), {'choice', 'match', 'blank', 'order'})
        self.assertEqual(set(quiz.TYPE_LABELS), set(quiz.QUESTION_TYPES))

    def test_short_and_essay_are_rejected(self):
        for qtype in ('short', 'essay'):
            with self.assertRaises(HTTPException) as caught:
                quiz._validate_question(quiz.QuestionPayload(type=qtype, prompt='문제', answer=['가']))
            self.assertEqual(caught.exception.status_code, 400)


class QuizFlowTests(unittest.TestCase):
    """익명 응답·풀기 시간·배포한 문제지 삭제를 실제 SQLite로 확인한다."""

    def setUp(self):
        self.uri = 'file:quiz_flow_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        connection_patch = patch.object(quiz, 'get_db_connection', side_effect=self.connect)
        connection_patch.start()
        self.addCleanup(connection_patch.stop)
        audit_patch = patch.object(quiz, 'write_audit_log')
        self.audit = audit_patch.start()
        self.addCleanup(audit_patch.stop)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Students(rowid, Id, Name) VALUES (2, 102, '나 학생');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '가 반', 'admin', 'MON', '16:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1), (7, 2);
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = self.seed_quiz()
        self.deployment_id, self.token = self.seed_deployment()

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def seed_quiz(self):
        created = quiz.import_quiz(quiz.ImportPayload(
            title='호랑이 문제지',
            book_title='간식을 먹으러 온 호랑이',
            questions=[
                quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                    options=['저물다', '가로등'], answer=['0']),
                quiz.ImportQuestion(type='order', prompt='차례대로',
                                    options=['가', '나', '다']),
            ],
        ), current_user=STAFF)
        return created['id']

    def seed_deployment(self):
        token = 'tok_' + uuid.uuid4().hex[:8]
        now = quiz._now()
        cursor = self.conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt)
               VALUES (?,?,?,?,?,'active',?,?,?,?)''',
            (self.set_id, 7, '가 반', 'admin', token, quiz._iso(now - timedelta(minutes=1)),
             quiz._iso(now + timedelta(minutes=20)), 'admin', quiz._iso(now)),
        )
        self.conn.commit()
        return cursor.lastrowid, token

    def questions(self):
        rows = self.conn.execute(
            'SELECT id, Type FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo',
            (self.set_id,),
        ).fetchall()
        return [(row['id'], row['Type']) for row in rows]

    def test_import_creates_numbered_questions(self):
        rows = self.conn.execute(
            'SELECT OrderNo, Type, SectionIndex FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo',
            (self.set_id,),
        ).fetchall()
        self.assertEqual([row['OrderNo'] for row in rows], [1, 2])
        self.assertEqual([row['Type'] for row in rows], ['choice', 'order'])
        self.assertEqual({row['SectionIndex'] for row in rows}, {0})

    def test_points_are_not_kept(self):
        """배점은 받지 않는다. 만점은 문항 수다."""
        created = quiz.import_quiz(quiz.ImportPayload(title='배점 확인', questions=[
            {'type': 'choice', 'prompt': '가?', 'options': ['가', '나'], 'answer': ['0'], 'points': 5},
            {'type': 'choice', 'prompt': '나?', 'options': ['가', '나'], 'answer': ['1'], 'points': 3},
        ]), current_user=STAFF)
        self.assertEqual(created['max_score'], 2)
        points = [row['Points'] for row in self.conn.execute(
            'SELECT Points FROM QuizQuestions WHERE SetId = ?', (created['id'],))]
        self.assertEqual(points, [1, 1])

    def test_startup_resets_leftover_points(self):
        self.conn.execute('UPDATE QuizQuestions SET Points = 7 WHERE SetId = ?', (self.set_id,))
        self.conn.commit()
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        points = {row['Points'] for row in self.conn.execute(
            'SELECT Points FROM QuizQuestions WHERE SetId = ?', (self.set_id,))}
        self.assertEqual(points, {1})

    def test_anonymous_submit_keeps_duration(self):
        choice_id, order_id = [item[0] for item in self.questions()]
        quiz.public_submit(self.token, quiz.PublicSubmit(
            anonymous=True, student_name='체험 학생', exam_date='2026-11-30', duration_sec=95,
            answers={str(choice_id): 0, str(order_id): ['가', '나', '다']},
        ))
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertEqual(attempt['IsAnonymous'], 1)
        self.assertEqual(attempt['DurationSec'], 95)
        self.assertEqual(attempt['AutoScore'], 2)
        # 익명 응시는 이름과 시험 일자로만 등록된다.
        self.assertEqual(attempt['StudentName'], '체험 학생')
        self.assertEqual(attempt['ExamDate'], '2026-11-30')

    def test_anonymous_attempt_shows_in_results(self):
        choice_id, order_id = [item[0] for item in self.questions()]
        quiz.public_submit(self.token, quiz.PublicSubmit(
            anonymous=True, student_name='체험 학생', exam_date='2026-11-30', duration_sec=125,
            answers={str(choice_id): 1, str(order_id): ['가', '나', '다']},
        ))
        results = quiz.deployment_results(self.deployment_id, current_user=STAFF)
        names = [row['name'] for row in results['students']]
        self.assertEqual(names, ['가 학생', '나 학생', '체험 학생'])
        anonymous = results['students'][2]
        self.assertTrue(anonymous['anonymous'])
        self.assertEqual(anonymous['exam_date'], '2026-11-30')
        self.assertEqual(anonymous['duration_sec'], 125)
        self.assertEqual(anonymous['score'], 1)
        self.assertEqual(results['anonymous_count'], 1)
        self.assertEqual(results['average_duration_sec'], 125)
        self.assertEqual(results['submitted'], 1)

        status = quiz.deployment_status(self.deployment_id, current_user=STAFF)
        self.assertEqual(status['total_count'], 3)
        self.assertEqual(status['anonymous_count'], 1)
        self.assertTrue(status['roster'][2]['anonymous'])

    def test_attempt_detail_opens_by_attempt_id(self):
        choice_id, order_id = [item[0] for item in self.questions()]
        quiz.public_submit(self.token, quiz.PublicSubmit(
            anonymous=True, student_name='체험 학생', exam_date='2026-11-30', duration_sec=61,
            answers={str(choice_id): 0, str(order_id): ['가', '나', '다']},
        ))
        attempt_id = self.conn.execute('SELECT id FROM QuizAttempts').fetchone()[0]
        detail = quiz.attempt_detail(self.deployment_id, attempt_id, current_user=STAFF)
        self.assertEqual(detail['student_name'], '체험 학생')
        self.assertEqual(detail['exam_date'], '2026-11-30')
        self.assertEqual(detail['duration_sec'], 61)
        self.assertTrue(detail['anonymous'])

    def test_anonymous_submit_requires_name_and_exam_date(self):
        with self.assertRaises(HTTPException) as caught:
            quiz.public_submit(self.token, quiz.PublicSubmit(anonymous=True, duration_sec=10,
                                                            answers={}))
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException):
            quiz.public_submit(self.token, quiz.PublicSubmit(
                anonymous=True, student_name='체험 학생', exam_date='2999-01-01', answers={}))

    def test_named_student_submit_shows_in_roster_order(self):
        choice_id, order_id = [item[0] for item in self.questions()]
        quiz.public_submit(self.token, quiz.PublicSubmit(
            student_id=2, duration_sec=40,
            answers={str(choice_id): 0, str(order_id): ['가', '나', '다']},
        ))
        results = quiz.deployment_results(self.deployment_id, current_user=STAFF)
        self.assertEqual([row['submitted'] for row in results['students']], [False, True])
        self.assertEqual(results['students'][1]['duration_sec'], 40)

    def test_deployed_quiz_needs_force_to_delete(self):
        with self.assertRaises(HTTPException) as caught:
            quiz.delete_quiz(self.set_id, current_user=STAFF)
        self.assertEqual(caught.exception.status_code, 409)

        result = quiz.delete_quiz(self.set_id, force=True, current_user=STAFF)
        self.assertEqual(result['deployments_removed'], 1)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizSets').fetchone()[0], 0)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizDeployments').fetchone()[0], 0)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizQuestions').fetchone()[0], 0)

    def test_retired_types_are_removed_on_startup(self):
        self.conn.execute(
            '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt, OptionsJson,
                   AnswerJson, Points) VALUES (?, 2, 9, 'essay', '써 보세요', '[]', '[]', 0)''',
            (self.set_id,),
        )
        self.conn.commit()
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        types = [row['Type'] for row in self.conn.execute(
            'SELECT Type FROM QuizQuestions WHERE SetId = ?', (self.set_id,)).fetchall()]
        self.assertNotIn('essay', types)
        sections = {row['SectionIndex'] for row in self.conn.execute(
            'SELECT SectionIndex FROM QuizQuestions WHERE SetId = ?', (self.set_id,)).fetchall()}
        self.assertEqual(sections, {0})

    def test_deleting_middle_question_renumbers(self):
        created = quiz.import_quiz(quiz.ImportPayload(title='번호 확인', questions=[
            {'type': 'choice', 'prompt': '문항%d' % number, 'options': ['가', '나'], 'answer': ['0']}
            for number in range(1, 6)
        ]), current_user=STAFF)
        set_id = created['id']
        third = created['questions'][2]['id']

        quiz.delete_question(set_id, third, current_user=STAFF)

        rows = self.conn.execute(
            'SELECT OrderNo, Prompt FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo', (set_id,)
        ).fetchall()
        self.assertEqual([row['OrderNo'] for row in rows], [1, 2, 3, 4])
        self.assertEqual([row['Prompt'] for row in rows], ['문항1', '문항2', '문항4', '문항5'])

    def test_startup_removes_number_gaps(self):
        cursor = self.conn.execute(
            '''INSERT INTO QuizSets (Title, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt)
               VALUES ('빈틈 확인', 'admin', 'admin', '', '')'''
        )
        set_id = cursor.lastrowid
        for order_no in (1, 5, 9):
            self.conn.execute(
                '''INSERT INTO QuizQuestions (SetId, SectionIndex, OrderNo, Type, Prompt,
                       OptionsJson, AnswerJson, Points)
                   VALUES (?, 0, ?, 'choice', '문항', '["가","나"]', '["0"]', 1)''',
                (set_id, order_no),
            )
        self.conn.commit()

        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()

        numbers = [row['OrderNo'] for row in self.conn.execute(
            'SELECT OrderNo FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo', (set_id,))]
        self.assertEqual(numbers, [1, 2, 3])


    def test_blank_question_requires_slots(self):
        with self.assertRaises(HTTPException):
            quiz._validate_question(quiz.QuestionPayload(
                type='blank', prompt='빈칸 없음', options=['가'], answer=['가']))


if __name__ == '__main__':
    unittest.main()
