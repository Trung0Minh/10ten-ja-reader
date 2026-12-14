import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    'ocr_server', Path(__file__).with_name('10ten-ocr-server.py')
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fake_ocr(path):
    return 'こんにちは'


def failing_ocr(path):
    raise RuntimeError('boom')


class HandleRequestTest(unittest.TestCase):
    def test_success(self):
        with tempfile.NamedTemporaryFile(suffix='.png') as image:
            response = module.handle_request(
                {'schemaVersion': 1, 'image': image.name}, fake_ocr
            )
        self.assertEqual(response, {'ok': True, 'text': 'こんにちは'})

    def test_missing_file(self):
        response = module.handle_request(
            {'schemaVersion': 1, 'image': '/nonexistent/image.png'}, fake_ocr
        )
        self.assertFalse(response['ok'])
        self.assertIn('not found', response['error']['message'])

    def test_missing_image_field(self):
        response = module.handle_request({'schemaVersion': 1}, fake_ocr)
        self.assertFalse(response['ok'])

    def test_bad_schema_version(self):
        with tempfile.NamedTemporaryFile(suffix='.png') as image:
            response = module.handle_request(
                {'schemaVersion': 2, 'image': image.name}, fake_ocr
            )
        self.assertFalse(response['ok'])
        self.assertIn('schema', response['error']['message'])

    def test_non_object_request(self):
        self.assertFalse(module.handle_request([], fake_ocr)['ok'])

    def test_ocr_exception(self):
        with tempfile.NamedTemporaryFile(suffix='.png') as image:
            response = module.handle_request(
                {'schemaVersion': 1, 'image': image.name}, failing_ocr
            )
        self.assertFalse(response['ok'])
        self.assertIn('boom', response['error']['message'])


if __name__ == '__main__':
    unittest.main()
