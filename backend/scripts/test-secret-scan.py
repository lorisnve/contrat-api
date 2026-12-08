"""Exercise the security gate on isolated, disposable Git repositories."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCANNER = Path(__file__).with_name('scan-secrets.py')


class SecretScanTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='quest-secret-gate-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        target = self.root / 'backend/scripts/scan-secrets.py'
        target.parent.mkdir(parents=True)
        shutil.copyfile(SCANNER, target)
        self.script = target
        self.bundle = self.root / 'frontend/dist'
        self.bundle.mkdir(parents=True)
        self.git('init', '-q')
        self.git('config', 'user.name', 'Test Fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        (self.root / 'clean.txt').write_text('clean\n')
        self.commit()

    def git(self, *args):
        subprocess.run(['git', *args], cwd=self.root, capture_output=True, check=True)

    def commit(self):
        self.git('add', '.')
        self.git('commit', '-qm', 'fixture')

    def scan(self):
        return subprocess.run([sys.executable, str(self.script)], cwd=self.root, capture_output=True, text=True)

    def test_clean_and_missing_bundle(self):
        self.assertEqual(self.scan().returncode, 0)
        self.bundle.rmdir()
        self.assertEqual(self.scan().returncode, 1)

    def test_bundle_detected_without_printing_value(self):
        key = 'fsq_' + 'a' * 32
        (self.bundle / 'asset.js').write_text(key)
        result = self.scan()
        self.assertEqual(result.returncode, 1)
        self.assertNotIn(key, result.stdout)

    def test_removed_key_remains_detected_in_history(self):
        key = 'fsq_' + 'b' * 32
        path = self.root / 'leak.txt'
        path.write_text(key)
        self.commit()
        path.write_text('removed\n')
        self.commit()
        result = self.scan()
        self.assertEqual(result.returncode, 1)
        self.assertIn('history', result.stdout)
        self.assertNotIn(key, result.stdout)


if __name__ == '__main__':
    unittest.main()
