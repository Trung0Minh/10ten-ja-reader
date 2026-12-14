import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('export_clip', Path(__file__).with_name('export-clip.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ExportTest(unittest.TestCase):
    def test_actual_exports(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "video's [test].mkv"
            subtitle = root / "subtitle's [test].srt"
            subtitle.write_text('1\n00:00:01,000 --> 00:00:03,000\nVISIBLE SUBTITLE\n', encoding='utf8')
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                            'color=c=black:s=320x240:r=10:d=4', '-f', 'lavfi', '-i',
                            'sine=frequency=440:duration=4', '-i', str(subtitle),
                            '-map', '0:v', '-map', '1:a', '-map', '2:s',
                            '-c:v', 'libx264', '-c:a', 'aac', '-c:s', 'srt', str(source)], check=True)
            request = dict(path=str(source), start=1.5, finish=2.5, output=str(root),
                           video={'ff-index': 0}, audio={'ff-index': 1})
            plain = module.export(request)
            for sub in ({'ff-index': 2, 'codec': 'subrip'},
                        {'external': True, 'external-filename': str(subtitle), 'codec': 'subrip'}):
                burned = module.export(dict(request, subtitle=sub))
                info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error',
                    '-show_streams', '-show_format', '-of', 'json', str(burned)]))
                self.assertEqual([s['codec_type'] for s in info['streams']], ['video', 'audio'])
                self.assertAlmostEqual(float(info['format']['duration']), 1, delta=0.15)
                def frame(path):
                    return subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path),
                        '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
                self.assertGreater(sum(frame(burned)), sum(frame(plain)) + 1000)
            with self.assertRaises(ValueError):
                module.export(dict(request, finish=1))
            with self.assertRaises(ValueError):
                module.export(dict(request, subtitle={'codec': 'hdmv_pgs_subtitle'}))


if __name__ == '__main__':
    unittest.main()
