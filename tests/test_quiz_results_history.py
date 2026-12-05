"""문제지 결과 화면의 배포 이력 조회를 확인한다.

결과 화면은 가장 최근 배포 하나만 보여 주면 지난 수업의 응답이 사라진 것처럼 보인다.
배포 이력을 최근 순으로 돌려주고, 지난 배포의 결과도 그대로 조회되는지 확인한다.
"""
import sqlite3
import unittest
import uuid
from datetime import timedelta
from unittest.mock import patch

import main
import quiz

STAFF = {'username': 'admin', 'role': 'admin'}
TEACHER = {'username': 'kim', 'role': 'teacher'}
OTHER_TEACHER = {'username': 'lee', 'role': 'teacher'}


class QuizDeploymentHistoryTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_history_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        connection_patch = patch.object(quiz, 'get_db_connection', side_effect=self.connect)
        connection_patch.start()
        self.addCleanup(connection_patch.stop)
        audit_patch = patch.object(quiz, 'write_audit_log')
        audit_patch.start()
        self.addCleanup(audit_patch.stop)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            CREATE TABLE _app_users (username TEXT UNIQUE NOT NULL, password_hash TEXT DEFAULT '',
                role TEXT DEFAULT 'teacher', name TEXT NOT NULL DEFAULT '');
            INSERT INTO _app_users(username, role, name) VALUES ('kim', 'teacher', '김 선생님');
            INSERT INTO _app_users(username, role, name) VALUES ('lee', 'teacher', '이 선생님');
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Students(rowid, Id, Name) VALUES (2, 102, '나 학생');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '내 반', 'kim', 'MON', '16:00');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (8, '남의 반', 'lee', 'TUE', '17:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1), (7, 2), (8, 2);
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
            questions=[quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                           options=['저물다', '가로등'], answer=['0'])],
        ), current_user=STAFF)
        return created['id']

    def deploy(self, class_id=7, class_name='내 반', teacher='kim', minutes=20):
        """배포 하나를 만들고 (배포 번호, 접속 토큰)을 돌려준다."""
        token = 'tok_' + uuid.uuid4().hex[:10]
        now = quiz._now()
        cursor = self.conn.execute(
            '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
                   Status, OpensAt, ClosesAt, CreatedBy, CreatedAt)
               VALUES (?,?,?,?,?,'active',?,?,?,?)''',
            (self.set_id, class_id, class_name, teacher, token,
             quiz._iso(now - timedelta(minutes=minutes)), quiz._iso(now + timedelta(minutes=minutes)),
             teacher, quiz._iso(now)),
        )
        self.conn.commit()
        return cursor.lastrowid, token

    def submit(self, token, student_row_id=1):
        question_id = self.conn.execute(
            'SELECT id FROM QuizQuestions WHERE SetId = ? ORDER BY OrderNo', (self.set_id,)
        ).fetchone()['id']
        return quiz.public_submit(token, quiz.PublicSubmit(
            student_id=student_row_id,
            answers={str(question_id): 0},
        ))

    def test_route_is_registered(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/user/quizzes/{set_id}/deployments', paths)

    def test_history_is_newest_first_with_attempt_counts(self):
        first_id, first_token = self.deploy()
        self.submit(first_token)
        second_id, _ = self.deploy()
        third_id, _ = self.deploy(class_id=0, class_name='테스트 풀기', teacher='kim', minutes=120)

        data = quiz.list_deployments(self.set_id, current_user=STAFF)
        ids = [item['id'] for item in data['items']]
        self.assertEqual(ids, [third_id, second_id, first_id])
        counted = {item['id']: item['attempts'] for item in data['items']}
        self.assertEqual(counted[first_id], 1)
        self.assertEqual(counted[second_id], 0)

    def test_older_deployment_results_still_available(self):
        older_id, older_token = self.deploy()
        self.submit(older_token)
        newer_id, _ = self.deploy(class_id=0, class_name='테스트 풀기', teacher='kim')

        history = quiz.list_deployments(self.set_id, current_user=TEACHER)['items']
        answered = [item for item in history if item['attempts'] > 0]
        self.assertEqual([item['id'] for item in answered], [older_id])
        self.assertIn(newer_id, [item['id'] for item in history])

        results = quiz.deployment_results(answered[0]['id'], current_user=TEACHER)
        self.assertEqual(results['submitted'], 1)
        names = [row['name'] for row in results['students']]
        self.assertIn('가 학생', names)

    def test_teacher_sees_only_own_class_deployments(self):
        mine, _ = self.deploy(class_id=7, class_name='내 반', teacher='kim')
        theirs, _ = self.deploy(class_id=8, class_name='남의 반', teacher='lee')
        my_test, _ = self.deploy(class_id=0, class_name='테스트 풀기', teacher='kim')
        their_test, _ = self.deploy(class_id=0, class_name='테스트 풀기', teacher='lee')

        ids = [item['id'] for item in quiz.list_deployments(self.set_id, current_user=TEACHER)['items']]
        self.assertIn(mine, ids)
        self.assertIn(my_test, ids)
        self.assertNotIn(theirs, ids)
        self.assertNotIn(their_test, ids)

    def test_staff_sees_every_deployment(self):
        mine, _ = self.deploy(class_id=7, class_name='내 반', teacher='kim')
        theirs, _ = self.deploy(class_id=8, class_name='남의 반', teacher='lee')
        ids = [item['id'] for item in quiz.list_deployments(self.set_id, current_user=STAFF)['items']]
        self.assertEqual(sorted(ids), sorted([mine, theirs]))

    def test_staff_sees_who_made_each_deployment(self):
        mine, _ = self.deploy(class_id=7, class_name='내 반', teacher='kim')
        theirs, _ = self.deploy(class_id=8, class_name='남의 반', teacher='lee')
        names = {item['id']: item['teacher_name']
                 for item in quiz.list_deployments(self.set_id, current_user=STAFF)['items']}
        self.assertEqual(names[mine], '김 선생님')
        self.assertEqual(names[theirs], '이 선생님')
        # 이름이 없는 계정은 아이디로 대신한다.
        nobody, _ = self.deploy(class_id=8, class_name='남의 반', teacher='park')
        found = [item for item in quiz.list_deployments(self.set_id, current_user=STAFF)['items']
                 if item['id'] == nobody][0]
        self.assertEqual(found['teacher_name'], '')
        self.assertEqual(found['teacher_username'], 'park')


if __name__ == '__main__':
    unittest.main()
