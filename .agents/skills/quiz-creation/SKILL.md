---
name: "quiz-creation"
description: "꿈꾸는봄결 문제지를 만들거나 고치거나 배포할 때 쓰는 프로젝트 절차. quiz_cli.py와 문제 초안 형식."
---

# 문제지 만들기 (이 저장소)

문항은 네 가지만 쓴다: 객관식(`choice`)·짝 연결(`match`)·빈칸 채우기(`blank`)·순서 배열(`order`).
짧은 답·서술형은 없앴고(`quiz.RETIRED_TYPES`), 섹션 구분도 없다.

## 만드는 순서

1. 초안을 `.txt`로 쓴다. 형식은 `python quiz_cli.py --sample` 로 그대로 볼 수 있고,
   `docs/문제지_운영안내.md` 에 설명이 있다.
2. `python quiz_cli.py --file 초안.txt --dry-run` 으로 해석을 확인한다.
3. `python quiz_cli.py --file 초안.txt --book "도서명"` 으로 저장한다.
   기존 문제지에 붙이려면 `--set N`, 갈아끼우려면 `--replace`.
4. 배포는 `--publish CLASS_ID --base-url <실제 주소>` 또는 화면의 **사용하기**.
   수업 번호는 `python quiz_cli.py --list-classes`.
5. 목록·삭제는 `--list`, `--delete N`(배포·응답까지 함께 지운다).

초안 규칙 공개 주소는 `/quiz-guide`(HTML)·`/quiz-guide.txt`(텍스트)이고 원본은 `docs/문제지_초안_규칙.md`다.

`.venv` 파이썬을 쓰고, `PYTHONHOME`·`PYTHONPATH` 가 있으면 비운 뒤 실행한다.

## 초안 예시

```
문제지: 팥죽 할머니와 호랑이 · 1차
도서: 팥죽 할머니와 호랑이

1. [객관식] (1점) 밭에서 높아진 데를 무엇이라고 할까요?
① 이랑
② 고랑
정답: ①

2. [짝 연결] (2점) 낱말과 뜻을 이어 보세요
이랑 = 높아서 물에 잠기지 않는 곳
고랑 = 낮아서 물이 잠기는 곳

3. [빈칸] 할머니는 ___ 을 해 주겠다고 했어요.
보기: 팥죽, 솜편
정답: 팥죽

4. [순서] 일어난 일을 차례대로
① 호랑이가 왔어요
② 팥죽을 쑤었어요
```

정답은 `①`·`1번`·보기 글자 모두 되고, 짝은 `=`·`→`·`|`, 순서는 적은 차례가 정답이다.
보기는 `①` 또는 `- `로 쓴다(숫자로 시작하는 줄은 새 문제 번호로 읽힌다).

## 검증

`.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"`,
`node --test tests/*.js`. 문제지 관련은 `tests/test_quiz_draft.py`, `tests/test_quiz_feedback.py`,
`tests/test_quiz.py`.

화면 확인은 서버가 필요하다(`python server_daemon.py`). 샌드박스 브라우저는 로컬 서버에 붙지 않으므로
화면 확인이 필요하면 사용자에게 요청한다.
