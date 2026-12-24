"""Build AI agents for Agentut in Python.

    from agentut import agent

    @agent
    def run(ctx):
        inbox = ctx.tool("mail.search", limit=20)
        return ctx.ask(f"Which of these messages need an answer?\\n{inbox}")
"""
from .runtime import Context, ToolError, agent

__all__ = ["agent", "Context", "ToolError"]
__version__ = "1.0.0"
