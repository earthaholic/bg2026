"""정산 화면의 수업 구분(특강·일반) 정정 API를 검증한다."""
import unittest

import database
import test_payroll_exclusions as exclusion_fixture


class PayrollLessonTypeChangeTests(unittest.TestCase):
    def setUp(self):
        self.fixture = exclusion_fixture.PayrollExclusionTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        database.create_user('subadmin_a', '검증 암호', 'subadmin', '검증 부괸리자')
        self.sql = self.fixture.sql
        self.client = self.fixture.client

    def change_type(self, ids, is_special, user='manager_a', **overrides):
        payload = {'PayrollMonth': '2026-09', 'TeacherUsername': 'teacher_a', 'LogIds': ids,
                   'IsSpecial': is_special, 'Confirmation': '수업 구분 변경'}
        payload.update(overrides)
        return self.client.post('/api/user/payroll/lesson-type',
                                headers=self.fixture.headers(user), json=payload)

    def log(self, log_id):
        return self.sql('SELECT * FROM StudyLogs WHERE Id=?', (log_id,))[0]

    def audits(self, log_id):
        return self.sql("SELECT * FROM _app_audit_logs WHERE table_name='StudyLogs' "
                        "AND record_id=? AND action='UPDATE'", (log_id,))

    def test_change_to_special_recalculates_amount_and_writes_audit(self):
        response = self.change_type([4], True)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['changed_rows'], 1)
        row = self.log(4)
        self.assertEqual(row['IsSpecial'], 1)
        self.assertEqual(row['PayUnitAmount'], 5000)
        self.assertEqual(row['PayBasisSource'], 'corrected')
        audits = self.audits(4)
        self.assertEqual(len(audits), 1)
        self.assertIn('IsSpecial', audits[0]['changed_fields'])
        self.assertNotIn('password', (audits[0]['new_data'] or ''))
        data = self.fixture.payroll()
        self.assertEqual(data['totals'], {'teacher_a': 30000})
        line = next(item for item in data['lines'] if 4 in item['StudyLogIds'])
        self.assertEqual(line['IsSpecial'], 1)
        self.assertEqual(line['UnitAmount'], 5000)

    def test_change_to_general_uses_the_lesson_category_rate(self):
        self.assertEqual(self.change_type([2], False).status_code, 200)
        row = self.log(2)
        self.assertEqual(row['IsSpecial'], 0)
        self.assertEqual(row['PayUnitAmount'], 10000)
        # 같은 학생·날짜·수업·내용·일반으로 바뀌면 기록 1과 같은 차시로 묶여 수당은 한 번만 계산된다.
        self.assertEqual(self.fixture.payroll()['totals'], {'teacher_a': 30000})

    def test_unchanged_type_writes_no_audit(self):
        response = self.change_type([1], False)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['changed_rows'], 0)
        self.assertEqual(self.audits(1), [])

    def test_confirmation_text_is_required(self):
        for confirmation in ['', '삭제', '수업구분변경']:
            self.assertEqual(self.change_type([4], True, Confirmation=confirmation).status_code, 400)
        self.assertEqual(self.log(4)['IsSpecial'], 0)

    def test_duplicate_ids_are_rejected(self):
        self.assertEqual(self.change_type([4, 4], True).status_code, 400)
        self.assertEqual(self.log(4)['IsSpecial'], 0)

    def test_month_teacher_and_missing_record_reject_the_whole_request(self):
        self.sql("INSERT INTO StudyLogs(Id, StudentId, BookId, StudiedDay, ClassId, ActualTeacherUsername, IsSpecial) "
                 "VALUES (6, 1, 1, '2026-10-06', 1, 'teacher_a', 0)")
        for ids in ([4, 6], [4, 5]):
            self.assertEqual(self.change_type(ids, True).status_code, 409)
            self.assertEqual(self.log(4)['IsSpecial'], 0)
        self.assertEqual(self.change_type([4, 999], True).status_code, 404)
        self.assertEqual(self.log(4)['IsSpecial'], 0)
        self.assertEqual(self.change_type([4], True, TeacherUsername='teacher_b').status_code, 409)
        self.assertEqual(self.log(4)['IsSpecial'], 0)

    def test_closed_month_blocks_the_change_even_for_staff(self):
        self.assertEqual(self.client.post('/api/user/payroll/2026-09/close?teacher_username=teacher_a',
                                          headers=self.fixture.headers()).status_code, 200)
        self.assertEqual(self.change_type([4], True).status_code, 409)
        self.assertEqual(self.log(4)['IsSpecial'], 0)
        data = self.fixture.payroll()
        self.assertTrue(data['lines'])
        for line in data['lines']:
            self.assertFalse(line['CanChangeLessonType'])
            self.assertTrue(line['LessonTypeBlockedReason'])

    def test_payroll_response_exposes_the_change_permission(self):
        data = self.fixture.payroll()
        self.assertTrue(data['lines'])
        for line in data['lines']:
            self.assertTrue(line['CanChangeLessonType'])
            self.assertEqual(line['LessonTypeBlockedReason'], '')
        own = self.fixture.payroll(user='teacher_b')
        self.assertEqual({line['StudyLogId'] for line in own['lines']}, {5})
        self.assertTrue(all(line['CanChangeLessonType'] for line in own['lines']))

    def test_teacher_changes_only_own_records_before_closure(self):
        self.assertEqual(self.change_type([4], True, user='teacher_b').status_code, 403)
        self.assertEqual(self.log(4)['IsSpecial'], 0)
        self.assertEqual(self.change_type([4], True, user='teacher_a').status_code, 200)
        self.assertEqual(self.log(4)['IsSpecial'], 1)

    def test_subadmin_changes_any_record(self):
        self.assertEqual(self.change_type([4], True, user='subadmin_a').status_code, 200)
        self.assertEqual(self.log(4)['IsSpecial'], 1)


if __name__ == '__main__':
    unittest.main()
