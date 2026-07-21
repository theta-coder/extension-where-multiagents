"""
crew_runner.py
Sets up and executes a two-agent CrewAI crew:

  Agent 1 - Lead Software Engineer  (writes / completes / breaks down code)
  Agent 2 - Senior QA & Code Reviewer (reviews, debugs, refactors)

The LLM for each agent is configured dynamically, per request, using the
API key + provider chosen by the user in the VS Code extension. This means
the two agents can run on two completely different providers/keys at the
same time (e.g. Agent 1 on OpenAI, Agent 2 on Anthropic Claude).
"""

from typing import Optional, Dict, Any

from crewai import Agent, Task, Crew, Process, LLM


# Maps the provider id sent by the extension to a litellm-style model string
# that CrewAI's LLM wrapper understands.
PROVIDER_MODEL_MAP: Dict[str, str] = {
    "gemini": "gemini/gemini-1.5-pro",
    "gemini-pro": "gemini/gemini-1.5-pro",
    "gemini-flash": "gemini/gemini-1.5-flash",
    "gemini-2-flash": "gemini/gemini-2.0-flash",
    "openai": "gpt-4o",
    "claude": "anthropic/claude-3-5-sonnet-20241022",
}

SUPPORTED_PROVIDERS = set(PROVIDER_MODEL_MAP.keys())


class CrewConfigurationError(Exception):
    """Raised when the provider/API key configuration supplied by the user is invalid."""


def _build_llm(provider: str, api_key: str, agent_label: str) -> LLM:
    if not provider or not provider.strip():
        raise CrewConfigurationError(f"Missing provider/model specification for {agent_label}.")

    if not api_key or not api_key.strip():
        raise CrewConfigurationError(f"Missing API key for {agent_label}.")

    provider_clean = provider.strip()
    provider_lower = provider_clean.lower()

    # Determine model_name: check PROVIDER_MODEL_MAP first, otherwise use raw model string
    if provider_lower in PROVIDER_MODEL_MAP:
        model_name = PROVIDER_MODEL_MAP[provider_lower]
    else:
        model_name = provider_clean

    try:
        return LLM(model=model_name, api_key=api_key.strip())
    except Exception as exc:  # pragma: no cover - defensive
        raise CrewConfigurationError(
            f"Failed to initialize the LLM for {agent_label} ({model_name}): {exc}"
        ) from exc


def run_crew(
    prompt: str,
    api_key_1: str,
    provider_1: str,
    api_key_2: str,
    provider_2: str,
    selected_code: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Runs the two-agent crew and returns a dict with:
        final_code, coder_output, reviewer_output

    Raises CrewConfigurationError for bad provider/key input (caller should
    map this to HTTP 400), and lets other exceptions (auth failures, rate
    limits, network errors from the underlying LLM providers) propagate so
    the caller can classify and report them.
    """

    coder_llm = _build_llm(provider_1, api_key_1, "Agent 1 (Coder)")
    reviewer_llm = _build_llm(provider_2, api_key_2, "Agent 2 (Reviewer)")

    coder = Agent(
        role="Lead Software Engineer",
        goal=(
            "Break down the user's coding task into a clear plan and write clean, "
            "efficient, well-documented, working code that fully satisfies the request."
        ),
        backstory=(
            "You are a senior software engineer with 15 years of experience across "
            "multiple languages and frameworks. You write production-quality code, "
            "include all necessary imports, and briefly explain non-obvious decisions "
            "in comments. You favor simplicity and correctness over cleverness."
        ),
        llm=coder_llm,
        verbose=True,
        allow_delegation=False,
    )

    reviewer = Agent(
        role="Senior QA & Code Reviewer",
        goal=(
            "Rigorously review the engineer's code for bugs, security issues, "
            "performance problems, and style/best-practice violations, then produce "
            "a final, corrected, and refactored version of the code."
        ),
        backstory=(
            "You are a meticulous senior code reviewer and QA engineer who has "
            "caught countless production bugs before release. You check for "
            "syntax errors, logic errors, missed edge cases, and inefficiencies. "
            "You always output a complete, corrected, ready-to-use final version "
            "of the code, not just a list of comments."
        ),
        llm=reviewer_llm,
        verbose=True,
        allow_delegation=False,
    )

    context_block = ""
    if selected_code and selected_code.strip():
        context_block = (
            "\n\nThe user has also provided the following existing code from their "
            "editor to use as context. Modify/extend/complete it rather than "
            "ignoring it:\n\n"
            f"```\n{selected_code.strip()}\n```"
        )

    coding_task = Task(
        description=(
            f"Task from the user:\n\n{prompt.strip()}{context_block}\n\n"
            "Produce a complete, working solution. Include all necessary code, "
            "imports, and short comments explaining key logic. If the task is "
            "ambiguous, make and clearly state one reasonable assumption, then "
            "proceed with the implementation."
        ),
        expected_output=(
            "A complete code solution in a single fenced code block, plus a short "
            "explanation of the approach taken."
        ),
        agent=coder,
    )

    review_task = Task(
        description=(
            "Review the code produced by the Lead Software Engineer for the "
            "original task. Check for syntax errors, logic bugs, missing edge "
            "cases, security issues, and style problems. Refactor and correct "
            "the code as needed. Your output MUST include the final, complete, "
            "corrected version of the code in a single fenced code block (not a "
            "diff, not just comments), followed by a short bullet list of what "
            "you changed and why."
        ),
        expected_output=(
            "A final corrected/refactored code solution in a single fenced code "
            "block, followed by a short bullet list of the changes made."
        ),
        agent=reviewer,
        context=[coding_task],
    )

    crew = Crew(
        agents=[coder, reviewer],
        tasks=[coding_task, review_task],
        process=Process.sequential,
        verbose=True,
    )

    crew.kickoff()

    coder_output = _safe_output(coding_task)
    reviewer_output = _safe_output(review_task)
    final_code = _extract_code_block(reviewer_output) or reviewer_output

    return {
        "final_code": final_code,
        "coder_output": coder_output,
        "reviewer_output": reviewer_output,
    }


def _safe_output(task: Task) -> str:
    try:
        if task.output is not None:
            return str(task.output.raw)
    except Exception:
        pass
    return ""


def _extract_code_block(text: str) -> Optional[str]:
    """Extracts the first fenced code block (```...```) from markdown-style text, if any."""
    if not text:
        return None

    lines = text.splitlines()
    in_block = False
    collected = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            if in_block:
                break
            in_block = True
            continue
        if in_block:
            collected.append(line)

    if collected:
        return "\n".join(collected).strip()
    return None
