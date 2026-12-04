"""정산 마감 해제와 일반 선생님의 본인 추가 청구 등록을 검증한다."""
import unittest
from contextlib import closing

import database
import test_payroll_exclusions as fixtures
from consultation_payroll import install_consultation_payroll


class PayrollReopenTests(unittest.TestCase):
    tearDown = fixtures.PayrollExclusionTests.tearDown
    sql = fixtures.PayrollExclusionTests.sql
    headers = fixtures.PayrollExclusionTests.headers

    def setUp(self):
        fixtures.PayrollExclusionTests.setUp(self)
        with closing(database.get_db_connection()) as conn:
            install_consultation_payroll(conn)
            conn.commit()

    def close(self, teacher='teacher_a', actor='manager_a'):
        return self.client.post(f'/api/user/payroll/2026-09/close?teacher_username={teacher}',
                                headers=self.headers(actor))

    def reopen(self, teacher='teacher_a', actor='manager_a', month='2026-09'):
        return self.client.post(f'/api/user/payroll/{month}/reopen?teacher_username={teacher}',
                                headers=self.headers(actor))

    def payroll(self, teacher='teacher_a', actor='manager_a'):
        return self.client.get(f'/api/user/payroll?month=2026-09&teacher_username={teacher}',
                               headers=self.headers(actor)).json()

    def claim(self, user='teacher_a', **overrides):
        payload = {'PayrollMonth': '2026-09', 'ClaimDate': '2026-09-20', 'ItemName': '교재 구입비',
                   'Amount': 5000, 'Description': '수업 준비', 'TeacherUsername': user}
        payload.update(overrides)
        return self.client.post('/api/user/payroll/claims', headers=self.headers(user), json=payload)

    def test_staff_reopens_closed_payroll(self):
        self.assertEqual(self.close().status_code, 200)
        self.assertTrue(self.payroll()['closed'])
        response = self.reopen()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(self.payroll()['closed'])
        self.assertEqual(self.sql('SELECT * FROM "TeacherPayrollClosures"'), [])
        self.assertEqual(self.sql('SELECT * FROM "TeacherPayrollLines"'), [])

    def test_teacher_cannot_reopen(self):
        self.assertEqual(self.close().status_code, 200)
        response = self.reopen(actor='teacher_a')
        self.assertEqual(response.status_code, 403)
        self.assertTrue(self.payroll('teacher_a', 'teacher_a')['closed'])

    def test_reopen_recalculates_with_later_records(self):
        self.assertEqual(self.close().status_code, 200)
        self.assertTrue(self.payroll()['closed'])
        self.sql('''INSERT INTO StudyLogs(Id, StudentId, BookId, StudiedDay, ClassId, ActualTeacherUsername, IsSpecial)
                    VALUES (6, 1, 1, '2026-09-15', 1, 'teacher_a', 0)''')
        # 마감된 동안에는 확정 금액 그대로다.
        self.assertEqual(self.payroll()['totals'], {'teacher_a': 35000})
        self.assertEqual(self.reopen().status_code, 200)
        self.assertEqual(self.payroll()['totals'], {'teacher_a': 45000})

    def test_reopen_then_close_again_does_not_duplicate_lines(self):
        self.assertEqual(self.close().status_code, 200)
        self.assertEqual(self.reopen().status_code, 200)
        self.assertEqual(self.close().status_code, 200)
        lines = self.sql('SELECT * FROM "TeacherPayrollLines" WHERE "PayrollMonth"=\'2026-09\' AND "TeacherUsername"=\'teacher_a\'')
        self.assertEqual(len(lines), 4)
        self.assertEqual(sum(row['Amount'] for row in lines), 35000)

    def test_reopen_without_closure_is_rejected(self):
        self.assertEqual(self.reopen().status_code, 404)

    def test_reopen_clears_consultation_snapshot(self):
        self.sql('''INSERT INTO StudentConsultations
                    (StudentId, Content, ConsultationDate, DurationMinutes, TeacherUsername, PayUnitAmount, PayEffectiveFrom)
                    VALUES (1, '학습 상담', '2026-09-18', 30, 'teacher_a', 20000, '2026-09-01')''')
        self.assertEqual(self.close().status_code, 200)
        self.assertEqual(len(self.sql('SELECT * FROM "TeacherPayrollConsultationLines"')), 1)
        self.assertEqual(self.reopen().status_code, 200)
        self.assertEqual(self.sql('SELECT * FROM "TeacherPayrollConsultationLines"'), [])
        self.assertEqual(self.payroll()['totals'], {'teacher_a': 55000})

    def test_reopen_is_audited_with_the_released_amount(self):
        self.assertEqual(self.close().status_code, 200)
        self.assertEqual(self.reopen().status_code, 200)
        logs = self.sql('''SELECT * FROM _app_audit_logs
                           WHERE table_name='TeacherPayrollClosures' AND action='DELETE'
                           ORDER BY id DESC LIMIT 1''')
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]['username'], 'manager_a')
        self.assertIn('35000', logs[0]['old_data'].replace(',', ''))

    def test_teacher_registers_own_claim_and_audit_is_written(self):
        response = self.claim('teacher_a', TeacherUsername='teacher_b')
        self.assertEqual(response.status_code, 200, response.text)
        claims = self.sql('SELECT * FROM "TeacherPayrollClaims"')
        self.assertEqual([row['TeacherUsername'] for row in claims], ['teacher_a'])
        self.assertEqual(self.payroll('teacher_a', 'teacher_a')['totals'], {'teacher_a': 40000})
        logs = self.sql("SELECT * FROM _app_audit_logs WHERE table_name='TeacherPayrollClaims' AND action='INSERT'")
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]['username'], 'teacher_a')

    def test_teacher_cannot_claim_closed_month(self):
        self.assertEqual(self.close().status_code, 200)
        response = self.claim('teacher_a')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.sql('SELECT * FROM "TeacherPayrollClaims"'), [])

    def test_teacher_updates_and_deletes_own_claim(self):
        self.assertEqual(self.claim('teacher_a').status_code, 200)
        claim_id = self.sql('SELECT "Id" FROM "TeacherPayrollClaims"')[0]['Id']
        update = self.client.put(f'/api/user/payroll/claims/{claim_id}', headers=self.headers('teacher_a'),
                                 json={'PayrollMonth': '2026-09', 'ClaimDate': '2026-09-21',
                                       'ItemName': '교재 구입비', 'Amount': 7000, 'Description': '',
                                       'TeacherUsername': 'teacher_a'})
        self.assertEqual(update.status_code, 200, update.text)
        self.assertEqual(self.sql('SELECT "Amount" FROM "TeacherPayrollClaims"')[0]['Amount'], 7000)
        delete = self.client.delete(f'/api/user/payroll/claims/{claim_id}', headers=self.headers('teacher_a'))
        self.assertEqual(delete.status_code, 200, delete.text)
        self.assertEqual(self.sql('SELECT * FROM "TeacherPayrollClaims"'), [])
        actions = [row['action'] for row in self.sql(
            "SELECT action FROM _app_audit_logs WHERE table_name='TeacherPayrollClaims' ORDER BY id")]
        self.assertEqual(actions, ['INSERT', 'UPDATE', 'DELETE'])

    def test_teacher_cannot_change_another_teachers_claim(self):
        self.assertEqual(self.claim('teacher_a').status_code, 200)
        claim_id = self.sql('SELECT "Id" FROM "TeacherPayrollClaims"')[0]['Id']
        response = self.client.delete(f'/api/user/payroll/claims/{claim_id}', headers=self.headers('teacher_b'))
        self.assertEqual(response.status_code, 403)


if __name__ == '__main__':
    unittest.main()
