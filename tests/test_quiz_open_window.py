"""문제지 링크를 열어 두는 시간(닫는 때)과 풀이 시간 선택 폭을 확인한다.

링크는 5분에서 7일까지 열어 둘 수 있고, 학생 배포·익명 응답·테스트 풀기가 각자의 기본값을 쓴다.
"""
import sqlite3
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import quiz

STAFF = {'username': 'admin', 'role': 'admin'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizOpenWindowTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_open_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT, Grade TEXT DEFAULT '',
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='닫는 때 문제지',
            questions=[
                quiz.ImportQuestion(type='choice', prompt='첫째', options=['가', '나'], answer=['0']),
            ],
        ), current_user=STAFF)['id']

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def deploy(self, minutes):
        return quiz.deploy_quiz(self.set_id, quiz.DeployRequest(
            minutes=minutes, student_ids=[1]), REQUEST, current_user=STAFF)

    def open_link(self, minutes):
        return quiz.deploy_open_quiz(self.set_id, quiz.DeployRequest(
            class_id=0, minutes=minutes), REQUEST, current_user=STAFF)

    def closes_in_minutes(self, deployment):
        closes = quiz._parse_iso(deployment['closes_at'])
        return (closes - quiz._now()).total_seconds() / 60

    def stored_closes_in_minutes(self, deployment_id):
        row = self.conn.execute(
            'SELECT OpensAt, ClosesAt FROM QuizDeployments WHERE id = ?', (deployment_id,)
        ).fetchone()
        return ((quiz._parse_iso(row['ClosesAt']) - quiz._parse_iso(row['OpensAt']))
                .total_seconds() / 60)

    def test_student_link_opens_for_chosen_time(self):
        for minutes in (10, 60, 120, 1440, 10080):
            with self.subTest(minutes=minutes):
                deployment = self.deploy(minutes)
                self.assertEqual(deployment['minutes'], minutes)
                self.assertAlmostEqual(self.closes_in_minutes(deployment), minutes, delta=2)
                self.assertAlmostEqual(
                    self.stored_closes_in_minutes(deployment['id']), minutes, delta=1)

    def test_short_link_time_is_raised_to_five_minutes(self):
        deployment = self.deploy(1)
        self.assertEqual(deployment['minutes'], 5)
        self.assertAlmostEqual(self.stored_closes_in_minutes(deployment['id']), 5, delta=1)

    def test_empty_link_time_uses_one_week(self):
        # 배포 화면의 기본은 일주일이고, 빈 값도 일주일로 채운다.
        self.assertEqual(self.deploy(0)['minutes'], 60 * 24 * 7)
        self.assertEqual(quiz._normalize_open_minutes(None), 60 * 24 * 7)
        self.assertEqual(quiz._normalize_open_minutes(''), 60 * 24 * 7)
        self.assertEqual(quiz._normalize_open_minutes(None, default=60), 60)

    def test_link_time_is_capped_at_one_week(self):
        deployment = self.deploy(999999)
        self.assertEqual(deployment['minutes'], 60 * 24 * 7)
        self.assertAlmostEqual(self.stored_closes_in_minutes(deployment['id']), 60 * 24 * 7, delta=1)

    def test_anonymous_link_uses_chosen_time(self):
        # 예전에는 늘 2시간(120분)으로 열렸다.
        for minutes in (120, 1440, 10080):
            with self.subTest(minutes=minutes):
                deployment = self.open_link(minutes)
                self.assertEqual(deployment['mode'], 'open')
                self.assertEqual(deployment['minutes'], minutes)
                self.assertAlmostEqual(
                    self.stored_closes_in_minutes(deployment['id']), minutes, delta=1)

    def test_anonymous_link_uses_one_week_when_empty(self):
        self.assertEqual(self.open_link(0)['minutes'], 60 * 24 * 7)

    def test_preview_keeps_two_hours_when_empty(self):
        preview = quiz.start_preview(self.set_id, REQUEST, current_user=STAFF)
        self.assertAlmostEqual(self.stored_closes_in_minutes(preview['deployment_id']), 120, delta=1)

    def test_time_limit_accepts_forty_five_and_ninety_minutes(self):
        self.assertEqual(
            quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=45),
                             current_user=STAFF)['time_limit_minutes'], 45)
        self.assertEqual(
            quiz.update_quiz(self.set_id, quiz.SetUpdate(time_limit_minutes=90),
                             current_user=STAFF)['time_limit_minutes'], 90)
        deployment = self.deploy(120)
        self.assertEqual(deployment['time_limit_minutes'], 90)
        self.assertEqual(quiz.public_quiz(deployment['token'])['time_limit_sec'], 90 * 60)


if __name__ == '__main__':
    unittest.main()
