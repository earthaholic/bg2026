# -*- coding: utf-8 -*-
"""문제지 초안 한 장을 문제지로 만들고, 필요하면 수업에 배포하는 명령줄 도구.

AI가 만든 초안 파일을 그대로 넣으면 문항을 해석해 문제지로 저장하고,
`--publish` 로 바로 수업에 낼 수 있다.

    python quiz_cli.py --file 초안.txt --book "팥죽 할머니와 호랑이"
    python quiz_cli.py --file 초안.txt --publish 1 --base-url https://bg.example.com
    python quiz_cli.py --list-classes
    python quiz_cli.py --set 3 --file 추가문항.txt

초안 형식은 quiz_draft.py 머리말을 보거나 docs/문제지_운영안내.md 를 참고한다.
"""
import argparse
import json
import secrets
import sys
from datetime import timedelta
from typing import Any, Dict, List, Optional

import quiz
import quiz_draft
from database import get_db_connection


SAMPLE_DRAFT = """
문제지: 팥죽 할머니와 호랑이 · 1차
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


EXAMPLES = """예시
  python quiz_cli.py --sample                                  초안 견본 보기
  python quiz_cli.py --file 초안.txt --dry-run                  해석만 확인(저장 안 함)
  python quiz_cli.py --file 초안.txt --book "도서명"             문제지 만들기
  python quiz_cli.py --file 추가.txt --set 3                    기존 문제지에 이어 붙이기
  python quiz_cli.py --file 초안.txt --publish 1 --base-url https://주소   만들고 바로 배포
  python quiz_cli.py --list / --list-classes / --delete 4      목록·수업 확인, 삭제
"""


def _read_text(path: Optional[str]) -> str:
    if not path:
        return ''
    if path == '-':
        return sys.stdin.read()
    with open(path, encoding='utf-8') as handle:
        return handle.read()


def _list_classes(conn) -> List[Dict[str, Any]]:
    rows = conn.execute(
        '''SELECT c.Id, c.ClassName, c.TeacherUsername, c.DayOfWeek, c.StartTime,
                  (SELECT COUNT(*) FROM ClassStudents cs WHERE cs.ClassId = c.Id) AS Students
           FROM Classes c ORDER BY c.Id'''
    ).fetchall()
    return [dict(row) for row in rows]


def _list_quizzes(conn) -> List[Dict[str, Any]]:
    rows = conn.execute(
        '''SELECT s.id, s.Title, s.BookTitle, s.LevelLabel,
                  (SELECT COUNT(*) FROM QuizQuestions q WHERE q.SetId = s.id) AS Questions,
                  (SELECT COUNT(*) FROM QuizDeployments d WHERE d.SetId = s.id) AS Uses
           FROM QuizSets s ORDER BY s.id DESC LIMIT 50'''
    ).fetchall()
    return [dict(row) for row in rows]


def _publish(conn, set_id: int, class_id: int, minutes: int, base_url: str,
             username: str) -> Dict[str, Any]:
    class_row = conn.execute('SELECT * FROM Classes WHERE Id = ?', (class_id,)).fetchone()
    if not class_row:
        raise SystemExit('수업 %d번을 찾을 수 없습니다.' % class_id)
    students = conn.execute(
        'SELECT COUNT(*) FROM ClassStudents WHERE ClassId = ?', (class_id,)
    ).fetchone()[0]
    now = quiz._now()
    token = secrets.token_urlsafe(12)
    cursor = conn.execute(
        '''INSERT INTO QuizDeployments (SetId, ClassId, ClassName, TeacherUsername, AccessToken,
               Status, OpensAt, ClosesAt, CreatedBy, CreatedAt)
           VALUES (?,?,?,?,?,'active',?,?,?,?)''',
        (set_id, class_id, class_row['ClassName'], class_row['TeacherUsername'] or '', token,
         quiz._iso(now), quiz._iso(now + timedelta(minutes=minutes)), username, quiz._iso(now)),
    )
    quiz.write_audit_log('QuizDeployments', cursor.lastrowid, 'INSERT', None,
                         {'SetId': set_id, 'ClassId': class_id, 'minutes': minutes}, None,
                         username, 'admin', connection=conn)
    conn.commit()
    return {
        'deployment_id': cursor.lastrowid,
        'class_name': class_row['ClassName'],
        'student_count': students,
        'closes_at': quiz._iso(now + timedelta(minutes=minutes)),
        'url': base_url.rstrip('/') + '/q/' + token,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description='문제지 초안으로 문제지를 만든다.',
        epilog=EXAMPLES,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument('--file', help='초안 파일 경로 ( - 이면 표준 입력)')
    parser.add_argument('--text', help='초안 내용을 직접 적기')
    parser.add_argument('--set', type=int, help='기존 문제지 번호에 이어 붙이기')
    parser.add_argument('--replace', action='store_true', help='기존 문항을 지우고 새로 넣기')
    parser.add_argument('--title', default='', help='문제지 이름')
    parser.add_argument('--book', default='', help='도서명')
    parser.add_argument('--level', default='', help='레벨')
    parser.add_argument('--user', default='admin', help='기록에 남길 계정 아이디')
    parser.add_argument('--publish', type=int, metavar='CLASS_ID', help='이 수업에 바로 배포')
    parser.add_argument('--minutes', type=int, default=20, help='배포 후 닫는 시간(분)')
    parser.add_argument('--base-url', default='http://127.0.0.1:8000', help='배포 주소의 앞부분')
    parser.add_argument('--list', action='store_true', help='문제지 목록 보기')
    parser.add_argument('--list-classes', action='store_true', help='수업 목록 보기')
    parser.add_argument('--delete', type=int, metavar='SET_ID',
                        help='문제지를 지운다(배포·응답도 함께)')
    parser.add_argument('--dry-run', action='store_true', help='저장하지 않고 해석 결과만 보기')
    parser.add_argument('--sample', action='store_true', help='초안 견본을 출력하고 끝내기')
    parser.add_argument('--json', action='store_true', help='결과를 JSON으로 출력')
    args = parser.parse_args(argv)

    if args.sample:
        print(SAMPLE_DRAFT.strip())
        return 0

    quiz.init_quiz_tables()
    conn = get_db_connection()
    try:
        if args.list_classes:
            rows = _list_classes(conn)
            if args.json:
                print(json.dumps(rows, ensure_ascii=False, indent=1))
            else:
                for row in rows:
                    print('%d\t%s\t%s\t%d명' % (row['Id'], row['ClassName'],
                                                row['TeacherUsername'] or '-', row['Students']))
            return 0
        if args.delete:
            try:
                removed = quiz.delete_quiz(args.delete, force=True,
                                           current_user={'username': args.user, 'role': 'admin'})
            except quiz.HTTPException as error:
                print('지우지 못했습니다: %s' % error.detail, file=sys.stderr)
                return 1
            print('문제지 %d번을 지웠습니다. 배포 %d건, 응답 %d건도 함께 지웠습니다.' % (
                args.delete, removed['deployments_removed'], removed['attempts_removed']))
            return 0
        if args.list:
            rows = _list_quizzes(conn)
            if args.json:
                print(json.dumps(rows, ensure_ascii=False, indent=1))
            else:
                for row in rows:
                    print('%d\t%s\t%s\t문항 %d\t사용 %d회' % (
                        row['id'], row['Title'], row['BookTitle'] or '-',
                        row['Questions'], row['Uses']))
            return 0

        text = args.text or _read_text(args.file)
        if not text.strip():
            parser.print_help()
            print('\n초안이 필요합니다. 먼저 `python quiz_cli.py --sample` 로 견본을 확인하세요.')
            return 2
        try:
            parsed = quiz_draft.parse_any(text)
        except quiz_draft.DraftError as error:
            print('초안을 읽지 못했습니다: %s' % error, file=sys.stderr)
            return 1

        meta = {
            'set_id': args.set,
            'title': args.title or parsed.get('title', ''),
            'book_title': args.book or parsed.get('book_title', ''),
            'level_label': args.level or parsed.get('level_label', ''),
            'replace': args.replace,
        }
        if parsed.get('survey_questions'):
            meta['survey'] = {
                'title': parsed.get('survey_title', ''),
                'intro': parsed.get('survey_intro', ''),
                'questions': parsed['survey_questions'],
            }
        if args.dry_run:
            print(quiz_draft.format_summary({
                'questions': [quiz_draft.normalize_question(item) for item in parsed['questions']],
                'survey_title': parsed.get('survey_title', ''),
                'survey_questions': parsed.get('survey_questions', []),
            }))
            print('문제지: %s / 도서: %s / 레벨: %s' % (
                meta['title'] or '(없음)', meta['book_title'] or '(없음)',
                meta['level_label'] or '(없음)'))
            return 0

        user = {'username': args.user, 'role': 'admin'}
        try:
            validated = quiz.validate_import_questions(parsed['questions'])
            saved = quiz.save_import(meta, validated, user)
        except quiz.HTTPException as error:
            print('저장하지 못했습니다: %s' % error.detail, file=sys.stderr)
            return 1

        payload: Dict[str, Any] = {
            'set_id': saved['id'],
            'title': saved['title'],
            'book_title': saved.get('book_title', ''),
            'level_label': saved.get('level_label', ''),
            'imported': saved['imported'],
            'max_score': saved['max_score'],
            'question_count': saved['question_count'],
            'survey_title': saved.get('survey_title', ''),
            'survey_question_count': saved.get('survey_question_count', 0),
        }
        if args.publish:
            payload['deployment'] = _publish(conn, saved['id'], args.publish,
                                             args.minutes, args.base_url, args.user)

        if args.json:
            print(json.dumps(payload, ensure_ascii=False, indent=1))
            return 0

        print('문제지 %d번 · %s' % (payload['set_id'], payload['title']))
        print('문항 %d개(이번에 %d개)' % (
            payload['question_count'], payload['imported']))
        if payload['survey_question_count']:
            print('설문: %s · %d문항을 만들어 이 문제지에 붙였습니다.' % (
                payload['survey_title'] or '(이름 없음)', payload['survey_question_count']))
        if 'deployment' in payload:
            deployment = payload['deployment']
            print('배포: %s · %d명 · %s까지' % (deployment['class_name'],
                                                deployment['student_count'],
                                                deployment['closes_at']))
            print('링크: %s' % deployment['url'])
        return 0
    finally:
        conn.close()


if __name__ == '__main__':
    sys.exit(main())
