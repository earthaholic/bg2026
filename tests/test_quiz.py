"""문제지 라우터와 자동 채점 규칙을 확인한다."""
import unittest

from fastapi import HTTPException

import main
import quiz
from auth import get_current_staff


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


class QuizRouteTests(unittest.TestCase):
    def test_teacher_routes_are_registered(self):
        paths = main.app.openapi()['paths']
        for path in ('/api/user/quizzes', '/api/user/quizzes/{set_id}',
                     '/api/user/quizzes/{set_id}/questions',
                     '/api/user/quizzes/{set_id}/classes',
                     '/api/user/quizzes/{set_id}/deploy',
                     '/api/user/quiz-deployments/{deployment_id}',
                     '/api/user/quiz-deployments/{deployment_id}/results',
                     '/api/user/quiz-deployments/{deployment_id}/attempts/{attempt_id}'):
            self.assertIn(path, paths)

    def test_student_routes_are_public(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/quiz/{token}', paths)
        self.assertIn('/api/quiz/{token}/submit', paths)
        for route in quiz.public_router.routes:
            dependencies = [dep.call for dep in route.dependant.dependencies]
            self.assertNotIn(get_current_staff, dependencies)

    def test_staff_guard_allows_subadmin(self):
        """부관리자도 문제지 수정·배포 API를 쓸 수 있어야 한다."""
        from auth import get_current_staff
        subadmin = {'username': 'sub', 'role': 'subadmin'}
        self.assertEqual(get_current_staff(current_user=subadmin), subadmin)
        with self.assertRaises(HTTPException) as caught:
            get_current_staff(current_user={'username': 'tea', 'role': 'teacher'})
        self.assertEqual(caught.exception.status_code, 403)

    def test_write_routes_require_staff(self):
        write_paths = {
            ('/api/user/quizzes', 'POST'),
            ('/api/user/quizzes/{set_id}', 'PUT'),
            ('/api/user/quizzes/{set_id}', 'DELETE'),
            ('/api/user/quizzes/{set_id}/questions', 'POST'),
            ('/api/user/quizzes/{set_id}/questions/{question_id}', 'PUT'),
            ('/api/user/quizzes/{set_id}/duplicate', 'POST'),
        }
        found = set()
        for route in quiz.router.routes:
            for method in route.methods:
                if (route.path, method) in write_paths:
                    found.add((route.path, method))
                    dependencies = [dep.call for dep in route.dependant.dependencies]
                    self.assertIn(get_current_staff, dependencies)
        self.assertEqual(found, write_paths)


class QuizGradingTests(unittest.TestCase):
    def test_normalize_answer_ignores_spacing_and_punctuation(self):
        self.assertEqual(quiz.normalize_answer(' 저물다! '), '저물다')
        self.assertEqual(quiz.normalize_answer('Ga Ro Deung'), 'garodeung')

    def test_choice_matches_index(self):
        items = [question(1, 'choice', options=['저물다', '가로등'], answer=['1'])]
        score, detail = quiz.grade_answers(items, {'1': 1})
        self.assertEqual(score, 1)
        self.assertTrue(detail['1']['correct'])

    def test_match_accepts_mapping(self):
        items = [question(1, 'match', options=['뜻1', '뜻2'], answer=['저물다', '가로등'])]
        score, detail = quiz.grade_answers(items, {'1': {'0': '저물다', '1': '가로등'}})
        self.assertEqual(score, 1)
        self.assertTrue(detail['1']['correct'])

    def test_match_is_wrong_when_pair_is_swapped(self):
        items = [question(1, 'match', options=['뜻1', '뜻2'], answer=['저물다', '가로등'])]
        score, detail = quiz.grade_answers(items, {'1': {'0': '가로등', '1': '저물다'}})
        self.assertEqual(score, 0)
        self.assertFalse(detail['1']['correct'])

    def test_blank_needs_every_slot(self):
        items = [question(1, 'blank', options=['저물다', '가로등'], answer=['저물다', '가로등'])]
        score, _ = quiz.grade_answers(items, {'1': ['저물다', '가로등']})
        self.assertEqual(score, 1)
        score, detail = quiz.grade_answers(items, {'1': ['저물다']})
        self.assertEqual(score, 0)
        self.assertFalse(detail['1']['correct'])

    def test_order_compares_sequence(self):
        items = [question(1, 'order', options=['가', '나', '다'])]
        score, _ = quiz.grade_answers(items, {'1': ['가', '나', '다']})
        self.assertEqual(score, 1)
        score, _ = quiz.grade_answers(items, {'1': ['나', '가', '다']})
        self.assertEqual(score, 0)

    def test_points_are_ignored_and_score_counts_questions(self):
        items = [question(1, 'choice', points=5, options=['가', '나'], answer=['0']),
                 question(2, 'choice', points=3, options=['가', '나'], answer=['0'])]
        self.assertEqual(quiz.max_score_of(items), 2)
        score, _ = quiz.grade_answers(items, {'1': 0, '2': 0})
        self.assertEqual(score, 2)


class QuizOptionTextTests(unittest.TestCase):
    """보기 한 칸 안의 줄바꿈은 저장과 채점에서 그대로 살아 있어야 한다."""

    def test_option_keeps_inner_line_breaks(self):
        payload = quiz.QuestionPayload(type='choice', prompt='문제',
                                       options=['첫 줄\n둘째 줄', '  둘째 보기  '],
                                       answer=['0'])
        data = quiz._validate_question(payload)
        self.assertEqual(data['options'][0], '첫 줄\n둘째 줄')
        self.assertEqual(data['options'][1], '둘째 보기')

    def test_match_right_side_keeps_inner_line_breaks(self):
        payload = quiz.QuestionPayload(type='match', prompt='문제',
                                       options=['이랑', '고랑'],
                                       answer=['높은 곳\n물이 잠기지 않음', '낮은 곳'])
        data = quiz._validate_question(payload)
        self.assertEqual(data['answer'][0], '높은 곳\n물이 잠기지 않음')

    def test_choice_with_multiline_option_grades_by_index(self):
        items = [question(1, 'choice', options=['첫 줄\n둘째 줄', '다른 보기'], answer=['0'])]
        score, detail = quiz.grade_answers(items, {'1': 0})
        self.assertEqual(score, 1)
        self.assertTrue(detail['1']['correct'])


if __name__ == '__main__':
    unittest.main()
