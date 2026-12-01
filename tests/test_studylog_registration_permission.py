"""새 학습 기록 등록(개별 등록)은 관리 선생님 이상만 사용할 수 있다."""
import unittest

import test_payroll_exclusions as fixture_module

import database


class StudyLogRegistrationPermissionTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixture_module.PayrollExclusionTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        database.create_user('subadmin_a', '검증 암호', 'subadmin', '검증 부괸리자')
        self.client = self.fixture.client
        self.sql = self.fixture.sql

    def register(self, user, **overrides):
        payload = {'StudentIds': [1], 'BookIds': [1], 'StudiedDay': '2026-09-15',
                   'IsSpecial': False, 'LessonContent': '권한 검증', 'ClassId': 1}
        payload.update(overrides)
        return self.client.post('/api/user/studylogs', headers=self.fixture.headers(user), json=payload)

    def count(self):
        return len(self.sql("SELECT Id FROM StudyLogs WHERE StudiedDay='2026-09-15'"))

    def test_teacher_cannot_register_individual_record(self):
        response = self.register('teacher_a')
        self.assertEqual(response.status_code, 403, response.text)
        self.assertEqual(self.count(), 0)

    def test_manager_and_admin_keep_individual_registration(self):
        self.assertEqual(self.register('manager_a').status_code, 200)
        self.assertEqual(self.count(), 1)
        self.assertEqual(self.register('subadmin_a', StudiedDay='2026-09-16').status_code, 200)
        self.assertEqual(len(self.sql("SELECT Id FROM StudyLogs WHERE StudiedDay='2026-09-16'")), 1)

    def test_teacher_keeps_batch_registration_for_own_class(self):
        payload = {'BookIds': [1], 'StudiedDay': '2026-09-15', 'LessonContent': '일괄',
                   'logs': [{'StudentId': 1, 'include': True, 'is_special': True}]}
        response = self.client.post('/api/user/classes/1/studylogs',
                                    headers=self.fixture.headers('teacher_a'), json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        rows = self.sql("SELECT IsSpecial FROM StudyLogs WHERE StudiedDay='2026-09-15'")
        self.assertEqual([row['IsSpecial'] for row in rows], [1])

    def test_anonymous_request_is_rejected(self):
        response = self.client.post('/api/user/studylogs', json={'StudentIds': [1], 'BookIds': [1],
                                                                 'StudiedDay': '2026-09-15', 'ClassId': 1})
        self.assertIn(response.status_code, (401, 403))


if __name__ == '__main__':
    unittest.main()
