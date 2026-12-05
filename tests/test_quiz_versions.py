"""문제 버전 보관을 확인한다.

결과를 남긴 뒤에도 문제를 늘리거나 줄일 수 있어야 하고, 지난 결과는 낼 때의 문항을 그대로 보여 줘야 한다.
"""
import sqlite3
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import main
import quiz

STAFF = {'username': 'admin', 'role': 'admin'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizVersionTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_versions_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '내 반', 'admin', 'MON', '16:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1);
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = self.seed_quiz()

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def seed_quiz(self):
        created = quiz.import_quiz(quiz.ImportPayload(
            title='호랑이 문제지',
            questions=[
                quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                    options=['저물다', '가로등'], answer=['0']),
                quiz.ImportQuestion(type='blank', prompt='___ 가 밝았다',
                                    options=['아침', '밤'], answer=['아침']),
            ],
        ), current_user=STAFF)
        return created['id']

    def deploy(self, minutes=20, class_id=7):
        return quiz.deploy_quiz(self.set_id, quiz.DeployRequest(class_id=class_id, minutes=minutes),
                                REQUEST, current_user=STAFF)

    def open_deploy(self):
        return quiz.deploy_open_quiz(self.set_id, quiz.DeployRequest(class_id=0, minutes=60),
                                     REQUEST, current_user=STAFF)

    def questions(self):
        return quiz._question_rows(self.conn, self.set_id)

    def submit(self, token, question_id=None):
        rows = self.questions()
        answers = {str(rows[0]['id']): 0, str(rows[1]['id']): ['아침']}
        if question_id is not None:
            answers = {str(question_id): 0}
        return quiz.public_submit(token, quiz.PublicSubmit(student_id=1, answers=answers))

    def test_routes_are_registered(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/user/quizzes/{set_id}/open', paths)
        self.assertIn('/api/user/quizzes/{set_id}/versions', paths)

    def test_deploy_saves_question_version(self):
        deployment = self.deploy()
        self.assertEqual(deployment['version_no'], 1)
        self.assertEqual(deployment['question_count'], 2)
        rows = self.conn.execute('SELECT * FROM QuizVersions WHERE SetId = ?', (self.set_id,)).fetchall()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['QuestionCount'], 2)
        stored = self.conn.execute('SELECT VersionId, Mode FROM QuizDeployments WHERE id = ?',
                                   (deployment['id'],)).fetchone()
        self.assertEqual(stored['VersionId'], rows[0]['id'])
        self.assertEqual(stored['Mode'], 'class')

    def test_results_keep_prompts_after_questions_change(self):
        deployment = self.deploy()
        self.submit(deployment['token'])
        before = quiz.deployment_results(deployment['id'], current_user=STAFF)
        self.assertEqual(before['version_no'], 1)
        self.assertEqual([item['prompt'] for item in before['questions']], ['고른 낱말은?', '___ 가 밝았다'])

        removed = self.questions()[1]['id']
        quiz.delete_question(self.set_id, removed, current_user=STAFF)
        quiz.add_question(self.set_id, quiz.QuestionPayload(
            type='choice', prompt='새로 넣은 문제', options=['가', '나'], answer=['1']),
            current_user=STAFF)

        after = quiz.deployment_results(deployment['id'], current_user=STAFF)
        self.assertEqual(after['version_no'], 1)
        self.assertEqual(after['question_count'], 2)
        self.assertEqual([item['prompt'] for item in after['questions']], ['고른 낱말은?', '___ 가 밝았다'])
        self.assertEqual(after['current_question_count'], 2)
        self.assertTrue(after['questions_changed'])

        attempt_id = self.conn.execute('SELECT id FROM QuizAttempts').fetchone()[0]
        detail = quiz.attempt_detail(deployment['id'], attempt_id, current_user=STAFF)
        self.assertEqual([item['prompt'] for item in detail['questions']], ['고른 낱말은?', '___ 가 밝았다'])
        self.assertEqual(detail['version_no'], 1)
        # 지금 문제지에서 지운 문항도 그때 답안은 그대로 남는다.
        self.assertFalse(detail['questions'][1]['in_current_set'])

    def test_changed_questions_become_next_version(self):
        first = self.deploy()
        quiz.add_question(self.set_id, quiz.QuestionPayload(
            type='choice', prompt='더 넣은 문제', options=['가', '나'], answer=['0']),
            current_user=STAFF)
        second = self.deploy()

        self.assertEqual(first['version_no'], 1)
        self.assertEqual(second['version_no'], 2)
        self.assertEqual(second['question_count'], 3)
        versions = quiz.list_quiz_versions(self.set_id, current_user=STAFF)
        self.assertEqual([item['version_no'] for item in versions['items']], [2, 1])
        self.assertEqual(versions['items'][0]['deployment_count'], 1)
        self.assertTrue(versions['items'][0]['is_latest'])
        self.assertFalse(versions['changed_since_latest'])

        quiz.delete_question(self.set_id, self.questions()[0]['id'], current_user=STAFF)
        edited = quiz.list_quiz_versions(self.set_id, current_user=STAFF)
        self.assertTrue(edited['changed_since_latest'])

    def test_same_questions_reuse_latest_version(self):
        self.deploy()
        self.deploy()
        count = self.conn.execute('SELECT COUNT(*) FROM QuizVersions WHERE SetId = ?',
                                  (self.set_id,)).fetchone()[0]
        self.assertEqual(count, 1)

    def test_deploy_counts_include_anonymous_links(self):
        self.deploy()
        data = quiz.get_quiz(self.set_id, current_user=STAFF)
        self.assertEqual(data['use_count'], 1)
        self.assertEqual(data['deployment_count'], 1)
        self.open_deploy()
        data = quiz.get_quiz(self.set_id, current_user=STAFF)
        # 익명 응시 링크는 수업 사용 횟수에는 넣지 않고 배포 수에만 센다.
        self.assertEqual(data['use_count'], 1)
        self.assertEqual(data['deployment_count'], 2)

    def test_deleting_quiz_removes_versions(self):
        self.deploy()
        quiz.delete_quiz(self.set_id, force=True, current_user=STAFF)
        count = self.conn.execute('SELECT COUNT(*) FROM QuizVersions').fetchone()[0]
        self.assertEqual(count, 0)


if __name__ == '__main__':
    unittest.main()
