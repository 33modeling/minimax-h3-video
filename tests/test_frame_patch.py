"""Round-tripped PNG replaces exactly the displayed frame; audio and original survive."""
from pathlib import Path
import subprocess
import tempfile
import time
import unittest

from h3video.client import H3Error
from h3video.web import App


class FramePatchTest(unittest.TestCase):
    def test_source_time_and_immutable_parent(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            src, png = root/'blue.mp4', root/'red.png'
            def ffmpeg(*args):
                return subprocess.check_output(['ffmpeg', '-loglevel', 'error', '-y', *args])
            ffmpeg('-f','lavfi','-i','color=blue:s=64x48:r=4', '-f','lavfi','-i','sine=frequency=440',
                   '-t','1','-c:v','libx264','-c:a','aac', str(src))
            ffmpeg('-f','lavfi','-i','color=red:s=64x48','-frames:v','1','-threads','1',str(png))
            studio = App('http://localhost', 'http://localhost', root/'outputs', None).studio
            try:
                p = studio.create({'clips':[{'id':'scene','seconds':1}]})
                p = studio.upload(p['id'], {'clip':'scene','kind':'video'}, src.name, src.read_bytes())
                parent = p['clips'][0]['selected']
                body = {'clip':'scene','kind':'frame-patch','variant':parent,'timecode':.63}
                with self.assertRaises(H3Error):
                    studio.upload(p['id'], {**body, 'variant':'stale'}, png.name, png.read_bytes())
                studio.upload(p['id'], body, png.name, png.read_bytes())
                limit = time.monotonic() + 15
                while (p := studio.get(p['id']))['busy'] and time.monotonic() < limit:
                    time.sleep(.03)
                self.assertEqual(p['task']['status'], 'done', p['task'].get('error'))
                variants = p['clips'][0]['variants']
                self.assertEqual(len(variants), 2)
                original, edited = variants
                self.assertEqual(studio.file(p['id'], original['file']).read_bytes(), src.read_bytes())
                self.assertEqual((edited['parent'], edited['frameIndex'], edited['frameTime']), (parent,2,.5))
                self.assertTrue(edited['audio'])
                data = ffmpeg('-i',str(studio.file(p['id'],edited['file'])),'-vf','scale=1:1',
                              '-f','rawvideo','-pix_fmt','rgb24','-an','-threads','1','pipe:1')
                self.assertEqual([data[i]>data[i+2] for i in range(0,len(data),3)], [False,False,True,False])
            finally:
                studio.close()
