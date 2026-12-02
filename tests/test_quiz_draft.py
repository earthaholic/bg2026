# -*- coding: utf-8 -*-
"""AI 초안 해석기(quiz_draft)와 초안 가져오기·명령줄 도구를 확인한다."""
import io
import json
import sqlite3
import sys
import unittest
import uuid
from contextlib import redirect_stdout
from unittest.mock import patch

import quiz
import quiz_cli
import quiz_draft

DRAFT = """문제지: 팥죽 할머니와 호랑이 · 1차
도서: 팥죽 할머니와 호랑이
레벨: 초2

1. [객관식] (1점) 밭에서 흙을 파 올려 높아진 데를 무엇이라고 할까요?
① 이랑
② 고랑
③ 두렁
정답: ①

2. [짝 연결] (2점) 낱말과 뜻을 이어 보세요
이랑 = 높아서 물에 잠기지 않고 씨앗을 심는 곳
고랑 = 낮아서 비가 오면 물이 잠기는 곳

3. [빈칸] 할머니는 ___ 을 해 주겠다고 했어요.
보기: 팥죽, 솜편, 수제비
정답: 팥죽

4. [순서] 일어난 일을 차례대로 놓아 보세요
① 호랑이가 할머니를 잡아먹겠다고 했어요
② 할머니가 팥죽을 해 주겠다고 했어요
③ 친구들이 팥죽을 먹고 모였어요
"""


class DraftParseTests(unittest.TestCase):
    def test_header_and_question_types(self):
        parsed = quiz_draft.parse_draft(DRAFT)
        self.assertEqual(parsed['title'], '팥죽 할머니와 호랑이 · 1차')
        self.assertEqual(parsed['book_title'], '팥죽 할머니와 호랑이')
        self.assertEqual(parsed['level_label'], '초2')
        self.assertEqual([item['type'] for item in parsed['questions']],
                         ['choice', 'match', 'blank', 'order'])

    def test_choice_answer_by_circled_number(self):
        question = quiz_draft.parse_draft(DRAFT)['questions'][0]
        self.assertEqual(question['options'], ['이랑', '고랑', '두렁'])
        self.assertEqual(question['answer'], ['0'])
        self.assertEqual(question['points'], 1)

    def test_choice_answer_by_number_and_text(self):
        by_number = quiz_draft.parse_draft(
            "1. [객관식] 문제?\n① 가\n② 나\n정답: 2\n")['questions'][0]
        self.assertEqual(by_number['answer'], ['1'])
        by_text = quiz_draft.parse_draft(
            "1. [객관식] 문제?\n① 가\n② 나\n정답: 나\n")['questions'][0]
        self.assertEqual(by_text['answer'], ['1'])

    def test_match_pairs_become_options_and_answers(self):
        question = quiz_draft.parse_draft(DRAFT)['questions'][1]
        self.assertEqual(question['options'], ['이랑', '고랑'])
        self.assertEqual(question['answer'], ['높아서 물에 잠기지 않고 씨앗을 심는 곳',
                                              '낮아서 비가 오면 물이 잠기는 곳'])
        self.assertEqual(question['points'], 2)

    def test_blank_uses_prompt_slots_and_word_bank(self):
        question = quiz_draft.parse_draft(DRAFT)['questions'][2]
        self.assertIn('___', question['prompt'])
        self.assertEqual(question['options'], ['팥죽', '솜편', '수제비'])
        self.assertEqual(question['answer'], ['팥죽'])

    def test_order_keeps_written_order(self):
        question = quiz_draft.parse_draft(DRAFT)['questions'][3]
        self.assertEqual(len(question['options']), 3)
        self.assertTrue(question['options'][0].startswith('호랑이가'))

    def test_order_accepts_explicit_answer_sequence(self):
        question = quiz_draft.parse_draft(
            "1. [순서] 차례대로\n① 가\n② 나\n③ 다\n정답: 3, 1, 2\n")['questions'][0]
        self.assertEqual(question['options'], ['다', '가', '나'])

    def test_multiline_prompt_is_joined(self):
        question = quiz_draft.parse_draft(
            "1. [객관식] 무슨 일이 있었나요?\n다음 글을 읽고 고르세요.\n① 가\n② 나\n정답: ①\n")['questions'][0]
        self.assertEqual(question['prompt'], '무슨 일이 있었나요? 다음 글을 읽고 고르세요.')

    def test_blank_mismatch_reports_line(self):
        with self.assertRaises(quiz_draft.DraftError) as caught:
            quiz_draft.parse_draft("1. [빈칸] ___ 와 ___ 를 채우세요.\n보기: 가, 나\n정답: 가\n")
        self.assertIn('2개인데 정답이 1개', str(caught.exception))

    def test_missing_type_is_inferred(self):
        parsed = quiz_draft.parse_draft("1. 문제?\n① 가\n② 나\n정답: ②\n")
        self.assertEqual(parsed['questions'][0]['type'], 'choice')

    def test_empty_draft_is_rejected(self):
        with self.assertRaises(quiz_draft.DraftError):
            quiz_draft.parse_draft('   ')

    def test_json_draft_accepts_korean_type_and_option_text(self):
        raw = json.dumps([{'type': '객관식', 'prompt': '무엇?', 'options': ['가', '나'],
                           'answer': ['나']}], ensure_ascii=False)
        parsed = quiz_draft.parse_any(raw)
        self.assertEqual(parsed['questions'][0]['type'], 'choice')
        self.assertEqual(parsed['questions'][0]['answer'], ['1'])

    def test_retired_type_is_reported(self):
        with self.assertRaises(quiz_draft.DraftError) as caught:
            quiz_draft.parse_draft("1. [객관식] 문제?\n① 가\n② 나\n정답: ①\n\n2. [짧은 답] 없어진 유형\n")
        self.assertIn('없앴습니다', str(caught.exception))

    def test_numeric_options_are_reported(self):
        with self.assertRaises(quiz_draft.DraftError) as caught:
            quiz_draft.parse_draft("1. 문제?\n1) 가\n2) 나\n정답: 2\n")
        self.assertIn('①', str(caught.exception))

    def test_parse_any_reads_plain_draft(self):
        self.assertEqual(len(quiz_draft.parse_any(DRAFT)['questions']), 4)


class DraftImportTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_draft_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        for target in (quiz, quiz_cli):
            patcher = patch.object(target, 'get_db_connection', side_effect=self.connect)
            patcher.start()
            self.addCleanup(patcher.stop)
        audit = patch.object(quiz, 'write_audit_log')
        audit.start()
        self.addCleanup(audit.stop)
        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT,
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            CREATE TABLE Classes (Id INTEGER PRIMARY KEY, ClassName TEXT,
                TeacherUsername TEXT, DayOfWeek TEXT, StartTime TEXT);
            CREATE TABLE ClassStudents (ClassId INTEGER, StudentId INTEGER, IsSpecial INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name) VALUES (1, 101, '가 학생');
            INSERT INTO Classes(Id, ClassName, TeacherUsername, DayOfWeek, StartTime)
                VALUES (7, '가 반', 'admin', 'MON', '16:00');
            INSERT INTO ClassStudents(ClassId, StudentId) VALUES (7, 1);
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def test_import_endpoint_accepts_draft_text(self):
        saved = quiz.import_quiz(
            quiz.ImportPayload(text=DRAFT),
            current_user={'username': 'admin', 'role': 'admin'},
        )
        self.assertEqual(saved['imported'], 4)
        self.assertEqual(saved['title'], '팥죽 할머니와 호랑이 · 1차')
        self.assertEqual(saved['book_title'], '팥죽 할머니와 호랑이')
        self.assertEqual([item['type'] for item in saved['questions']],
                         ['choice', 'match', 'blank', 'order'])

    def test_import_endpoint_reports_draft_error(self):
        with self.assertRaises(quiz.HTTPException) as caught:
            quiz.import_quiz(quiz.ImportPayload(text="1. [빈칸] 빈칸 없음\n보기: 가\n정답: 가\n"),
                             current_user={'username': 'admin', 'role': 'admin'})
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn('___', caught.exception.detail)

    def test_cli_creates_publishes_and_deletes(self):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = quiz_cli.main(['--text', DRAFT, '--json', '--publish', '7',
                                  '--base-url', 'https://bg.example.com'])
        self.assertEqual(code, 0)
        payload = json.loads(buffer.getvalue())
        self.assertEqual(payload['imported'], 4)
        self.assertTrue(payload['deployment']['url'].startswith('https://bg.example.com/q/'))

        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = quiz_cli.main(['--delete', str(payload['set_id'])])
        self.assertEqual(code, 0)
        self.assertIn('지웠습니다', buffer.getvalue())
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizSets').fetchone()[0], 0)
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizDeployments').fetchone()[0], 0)

    def test_cli_dry_run_does_not_save(self):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            code = quiz_cli.main(['--text', DRAFT, '--dry-run'])
        self.assertEqual(code, 0)
        self.assertIn('4문항', buffer.getvalue())
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM QuizSets').fetchone()[0], 0)


if __name__ == '__main__':
    unittest.main()
