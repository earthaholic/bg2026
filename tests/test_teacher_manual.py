"""일반 선생님 웹 매뉴얼의 문서 구조와 연결을 검증한다."""
import unittest
from pathlib import Path
from html.parser import HTMLParser

ROOT = Path(__file__).resolve().parents[1]


class ManualParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.anchors = []
        self.assets = []
        self.chapters = []
        self.images = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        if tag == "a":
            self.anchors.append(attrs.get("href", ""))
        if tag == "img" and attrs.get("src"):
            self.images.append(attrs)
        if tag == "link" and attrs.get("rel") == "stylesheet":
            self.assets.append(attrs["href"])
        if tag == "script" and "src" in attrs:
            self.assets.append(attrs["src"])
        if tag == "section" and "manual-chapter" in attrs.get("class", "").split():
            self.chapters.append(attrs["id"])


class TeacherManualTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "templates/teacher_manual.html").read_text(encoding="utf-8")
        cls.parsed = ManualParser()
        cls.parsed.feed(cls.html)

    def test_unique_ids_and_working_fragment_targets(self):
        self.assertEqual(len(self.parsed.ids), len(set(self.parsed.ids)))
        for href in self.parsed.anchors:
            if href.startswith("#"):
                self.assertIn(href[1:], self.parsed.ids)

    def test_chapters_and_assets(self):
        self.assertEqual(len(self.parsed.chapters), 13)
        for url in self.parsed.assets:
            self.assertTrue((ROOT / url.split("?")[0].lstrip("/")).is_file(), url)
        self.assertIn('<html lang="ko">', self.html)
        self.assertIn("<noscript>", self.html)

    def test_teacher_safety_guidance(self):
        for text in ["선택한 기록 삭제", "결석과 휴강은 다릅니다", "실제 진행 선생님",
                     "변경사항 저장", "특이사항 저장", "문자를 자동 발송하지 않습니다",
                     "본인 정산을 조회할 수 있습니다", "즉시 포함됩니다", "마감된 월",
                     "개별 기록 등록 화면은 관리 선생님 이상만 사용합니다"]:
            self.assertIn(text, self.html)

    def test_latest_version_guidance(self):
        for text in ["버전 2.6", "2026년 12월 4일", "Esc 키", "기존 행의 상대 순서", "관리 선생님 이상이 마감을 해제하면 다시 등록할 수 있습니다",
                     "현재 본인 담당 수업에 배정된 학생", "상담 기록 추가", "본인으로 고정",
                     "저장한 상담의 수정·삭제는 관리 선생님에게 요청", "단가 미설정",
                     "오늘(한국 시간)까지만", "오늘 이후 날짜는 선택할 수 없습니다",
                     "본인 수업 등록", "수업 삭제는 되돌릴 수 없습니다", "수정 모드"]:
            self.assertIn(text, self.html)
        self.assertIn("consultation", self.parsed.chapters)
        self.assertIn("mobile-use", self.parsed.chapters)

    def test_mobile_layout_guidance(self):
        css = (ROOT / "static/css/teacher_manual.css").read_text(encoding="utf-8")
        script = (ROOT / "static/js/teacher_manual.js").read_text(encoding="utf-8")
        self.assertIn('id="manual-toc-toggle"', self.html)
        self.assertIn('id="manual-sidebar"', self.html)
        self.assertIn('id="manual-toc-backdrop"', self.html)
        self.assertIn("body.manual-toc-open", css)
        self.assertIn("html.js-ready .manual-sidebar", css)
        self.assertIn("setToc", script)
        self.assertIn("max-width: 760px", script)
        for text in ["휴대폰에서 사용하기", "옆으로 밀면", "메뉴"]:
            self.assertIn(text, self.html)

    def test_route_and_new_tab_entry(self):
        source = (ROOT / "main.py").read_text(encoding="utf-8")
        self.assertIn('@app.get("/manual", response_class=HTMLResponse)', source)
        self.assertIn('name="teacher_manual.html"', source)
        index = (ROOT / "templates/index.html").read_text(encoding="utf-8")
        self.assertIn('href="/manual" target="_blank" rel="noopener"', index)

    def test_screenshots_have_files_alt_text_and_dimensions(self):
        # 개별 기록 등록이 관리 선생님 전용이 되면서 해당 장의 사진 4장을 빼고 30장(중복 없는 29장)이 남았다.
        self.assertEqual(len(self.parsed.images), 30)
        self.assertEqual(len({image['src'] for image in self.parsed.images}), 29)
        for image in self.parsed.images:
            self.assertTrue((ROOT / image['src'].lstrip('/')).is_file(), image['src'])
            self.assertTrue(image.get('alt'))
            self.assertGreater(int(image['width']), 100)
            self.assertGreater(int(image['height']), 80)
        self.assertIn('사진 속 학생·선생님·도서·금액은 설명용 예시', self.html)
        self.assertIn('id="manual-image-dialog"', self.html)
        self.assertIn('글로 된 설명·주의사항 보기', self.html)

    def test_demo_server_is_separate_from_real_data(self):
        demo = (ROOT / 'tests/manual_capture_app.py').read_text(encoding='utf-8')
        self.assertIn("os.environ['SQLITE_DB_PATH'] = str(DEMO_DB)", demo)
        self.assertIn("if not os.environ.get('MANUAL_DEMO_DIR')", demo)
        self.assertIn("database.create_user('manual_teacher', password, 'teacher'", demo)
        self.assertNotIn('shutil.copy', demo)

    def test_manual_has_no_student_data_requests(self):
        script = (ROOT / "static/js/teacher_manual.js").read_text(encoding="utf-8")
        self.assertNotIn("fetch(", script)
        self.assertNotIn("localStorage", script)
        self.assertNotIn("innerHTML", script)


if __name__ == "__main__":
    unittest.main()
