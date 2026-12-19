"""문제지 풀이 제한 시간(모든 문항 공통, 기본 5분)을 확인한다.

학생이 시작을 누른 시각부터 세고, 시간이 끝나면 지금까지 푼 답만 저장한다.
"""
import sqlite3
import unittest
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

import main
import quiz

STAFF = {'username': 'admin', 'role': 'admin'}
TEACHER = {'username': 'kim', 'role': 'teacher'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizTimeLimitTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_time_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT, Grade TEXT DEFAULT '',
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Students(rowid, Id, Name) VALUES (2, 102, '나 학생');
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='시간 제한 문제지',
            questions=[
                quiz.ImportQuestion(type='choice', prompt='첫째', options=['가', '나'], answer=['0']),
                quiz.ImportQuestion(type='choice', prompt='둘째', options=['가', '나'], answer=['0']),
            ],
        ), current_user=STAFF)['id']
        self.question_ids = [row['id'] for row in quiz._question_rows(self.conn, self.set_id)]

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def deploy(self, student_ids=(1,), minutes=20):
        return quiz.deploy_quiz(self.set_id, quiz.DeployRequest(
            minutes=minutes, student_ids=list(student_ids)), REQUEST, current_user=STAFF)

    def start(self, token, student_id=1):
        return quiz.public_start(token, quiz.PublicStart(student_id=student_id))

    def test_route_is_registered(self):
        self.assertIn('/api/quiz/{token}/start', main.app.openapi()['paths'])

    def test_new_quiz_defaults_to_five_minutes(self):
        data = quiz.get_quiz(self.set_id, current_user=STAFF)
        self.assertEqual(data['time_limit_minutes'], 5)
        updated = quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=3),
                                   current_user=STAFF)
        self.assertEqual(updated['time_limit_minutes'], 3)
        # 0은 제한 없음이며, 음수나 너무 큰 값은 기본값·상한으로 다듬는다.
        self.assertEqual(quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=0),
                                          current_user=STAFF)['time_limit_minutes'], 0)
        self.assertEqual(quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=-3),
                                          current_user=STAFF)['time_limit_minutes'], 5)
        self.assertEqual(quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=9999),
                                          current_user=STAFF)['time_limit_minutes'], 120)

    def test_deploy_copies_time_limit(self):
        quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=10), current_user=STAFF)
        deployment = self.deploy()
        stored = self.conn.execute(
            'SELECT TimeLimitMinutes FROM QuizDeployments WHERE id = ?', (deployment['id'],)
        ).fetchone()['TimeLimitMinutes']
        self.assertEqual(stored, 10)
        public = quiz.public_quiz(deployment['token'])
        self.assertEqual(public['time_limit_sec'], 600)

    def test_preview_is_not_timed(self):
        preview = quiz.start_preview(self.set_id, REQUEST, minutes=60, current_user=STAFF)
        self.assertEqual(quiz.public_quiz(preview['token'])['time_limit_sec'], 0)
        started = self.start(preview['token'])
        self.assertTrue(started['preview'])
        self.assertEqual(started['limit_sec'], 0)

    def test_start_counts_from_first_start(self):
        deployment = self.deploy()
        first = self.start(deployment['token'])
        self.assertEqual(first['limit_sec'], 300)
        self.assertFalse(first['expired'])
        self.assertGreater(first['remaining_sec'], 280)
        # 다시 시작해도 남은 시간은 줄어들 뿐 늘지 않는다.
        self.conn.execute('UPDATE QuizAttemptStarts SET StartedAt = ?',
                          (quiz._iso(quiz._now() - timedelta(seconds=120)),))
        self.conn.commit()
        second = self.start(deployment['token'])
        self.assertLessEqual(second['remaining_sec'], 180)
        self.assertGreaterEqual(second['remaining_sec'], 170)

    def test_start_blocks_unknown_student_and_resubmission(self):
        deployment = self.deploy()
        with self.assertRaises(HTTPException) as caught:
            self.start(deployment['token'], student_id=2)
        self.assertEqual(caught.exception.status_code, 400)

        quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, answers={str(self.question_ids[0]): 0, str(self.question_ids[1]): 0}))
        with self.assertRaises(HTTPException) as caught:
            self.start(deployment['token'])
        self.assertEqual(caught.exception.status_code, 409)

    def test_timeout_saves_only_answered_questions(self):
        deployment = self.deploy()
        self.start(deployment['token'])
        # 아직 안 푼 문제가 있어도 시간이 끝났으면 그대로 저장한다.
        result = quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, timed_out=True,
            answers={str(self.question_ids[0]): 0}))
        self.assertTrue(result['timed_out'])
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertEqual(attempt['AutoScore'], 1)
        self.assertEqual(attempt['MaxScore'], 2)
        answers = quiz._loads(attempt['AnswersJson'], {})
        self.assertEqual(list(answers.keys()), [str(self.question_ids[0])])

    def test_unanswered_is_still_blocked_before_timeout(self):
        deployment = self.deploy()
        self.start(deployment['token'])
        with self.assertRaises(HTTPException) as caught:
            quiz.public_submit(deployment['token'], quiz.PublicSubmit(
                student_id=1, answers={str(self.question_ids[0]): 0}))
        self.assertEqual(caught.exception.status_code, 400)

    def test_late_submit_is_saved_as_timed_out_and_duration_is_capped(self):
        deployment = self.deploy()
        self.start(deployment['token'])
        # 시작 시각을 6분 전으로 돌려 시간이 지난 상태를 만든다.
        self.conn.execute('UPDATE QuizAttemptStarts SET StartedAt = ?',
                          (quiz._iso(quiz._now() - timedelta(minutes=6)),))
        self.conn.commit()
        result = quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, answers={str(self.question_ids[0]): 0}))
        self.assertTrue(result['timed_out'])
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertEqual(attempt['DurationSec'], 300)
        self.assertEqual(attempt['AutoScore'], 1)

    def test_enough_time_submits_normally(self):
        deployment = self.deploy()
        self.start(deployment['token'])
        result = quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, duration_sec=42,
            answers={str(self.question_ids[0]): 0, str(self.question_ids[1]): 0}))
        self.assertFalse(result['timed_out'])
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        # 시작 시각이 있으면 클라이언트가 보낸 시간이 아니라 서버가 잰 시간을 쓴다.
        self.assertLessEqual(attempt['DurationSec'], 5)
        self.assertEqual(attempt['AutoScore'], 2)

    def test_import_can_set_no_limit_on_existing_quiz(self):
        quiz.import_quiz(quiz.ImportPayload(
            set_id=self.set_id, time_limit_minutes=0,
            questions=[quiz.ImportQuestion(type='choice', prompt='셋째', options=['가', '나'],
                                          answer=['0'])],
        ), current_user=STAFF)
        self.assertEqual(quiz.get_quiz(self.set_id, current_user=STAFF)['time_limit_minutes'], 0)

    def test_no_time_limit_deploys_with_zero(self):
        quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=0), current_user=STAFF)
        deployment = self.deploy()
        self.assertEqual(deployment['time_limit_minutes'], 0)
        self.assertEqual(quiz.public_quiz(deployment['token'])['time_limit_sec'], 0)

    def test_no_time_limit_never_expires(self):
        quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=0), current_user=STAFF)
        deployment = self.deploy()
        first = self.start(deployment['token'])
        self.assertFalse(first['expired'])
        self.assertEqual(first['limit_sec'], 0)
        # 하루가 지나도 시작할 수 있고 시간도 세지 않는다.
        self.conn.execute('UPDATE QuizAttemptStarts SET StartedAt = ?',
                          (quiz._iso(quiz._now() - timedelta(days=1)),))
        self.conn.commit()
        again = self.start(deployment['token'])
        self.assertFalse(again['expired'])
        self.assertEqual(again['remaining_sec'], 0)

    def test_no_time_limit_submit_is_not_timed_out(self):
        quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=0), current_user=STAFF)
        deployment = self.deploy()
        self.start(deployment['token'])
        # 제한이 없으므로 하루가 지나도 TimedOut이 아니고 풀기 시간도 자르지 않는다.
        self.conn.execute('UPDATE QuizAttemptStarts SET StartedAt = ?',
                          (quiz._iso(quiz._now() - timedelta(hours=24)),))
        self.conn.commit()
        result = quiz.public_submit(deployment['token'], quiz.PublicSubmit(
            student_id=1, answers={str(self.question_ids[0]): 0, str(self.question_ids[1]): 1}))
        self.assertFalse(result['timed_out'])
        attempt = self.conn.execute('SELECT * FROM QuizAttempts').fetchone()
        self.assertGreaterEqual(attempt['DurationSec'], 24 * 3600 - 60)
        self.assertEqual(attempt['AutoScore'], 1)


if __name__ == '__main__':
    unittest.main()
