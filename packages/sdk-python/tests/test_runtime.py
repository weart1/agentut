import json
import pathlib
import subprocess
import sys
import textwrap
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def play(code, answers, start=None):
    """Runs an agent and answers its calls one by one."""
    p = subprocess.Popen([sys.executable, "-B", "-c", textwrap.dedent(code)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env={"PYTHONPATH": str(ROOT)})
    p.stdin.write(json.dumps({"method": "start", "params": {"task": "Sort my mail", "settings": {"tone": "short"}, "run": {"id": "r1"}, **(start or {})}}) + "\n")
    p.stdin.flush()
    seen = []
    for line in p.stdout:
        m = json.loads(line)
        seen.append(m)
        if m.get("method") in ("finish", "fail"):
            break
        if "id" in m:
            p.stdin.write(json.dumps({"id": m["id"], **answers.pop(0)}) + "\n")
            p.stdin.flush()
    p.stdin.close(); p.wait(10); p.stdout.close(); p.stderr.close()
    return seen


class RuntimeTest(unittest.TestCase):
    def test_tools_settings_and_answer(self):
        seen = play("""
            from agentut import agent
            @agent
            def run(ctx):
                print("this must not break the protocol")
                ctx.progress("Reading")
                r = ctx.tool("mail.list", max=2)
                return f"{ctx.settings['tone']}: {len(r['items'])}"
        """, [{"ok": True, "result": {"items": [1, 2]}}])
        self.assertEqual([m.get("method") for m in seen], ["progress", "tools.call", "finish"])
        self.assertEqual(seen[1]["params"], {"name": "mail.list", "params": {"max": 2}})
        self.assertEqual(seen[-1]["output"], "short: 2")

    def test_declined_action(self):
        seen = play("""
            from agentut import agent, ToolError
            @agent
            def run(ctx):
                try:
                    ctx.tool("mail.send", to="a@b.co", subject="Hi", body="Hi")
                except ToolError as e:
                    return "declined" if e.declined else "other"
        """, [{"ok": False, "error": "The user declined this action", "code": "declined"}])
        self.assertEqual(seen[-1]["output"], "declined")

    def test_failure_is_reported(self):
        seen = play("""
            from agentut import agent
            @agent
            def run(ctx):
                raise ValueError("No column price")
        """, [])
        self.assertEqual(seen[-1], {"method": "fail", "message": "No column price"})

    def test_refusal_that_is_not_handled(self):
        seen = play("""
            from agentut import agent
            @agent
            def run(ctx):
                ctx.tool("mail.send", {})
                return "sent"
        """, [{"ok": False, "error": "The user declined this action", "code": "declined"}])
        self.assertEqual(seen[-1], {"method": "finish", "output": "I stopped here. The user declined this action."})

    def test_model(self):
        seen = play("""
            from agentut import agent
            @agent
            def run(ctx):
                return ctx.ask("Hello")
        """, [{"ok": True, "result": {"content": [{"type": "text", "text": "Hi"}], "stop_reason": "end_turn"}}])
        self.assertEqual(seen[0]["params"]["messages"], [{"role": "user", "content": "Hello"}])
        self.assertEqual(seen[-1]["output"], "Hi")


if __name__ == "__main__":
    unittest.main()
