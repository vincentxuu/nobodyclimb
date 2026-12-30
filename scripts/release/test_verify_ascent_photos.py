import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from verify_ascent_photos import CONFIG, CheckFailed, check, configured_bucket, request, verify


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

    def test_prepare_is_opt_in_and_does_not_deploy(self):
        workflow = (CONFIG.parents[1] / ".github/workflows/deploy-api.yml").read_text()
        setup, deploy = workflow.split("\n  deploy:\n")
        self.assertIn("default: false", setup.split("prepare_preview_photos:\n", 1)[1].split("\n\n", 1)[0])
        self.assertIn("!inputs.preflight_only && !inputs.prepare_preview_photos", deploy)
        self.assertIn("inputs.prepare_preview_photos && (inputs.preflight_only || inputs.environment != 'preview')", setup)
        self.assertIn("github.event_name == 'workflow_dispatch' && inputs.prepare_preview_photos", setup)
        self.assertEqual(workflow.count("--prepare-preview"), 1)

    def test_prepare_requires_the_full_flag(self):
        script = Path(__file__).with_name("verify_ascent_photos.py")
        result = subprocess.run(
            [sys.executable, "-I", str(script), "preview", "--p"],
            env={}, capture_output=True, text=True, timeout=5,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("--p", result.stderr)

    def exercise(self, responses, environment="preview", *, prepare_preview=False):
        with patch.dict("os.environ", {"CLOUDFLARE_API_TOKEN": "test-only"}), patch(
            "verify_ascent_photos.HTTPSConnection"
        ) as connection:
            client = connection.return_value
            self.http = client.request
            client.getresponse.side_effect = [
                Mock(status=status, read=Mock(return_value=json.dumps(body).encode()))
                for status, body in responses
            ]
            verify(self.config, environment, prepare_preview=prepare_preview)

    def ok(self, result):
        return 200, {"success": True, "result": result}

    @patch("builtins.print")
    def test_creation_requires_a_missing_preview_bucket_then_rechecks_public_domains(self, _print):
        account, name = configured_bucket(self.config, "preview")
        base = f"/client/v4/accounts/{account}/r2/buckets"
        self.exercise([
            (404, {}), self.ok({"name": "nobodyclimb-storage-preview"}), self.ok({"buckets": []}),
            self.ok({"name": name}), *(self.ok(result) for result in self.results.values()),
        ], prepare_preview=True)
        calls = self.http.call_args_list
        self.assertEqual([call.args[:2] for call in calls], [
            ("GET", f"{base}/{name}"),
            ("GET", f"{base}/nobodyclimb-storage-preview"),
            ("GET", f"{base}?name_contains={name}"),
            ("POST", base),
            *(("GET", f"{base}/{name}{suffix}") for suffix in self.results),
        ])
        self.assertEqual(json.loads(calls[3].kwargs["body"]), {"name": name})

    @patch("builtins.print")
    def test_no_retry_or_success_after_failed_create_or_unverified_privacy(self, _print):
        before = [(404, {}), self.ok({"name": "nobodyclimb-storage-preview"}), self.ok({"buckets": []})]
        photo = self.ok({"name": self.bucket})
        for after in (
            [(403, {})], [(409, {})], [(302, {})], [self.ok({"name": "other"})],
            [photo, (404, {})], [photo, photo, self.ok({"enabled": True})],
            [photo, photo, self.ok({"enabled": False}), self.ok({"domains": [{"enabled": True}]})],
        ):
            with self.subTest(after=after), self.assertRaises(CheckFailed):
                self.exercise(before + after, prepare_preview=True)
            self.assertEqual(sum(call.args[0] == "POST" for call in self.http.call_args_list), 1)

    def test_prepare_never_changes_existing_bucket_even_if_public(self):
        for enabled in (True, False):
            reads = [self.ok({"name": self.bucket}), self.ok({"enabled": enabled}), self.ok({"domains": []})]
            if enabled:
                with self.assertRaises(CheckFailed):
                    self.exercise(reads, prepare_preview=True)
            else:
                self.exercise(reads, prepare_preview=True)
            self.assertTrue(all(call.args[0] == "GET" for call in self.http.call_args_list))

    def test_read_only_does_not_try_to_create_and_production_rejects_prepare(self):
        for env in ("preview", "production"):
            with self.subTest(env=env), self.assertRaises(CheckFailed):
                self.exercise([(404, {})], environment=env)
            self.assertEqual([call.args[0] for call in self.http.call_args_list], ["GET"])
        with self.assertRaises(CheckFailed):
            self.exercise([], environment="production", prepare_preview=True)
        self.http.assert_not_called()

    def test_no_write_on_access_error_ambiguous_bucket_or_unknown_account(self):
        missing = (404, {})
        reference = self.ok({"name": "nobodyclimb-storage-preview"})
        for responses in (
            [(403, {})], [(500, {})], [self.ok({"name": "other"})],
            [self.ok({"name": self.bucket}), missing],
            [missing, missing], [missing, self.ok({"name": "other"})],
            [missing, reference, (403, {})], [missing, reference, self.ok({})],
            [missing, reference, self.ok({"buckets": [{"name": self.bucket}]})],
        ):
            with self.subTest(responses=responses), self.assertRaises(CheckFailed):
                self.exercise(responses, prepare_preview=True)
            self.assertTrue(all(call.args[0] == "GET" for call in self.http.call_args_list))
