"""문제지 첫 화면 위에 거는 배너를 확인한다.

배너는 이미지로 올려 두고 문제지를 낼 때 고른다. 고른 배너는 그 링크에만 붙고,
배너를 지워도 이미 낸 링크는 배너 없이 그대로 열린다. 학생 화면은 이름만 묻고
시험 일자는 오늘로 남긴다.
"""
import asyncio
import io
import os
import sqlite3
import tempfile
import unittest
import uuid
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from starlette.datastructures import Headers, UploadFile

import main  # noqa: F401  (라우터 등록 확인용)
import quiz
import quiz_banner
import quiz_survey

STAFF = {'username': 'admin', 'role': 'admin'}
REQUEST = SimpleNamespace(base_url='http://test/')

PNG_BYTES = b'\x89PNG\r\n\x1a\n' + b'0' * 64


def upload_file(name='배너.png', content=PNG_BYTES, content_type='image/png'):
    return UploadFile(filename=name, file=io.BytesIO(content),
                      headers=Headers({'content-type': content_type}))


class QuizBannerTests(unittest.TestCase):
    def setUp(self):
        self.uri = 'file:quiz_banner_{}?mode=memory&cache=shared'.format(uuid.uuid4().hex)
        self.conn = self.connect()
        self.addCleanup(self.conn.close)
        self.media = tempfile.mkdtemp(prefix='quiz-banner-')
        self.addCleanup(lambda: __import__('shutil').rmtree(self.media, ignore_errors=True))
        patch.object(quiz_banner, 'STATIC_DIR', self.media).start()
        patch.object(quiz, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz_survey, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz_banner, 'get_db_connection', side_effect=self.connect).start()
        patch.object(quiz, 'write_audit_log').start()
        patch.object(quiz_survey, 'write_audit_log').start()
        patch.object(quiz_banner, 'write_audit_log').start()
        self.addCleanup(patch.stopall)

        self.conn.executescript('''
            CREATE TABLE Students (Id INTEGER UNIQUE, Name TEXT, Grade TEXT DEFAULT '',
                IsClassEnded INTEGER DEFAULT 0, IsPaused INTEGER DEFAULT 0);
            INSERT INTO Students(rowid, Id, Name, Grade) VALUES (1, 101, '가 학생', '초3');
        ''')
        quiz.init_quiz_tables(connection=self.conn)
        self.conn.commit()
        self.set_id = quiz.import_quiz(quiz.ImportPayload(
            title='배너 딸린 문제지',
            questions=[quiz.ImportQuestion(type='choice', prompt='고른 낱말은?',
                                           options=['저물다', '가로등'], answer=['0'])],
        ), current_user=STAFF)['id']

    def connect(self):
        conn = sqlite3.connect(self.uri, uri=True)
        conn.row_factory = sqlite3.Row
        return conn

    def upload(self, **kwargs):
        return asyncio.run(quiz_banner.upload_quiz_banner(upload_file(**kwargs), current_user=STAFF))

    # ---------------------------------------------------------------- 업로드

    def test_uploaded_image_is_listed_with_a_url(self):
        item = self.upload(name='겨울 배너.png')
        self.assertEqual(item['title'], '겨울 배너.png')
        self.assertTrue(item['url'].startswith('/static/banners/'))
        self.assertTrue(os.path.isfile(os.path.join(self.media, item['url'].split('/static/')[1])))

        listed = quiz_banner.list_quiz_banners(current_user=STAFF)
        self.assertEqual(listed['total'], 1)
        self.assertEqual(listed['items'][0]['id'], item['id'])

    def test_only_images_are_accepted(self):
        with self.assertRaises(HTTPException) as caught:
            self.upload(name='글.txt', content=b'hello', content_type='text/plain')
        self.assertEqual(caught.exception.status_code, 400)
        with self.assertRaises(HTTPException):
            # 확장자만 이미지인 파일은 받지 않는다.
            self.upload(name='가짜.png', content=b'not an image', content_type='image/png')
        self.assertEqual(quiz_banner.list_quiz_banners(current_user=STAFF)['total'], 0)

    def test_big_image_is_refused(self):
        content = PNG_BYTES + b'0' * (quiz_banner.MAX_BANNER_BYTES + 1)
        with self.assertRaises(HTTPException) as caught:
            self.upload(content=content)
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn('3MB', caught.exception.detail)

    # ---------------------------------------------------------------- 배너 달기

    def test_deploy_keeps_the_banner_on_that_link_only(self):
        banner = self.upload()
        with_banner = quiz.deploy_open_quiz(
            self.set_id, quiz.DeployRequest(minutes=60, banner_id=banner['id']), REQUEST, STAFF)
        without = quiz.deploy_open_quiz(
            self.set_id, quiz.DeployRequest(minutes=60, banner_id=0), REQUEST, STAFF)

        self.assertEqual(quiz.public_quiz(with_banner['token'])['banner']['url'], banner['url'])
        self.assertIsNone(quiz.public_quiz(without['token'])['banner'])

    def test_unknown_banner_cannot_be_used(self):
        with self.assertRaises(HTTPException) as caught:
            quiz.deploy_open_quiz(self.set_id, quiz.DeployRequest(minutes=60, banner_id=9999),
                                  REQUEST, STAFF)
        self.assertEqual(caught.exception.status_code, 404)

    def test_class_link_also_carries_the_banner(self):
        banner = self.upload()
        deployment = quiz.deploy_quiz(
            self.set_id, quiz.DeployRequest(student_ids=[1], minutes=20, banner_id=banner['id']),
            REQUEST, STAFF)
        self.assertEqual(quiz.public_quiz(deployment['token'])['banner']['id'], banner['id'])

    def test_deleting_a_banner_leaves_issued_links_readable(self):
        banner = self.upload()
        deployment = quiz.deploy_open_quiz(
            self.set_id, quiz.DeployRequest(minutes=60, banner_id=banner['id']), REQUEST, STAFF)
        quiz_banner.delete_quiz_banner(banner['id'], current_user=STAFF)

        self.assertEqual(quiz_banner.list_quiz_banners(current_user=STAFF)['total'], 0)
        self.assertIsNone(quiz.public_quiz(deployment['token'])['banner'])

    # ---------------------------------------------------------------- 이름만 묻기

    def test_anonymous_entry_needs_only_a_name(self):
        deployment = quiz.deploy_open_quiz(self.set_id, quiz.DeployRequest(minutes=60), REQUEST, STAFF)
        started = quiz.public_start(deployment['token'], quiz.PublicStart(student_name='새 학생'))
        self.assertFalse(started['expired'])

        row = self.conn.execute(
            'SELECT StudentName, ExamDate FROM QuizAttemptStarts WHERE DeploymentId = ?',
            (deployment['id'],)).fetchone()
        self.assertEqual(row['StudentName'], '새 학생')
        self.assertEqual(row['ExamDate'], date.today().isoformat())


if __name__ == '__main__':
    unittest.main()
