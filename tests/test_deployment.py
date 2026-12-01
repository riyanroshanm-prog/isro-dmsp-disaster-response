"""Integration, Security, Accessibility, and Deployment Verification Suite."""

import re
import unittest
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import serve  # noqa: E402


class DisasterSystemVerificationTests(unittest.TestCase):
    def test_required_files_exist(self):
        required = [
            'index.html',
            'netlify.toml',
            'serve.py',
            'README.md',
            'styles/main.css',
            'src/main.js',
            'src/store.js',
            'src/storage.js',
            'src/scenarios.js',
            'src/georeferencing.js',
            'src/agents.js',
            'src/uavFeed.js',
            'src/viewport3d.js',
            'src/fallback2d.js',
            'src/exporter.js',
            'src/security.js',
            'vendor/three/three.module.min.js',
            'vendor/three/OrbitControls.js',
            'vendor/leaflet/leaflet.js',
            'vendor/leaflet/leaflet.css',
            'tests/unit_tests.mjs',
            'tests/run.html',
            'tests/run.js',
        ]
        for rel in required:
            self.assertTrue((ROOT / rel).is_file(), f'Missing required file: {rel}')

    def test_es_module_mime_mappings(self):
        ext_map = serve.EsModuleHandler.extensions_map
        self.assertIn('javascript', ext_map.get('.js', ''))
        self.assertIn('javascript', ext_map.get('.mjs', ''))
        self.assertIn('text/css', ext_map.get('.css', ''))
        self.assertIn('geo+json', ext_map.get('.geojson', ''))

    def test_netlify_security_headers_and_csp(self):
        toml = (ROOT / 'netlify.toml').read_text(encoding='utf-8')
        self.assertIn('publish = "."', toml)
        self.assertIn('X-Frame-Options = "DENY"', toml)
        self.assertIn('X-Content-Type-Options = "nosniff"', toml)
        self.assertIn("script-src 'self'", toml)
        self.assertNotIn("'unsafe-eval'", toml)

    def test_accessibility_landmarks_and_aria(self):
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        for token in [
            'class="skip-link"',
            'role="banner"',
            '<main',
            '<aside',
            'role="tablist"',
            'role="dialog"',
            'aria-live="polite"',
            'aria-label=',
        ]:
            self.assertIn(token, html, f'Missing accessibility token in index.html: {token}')

    def test_security_zero_innerhtml_or_secrets(self):
        for js_file in list((ROOT / 'src').glob('*.js')) + [ROOT / 'tests' / 'run.js']:
            text = js_file.read_text(encoding='utf-8')
            self.assertNotIn('.innerHTML', text, f'innerHTML disallowed in {js_file.name}')
            self.assertNotIn('eval(', text, f'eval() disallowed in {js_file.name}')
            self.assertNotRegex(text, r'(?i)(api_key|secret_key|password)\s*=\s*["\'][^"\']+["\']')

    def test_html_csp_no_inline_scripts(self):
        for html_path in [ROOT / 'index.html', ROOT / 'tests' / 'run.html']:
            html = html_path.read_text(encoding='utf-8')
            inline_scripts = re.findall(r'<script(?![^>]*\bsrc=)[^>]*>', html, flags=re.IGNORECASE)
            self.assertEqual(inline_scripts, [], f'Inline <script> violates strict CSP in {html_path.name}')
            inline_handlers = re.findall(r'\son[a-z]+\s*=', html, flags=re.IGNORECASE)
            self.assertEqual(inline_handlers, [], f'Inline event handler violates CSP in {html_path.name}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
