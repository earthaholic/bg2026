"""문제지 라우터와 자동 채점 규칙을 확인한다."""
import unittest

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
                     '/api/user/quiz-deployments/{deployment_id}/attempts/{student_id}'):
            self.assertIn(path, paths)

    def test_student_routes_are_public(self):
        paths = main.app.openapi()['paths']
        self.assertIn('/api/quiz/{token}', paths)
        self.assertIn('/api/quiz/{token}/submit', paths)
        for route in quiz.public_router.routes:
            dependencies = [dep.call for dep in route.dependant.dependencies]
            self.assertNotIn(get_current_staff, dependencies)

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
        items = [question(1, 'order', points=2, options=['가', '나', '다'])]
        score, _ = quiz.grade_answers(items, {'1': ['가', '나', '다']})
        self.assertEqual(score, 2)
        score, _ = quiz.grade_answers(items, {'1': ['나', '가', '다']})
        self.assertEqual(score, 0)

    def test_short_accepts_alternatives(self):
        items = [question(1, 'short', answer=['가로등', 'street lamp'])]
        score, _ = quiz.grade_answers(items, {'1': ' 가로등 '})
        self.assertEqual(score, 1)
        score, _ = quiz.grade_answers(items, {'1': 'street-lamp'})
        self.assertEqual(score, 1)

    def test_essay_is_not_scored(self):
        items = [question(1, 'essay', points=3, prompt='써 보세요')]
        score, detail = quiz.grade_answers(items, {'1': '아빠가 식당에 가자고 했어요.'})
        self.assertEqual(score, 0)
        self.assertIsNone(detail['1']['correct'])

    def test_max_score_excludes_essay(self):
        items = [
            question(1, 'choice', points=1, options=['가', '나'], answer=['0']),
            question(2, 'order', points=2, options=['가', '나']),
            question(3, 'essay', points=3),
        ]
        self.assertEqual(quiz.max_score_of(items), 3)


if __name__ == '__main__':
    unittest.main()
