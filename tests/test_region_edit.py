"""Run the actual project dispatch, pause, render and media paths with a deterministic image editor."""
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

from h3video.client import H3Error
from h3video.studio import Paused
from h3video.web import App


class RegionEditTest(unittest.TestCase):
    def test_segment_geometry_preview_resume_and_source(self):
        def ff(*args):
            return subprocess.check_output(['ffmpeg','-v','error','-nostdin','-y',*args])

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            src = home/'blue.mp4'
            ff('-f','lavfi','-i','color=blue:s=640x320:r=8','-f','lavfi','-i','sine=frequency=440',
               '-t','4','-c:v','libx264','-c:a','aac',str(src))
            studio = App('http://localhost', 'http://localhost', home/'output', None).studio
            self.addCleanup(studio.close)
            project = studio.create({'clips':[{'id':'shot','seconds':4}]})
            pid = project['id']
            project = studio.upload(pid, {'clip':'shot','kind':'video'}, src.name, src.read_bytes())
            original = project['clips'][0]['variants'][0]
            body = dict(clip='shot',source=original['id'],start=.5,end=3.5,prompt='make the object red',
                        fraction=.75,x=.375,y=.5,lastX=.625,lastY=.5,midpoint=dict(x=.5,y=.52),preview=False)
            def wait():
                end = time.monotonic()+20
                while time.monotonic()<end:
                    p = studio.get(pid)
                    if not p['busy']:return p
                    time.sleep(.025)
                self.fail('timed out')
            with self.assertRaises(H3Error):
                studio.dispatch(pid,'region-edit',{**body,'source':'other'})
            with self.assertRaises(H3Error):
                studio.dispatch(pid,'region-edit',{**body,'start':3.5})

            class Editor:
                calls=0
                stop_once=True
                def edit(self, data):
                    self.calls+=1
                    if self.stop_once and self.calls==2:
                        self.stop_once=False
                        raise Paused()
                    ff('-i',data['input'],'-vf','drawbox=color=red:t=fill','-frames:v','1','-threads','1',data['output'])
                def close(self):pass
            editor=Editor()
            with patch('h3video.region_edit.worker_for', return_value=editor):
                studio.dispatch(pid,'region-edit',body)
                p=wait()
                self.assertEqual(p['task']['status'],'paused',p['task'])
                self.assertEqual(p['clips'][0]['selected'],original['id'])
                studio.dispatch(pid,'resume',{})
                p=wait()
                self.assertEqual(p['task']['status'],'done',p['task'])
                self.assertEqual(editor.calls,25)  # 24 successful frames and one interrupted call; first frame reused
                clip=p['clips'][0]
                self.assertEqual(clip['selected'],original['id'])
                self.assertEqual(studio.file(pid,original['file']).read_bytes(),src.read_bytes())
                candidate=clip['variants'][-1]
                self.assertEqual(candidate['parent'],original['id'])
                self.assertTrue(candidate['audio'])
                file=studio.file(pid,candidate['file'])
                def pixel(at,x):
                    rgb=ff('-ss',str(at),'-i',str(file),'-vf',f'crop=2:2:{x}:160,scale=1:1',
                           '-frames:v','1','-an','-threads','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1')
                    return rgb[0]>rgb[2]
                self.assertFalse(pixel(.25,320))
                self.assertTrue(pixel(.625,42))
                self.assertFalse(pixel(.625,610))
                self.assertFalse(pixel(3.375,42))
                self.assertTrue(pixel(3.375,610))
                self.assertFalse(pixel(3.625,320))
                self.assertEqual(p['regionTimings'][0]['width'],480)
                studio.dispatch(pid,'region-edit',{**body,'preview':True})
                p=wait()
                self.assertEqual(p['task']['status'],'done',p['task'])
                out=p['outputs'][-1]
                self.assertAlmostEqual(out['duration'],2,delta=.12)
                self.assertEqual(out['width'],480)
                self.assertAlmostEqual(out['fps'],6)
                self.assertTrue(out['audio'])
                self.assertEqual(len(p['clips'][0]['variants']),2)
                self.assertEqual({row['width'] for row in p['regionTimings']},{320,480})
