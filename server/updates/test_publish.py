import unittest
from publish import check_upgrade, version, verify_signer, SIGNER

class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.old=dict(version='1.2.3',versionCode=41,sha256='a'*64,size=100)
    def test_signer_formats(self):
        for label in ('Signer #1', 'V3.0 Signer:'):
            report = f'{label} certificate SHA-256 digest: {SIGNER}'
            verify_signer(report)
            for invalid in ('', report.replace(SIGNER,'0'*64), report+'\n'+report):
                with self.assertRaises(ValueError):
                    verify_signer(invalid)

    def test_site_only_and_upgrade(self):
        check_upgrade(self.old,self.old)
        check_upgrade(self.old,dict(version='1.2.4',versionCode=42))
    def test_invalid_versions(self):
        for value in ('1.2.4-beta','../test','v1.2','01.2.3'):
            with self.assertRaises(ValueError):
                version(value)
    def test_stale_or_replaced_release(self):
        for change in (dict(version='1.2.2'),dict(version='1.2.5'),dict(sha256='b'*64)):
            with self.assertRaises(ValueError):
                check_upgrade(self.old,self.old|change)

if __name__=='__main__':
    unittest.main()

    def test_redirects(self):
        from publish import write_routes
        from pathlib import Path
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)
            write_routes(target,{'version':'1.2.6'},['1.2.5'])
            rules=(target/'_redirects').read_text().splitlines()
            base='https://github.com/Mithilesh7723/Veena-Releases/releases/download'
            self.assertIn(f'/download {base}/v1.2.6/Veena-v1.2.6-release.apk 302',rules)
            for tag in ('v1.2.3','v1.2.4','v1.2.5','v1.2.6'):
                for suffix in ('','.sha256'):
                    file=f'Veena-{tag}-release.apk{suffix}'
                    self.assertIn(f'/downloads/{file} {base}/{tag}/{file} 302',rules)
            with self.assertRaises(ValueError):
                write_routes(target,{'version':'1.2.6'},['../bad'])
