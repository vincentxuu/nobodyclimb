import json
import unittest
from unittest.mock import patch

from verify_ascent_photos import CONFIG, CheckFailed, check, configured_bucket, request


class PrivatePhotosTest(unittest.TestCase):
    def setUp(self):
        self.config = CONFIG.read_bytes()
        self.bucket = "nobodyclimb-ascent-photos-preview"
        self.results = {
            "": {"name": self.bucket},
            "/domains/managed": {"enabled": False},
            "/domains/custom": {"domains": []},
        }
        self.calls = []

    def read(self, account, name, suffix):
        self.assertEqual(name, self.bucket)
        self.calls.append(suffix)
        return self.results[suffix]

    def test_real_config(self):
        for env in ("preview", "production"):
            _, name = configured_bucket(self.config, env)
            self.assertEqual(name, "nobodyclimb-ascent-photos-" + env)
        check(self.config, "preview", self.read)
        self.assertEqual(self.calls, ["", "/domains/managed", "/domains/custom"])

    def test_no_cross_environment_or_shared_binding(self):
        for config in (
            self.config.replace(self.bucket.encode(), b"nobodyclimb-ascent-photos-production"),
            self.config.replace(b"nobodyclimb-storage-preview", self.bucket.encode()),
            self.config.replace(b'binding = "ASCENT_PHOTOS"', b'binding = "OTHER"'),
        ):
            with self.subTest(config=len(config)), self.assertRaises(CheckFailed):
                check(config, "preview", self.read)
        self.assertEqual(self.calls, [])

    def test_remote_preview_alias_cannot_share_a_private_bucket(self):
        storage = b'bucket_name = "nobodyclimb-storage-preview"'
        self.assertEqual(self.config.count(storage), 1)
        for env in ("preview", "production"):
            alias = f'preview_bucket_name = "nobodyclimb-ascent-photos-{env}"'.encode()
            other = self.config.replace(storage, storage + b'\n' + alias + b'\nremote = true')
            with self.subTest(environment=env), self.assertRaises(CheckFailed):
                configured_bucket(other, env)
        self.assertEqual(self.calls, [])

    def test_release_waits_for_main_push_even_if_preflight_is_newer(self):
        workflow = (CONFIG.parents[1] / ".github/workflows/release.yml").read_text()
        wait = workflow.split("name: Wait for production deploys", 1)[1].split("      - name:", 1)[0]
        self.assertIn('--commit "$GITHUB_SHA"', wait)
        self.assertIn('--branch main', wait)
        self.assertIn('--event push', wait)

    def test_unavailable_public_or_unknown_is_not_private(self):
        for key, invalid in (
            ("", {"name": "wrong"}),
            ("/domains/managed", {"enabled": True}),
            ("/domains/managed", {"enabled": 0}),
            ("/domains/managed", {}),
            ("/domains/custom", {"domains": [{"enabled": True}]}),
            ("/domains/custom", {"domains": [{}]}),
            ("/domains/custom", {}),
            ("/domains/custom", {"domains": None}),
        ):
            with self.subTest(key=key, value=invalid), patch.dict(self.results, {key: invalid}):
                with self.assertRaises(CheckFailed):
                    check(self.config, "preview", self.read)

    @patch.dict("os.environ", {"CLOUDFLARE_API_TOKEN": "test-only"})
    @patch("verify_ascent_photos.HTTPSConnection")
    def test_read_only_and_sanitized_errors(self, conn):
        client = conn.return_value
        response = client.getresponse.return_value
        for code, payload in (
            (302, {}),
            (403, {"error": "sensitive"}),
            (404, {}),
            (200, {"success": False, "result": {}}),
            (200, {"success": True, "result": []}),
        ):
            with self.subTest(code=code):
                response.status = code
                response.read.return_value = json.dumps(payload).encode()
                with self.assertRaises(CheckFailed) as caught:
                    request("a" * 32, self.bucket, "")
                self.assertNotIn("sensitive", str(caught.exception))
                self.assertNotIn("test-only", str(caught.exception))
                self.assertEqual(client.request.call_args.args[0], "GET")
                client.close.assert_called()

    def test_workflow_gates_both_databases_and_preflight_never_deploys(self):
        workflow = (CONFIG.parents[1] / ".github/workflows/deploy-api.yml").read_text()
        verify, deploy = workflow.split("\n  deploy:\n")
        self.assertIn("verify_ascent_photos.py", verify)
        self.assertIn("needs: [lint-and-typecheck, photo-storage]", deploy)
        self.assertIn("!inputs.preflight_only", deploy)
        self.assertNotIn("d1 migrations apply", verify)
        self.assertEqual(deploy.count("d1 migrations apply"), 2)
        self.assertNotIn("steps.env.outputs.environment", deploy)
