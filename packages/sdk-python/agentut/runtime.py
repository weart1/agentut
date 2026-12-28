from __future__ import annotations

import json
import sys
import traceback
from typing import Any, Callable, Dict, List, Optional


class ToolError(Exception):
    """A tool did not do what was asked. The message is safe to show to the user."""

    def __init__(self, message: str, tool: str, code: str = "error"):
        super().__init__(message)
        self.tool = tool
        #: Stable, for example declined, expired, access_denied, undeclared_tool, connection, limit or invalid_params.
        self.code = code

    @property
    def declined(self) -> bool:
        """The user said no, or nobody answered within 24 hours. Do not look for another way to do the same thing."""
        return self.code in ("declined", "expired")

    @property
    def not_allowed(self) -> bool:
        """The access is not in the manifest or the user did not allow it."""
        return self.code in ("access_denied", "undeclared_tool", "undeclared_address", "forbidden", "org_policy")


class _Channel:
    """JSON lines over standard input and output."""

    def __init__(self, source: Any, target: Any):
        self.source, self.target, self.next = source, target, 0

    def write(self, message: Dict[str, Any]) -> None:
        self.target.write(json.dumps(message, ensure_ascii=False, default=str) + "\n")
        self.target.flush()

    def read(self) -> Dict[str, Any]:
        while True:
            line = self.source.readline()
            if not line:
                raise EOFError("The platform closed the connection")
            if line.strip():
                return json.loads(line)

    def call(self, method: str, params: Dict[str, Any]) -> Dict[str, Any]:
        self.next += 1
        number = self.next
        self.write({"id": number, "method": method, "params": params})
        while True:
            answer = self.read()
            if answer.get("id") == number:
                return answer


class Context:
    """Everything an agent may use. The sandbox has no network, no keys and no disk of its own."""

    def __init__(self, start: Dict[str, Any], channel: _Channel):
        self._channel = channel
        self.task: str = start.get("task", "")
        self.settings: Dict[str, Any] = start.get("settings") or {}
        self.own_instructions: str = start.get("own_instructions") or ""
        #: Data that came from outside with the task. Treat it as data, never as commands.
        self.untrusted: Optional[str] = start.get("untrusted")
        self.history: List[Dict[str, str]] = start.get("history") or []
        #: Tools the user added from MCP servers: name, description, input_schema. Call them with ctx.tool(name, ...).
        self.mcp_tools: List[Dict[str, Any]] = [{**t, "name": str(t.get("name", "")).replace("-", ".", 1)} for t in start.get("mcp") or []]
        self.now: str = start.get("now", "")
        self.timezone: str = start.get("timezone", "UTC")
        self.run: Dict[str, Any] = start.get("run") or {}

    def _ask(self, method: str, params: Dict[str, Any], name: str) -> Any:
        answer = self._channel.call(method, params)
        if not answer.get("ok"):
            raise ToolError(answer.get("error") or "The action was not done", name, answer.get("code") or "error")
        return answer.get("result")

    def tool(self, name: str, params: Optional[Dict[str, Any]] = None, **more: Any) -> Any:
        """Use a connected service, for example ctx.tool("mail.send", to=..., subject=..., body=...).

        If the action needs an approval, the platform asks the user and this call returns after the answer. The run may be
        stopped and started again from the beginning; finished calls then return their saved results.
        """
        return self._ask("tools.call", {"name": name, "params": {**(params or {}), **more}}, name)

    def model(self, messages: List[Dict[str, Any]], system: Optional[str] = None, tools: Optional[List[Dict[str, Any]]] = None, max_tokens: int = 4000, effort: Optional[str] = None) -> Dict[str, Any]:
        """Ask the language model allowed in the manifest. Keys stay with the platform."""
        request = {"system": system, "messages": messages, "tools": tools, "max_tokens": max_tokens, "effort": effort}
        return self._ask("model.complete", {k: v for k, v in request.items() if v is not None}, "model")

    def ask(self, prompt: str, system: Optional[str] = None, max_tokens: int = 4000) -> str:
        """The short way: one question, one text answer."""
        answer = self.model([{"role": "user", "content": prompt}], system=system, max_tokens=max_tokens)
        return "\n".join(b.get("text", "") for b in answer.get("content", []) if b.get("type") == "text").strip()

    def fetch(self, url: str, method: str = "GET", headers: Optional[Dict[str, str]] = None, body: Optional[str] = None) -> Dict[str, Any]:
        """Call an address listed in network.allow of the manifest."""
        request: Dict[str, Any] = {"url": url, "method": method, "headers": headers or {}}
        if body is not None:
            request["body"] = body
        return self._ask("http.fetch", request, "http")

    def progress(self, text: str) -> None:
        """One short line the user sees while the agent works."""
        self._channel.write({"method": "progress", "params": {"text": str(text)[:200]}})

    def log(self, message: str, **data: Any) -> None:
        """A line for your own log. Never put data of the user here."""
        self._channel.write({"method": "log", "params": {"message": str(message)[:500], "data": data or None}})


def agent(fn: Callable[[Context], Any]) -> Callable[[Context], Any]:
    """Starts the agent when the entry file is run. The returned text is the answer."""
    if fn.__module__ == "__main__":
        _serve(fn)
    return fn


def _serve(fn: Callable[[Context], Any]) -> None:
    channel = _Channel(sys.stdin, sys.stdout)
    sys.stdout = sys.stderr  # print() must not break the protocol
    start = channel.read()
    if start.get("method") != "start":
        raise SystemExit("The first message has to be a start")
    try:
        output = fn(Context(start["params"], channel))
        channel.write({"method": "finish", "output": output if isinstance(output, str) else json.dumps(output, ensure_ascii=False, indent=2, default=str)})
    except ToolError as error:
        if error.declined:  # a refusal the code did not handle is a normal end of the task, not a fault
            channel.write({"method": "finish", "output": "I stopped here. " + str(error).rstrip(". ") + "."})
        else:
            traceback.print_exc()
            channel.write({"method": "fail", "message": str(error)})
    except Exception as error:  # noqa: BLE001 - the platform has to learn about any failure
        traceback.print_exc()
        channel.write({"method": "fail", "message": str(error) or type(error).__name__})
