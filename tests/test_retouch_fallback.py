import base64
import io
import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
import urllib.error
from unittest.mock import patch

from PIL import Image

edit = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/qwen-retouch.py"))["edit"]


class RetouchFallbackTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "frame.png"
        self.target = self.root / "out.png"
        Image.new("RGB", (8, 6), "white").save(self.source)
        self.payload = dict(input=str(self.source), output=str(self.target), prompt="test")
        settings = patch.dict(os.environ, STORYBOOK_MAKER_ROOT=temp.name, QWEN_IMAGE_BASE_URL="https://example.invalid")
        settings.start()
        self.addCleanup(settings.stop)

    @patch("urllib.request.urlopen")
    def test_image_response(self, call):
        item = {"b64_json": base64.b64encode(self.source.read_bytes()).decode()}
        call.return_value = io.BytesIO(json.dumps({"data": [item]}).encode())
        edit(self.payload)
        self.assertEqual(call.call_args.args[0].full_url, "https://example.invalid/v1/images/edits")
        with Image.open(self.target) as result:
            self.assertEqual(result.size, (8, 6))

    @patch("urllib.request.urlopen")
    def test_server_error_keeps_existing_output(self, call):
        self.target.write_bytes(b"previous")
        call.side_effect = urllib.error.HTTPError("https://example.invalid", 400, "bad request", {}, io.BytesIO(b"rejected"))
        with self.assertRaisesRegex(RuntimeError, "rejected"):
            edit(self.payload)
        self.assertEqual(self.target.read_bytes(), b"previous")
