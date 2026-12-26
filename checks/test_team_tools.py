"""Проверка CLI и MCP только с временным локальным приложением."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "team_tools.py"
PREFIX = "io.modelcontextprotocol/"
MODERN = "2026-07-28"
LEGACY = "2025-11-25"
META = {PREFIX + "protocolVersion": MODERN, PREFIX + "clientCapabilities": {}}
SHA = "e" * 64


def request(method, rid, **params):
    return {"jsonrpc": "2.0", "id": rid, "method": method, "params": params}


def modern(method, rid, **params):
    return request(method, rid, _meta=META, **params)


class LocalApp(BaseHTTPRequestHandler):
    def log_message(self, *_):
        return

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.requests.append((self.path, self.headers, json.loads(raw)))
        if self.server.delay:
            time.sleep(self.server.delay)
        self.send_response(self.server.code)
        if self.server.code == 307:
            self.send_header("Location", "/other")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(self.server.payload)))
        self.end_headers()
        self.wfile.write(self.server.payload)


class TeamToolsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.record = self.root / "address.json"
        self.token = secrets.token_hex(32)
        self.app = ThreadingHTTPServer(("127.0.0.1", 0), LocalApp)
        self.app.code = 200
        self.app.delay = 0
        self.app.payload = json.dumps({"result": "Готово"}).encode()
        self.app.requests = []
        self.origin = f"http://127.0.0.1:{self.app.server_port}"
        self.record.write_text(json.dumps({"origin": self.origin}), encoding="utf-8")
        self.env = {
            "ATLAS_STATE_DIR": str(self.root), "ATLAS_TASK_TOKEN": self.token,
            "HOME": str(self.root), "HTTP_PROXY": "http://127.0.0.1:1", "NO_PROXY": "",
        }
        thread = threading.Thread(target=self.app.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)

    def cli(self, *args, data="", ok=True):
        result = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), *args], input=data, capture_output=True,
            timeout=10, encoding="utf-8", cwd=self.root, env=self.env,
        )
        self.assertNotIn(self.token, result.stdout + result.stderr)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        if ok:
            self.assertFalse(result.stderr)
        else:
            self.assertFalse(result.stdout)
            self.assertNotIn("Traceback", result.stderr)
        return result

    def mcp(self, *items):
        lines = [obj if isinstance(obj, str) else json.dumps(obj) for obj in items]
        result = self.cli("mcp", data="\n".join(lines) + "\n")
        return [json.loads(line) for line in result.stdout.splitlines()]

    def test_allowed_actions_use_local_api(self):
        html = "<h1>Вариант</h1>\n<script>0</script>"
        for action in ("context", "claim", "progress", "propose", "complete", "cancel"):
            params = [action]
            body = {"action": action}
            data = ""
            if action == "propose":
                params += ["--screen-id", "main", "--expected-sha256", SHA]
                body.update(screen_id="main", expected_sha256=SHA, html=html)
                data = html
            elif action not in ("context", "claim"):
                data = "Этап выполнен"
                body["text"] = data
            result = self.cli(*params, data=data)
            self.assertEqual(json.loads(result.stdout), {"result": "Готово"})
            path, headers, sent = self.app.requests[-1]
            self.assertEqual(path, "/api/tools")
            self.assertEqual(headers["Authorization"], "Bearer " + self.token)
            self.assertEqual(headers["X-Atlas-Client"], "1")
            self.assertEqual(headers["Content-Type"], "application/json")
            self.assertEqual(sent, body)
            self.assertNotIn("board_id", sent)
        self.assertEqual(len(self.app.requests), 6)

    def test_invalid_cli_and_explicit_profile(self):
        for argv, data in (
            (["context", "--board-id", "foreign"], ""),
            (["--token", self.token, "context"], ""),
            (["progress"], " \n "),
            (["cancel"], "x" * 4001),
            (["propose", "--screen-id", "x", "--expected-sha256", SHA], "  "),
            (["propose", "--screen-id", "x", "--expected-sha256", "abc"], "<p>текст</p>"),
            (["propose", "--screen-id", "x", "--expected-sha256", SHA], "x" * ((8 << 20) + 1)),
        ):
            self.cli(*argv, data=data, ok=False)
        self.env["ATLAS_TASK_TOKEN"] = "0" * 63
        self.cli("context", ok=False)
        self.env.pop("ATLAS_TASK_TOKEN")
        self.cli("context", ok=False)
        self.assertFalse(self.app.requests)

    def test_only_exact_address_and_no_fallback(self):
        default = self.root / "Library/Application Support/AtlasCanvas"
        default.mkdir(parents=True)
        (default / "address.json").write_bytes(self.record.read_bytes())
        for address in ("http://localhost:4410", self.origin + "/", self.origin + "?x", self.origin + "#",
                        self.origin + "/api/tools", self.origin.replace("http:", "https:"),
                        "http://127.0.0.1:65536", "http://127.0.0.1:0", "http://user@127.0.0.1:1"):
            self.record.write_text(json.dumps({"origin": address}))
            self.cli("context", ok=False)
        self.record.unlink()
        self.cli("context", ok=False)
        self.record.symlink_to(default / "address.json")
        self.cli("context", ok=False)
        self.assertFalse(self.app.requests)
        self.env.pop("ATLAS_STATE_DIR")
        self.cli("context")
        self.assertEqual(len(self.app.requests), 1)
        self.app.shutdown()
        self.app.server_close()
        self.cli("claim", ok=False)

    def test_no_retry_redirect_or_token_echo(self):
        for code, payload in ((307, {}), (403, {"error": self.token}), (200, {"text": self.token}),
                              (200, []), (409, {"error": "Версия устарела."})):
            self.app.code = code
            self.app.payload = json.dumps(payload).encode()
            self.cli("claim", ok=False)
        self.assertEqual([path for path, _, _ in self.app.requests], ["/api/tools"] * 5)

    def test_modern_tools_and_authority(self):
        responses = self.mcp(
            modern("server/discover", "d"),
            modern("tools/list", 1),
            modern("tools/call", 2, name="atlas_context"),
            modern("tools/call", 3, name="atlas_claim", arguments={"board_id": "foreign"}),
            modern("tools/call", 4, name="atlas_propose",
                   arguments={"screen_id": "main", "expected_sha256": SHA, "html": "<p>Новый</p>"}),
            {"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 99}},
            {"jsonrpc": "2.0", "method": "tools/call", "params": {"name": "atlas_cancel"}},
        )
        self.assertEqual([r["id"] for r in responses], ["d", 1, 2, 3, 4])
        discovery, listing, context, denied, proposed = [r["result"] for r in responses]
        self.assertEqual(discovery["supportedVersions"], [MODERN, LEGACY])
        self.assertIn("tools", discovery["capabilities"])
        self.assertEqual(listing["cacheScope"], "private")
        self.assertIn("ttlMs", listing)
        self.assertEqual({tool["name"] for tool in listing["tools"]},
                         {"atlas_" + action for action in ("context", "claim", "progress", "propose", "complete", "cancel")})
        for tool in listing["tools"]:
            schema = tool["inputSchema"]
            self.assertFalse(schema["additionalProperties"])
            self.assertNotIn("board_id", schema["properties"])
        self.assertEqual(context["resultType"], "complete")
        self.assertEqual(json.loads(context["content"][0]["text"]), {"result": "Готово"})
        self.assertTrue(denied["isError"])
        self.assertFalse(proposed.get("isError", False))
        self.assertEqual([body["action"] for _, _, body in self.app.requests], ["context", "propose"])

    def test_legacy_and_revoked_token(self):
        self.app.code = 403
        self.app.payload = json.dumps({"error": "Доступ отозван."}).encode()
        responses = self.mcp(
            request("initialize", 0, protocolVersion=LEGACY, capabilities={}, clientInfo={"name": "local", "version": "1"}),
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            request("ping", 1),
            request("tools/list", 2),
            request("tools/call", 3, name="atlas_progress", arguments={"text": "Этап"}),
        )
        self.assertEqual(len(responses), 4)
        self.assertEqual(responses[0]["result"]["protocolVersion"], LEGACY)
        self.assertEqual(responses[1]["result"], {})
        self.assertEqual(len(responses[2]["result"]["tools"]), 6)
        self.assertTrue(responses[3]["result"]["isError"])
        self.assertEqual(self.app.requests[0][2], {"action": "progress", "text": "Этап"})

    def test_request_cancellation_is_not_task_cancellation(self):
        self.app.delay = 0.1
        responses = self.mcp(
            modern("tools/call", "read", name="atlas_context"),
            {"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": "read"}},
            modern("ping", 9),
        )
        self.assertEqual([item["id"] for item in responses], [9])
        self.assertTrue(all(body["action"] == "context" for _, _, body in self.app.requests))

    def test_invalid_rpc_is_never_an_action(self):
        replies = self.mcp(
            "{", [], {"jsonrpc": "1.0", "id": 0, "method": "tools/list"},
            modern("tools/call", 1, name="library_list"), modern("unknown", 2),
            request("tools/call", 3, name="atlas_claim"),
            request("server/discover", 4, _meta={**META, PREFIX + "protocolVersion": "2099-01-01"}),
            '{"jsonrpc":"2.0","id":1,"id":2,"method":"tools/call"}',
        )
        self.assertEqual([item["error"]["code"] for item in replies],
                         [-32700, -32600, -32600, -32602, -32601, -32602, -32022, -32700])
        self.assertEqual(replies[6]["error"]["data"]["supported"], [MODERN, LEGACY])
        self.assertFalse(self.app.requests)


if __name__ == "__main__":
    unittest.main()
