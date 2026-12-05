"""학생을 골라 문제지를 내는 배포를 확인한다.

반은 학생을 고르는 한 가지 방법일 뿐이고, 배포 대상은 고른 학생이다.
고른 명단은 배포에 그대로 남아 나중에 반 배정이 바뀌어도 흔들리지 않는다.
"""
import sqlite3
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

import main
import quiz

STAFF = {'username': 'admin', 'role': 'admin'}
TEACHER = {'username': 'kim', 'role': 'teacher'}
OTHER_TEACHER = {'username': 'lee', 'role': 'teacher'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizDeployStudentsTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_deploy_students_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT, Grade TEXT DEFAULT '',
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (1, 101, '가 학생', '초3');
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (2, 102, '나 학생', '초4');
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (3, 103, '다 학생', '중1');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '내 반', 'kim', 'MON', '16:00');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (8, '남의 반', 'lee', 'TUE', '17:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1), (8, 2), (8, 3);
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='학생 선택 배포 문제지',
            questions=[quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                           options=['저물다', '가로등'], answer=['0'])],
        ), current_user=STAFF)['id']
        self.question_id = self.conn.execute(
            'SELECT id FROM QuizQuestions WHERE SetId = ?', (self.set_id,)).fetchone()['id']

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def deploy(self, student_ids, user=STAFF, class_id=0):
        return quiz.deploy_quiz(self.set_id, quiz.DeployRequest(
            class_id=class_id, minutes=20, student_ids=student_ids), REQUEST, current_user=user)

    def submit(self, token, student_row_id):
        return quiz.public_submit(token, quiz.PublicSubmit(
            student_id=student_row_id, answers={str(self.question_id): 0}))

    def test_route_is_registered(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/user/quizzes/{set_id}/students', paths)

    def test_deploy_to_selected_students(self):
        deployment = self.deploy([1, 3])
        self.assertEqual(deployment['mode'], 'students')
        self.assertEqual(deployment['student_count'], 2)
        self.assertEqual(deployment['class_name'], '학생 2명')
        self.assertEqual(sorted(deployment['student_ids']), [1, 3])

        saved = self.conn.execute(
            'SELECT StudentRowId FROM QuizDeploymentStudents WHERE DeploymentId = ? ORDER BY StudentRowId',
            (deployment['id'],)).fetchall()
        self.assertEqual([row['StudentRowId'] for row in saved], [1, 3])

        status = quiz.deployment_status(deployment['id'], current_user=STAFF)
        self.assertEqual(status['mode'], 'students')
        self.assertEqual(status['student_count'], 2)
        self.assertEqual([row['name'] for row in status['roster']], ['가 학생', '다 학생'])

    def test_single_student_uses_name_as_label(self):
        deployment = self.deploy([2])
        self.assertEqual(deployment['class_name'], '나 학생')

    def test_only_selected_students_can_submit(self):
        deployment = self.deploy([1])
        public = quiz.public_quiz(deployment['token'])
        self.assertEqual([item['name'] for item in public['students']], ['가 학생'])
        self.assertEqual(public['mode'], 'students')

        with self.assertRaises(HTTPException) as caught:
            self.submit(deployment['token'], 2)
        self.assertEqual(caught.exception.status_code, 400)

        self.submit(deployment['token'], 1)
        results = quiz.deployment_results(deployment['id'], current_user=STAFF)
        self.assertEqual(results['submitted'], 1)
        self.assertEqual(results['student_count'], 1)
        self.assertEqual([row['name'] for row in results['students']], ['가 학생'])

    def test_roster_is_kept_after_class_changes(self):
        deployment = self.deploy([1])
        self.conn.execute('DELETE FROM ClassStudents WHERE StudentId = 1')
        self.conn.commit()
        status = quiz.deployment_status(deployment['id'], current_user=STAFF)
        self.assertEqual([row['name'] for row in status['roster']], ['가 학생'])

    def test_teacher_can_deploy_only_own_students(self):
        with self.assertRaises(HTTPException) as caught:
            self.deploy([2], user=TEACHER)
        self.assertEqual(caught.exception.status_code, 403)

        deployment = self.deploy([1], user=TEACHER)
        self.assertEqual(deployment['student_count'], 1)
        # 만든 선생님은 자기 배포를 보고, 다른 선생님은 볼 수 없다.
        quiz.deployment_status(deployment['id'], current_user=TEACHER)
        with self.assertRaises(HTTPException) as caught:
            quiz.deployment_status(deployment['id'], current_user=OTHER_TEACHER)
        self.assertEqual(caught.exception.status_code, 403)

    def test_invalid_selection_is_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            self.deploy([])
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException) as caught:
            self.deploy([99])
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException) as caught:
            self.deploy([1, 1])
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException) as caught:
            self.deploy(list(range(1, quiz.MAX_DEPLOY_STUDENTS + 2)))
        self.assertEqual(caught.exception.status_code, 400)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizDeployments').fetchone()[0], 0)

    def test_class_deploy_still_works(self):
        deployment = self.deploy([], class_id=7, user=TEACHER)
        self.assertEqual(deployment['mode'], 'class')
        self.assertEqual(deployment['class_name'], '내 반')
        status = quiz.deployment_status(deployment['id'], current_user=STAFF)
        self.assertEqual([row['name'] for row in status['roster']], ['가 학생'])

    def test_picker_lists_students_with_classes(self):
        data = quiz.list_students_for_deploy(self.set_id, current_user=STAFF)
        names = [item['name'] for item in data['items']]
        self.assertEqual(names, ['가 학생', '나 학생', '다 학생'])
        classes = {item['name']: item['class_names'] for item in data['items']}
        self.assertEqual(classes['가 학생'], ['내 반'])
        self.assertEqual(classes['나 학생'], ['남의 반'])

        mine = quiz.list_students_for_deploy(self.set_id, current_user=TEACHER)
        self.assertEqual([item['name'] for item in mine['items']], ['가 학생'])

        filtered = quiz.list_students_for_deploy(self.set_id, class_id=8, current_user=STAFF)
        self.assertEqual([item['name'] for item in filtered['items']], ['나 학생', '다 학생'])
        found = quiz.list_students_for_deploy(self.set_id, q='다', current_user=STAFF)
        self.assertEqual([item['name'] for item in found['items']], ['다 학생'])

    def test_deleting_quiz_removes_deployment_roster(self):
        self.deploy([1])
        quiz.delete_quiz(self.set_id, force=True, current_user=STAFF)
        count = self.conn.execute('SELECT COUNT(*) FROM QuizDeploymentStudents').fetchone()[0]
        self.assertEqual(count, 0)


if __name__ == '__main__':
    unittest.main()
