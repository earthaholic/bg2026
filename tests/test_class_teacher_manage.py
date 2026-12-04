"""일반 선생님의 자기 수업 등록·수정·삭제와 학생 이동 권한을 확인한다.

실제 data.db는 사용하지 않고 테스트마다 임시 SQLite DB를 만든다.
"""
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

import database
import main
from auth import create_access_token
from config import settings
from test_studylog_permissions import create_fixture


class ClassTeacherManageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_path = settings.SQLITE_DB_PATH
        settings.SQLITE_DB_PATH = str(Path(self.temp.name) / 'class_teacher_manage.db')
        create_fixture(settings.SQLITE_DB_PATH)
        database.init_system_tables()
        main.init_activity_tables()
        for name, role in [('teacher_a', 'teacher'), ('teacher_b', 'teacher'), ('manager_a', 'manager')]:
            database.create_user(name, '검증 암호', role, name)
        self.sql("INSERT INTO ClassCategories(Id, Name, IsActive) VALUES (1, '일반 수업', 1)")
        self.sql("INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime, CategoryId, IsEnded) "
                 "VALUES (1, 'A 반', 'teacher_a', '월', '15:00', 1, 0)")
        self.sql("INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime, CategoryId, IsEnded) "
                 "VALUES (2, 'B 반', 'teacher_b', '수', '15:00', 1, 0)")
        self.sql('INSERT INTO ClassStudents(ClassId, StudentId, IsSpecial) VALUES (1, 1, 0)')
        self.client = TestClient(main.app, raise_server_exceptions=False)

    def tearDown(self):
        self.client.close()
        settings.SQLITE_DB_PATH = self.old_path
        self.temp.cleanup()

    def headers_for(self, username):
        return {'Authorization': 'Bearer ' + create_access_token({'sub': username})}

    def sql(self, query, args=()):
        conn = database.get_db_connection()
        try:
            rows = conn.execute(query, args).fetchall()
            conn.commit()
            return rows
        finally:
            conn.close()

    def payload(self, **overrides):
        data = {
            'ClassName': '새 반',
            'TeacherUsername': 'teacher_a',
            'DayOfWeek': '금',
            'StartTime': '16:00',
            'CategoryId': 1,
            'StudentIds': [],
            'StudentIsSpecial': {},
        }
        data.update(overrides)
        return data

    def create(self, username='teacher_a', **overrides):
        return self.client.post('/api/user/classes', headers=self.headers_for(username),
                                json=self.payload(**overrides))

    def update(self, class_id=1, username='teacher_a', **overrides):
        return self.client.put(f'/api/user/classes/{class_id}', headers=self.headers_for(username),
                               json=self.payload(**overrides))

    def delete(self, class_id=1, username='teacher_a'):
        return self.client.delete(f'/api/user/classes/{class_id}', headers=self.headers_for(username))

    def move(self, source=1, target=2, student_id=1, username='teacher_a'):
        return self.client.post(
            f'/api/user/classes/{source}/students/move',
            headers=self.headers_for(username),
            json={'StudentId': student_id, 'TargetClassId': target}
        )

    def class_row(self, class_id):
        rows = self.sql('SELECT * FROM Classes WHERE Id = ?', (class_id,))
        return dict(rows[0]) if rows else None

    def audit_actions(self, class_id, username):
        return [row['action'] for row in self.sql(
            "SELECT action FROM _app_audit_logs WHERE table_name = 'Classes' AND record_id = ? AND username = ?",
            (str(class_id), username)
        )]

    def test_teacher_creates_class_as_self(self):
        # 다른 선생님 이름을 보내도 본인 담당 수업으로 저장된다.
        response = self.create(username='teacher_a', TeacherUsername='teacher_b')
        self.assertEqual(response.status_code, 200, response.text)
        new_id = response.json()['class_id']
        row = self.class_row(new_id)
        self.assertEqual(row['TeacherUsername'], 'teacher_a')
        self.assertEqual(row['ClassName'], '새 반')
        self.assertEqual(row['CreatedBy'], 'teacher_a')
        self.assertIn('INSERT', self.audit_actions(new_id, 'teacher_a'))

    def test_teacher_create_rejects_student_in_another_class(self):
        response = self.create(username='teacher_a', StudentIds=[1])
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(len(self.sql("SELECT Id FROM Classes WHERE ClassName = '새 반'")), 0)

    def test_teacher_updates_own_class_and_keeps_self_as_teacher(self):
        response = self.update(class_id=1, username='teacher_a',
                               ClassName='고친 반', TeacherUsername='teacher_b', StudentIds=[1])
        self.assertEqual(response.status_code, 200, response.text)
        row = self.class_row(1)
        self.assertEqual(row['ClassName'], '고친 반')
        self.assertEqual(row['TeacherUsername'], 'teacher_a')
        self.assertEqual(row['UpdatedBy'], 'teacher_a')
        self.assertIn('UPDATE', self.audit_actions(1, 'teacher_a'))

    def test_teacher_cannot_update_other_teacher_class(self):
        response = self.update(class_id=2, username='teacher_a', ClassName='가로챈 반')
        self.assertEqual(response.status_code, 403, response.text)
        self.assertEqual(self.class_row(2)['ClassName'], 'B 반')

    def test_teacher_deletes_own_class(self):
        response = self.delete(class_id=1, username='teacher_a')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(self.class_row(1))
        self.assertEqual(len(self.sql('SELECT Id FROM ClassStudents WHERE ClassId = 1')), 0)
        self.assertIn('DELETE', self.audit_actions(1, 'teacher_a'))

    def test_teacher_cannot_delete_other_teacher_class(self):
        response = self.delete(class_id=2, username='teacher_a')
        self.assertEqual(response.status_code, 403, response.text)
        self.assertIsNotNone(self.class_row(2))

    def test_manager_keeps_full_class_management(self):
        updated = self.update(class_id=2, username='manager_a', ClassName='관리자가 고친 반')
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(self.class_row(2)['ClassName'], '관리자가 고친 반')
        deleted = self.delete(class_id=2, username='manager_a')
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertIsNone(self.class_row(2))

    def test_teacher_creates_class_then_moves_student_into_it(self):
        created = self.create(username='teacher_a', ClassName='금요일 반')
        self.assertEqual(created.status_code, 200, created.text)
        new_id = created.json()['class_id']

        moved = self.move(source=1, target=new_id, student_id=1, username='teacher_a')
        self.assertEqual(moved.status_code, 200, moved.text)
        rows = self.sql('SELECT ClassId, IsSpecial FROM ClassStudents WHERE StudentId = 1')
        self.assertEqual({row['ClassId']: row['IsSpecial'] for row in rows}, {new_id: 0})

    def test_teacher_cannot_move_student_into_other_teacher_class(self):
        response = self.move(source=1, target=2, student_id=1, username='teacher_a')
        self.assertEqual(response.status_code, 403, response.text)


if __name__ == '__main__':
    unittest.main()
