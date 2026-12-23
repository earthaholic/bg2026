"""문제지를 풀기 전에 하는 설문을 확인한다.

설문은 문제지와 따로 만들어 붙이고, 응답은 설문을 낸 순간 저장한다. 풀이 시간은
설문을 낸 뒤에 시작하므로 설문이 제한 시간을 먹지 않는다.
"""
import sqlite3
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

import main
import quiz
import quiz_survey
from auth import get_current_staff

STAFF = {'username': 'admin', 'role': 'admin'}
TEACHER = {'username': 'kim', 'role': 'teacher'}
REQUEST = SimpleNamespace(base_url='http://test/')


class QuizSurveyTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_survey_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz_survey, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        patch.object(quiz_survey, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT, Grade TEXT DEFAULT '',
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (1, 101, '가 학생', '초3');
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (2, 102, '나 학생', '초4');
        ''')
        # init_quiz_tables 이 설문 테이블까지 함께 만든다.
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='설문 딸린 문제지',
            questions=[quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                           options=['저물다', '가로등'], answer=['0'])],
        ), current_user=STAFF)['id']

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    # ---------------------------------------------------------------- 도움

    def make_survey(self):
        survey = quiz_survey.create_survey(
            quiz_survey.SurveyCreate(title='읽기 전 마음', intro='몇 가지만 여쭤볼게요'),
            current_user=STAFF)
        self.choice = quiz_survey.add_survey_question(
            survey['id'],
            quiz_survey.SurveyQuestionPayload(
                type='choice', prompt='이 책을 읽고 싶나요?',
                options=['아주 싫어요', '그냥 그래요', '아주 좋아요']),
            current_user=STAFF)
        self.scale = quiz_survey.add_survey_question(
            survey['id'],
            quiz_survey.SurveyQuestionPayload(
                type='scale', prompt='읽는 것을 얼마나 좋아하나요?',
                scale_min_label='전혀', scale_max_label='아주 많이'),
            current_user=STAFF)
        self.text = quiz_survey.add_survey_question(
            survey['id'],
            quiz_survey.SurveyQuestionPayload(type='text', prompt='궁금한 점'),
            current_user=STAFF)
        self.survey = survey
        return survey

    def deploy(self, survey_id=None):
        """설문을 고르지 않으면 낸 설문이 없다(문제지에는 설문을 붙이지 않는다)."""
        if survey_id is None and getattr(self, 'survey', None):
            survey_id = self.survey['id']
        return quiz.deploy_quiz(self.set_id, quiz.DeployRequest(
            class_id=0, minutes=20, student_ids=[1], survey_id=survey_id), REQUEST,
            current_user=STAFF)

    def answers(self):
        return {str(self.choice['id']): 2, str(self.scale['id']): 4,
                str(self.text['id']): '제목이 궁금해요'}

    # ---------------------------------------------------------------- 라우트·권한

    def test_routes_are_registered(self):
        paths = main.app.openapi()['paths']
        for path in ('/api/user/surveys', '/api/user/surveys/{survey_id}',
                     '/api/user/surveys/{survey_id}/questions',
                     '/api/user/surveys/{survey_id}/results',
                     '/api/user/surveys/{survey_id}/responses',
                     '/api/quiz/{token}/enter', '/api/quiz/{token}/survey'):
            self.assertIn(path, paths)

    def test_write_routes_require_staff(self):
        write_paths = {
            ('/api/user/surveys', 'POST'),
            ('/api/user/surveys/{survey_id}', 'PUT'),
            ('/api/user/surveys/{survey_id}', 'DELETE'),
            ('/api/user/surveys/{survey_id}/questions', 'POST'),
            ('/api/user/surveys/{survey_id}/questions/{question_id}', 'PUT'),
            ('/api/user/surveys/{survey_id}/questions/{question_id}', 'DELETE'),
            ('/api/user/surveys/{survey_id}/duplicate', 'POST'),
        }
        found = set()
        for route in quiz_survey.router.routes:
            for method in route.methods:
                if (route.path, method) in write_paths:
                    found.add((route.path, method))
                    dependencies = [dep.call for dep in route.dependant.dependencies]
                    self.assertIn(get_current_staff, dependencies)
        self.assertEqual(found, write_paths)

    def test_teacher_cannot_create_survey(self):
        with self.assertRaises(HTTPException) as caught:
            get_current_staff(current_user=TEACHER)
        self.assertEqual(caught.exception.status_code, 403)

    # ---------------------------------------------------------------- 설문 만들기

    def test_survey_types_and_validation(self):
        survey = self.make_survey()
        questions = quiz_survey.survey_questions(self.conn, survey['id'])
        self.assertEqual([item['type'] for item in questions], ['choice', 'scale', 'text'])
        self.assertEqual(questions[1]['scale_min_label'], '전혀')
        self.assertEqual(questions[1]['scale_max_label'], '아주 많이')
        with self.assertRaises(HTTPException):
            quiz_survey.add_survey_question(
                survey['id'],
                quiz_survey.SurveyQuestionPayload(type='choice', prompt='보기 하나',
                                                  options=['하나']),
                current_user=STAFF)

    def test_quiz_does_not_hold_a_survey(self):
        """설문은 문제지가 아니라 낼 때 고른다."""
        survey = self.make_survey()
        detail = quiz.get_quiz(self.set_id, current_user=STAFF)
        self.assertNotIn('survey', detail)
        self.assertEqual([item['id'] for item in detail['survey_options']], [survey['id']])

    # ---------------------------------------------------------------- 학생 흐름

    def test_student_fills_survey_before_the_quiz(self):
        self.make_survey()
        deployment = self.deploy()
        data = quiz.public_quiz(deployment['token'])
        self.assertEqual(data['survey']['question_count'], 3)
        self.assertEqual(len(data['survey']['questions']), 3)
        self.assertNotIn('answer', data['survey']['questions'][0])

        entered = quiz.public_enter(deployment['token'], quiz.PublicStart(student_id=1))
        self.assertTrue(entered['survey_required'])
        self.assertFalse(entered['survey_answered'])

        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        # 설문만 내고 문제는 풀지 않아도 설문 응답은 남는다.
        self.assertEqual(self.conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyResponses').fetchone()[0], 1)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizAttempts').fetchone()[0], 0)

        # 다시 들어온 학생은 설문을 다시 하지 않는다.
        again = quiz.public_enter(deployment['token'], quiz.PublicStart(student_id=1))
        self.assertTrue(again['survey_answered'])

    def test_survey_answers_are_required(self):
        self.make_survey()
        deployment = self.deploy()
        with self.assertRaises(HTTPException) as caught:
            quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
                student_id=1, answers={str(self.choice['id']): 1}))
        self.assertEqual(caught.exception.status_code, 400)

    def test_survey_cannot_be_submitted_twice(self):
        self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        with self.assertRaises(HTTPException) as caught:
            quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
                student_id=1, answers=self.answers()))
        self.assertEqual(caught.exception.status_code, 409)

    def test_quiz_without_survey_skips_it(self):
        deployment = self.deploy()
        self.assertIsNone(quiz.public_quiz(deployment['token'])['survey'])
        entered = quiz.public_enter(deployment['token'], quiz.PublicStart(student_id=1))
        self.assertFalse(entered['survey_required'])

    def test_anonymous_taker_also_answers_the_survey(self):
        survey = self.make_survey()
        deployment = quiz.deploy_open_quiz(
            self.set_id, quiz.DeployRequest(class_id=0, minutes=60, survey_id=survey['id']),
            REQUEST, current_user=STAFF)
        submitted = quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            anonymous=True, student_name='봄이', exam_date=quiz.date.today().isoformat(),
            answers=self.answers()))
        self.assertTrue(submitted['saved'])
        row = self.conn.execute('SELECT * FROM QuizSurveyResponses').fetchone()
        self.assertEqual(row['StudentName'], '봄이')
        self.assertEqual(row['IsAnonymous'], 1)

    # ---------------------------------------------------------------- 결과

    def test_results_show_distribution_and_answers(self):
        self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        results = quiz.deployment_results(deployment['id'], current_user=STAFF)['survey']
        self.assertEqual(results['response_count'], 1)
        first = results['questions'][0]
        self.assertEqual(first['options'][2]['label'], '아주 좋아요')
        self.assertEqual(first['options'][2]['count'], 1)
        self.assertEqual(first['options'][2]['percent'], 100)
        self.assertEqual(results['questions'][2]['texts'][0]['value'], '제목이 궁금해요')
        self.assertEqual(results['responses'][0]['answer_texts'][str(self.choice['id'])], '아주 좋아요')
        self.assertEqual(results['responses'][0]['answer_texts'][str(self.scale['id'])], '4')

    def test_raw_responses_export_every_answer(self):
        survey = self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        raw = quiz_survey.survey_raw_responses(self.conn, survey['id'])
        self.assertEqual(raw['response_count'], 1)
        self.assertEqual([item['version_no'] for item in raw['versions']], [1])
        self.assertEqual([item['prompt'] for item in raw['versions'][0]['questions']],
                         ['이 책을 읽고 싶나요?', '읽는 것을 얼마나 좋아하나요?', '궁금한 점'])
        response = raw['responses'][0]
        self.assertEqual(response['name'], '가 학생')
        self.assertEqual(response['deployment_id'], deployment['id'])
        self.assertEqual(response['version_no'], 1)
        self.assertEqual(response['exam_date'], quiz.date.today().isoformat())
        self.assertEqual(response['answers'], {
            str(self.choice['id']): '아주 좋아요',
            str(self.scale['id']): '4',
            str(self.text['id']): '제목이 궁금해요',
        })
        routed = quiz_survey.get_survey_responses(survey['id'], current_user=TEACHER)
        self.assertEqual(routed['response_count'], 1)
        self.assertEqual(routed['responses'][0]['answers'][str(self.choice['id'])], '아주 좋아요')

    def test_raw_responses_split_by_survey_version(self):
        survey = self.make_survey()
        first = self.deploy()
        quiz.public_survey_submit(first['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        quiz_survey.add_survey_question(
            survey['id'],
            quiz_survey.SurveyQuestionPayload(type='choice', prompt='추가한 질문',
                                              options=['예', '아니요']),
            current_user=STAFF)
        second = self.deploy()
        added = self.conn.execute('SELECT MAX(id) FROM QuizSurveyQuestions').fetchone()[0]
        quiz.public_survey_submit(second['token'], quiz.PublicSurvey(
            student_id=1, answers=dict(self.answers(), **{str(added): 0})))
        raw = quiz_survey.survey_raw_responses(self.conn, survey['id'])
        self.assertEqual(raw['response_count'], 2)
        self.assertEqual(sorted(item['version_no'] for item in raw['versions']), [1, 2])
        self.assertEqual([len(item['questions']) for item in raw['versions']], [3, 4])
        self.assertEqual([item['version_no'] for item in raw['responses']], [1, 2])
        self.assertEqual(raw['responses'][1]['answers'][str(added)], '예')
        self.assertEqual([item['deployment_id'] for item in raw['deployments']],
                         [first['id'], second['id']])

    def test_survey_is_pinned_to_what_the_link_was_made_with(self):
        survey = self.make_survey()
        first = self.deploy()
        quiz_survey.add_survey_question(
            survey['id'],
            quiz_survey.SurveyQuestionPayload(type='choice', prompt='추가한 질문',
                                              options=['예', '아니요']),
            current_user=STAFF)
        # 낸 뒤에 문항을 늘려도 그 링크는 낼 때의 세 문항을 쓴다.
        self.assertEqual(quiz.public_quiz(first['token'])['survey']['question_count'], 3)
        second = self.deploy()
        self.assertEqual(quiz.public_quiz(second['token'])['survey']['question_count'], 4)

        quiz.public_survey_submit(first['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        quiz.public_survey_submit(second['token'], quiz.PublicSurvey(
            student_id=1, answers=dict(self.answers(), **{
                str(self.conn.execute('SELECT MAX(id) FROM QuizSurveyQuestions').fetchone()[0]): 0})))

        results = quiz_survey.survey_results(self.conn, survey['id'])
        self.assertEqual(results['response_count'], 2)
        self.assertEqual(sorted(item['response_count'] for item in results['versions']), [1, 1])
        self.assertEqual(sorted(item['version_no'] for item in results['versions']), [1, 2])

    def test_deleting_survey_with_responses_needs_force(self):
        self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        with self.assertRaises(HTTPException):
            quiz_survey.delete_survey(1, current_user=STAFF)
        quiz_survey.delete_survey(1, force=True, current_user=STAFF)
        self.assertEqual(self.conn.execute(
            'SELECT COUNT(*) FROM QuizSurveyResponses').fetchone()[0], 0)

    # ---------------------------------------------------------------- 초안·학생·비교

    def test_import_draft_creates_a_survey_to_pick_later(self):
        draft = '''1. [객관식] 고른 낱말은?
① 저물다
② 가로등
정답: ①

설문: 읽기 전 마음
1. [하나 고르기] 읽고 싶은 마음은?
- 네
- 아니요
2. [한 줄 쓰기] 궁금한 점 (선택)
'''
        saved = quiz.import_quiz(quiz.ImportPayload(text=draft), current_user=STAFF)
        self.assertEqual(saved['draft_survey']['title'], '읽기 전 마음')
        self.assertEqual(saved['draft_survey']['question_count'], 2)
        # 문제지에는 붙지 않고, 배포할 때 고를 수 있는 목록에만 올라간다.
        options = quiz.get_quiz(saved['id'], current_user=STAFF)['survey_options']
        self.assertEqual([item['id'] for item in options], [saved['draft_survey']['id']])

    def test_student_survey_responses_are_listed(self):
        self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        data = quiz_survey.student_survey_responses(1, current_user=TEACHER)
        self.assertEqual(len(data['items']), 1)
        item = data['items'][0]
        self.assertEqual(item['survey_title'], '읽기 전 마음')
        self.assertEqual([answer['text'] for answer in item['answers']],
                         ['아주 좋아요', '4', '제목이 궁금해요'])

    def test_comparison_shows_what_changed(self):
        survey = self.make_survey()
        first = self.deploy()
        quiz.public_survey_submit(first['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        second = self.deploy()
        changed = dict(self.answers(), **{str(self.choice['id']): 0})
        quiz.public_survey_submit(second['token'], quiz.PublicSurvey(
            student_id=1, answers=changed))
        data = quiz_survey.survey_comparison(self.conn, survey['id'])
        self.assertEqual(data['before']['deployment_id'], first['id'])
        self.assertEqual(data['after']['deployment_id'], second['id'])
        self.assertTrue(data['same_version'])
        self.assertEqual(data['matched_count'], 1)
        question = data['questions'][0]
        self.assertEqual([option['before'] for option in question['options']], [0, 0, 1])
        self.assertEqual([option['after'] for option in question['options']], [1, 0, 0])
        self.assertEqual(question['changed'], 1)
        student = data['students'][0]
        self.assertEqual(student['before'][str(self.choice['id'])], '아주 좋아요')
        self.assertEqual(student['after'][str(self.choice['id'])], '아주 싫어요')

    # ---------------------------------------------------------------- 낼 때 설문 고르기

    def test_link_can_skip_the_survey(self):
        self.make_survey()
        deployment = self.deploy(survey_id=0)
        self.assertIsNone(quiz.public_quiz(deployment['token'])['survey'])
        entered = quiz.public_enter(deployment['token'], quiz.PublicStart(student_id=1))
        self.assertFalse(entered['survey_required'])

    def test_link_can_use_another_survey(self):
        self.make_survey()
        other = quiz_survey.create_survey(
            quiz_survey.SurveyCreate(title='수업 후 느낌'), current_user=STAFF)
        quiz_survey.add_survey_question(
            other['id'],
            quiz_survey.SurveyQuestionPayload(type='choice', prompt='오늘 수업은 어땠나요?',
                                              options=['좋았어요', '그저 그랬어요']),
            current_user=STAFF)
        deployment = self.deploy(survey_id=other['id'])
        public = quiz.public_quiz(deployment['token'])['survey']
        self.assertEqual(public['title'], '수업 후 느낌')
        self.assertEqual(public['questions'][0]['prompt'], '오늘 수업은 어땠나요?')

    def test_unknown_survey_cannot_be_used(self):
        self.make_survey()
        with self.assertRaises(HTTPException) as caught:
            self.deploy(survey_id=999)
        self.assertEqual(caught.exception.status_code, 404)

    def test_comparison_needs_two_responded_links(self):
        survey = self.make_survey()
        deployment = self.deploy()
        quiz.public_survey_submit(deployment['token'], quiz.PublicSurvey(
            student_id=1, answers=self.answers()))
        data = quiz_survey.survey_comparison(self.conn, survey['id'])
        self.assertEqual(len(data['deployments']), 1)
        self.assertIsNone(data['after'])
        self.assertEqual(data['questions'], [])

if __name__ == '__main__':
    unittest.main()
